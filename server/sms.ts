/**
 * Envoi réel de SMS (RoaDV2 §19) — abstraction prestataire.
 *
 * Sélection par `SMS_PROVIDER` :
 * - `console` (défaut) : journalise le message côté serveur et retourne un
 *   identifiant simulé. Aucun coût, idéal en développement/test.
 * - `africastalking` : API Africa's Talking (https://api.africastalking.com),
 *   requise : SMS_USERNAME + SMS_API_KEY (+ SMS_SENDER_ID optionnel).
 * - `twilio` : API Twilio, requises : TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN
 *   + SMS_FROM (numéro expéditeur).
 * - `generic` : passerelle HTTP JSON quelconque. Requises : SMS_WEBHOOK_URL
 *   (+ SMS_API_KEY envoyée en Bearer). Corps : { to, message, from }.
 *
 * Le service est pur (aucun accès DB) : la persistance des tentatives et
 * des statuts reste dans `notification_logs`, orchestrée par cmsBlog.
 */

export interface SmsSendInput {
  to: string;
  message: string;
  from?: string;
  idempotencyKey?: string;
}

export interface SmsSendResult {
  ok: boolean;
  provider: string;
  providerMessageId: string | null;
  simulated: boolean;
  error: string | null;
}

export type SmsProviderId = 'console' | 'africastalking' | 'twilio' | 'generic';

export interface SmsConfig {
  provider: SmsProviderId;
  apiKey: string;
  apiSecret: string;
  username: string;
  senderId: string;
  from: string;
  twilioAccountSid: string;
  twilioAuthToken: string;
  webhookUrl: string;
  timeoutMs: number;
}

export function getSmsConfig(): SmsConfig {
  const raw = (process.env.SMS_PROVIDER ?? 'console').trim().toLowerCase();
  const provider: SmsProviderId =
    raw === 'africastalking' || raw === 'twilio' || raw === 'generic' ? raw : 'console';
  return {
    provider,
    apiKey: (process.env.SMS_API_KEY ?? '').trim(),
    apiSecret: (process.env.SMS_API_SECRET ?? '').trim(),
    username: (process.env.SMS_USERNAME ?? '').trim(),
    senderId: (process.env.SMS_SENDER_ID ?? '').trim(),
    from: (process.env.SMS_FROM ?? '').trim(),
    twilioAccountSid: (process.env.TWILIO_ACCOUNT_SID ?? '').trim(),
    twilioAuthToken: (process.env.TWILIO_AUTH_TOKEN ?? '').trim(),
    webhookUrl: (process.env.SMS_WEBHOOK_URL ?? '').trim(),
    timeoutMs: Number(process.env.SMS_TIMEOUT_MS ?? 8000) || 8000,
  };
}

/**
 * Normalise un numéro vers le format international `+225XXXXXXXXXX`.
 * Accepte les formats ivoiriens courants (07…, +225…, 00225…, espaces/points).
 * Retourne null si le numéro est inexploitable (< 8 chiffres significatifs).
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 8) return null;
  if (hasPlus) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (digits.startsWith('225') && digits.length >= 11) return `+${digits}`;
  // Numéro national ivoirien : 8 ou 10 chiffres (préfixe 0 conservé en format 10).
  if (digits.length === 10) return `+225${digits}`;
  if (digits.length === 8) return `+225${digits}`;
  if (digits.length > 10) return `+${digits}`;
  return null;
}

/** Les 10 derniers chiffres significatifs (comparaison tolérante de format). */
export function phoneKey(raw: string | null | undefined): string {
  const normalized = normalizePhone(raw);
  if (!normalized) return '';
  return normalized.replace(/\D/g, '').slice(-10);
}

function failure(provider: string, simulated: boolean, error: string): SmsSendResult {
  return { ok: false, provider, providerMessageId: null, simulated, error };
}

