/**
 * Système de chat interne (RoaDV2 §19) — conversations relationnelles entre
 * le Webmaster, les équipes de salon et les clients.
 *
 * Modèle :
 * - `support` : fil avec le Webmaster (participant sentinelle `webmaster`) ;
 * - `direct`  : fil entre un salon (propriétaire/équipe) et un client, ou
 *   entre le Webmaster et un salon.
 * Le Webmaster est implicitement autorisé partout (lecture des fils
 * directs incluse, supervision). Les autres utilisateurs doivent être
 * participants du fil.
 *
 * Temps réel : pas de WebSocket — les clients utilisent le long-polling
 * (`waitMs` sur la lecture des messages, ≤ 25 s côté service), réponse
 * immédiate dès qu'un nouveau message arrive.
 *
 * Chaque nouveau message notifie les autres participants en in-app ;
 * les messages adressés au Webmaster déclenchent en plus un SMS d'alerte
 * (même mécanisme que la messagerie client existante).
 */
import type { Database, DbClient } from './db.ts';
import { NEON_SCHEMA } from './neonDb.ts';
import {
  fail,
  loadPayload,
  membershipFor,
  newId,
  type TenantResourceResult,
} from './tenantResources.ts';
import { createNotificationOnServer } from './cmsBlog.ts';
import { normalizePhone } from './sms.ts';

export const WEBMASTER_CHAT_ID = 'webmaster';
const WEBMASTER_DISPLAY_NAME = 'Webmaster HairyCut';
const MAX_WAIT_MS = 25_000;

export interface ChatActorIdentity {
  userId: string;
  name: string;
}

const SALON_ROLES = new Set(['owner', 'manager', 'supervisor', 'cashier', 'stylist', 'inventory_manager']);

export interface ChatParticipantDto {
  userId: string;
  name: string;
  role: string;
}

export interface ChatLastMessageDto {
  body: string;
  senderName: string;
  createdAt: string;
}

export interface ChatConversationDto {
  id: string;
  kind: string;
  subject: string;
  establishmentId: string | null;
  organizationId: string | null;
  status: string;
  participants: ChatParticipantDto[];
  lastMessage: ChatLastMessageDto | null;
  unreadCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ChatMessageDto {
  id: string;
  conversationId: string;
  senderUserId: string;
  senderName: string;
  senderRole: string;
  body: string;
  createdAt: string;
  mine: boolean;
}

interface ConversationRow {
  id: string;
  kind: string;
  subject: string;
  establishment_id: string | null;
  organization_id: string | null;
  status: string;
  created_by: string;
  last_message_at: Date | string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

interface ParticipantRow {
  conversation_id: string;
  user_id: string;
  role: string;
  last_read_at: Date | string | null;
}

interface MessageRow {
  id: string;
  conversation_id: string;
  sender_user_id: string;
  sender_name: string;
  sender_role: string;
  body: string;
  created_at: Date | string | null;
}

const CONVERSATION_COLUMNS = `
  id, kind, subject, establishment_id, organization_id, status, created_by,
  last_message_at, created_at, updated_at`;

function toIso(v: Date | string | null): string | null {
  return v ? (v instanceof Date ? v.toISOString() : new Date(v).toISOString()) : null;
}

function withBypassTx<T>(db: Database, fn: (client: DbClient) => Promise<T>): Promise<T> {
  return db.withTransaction(async (client) => {
    await client.query("SELECT set_config('hairycut_app.bypass_rls', 'on', true)");
    return fn(client);
  });
}

function withChatTx<T>(
  db: Database,
  establishmentId: string | null,
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  if (establishmentId) return db.withTenantContext([establishmentId], fn);
  return withBypassTx(db, fn);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function userNameById(db: Database, userId: string): Promise<string> {
  if (userId === WEBMASTER_CHAT_ID) return WEBMASTER_DISPLAY_NAME;
  try {
    const res = await db.query<{ full_name: string }>(
      `SELECT full_name FROM ${NEON_SCHEMA}.users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    return res.rows[0]?.full_name ?? userId;
  } catch {
    return userId;
  }
}

async function roleForUser(db: Database, userId: string, establishmentId: string | null): Promise<string> {
  if (userId === WEBMASTER_CHAT_ID) return 'webmaster';
  if (establishmentId) {
    const membership = await membershipFor(db, userId, establishmentId).catch(() => null);
    if (membership) return membership.roleCode;
  }
  return 'customer';
}

async function listParticipants(client: DbClient, conversationId: string): Promise<ParticipantRow[]> {
  const res = await client.query<ParticipantRow>(
    `SELECT conversation_id, user_id, role, last_read_at FROM ${NEON_SCHEMA}.chat_participants
     WHERE conversation_id = $1 ORDER BY joined_at ASC`,
    [conversationId]
  );
  return res.rows;
}

async function participantsToDtos(db: Database, rows: ParticipantRow[]): Promise<ChatParticipantDto[]> {
  const dtos: ChatParticipantDto[] = [];
  for (const row of rows) {
    dtos.push({ userId: row.user_id, name: await userNameById(db, row.user_id), role: row.role });
  }
  return dtos;
}

interface ConversationContext {
  conversation: ConversationRow;
  participant: ParticipantRow | null;
}

async function loadConversationContext(
  db: Database,
  actor: ChatActorIdentity,
  conversationId: string
): Promise<ConversationContext | null> {
  return withBypassTx(db, async (client) => {
    const convRes = await client.query<ConversationRow>(
      `SELECT ${CONVERSATION_COLUMNS} FROM ${NEON_SCHEMA}.chat_conversations WHERE id = $1 LIMIT 1`,
      [conversationId]
    );
    const conversation = convRes.rows[0] ?? null;
    if (!conversation) return null;
    const partRes = await client.query<ParticipantRow>(
      `SELECT conversation_id, user_id, role, last_read_at FROM ${NEON_SCHEMA}.chat_participants
       WHERE conversation_id = $1 AND user_id = $2 LIMIT 1`,
      [conversationId, actor.userId]
    );
    return { conversation, participant: partRes.rows[0] ?? null };
  });
}

function isAllowedInContext(actor: ChatActorIdentity, ctx: ConversationContext): boolean {
  return actor.userId === WEBMASTER_CHAT_ID || ctx.participant !== null;
}

async function unreadForParticipant(client: DbClient, conversationId: string, userId: string, lastReadAt: Date | string | null): Promise<number> {
  const res = await client.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM ${NEON_SCHEMA}.chat_messages
     WHERE conversation_id = $1 AND sender_user_id <> $2
       AND ($3::timestamptz IS NULL OR created_at > $3::timestamptz)`,
    [conversationId, userId, lastReadAt]
  );
  return Number(res.rows[0]?.count ?? 0);
}

async function notifyChatMessage(
  db: Database,
  actor: ChatActorIdentity,
  conversation: ConversationRow,
  message: MessageRow,
  participants: ParticipantRow[]
): Promise<void> {
  const others = participants.filter((p) => p.user_id !== actor.userId);
  if (others.length === 0) return;
  const subject = conversation.subject || 'Conversation';
  const title = `Chat — ${subject}`;
  const snippet = `${message.sender_name} : ${message.body.slice(0, 160)}`;

  let webmasterPhone: string | null = normalizePhone(process.env.WEBMASTER_SMS_PHONE);
  if (!webmasterPhone) {
    const payload = await loadPayload(db).catch(() => null);
    webmasterPhone = normalizePhone(payload?.platformSettings?.supportPhone);
  }

  for (const participant of others) {
    try {
      if (participant.role === 'webmaster') {
        await createNotificationOnServer(db, actor.name, {
          title,
          message: snippet,
          channel: 'in_app',
          target: 'superadmin',
          establishmentId: conversation.establishment_id ?? undefined,
          senderUserId: actor.userId === WEBMASTER_CHAT_ID ? undefined : actor.userId,
          senderName: actor.name,
        });
        if (actor.userId !== WEBMASTER_CHAT_ID && webmasterPhone) {
          await createNotificationOnServer(db, actor.name, {
            title,
            message: snippet,
            channel: 'sms',
            target: 'superadmin',
            phone: webmasterPhone,
          });
        }
      } else if (SALON_ROLES.has(participant.role)) {
        await createNotificationOnServer(db, actor.name, {
          title,
          message: snippet,
          channel: 'in_app',
          target: 'salon',
          establishmentId: conversation.establishment_id ?? undefined,
          userId: participant.user_id,
          senderUserId: actor.userId === WEBMASTER_CHAT_ID ? undefined : actor.userId,
          senderName: actor.name,
        });
      } else {
        await createNotificationOnServer(db, actor.name, {
          title,
          message: snippet,
          channel: 'in_app',
          target: 'customer',
          userId: participant.user_id,
          senderUserId: actor.userId === WEBMASTER_CHAT_ID ? undefined : actor.userId,
          senderName: actor.name,
        });
      }
    } catch {
      // Notifications best-effort : le message de chat reste la source de vérité.
    }
  }
}

export interface CreateConversationInput {
  kind?: 'support' | 'direct';
  establishmentId?: string;
  subject?: string;
  participantUserIds?: string[];
  initialMessage?: string;
}

export async function createChatConversation(
  db: Database,
  actor: ChatActorIdentity,
  input: CreateConversationInput
): Promise<TenantResourceResult<{ conversation: ChatConversationDto }>> {
  const establishmentId = input.establishmentId?.trim() || null;
  const subject = (input.subject?.trim() ?? '').slice(0, 200);
  const initialMessage = input.initialMessage?.trim() ?? '';
  if (initialMessage.length > 5000) {
    return fail('INVALID_PAYLOAD', 'Message initial trop long (max. 5000 caractères).');
  }

  // Résolution de l'établissement et de son propriétaire.
  let organizationId: string | null = null;
  let ownerUserId: string | null = null;
  let actorIsMember = false;
  if (establishmentId) {
    try {
      const res = await db.query<{ organization_id: string; owner_user_id: string }>(
        `SELECT e.organization_id, o.owner_user_id FROM ${NEON_SCHEMA}.establishments e
         JOIN ${NEON_SCHEMA}.organizations o ON o.id = e.organization_id
         WHERE e.id = $1 LIMIT 1`,
        [establishmentId]
      );
      organizationId = res.rows[0]?.organization_id ?? null;
      ownerUserId = res.rows[0]?.owner_user_id ?? null;
    } catch {
      organizationId = null;
    }
    if (!organizationId) return fail('NOT_FOUND', 'Établissement introuvable.');
    if (actor.userId !== WEBMASTER_CHAT_ID) {
      const membership = await membershipFor(db, actor.userId, establishmentId).catch(() => null);
      actorIsMember = membership !== null;
    }
  }

  const participantSet = new Set<string>([actor.userId]);
  for (const id of input.participantUserIds ?? []) {
    const clean = id?.trim();
    if (clean) participantSet.add(clean);
  }

  let kind: 'support' | 'direct' = input.kind ?? 'direct';
  if (kind === 'support' || participantSet.has(WEBMASTER_CHAT_ID)) kind = 'support';
  if (participantSet.size === 1 && actor.userId !== WEBMASTER_CHAT_ID) kind = 'support';
  if (!establishmentId && actor.userId !== WEBMASTER_CHAT_ID) kind = 'support';
  if (kind === 'support') participantSet.add(WEBMASTER_CHAT_ID);

  // Le propriétaire du salon est inclus quand le Webmaster ou un client ouvre le fil.
  const actorIsCustomerSide = actor.userId !== WEBMASTER_CHAT_ID && establishmentId !== null && !actorIsMember;
  if (establishmentId && ownerUserId && (actor.userId === WEBMASTER_CHAT_ID || actorIsCustomerSide)) {
    participantSet.add(ownerUserId);
  }

  // Validation d'existence des participants (hors sentinelle Webmaster).
  for (const userId of participantSet) {
    if (userId === WEBMASTER_CHAT_ID) continue;
    let exists = false;
    try {
      const res = await db.query<{ id: string }>(
        `SELECT id FROM ${NEON_SCHEMA}.users WHERE id = $1 LIMIT 1`,
        [userId]
      );
      exists = res.rows.length > 0;
    } catch {
      exists = false;
    }
    if (!exists) return fail('INVALID_PAYLOAD', `Utilisateur destinataire introuvable : ${userId}`);
  }

  const conversationId = newId('chat');
  const nowIso = new Date().toISOString();
  const roles = new Map<string, string>();
  for (const userId of participantSet) {
    roles.set(userId, await roleForUser(db, userId, establishmentId));
  }

  const created = await withChatTx(db, establishmentId, async (client) => {
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.chat_conversations
         (id, kind, subject, establishment_id, organization_id, status, created_by, last_message_at, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,'OPEN',$6,$7,NOW(),NOW())`,
      [
        conversationId,
        kind,
        subject,
        establishmentId,
        organizationId,
        actor.userId,
        initialMessage ? nowIso : null,
      ]
    );
    for (const [userId, role] of roles) {
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.chat_participants (conversation_id, user_id, role, last_read_at, joined_at)
         VALUES ($1,$2,$3,NULL,NOW())
         ON CONFLICT (conversation_id, user_id) DO NOTHING`,
        [conversationId, userId, role]
      );
    }
    let messageId: string | null = null;
    if (initialMessage) {
      messageId = newId('msg');
      const senderRole = roles.get(actor.userId) ?? 'customer';
      await client.query(
        `INSERT INTO ${NEON_SCHEMA}.chat_messages (id, conversation_id, sender_user_id, sender_name, sender_role, body, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,NOW())`,
        [messageId, conversationId, actor.userId, actor.name, senderRole, initialMessage]
      );
    }
    return messageId;
  });

  const ctx = await loadConversationContext(db, actor, conversationId);
  if (!ctx) return fail('STATE_NOT_BASELINED', 'Conversation créée mais illisible.');

  if (initialMessage && created) {
    const messageRes = await db.query<MessageRow>(
      `SELECT id, conversation_id, sender_user_id, sender_name, sender_role, body, created_at
       FROM ${NEON_SCHEMA}.chat_messages WHERE id = $1 LIMIT 1`,
      [created]
    );
    const messageRow = messageRes.rows[0];
    if (messageRow) {
      const participants = await withBypassTx(db, (client) => listParticipants(client, conversationId));
      await notifyChatMessage(db, actor, ctx.conversation, messageRow, participants);
    }
  }

  const participants = await withBypassTx(db, (client) => listParticipants(client, conversationId));
  const dto: ChatConversationDto = {
    id: conversationId,
    kind,
    subject,
    establishmentId,
    organizationId,
    status: 'OPEN',
    participants: await participantsToDtos(db, participants),
    lastMessage: initialMessage
      ? { body: initialMessage, senderName: actor.name, createdAt: nowIso }
      : null,
    unreadCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  return { ok: true, conversation: dto };
}

interface ConversationListRow extends ConversationRow {
  last_read_at: Date | string | null;
  unread_count: string;
  last_body: string | null;
  last_sender_name: string | null;
  last_at: Date | string | null;
}

const CONVERSATION_LIST_SELECT = (actorUserIdParam: string) => `
  SELECT c.id, c.kind, c.subject, c.establishment_id, c.organization_id, c.status, c.created_by,
         c.last_message_at, c.created_at, c.updated_at,
         p.last_read_at,
         (SELECT COUNT(*) FROM ${NEON_SCHEMA}.chat_messages m
          WHERE m.conversation_id = c.id AND m.sender_user_id <> ${actorUserIdParam}
            AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at))::text AS unread_count,
         lm.body AS last_body, lm.sender_name AS last_sender_name, lm.created_at AS last_at
  FROM ${NEON_SCHEMA}.chat_conversations c
  JOIN ${NEON_SCHEMA}.chat_participants p ON p.conversation_id = c.id AND p.user_id = ${actorUserIdParam}
  LEFT JOIN LATERAL (
    SELECT body, sender_name, created_at FROM ${NEON_SCHEMA}.chat_messages m
    WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1
  ) lm ON TRUE`;

async function listRowToDto(db: Database, row: ConversationListRow): Promise<ChatConversationDto> {
  const participants = await withBypassTx(db, (client) => listParticipants(client, row.id));
  return {
    id: row.id,
    kind: row.kind,
    subject: row.subject,
    establishmentId: row.establishment_id,
    organizationId: row.organization_id,
    status: row.status,
    participants: await participantsToDtos(db, participants),
    lastMessage: row.last_body
      ? { body: row.last_body, senderName: row.last_sender_name ?? '', createdAt: toIso(row.last_at) ?? '' }
      : null,
    unreadCount: Number(row.unread_count ?? 0),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

export async function listMyChatConversations(
  db: Database,
  actor: ChatActorIdentity
): Promise<TenantResourceResult<{ conversations: ChatConversationDto[] }>> {
  const rows = await withBypassTx(db, async (client) => {
    const res = await client.query<ConversationListRow>(
      `${CONVERSATION_LIST_SELECT('$1')}
       ORDER BY COALESCE(c.last_message_at, c.updated_at) DESC LIMIT 100`,
      [actor.userId]
    );
    return res.rows;
  });
  const conversations: ChatConversationDto[] = [];
  for (const row of rows) conversations.push(await listRowToDto(db, row));
  return { ok: true, conversations };
}

export async function listAllChatConversationsForAdmin(
  db: Database,
  filters: { establishmentId?: string; status?: string } = {}
): Promise<TenantResourceResult<{ conversations: ChatConversationDto[] }>> {
  const rows = await withBypassTx(db, async (client) => {
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (filters.establishmentId) {
      params.push(filters.establishmentId);
      conditions.push(`c.establishment_id = $${params.length}`);
    }
    if (filters.status) {
      params.push(filters.status);
      conditions.push(`c.status = $${params.length}`);
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const res = await client.query<ConversationListRow>(
      `SELECT c.id, c.kind, c.subject, c.establishment_id, c.organization_id, c.status, c.created_by,
              c.last_message_at, c.created_at, c.updated_at,
              NULL::timestamptz AS last_read_at,
              (SELECT COUNT(*) FROM ${NEON_SCHEMA}.chat_messages m WHERE m.conversation_id = c.id)::text AS unread_count,
              lm.body AS last_body, lm.sender_name AS last_sender_name, lm.created_at AS last_at
       FROM ${NEON_SCHEMA}.chat_conversations c
       LEFT JOIN LATERAL (
         SELECT body, sender_name, created_at FROM ${NEON_SCHEMA}.chat_messages m
         WHERE m.conversation_id = c.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1
       ) lm ON TRUE
       ${where}
       ORDER BY COALESCE(c.last_message_at, c.updated_at) DESC LIMIT 100`,
      params
    );
    return res.rows;
  });
  const conversations: ChatConversationDto[] = [];
  for (const row of rows) conversations.push(await listRowToDto(db, row));
  return { ok: true, conversations };
}

async function fetchMessagesOnce(
  db: Database,
  establishmentId: string | null,
  conversationId: string,
  after: { ts: string; id: string } | null
): Promise<MessageRow[]> {
  return withChatTx(db, establishmentId, async (client) => {
    if (!after) {
      const res = await client.query<MessageRow>(
        `SELECT id, conversation_id, sender_user_id, sender_name, sender_role, body, created_at
         FROM ${NEON_SCHEMA}.chat_messages WHERE conversation_id = $1
         ORDER BY created_at DESC, id DESC LIMIT 100`,
        [conversationId]
      );
      return res.rows.reverse();
    }
    const res = await client.query<MessageRow>(
      `SELECT id, conversation_id, sender_user_id, sender_name, sender_role, body, created_at
       FROM ${NEON_SCHEMA}.chat_messages
       WHERE conversation_id = $1 AND (created_at, id) > ($2::timestamptz, $3)
       ORDER BY created_at ASC, id ASC LIMIT 100`,
      [conversationId, after.ts, after.id]
    );
    return res.rows;
  });
}

function messageToDto(row: MessageRow, actorUserId: string): ChatMessageDto {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderUserId: row.sender_user_id,
    senderName: row.sender_name,
    senderRole: row.sender_role,
    body: row.body,
    createdAt: toIso(row.created_at) ?? '',
    mine: row.sender_user_id === actorUserId,
  };
}

export interface FetchChatConversationOptions {
  afterTs?: string | null;
  afterId?: string | null;
  waitMs?: number;
}

export async function fetchChatConversation(
  db: Database,
  actor: ChatActorIdentity,
  conversationId: string,
  options: FetchChatConversationOptions = {}
): Promise<TenantResourceResult<{ conversation: ChatConversationDto; messages: ChatMessageDto[]; unreadCount: number }>> {
  const ctx = await loadConversationContext(db, actor, conversationId);
  if (!ctx || !isAllowedInContext(actor, ctx)) return fail('NOT_FOUND', 'Conversation introuvable.');
  const { conversation } = ctx;

  const unreadBefore = await withChatTx(db, conversation.establishment_id, async (client) => {
    const participants = await listParticipants(client, conversationId);
    const me = participants.find((p) => p.user_id === actor.userId);
    return unreadForParticipant(client, conversationId, actor.userId, me?.last_read_at ?? null);
  }).catch(() => 0);

  const waitMs = Math.max(0, Math.min(MAX_WAIT_MS, Math.round(options.waitMs ?? 0) || 0));
  const after = options.afterTs && options.afterId ? { ts: options.afterTs, id: options.afterId } : null;
  const deadline = Date.now() + waitMs;

  let rows: MessageRow[] = [];
  for (;;) {
    rows = await fetchMessagesOnce(db, conversation.establishment_id, conversationId, after).catch(() => [] as MessageRow[]);
    if (rows.length > 0 || Date.now() >= deadline) break;
    await sleep(800);
  }

  // Ouverture du fil = lecture effectuée.
  if (waitMs === 0 || rows.length > 0) {
    await markChatReadInternal(db, conversation.establishment_id, conversationId, actor.userId).catch(() => undefined);
  }

  const participants = await withBypassTx(db, (client) => listParticipants(client, conversationId));
  const dto: ChatConversationDto = {
    id: conversation.id,
    kind: conversation.kind,
    subject: conversation.subject,
    establishmentId: conversation.establishment_id,
    organizationId: conversation.organization_id,
    status: conversation.status,
    participants: await participantsToDtos(db, participants),
    lastMessage: null,
    unreadCount: unreadBefore,
    createdAt: toIso(conversation.created_at),
    updatedAt: toIso(conversation.updated_at),
  };
  return { ok: true, conversation: dto, messages: rows.map((r) => messageToDto(r, actor.userId)), unreadCount: unreadBefore };
}

async function markChatReadInternal(
  db: Database,
  establishmentId: string | null,
  conversationId: string,
  userId: string
): Promise<void> {
  await withChatTx(db, establishmentId, async (client) => {
    await client.query(
      `UPDATE ${NEON_SCHEMA}.chat_participants SET last_read_at = NOW()
       WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, userId]
    );
  });
}

export async function markChatConversationRead(
  db: Database,
  actor: ChatActorIdentity,
  conversationId: string
): Promise<TenantResourceResult<{ conversationId: string; lastReadAt: string }>> {
  const ctx = await loadConversationContext(db, actor, conversationId);
  if (!ctx || !isAllowedInContext(actor, ctx)) return fail('NOT_FOUND', 'Conversation introuvable.');
  if (actor.userId === WEBMASTER_CHAT_ID && !ctx.participant) {
    return { ok: true, conversationId, lastReadAt: new Date().toISOString() };
  }
  await markChatReadInternal(db, ctx.conversation.establishment_id, conversationId, actor.userId);
  return { ok: true, conversationId, lastReadAt: new Date().toISOString() };
}

export async function postChatMessage(
  db: Database,
  actor: ChatActorIdentity,
  conversationId: string,
  body: string
): Promise<TenantResourceResult<{ message: ChatMessageDto }>> {
  const cleanBody = body?.trim() ?? '';
  if (cleanBody.length < 1) return fail('INVALID_PAYLOAD', 'Message vide.');
  if (cleanBody.length > 5000) return fail('INVALID_PAYLOAD', 'Message trop long (max. 5000 caractères).');

  const ctx = await loadConversationContext(db, actor, conversationId);
  if (!ctx || !isAllowedInContext(actor, ctx)) return fail('NOT_FOUND', 'Conversation introuvable.');
  if (ctx.conversation.status === 'CLOSED') {
    return fail('INVALID_TRANSITION', 'Cette conversation est fermée. Rouvrez-la pour continuer.');
  }

  const senderRole =
    actor.userId === WEBMASTER_CHAT_ID ? 'webmaster' : ctx.participant?.role ?? 'customer';
  const messageId = newId('msg');
  const nowIso = new Date().toISOString();

  await withChatTx(db, ctx.conversation.establishment_id, async (client) => {
    await client.query(
      `INSERT INTO ${NEON_SCHEMA}.chat_messages (id, conversation_id, sender_user_id, sender_name, sender_role, body, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,NOW())`,
      [messageId, conversationId, actor.userId, actor.name, senderRole, cleanBody]
    );
    await client.query(
      `UPDATE ${NEON_SCHEMA}.chat_conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [conversationId]
    );
    // L'auteur a lu jusqu'à son propre message.
    await client.query(
      `UPDATE ${NEON_SCHEMA}.chat_participants SET last_read_at = NOW()
       WHERE conversation_id = $1 AND user_id = $2`,
      [conversationId, actor.userId]
    );
  });

  const messageRow: MessageRow = {
    id: messageId,
    conversation_id: conversationId,
    sender_user_id: actor.userId,
    sender_name: actor.name,
    sender_role: senderRole,
    body: cleanBody,
    created_at: nowIso,
  };
  const participants = await withBypassTx(db, (client) => listParticipants(client, conversationId));
  await notifyChatMessage(db, actor, ctx.conversation, messageRow, participants);

  return { ok: true, message: messageToDto(messageRow, actor.userId) };
}

export async function setChatConversationStatus(
  db: Database,
  actor: ChatActorIdentity,
  conversationId: string,
  status: 'OPEN' | 'CLOSED'
): Promise<TenantResourceResult<{ conversationId: string; status: string }>> {
  const ctx = await loadConversationContext(db, actor, conversationId);
  if (!ctx || !isAllowedInContext(actor, ctx)) return fail('NOT_FOUND', 'Conversation introuvable.');
  await withChatTx(db, ctx.conversation.establishment_id, async (client) => {
    await client.query(
      `UPDATE ${NEON_SCHEMA}.chat_conversations SET status = $2, updated_at = NOW() WHERE id = $1`,
      [conversationId, status]
    );
  });
  return { ok: true, conversationId, status };
}

export async function unreadChatTotal(
  db: Database,
  actor: ChatActorIdentity
): Promise<TenantResourceResult<{ total: number }>> {
  const total = await withBypassTx(db, async (client) => {
    const res = await client.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM ${NEON_SCHEMA}.chat_messages m
       JOIN ${NEON_SCHEMA}.chat_participants p
         ON p.conversation_id = m.conversation_id AND p.user_id = $1
       JOIN ${NEON_SCHEMA}.chat_conversations c ON c.id = m.conversation_id
       WHERE m.sender_user_id <> $1 AND c.status = 'OPEN'
         AND (p.last_read_at IS NULL OR m.created_at > p.last_read_at)`,
      [actor.userId]
    );
    return Number(res.rows[0]?.count ?? 0);
  });
  return { ok: true, total };
}