async function postForm(
  url: string,
  headers: Record<string, string>,
  body: URLSearchParams,
  timeoutMs: number
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'POST', headers, body, signal: controller.signal });
    return { status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  timeoutMs: number
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { status: res.status, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonSafe(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function sendViaConsole(config: SmsConfig, input: SmsSendInput): Promise<SmsSendResult> {
  void config;
  const providerMessageId = `sim_${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  console.log(
    `[sms:console] → ${input.to}${input.from ? ` (de ${input.from})` : ''} [${providerMessageId}] ${input.message}`
  );
  return { ok: true, provider: 'console', providerMessageId, simulated: true, error: null };
}

async function sendViaAfricasTalking(config: SmsConfig, input: SmsSendInput): Promise<SmsSendResult> {
  if (!config.apiKey) return failure('africastalking', false, 'SMS_API_KEY manquante pour Africa’s Talking.');
  const body = new URLSearchParams({
    username: config.username || 'sandbox',
    to: input.to,
    message: input.message,
  });
  const from = input.from ?? config.senderId;
  if (from) body.set('from', from);
  const { status, text } = await postForm(
    'https://api.africastalking.com/version1/messaging',
    { apiKey: config.apiKey, Accept: 'application/json' },
    body,
    config.timeoutMs
  );
  const json = parseJsonSafe(text);
  const summary = json?.SMSMessageData as { Recipients?: Array<{ status?: string; messageId?: string }> } | undefined;
  const recipient = summary?.Recipients?.[0];
  if (status >= 200 && status < 300 && recipient?.messageId) {
    return { ok: true, provider: 'africastalking', providerMessageId: recipient.messageId, simulated: false, error: null };
  }
  return failure('africastalking', false, `HTTP ${status} — ${text.slice(0, 200)}`);
}

async function sendViaTwilio(config: SmsConfig, input: SmsSendInput): Promise<SmsSendResult> {
  const from = input.from ?? config.from;
  if (!config.twilioAccountSid || !config.twilioAuthToken) {
    return failure('twilio', false, 'TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN manquants.');
  }
  if (!from) return failure('twilio', false, 'Numéro expéditeur SMS_FROM manquant pour Twilio.');
  const body = new URLSearchParams({ To: input.to, From: from, Body: input.message });
  const basic = Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64');
  const { status, text } = await postForm(
    `https://api.twilio.com/2010-04-01/Accounts/${config.twilioAccountSid}/Messages.json`,
    { Authorization: `Basic ${basic}`, Accept: 'application/json' },
    body,
    config.timeoutMs
  );
  const json = parseJsonSafe(text);
  if (status >= 200 && status < 300 && typeof json?.sid === 'string') {
    return { ok: true, provider: 'twilio', providerMessageId: json.sid, simulated: false, error: null };
  }
  return failure('twilio', false, `HTTP ${status} — ${text.slice(0, 200)}`);
}

async function sendViaGeneric(config: SmsConfig, input: SmsSendInput): Promise<SmsSendResult> {
  if (!config.webhookUrl) return failure('generic', false, 'SMS_WEBHOOK_URL manquante pour le prestataire générique.');
  const headers: Record<string, string> = {};
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`;
  const from = input.from ?? config.senderId ?? config.from;
  const { status, text } = await postJson(
    config.webhookUrl,
    headers,
    { to: input.to, message: input.message, ...(from ? { from } : {}), idempotencyKey: input.idempotencyKey ?? null },
    config.timeoutMs
  );
  const json = parseJsonSafe(text);
  if (status >= 200 && status < 300) {
    const id = json && (typeof json.id === 'string' || typeof json.messageId === 'string')
      ? String(json.id ?? json.messageId)
      : `gw_${Date.now().toString(36)}`;
    return { ok: true, provider: 'generic', providerMessageId: id, simulated: false, error: null };
  }
  return failure('generic', false, `HTTP ${status} — ${text.slice(0, 200)}`);
}

/**
 * Envoie un SMS via le prestataire configuré. Ne lève jamais : tout échec
 * réseau ou HTTP est retourné dans `error` pour journalisation par l'appelant.
 */
export async function sendSms(input: SmsSendInput): Promise<SmsSendResult> {
  const config = getSmsConfig();
  const to = normalizePhone(input.to);
  if (!to) return failure(config.provider, config.provider === 'console', `Numéro destinataire invalide : ${input.to}`);
  const message = input.message?.trim() ?? '';
  if (!message) return failure(config.provider, config.provider === 'console', 'Message SMS vide.');
  const normalizedInput: SmsSendInput = { ...input, to, message };
  try {
    switch (config.provider) {
      case 'africastalking':
        return await sendViaAfricasTalking(config, normalizedInput);
      case 'twilio':
        return await sendViaTwilio(config, normalizedInput);
      case 'generic':
        return await sendViaGeneric(config, normalizedInput);
      default:
        return await sendViaConsole(config, normalizedInput);
    }
  } catch (err) {
    return failure(
      config.provider,
      config.provider === 'console',
      err instanceof Error ? err.message : 'Erreur réseau inconnue lors de l’envoi SMS.'
    );
  }
}

export interface ParsedInboundSms {
  from: string;
  to: string;
  body: string;
  providerMessageId: string;
  provider: string;
}

/**
 * Normalise les webhooks entrants des prestataires principaux :
 * - Twilio : From / To / Body / MessageSid (formulaire) ;
 * - Africa's Talking : from / to / text / id (formulaire) ;
 * - Générique : { from, to, message|body, id } (JSON).
 */
export function parseInboundSms(
  body: Record<string, unknown>,
  headers?: Record<string, string | string[] | undefined>
): ParsedInboundSms {
  const pick = (...keys: string[]): string => {
    for (const key of keys) {
      const value = body[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number') return String(value);
    }
    return '';
  };
  const ua = headers?.['user-agent'];
  const userAgent = Array.isArray(ua) ? ua.join(' ') : ua ?? '';
  const from = pick('From', 'from', 'sender', 'msisdn');
  const to = pick('To', 'to', 'destination');
  const text = pick('Body', 'body', 'message', 'text');
  const providerMessageId = pick('MessageSid', 'SmsMessageSid', 'id', 'linkId', 'messageId');
  const provider =
    body.MessageSid || text.includes('Twilio') || /twilio/i.test(userAgent)
      ? 'twilio'
      : body.linkId || body.id
        ? 'africastalking'
        : 'generic';
  return { from, to, body: text, providerMessageId, provider };
}

export interface ParsedSmsDelivery {
  providerMessageId: string;
  status: 'delivered' | 'sent' | 'failed' | 'unknown';
  provider: string;
}

/** Normalise les accusés de livraison (Twilio MessageStatus, AT générique). */
export function parseSmsDelivery(body: Record<string, unknown>): ParsedSmsDelivery {
  const pick = (...keys: string[]): string => {
    for (const key of keys) {
      const value = body[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
  };
  const providerMessageId = pick('MessageSid', 'SmsMessageSid', 'id', 'linkId', 'messageId');
  const rawStatus = pick('MessageStatus', 'status', 'deliveryStatus').toLowerCase();
  const status: ParsedSmsDelivery['status'] =
    rawStatus === 'delivered' || rawStatus === 'received'
      ? 'delivered'
      : rawStatus === 'sent' || rawStatus === 'queued' || rawStatus === 'sending'
        ? 'sent'
        : rawStatus === 'failed' || rawStatus === 'undelivered' || rawStatus === 'rejected'
          ? 'failed'
          : 'unknown';
  return { providerMessageId, status, provider: body.MessageSid ? 'twilio' : body.linkId ? 'africastalking' : 'generic' };
}
