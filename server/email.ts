/**
 * Envoi réel d'e-mails transactionnels (invitations Gérants) — abstraction
 * prestataire, sur le même patron que `server/sms.ts`. Aucune dépendance
 * ajoutée : les prestataires sont appelés en HTTPS avec le `fetch` natif
 * de Node ≥ 18 (compatible serverless Vercel).
 *
 * Sélection par `EMAIL_PROVIDER` :
 * - `resend` : API Resend (https://api.resend.com/emails), requises :
 *   RESEND_API_KEY + EMAIL_FROM (expéditeur vérifié chez Resend).
 * - `brevo` : API Brevo (https://api.brevo.com/v3/smtp/email), requises :
 *   BREVO_API_KEY + EMAIL_FROM (expéditeur vérifié chez Brevo).
 * - `generic` : passerelle HTTP JSON quelconque. Requises :
 *   EMAIL_WEBHOOK_URL (+ EMAIL_API_KEY envoyée en Bearer, optionnelle).
 *   Corps : { to, from, subject, html, text, idempotencyKey }.
 * - `none` (défaut) : aucun envoi. `sendEmail` retourne alors un échec
 *   explicite (`provider: 'none'`) — jamais de simulation : l'appelant
 *   affiche le lien d'invitation au Propriétaire pour transmission manuelle.
 *
 * Si `EMAIL_PROVIDER` est absent, détection automatique : RESEND_API_KEY →
 * `resend`, sinon BREVO_API_KEY → `brevo`, sinon EMAIL_WEBHOOK_URL →
 * `generic`, sinon `none`.
 *
 * Le service est pur (aucun accès DB) : la persistance des tentatives et
 * des statuts reste dans `manager_invitations`, orchestrée par
 * `managerInvitations.ts`.
 */

export type EmailProviderId = 'none' | 'resend' | 'brevo' | 'generic';

export interface EmailConfig {
  provider: EmailProviderId;
  from: string;
  resendApiKey: string;
  brevoApiKey: string;
  webhookUrl: string;
  webhookApiKey: string;
  timeoutMs: number;
}

export function getEmailConfig(): EmailConfig {
  const raw = (process.env.EMAIL_PROVIDER ?? '').trim().toLowerCase();
  const resendApiKey = (process.env.RESEND_API_KEY ?? '').trim();
  const brevoApiKey = (process.env.BREVO_API_KEY ?? '').trim();
  const webhookUrl = (process.env.EMAIL_WEBHOOK_URL ?? '').trim();
  let provider: EmailProviderId;
  if (raw === 'resend' || raw === 'brevo' || raw === 'generic' || raw === 'none') {
    provider = raw;
  } else if (resendApiKey) {
    provider = 'resend';
  } else if (brevoApiKey) {
    provider = 'brevo';
  } else if (webhookUrl) {
    provider = 'generic';
  } else {
    provider = 'none';
  }
  return {
    provider,
    from: (process.env.EMAIL_FROM ?? '').trim(),
    resendApiKey,
    brevoApiKey,
    webhookUrl,
    webhookApiKey: (process.env.EMAIL_API_KEY ?? '').trim(),
    timeoutMs: Number(process.env.EMAIL_TIMEOUT_MS ?? 8000) || 8000,
  };
}

/** Décompose `Nom <adresse@domaine>` (ou une adresse seule) pour les API qui séparent les deux. */
export function parseFromAddress(raw: string): { name: string; email: string } {
  const trimmed = raw.trim();
  const match = /^(.*?)<([^>]+)>$/.exec(trimmed);
  if (match) return { name: match[1].trim(), email: match[2].trim() };
  return { name: '', email: trimmed };
}

export interface EmailSendInput {
  to: string;
  subject: string;
  html?: string;
  text?: string;
  /** Expéditeur ponctuel ; défaut : `EMAIL_FROM`. */
  from?: string;
  idempotencyKey?: string;
}

export interface EmailSendResult {
  ok: boolean;
  provider: EmailProviderId;
  providerMessageId: string | null;
  /** Toujours `false` : cet module n'envoie jamais de faux e-mails. */
  simulated: false;
  error: string | null;
}

export interface SendEmailDeps {
  config?: EmailConfig;
  fetchFn?: typeof fetch;
}

function failure(provider: EmailProviderId, error: string): EmailSendResult {
  return { ok: false, provider, providerMessageId: null, simulated: false, error };
}

async function postJson(
  fetchFn: typeof fetch,
  url: string,
  headers: Record<string, string>,
  payload: unknown,
  timeoutMs: number
): Promise<{ status: number; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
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

async function sendViaResend(
  config: EmailConfig,
  input: EmailSendInput,
  fetchFn: typeof fetch
): Promise<EmailSendResult> {
  if (!config.resendApiKey) return failure('resend', 'RESEND_API_KEY manquante pour Resend.');
  const from = (input.from ?? config.from).trim();
  if (!from) return failure('resend', 'EMAIL_FROM manquant (expéditeur vérifié chez Resend).');
  const { status, text } = await postJson(
    fetchFn,
    'https://api.resend.com/emails',
    { Authorization: `Bearer ${config.resendApiKey}` },
    {
      from,
      to: [input.to],
      subject: input.subject,
      ...(input.text ? { text: input.text } : {}),
      ...(input.html ? { html: input.html } : {}),
    },
    config.timeoutMs
  );
  const json = parseJsonSafe(text);
  if (status >= 200 && status < 300 && typeof json?.id === 'string') {
    return { ok: true, provider: 'resend', providerMessageId: json.id, simulated: false, error: null };
  }
  return failure('resend', `HTTP ${status} — ${text.slice(0, 300)}`);
}

async function sendViaBrevo(
  config: EmailConfig,
  input: EmailSendInput,
  fetchFn: typeof fetch
): Promise<EmailSendResult> {
  if (!config.brevoApiKey) return failure('brevo', 'BREVO_API_KEY manquante pour Brevo.');
  const fromRaw = (input.from ?? config.from).trim();
  if (!fromRaw) return failure('brevo', 'EMAIL_FROM manquant (expéditeur vérifié chez Brevo).');
  const from = parseFromAddress(fromRaw);
  const { status, text } = await postJson(
    fetchFn,
    'https://api.brevo.com/v3/smtp/email',
    { 'api-key': config.brevoApiKey },
    {
      sender: { ...(from.name ? { name: from.name } : {}), email: from.email },
      to: [{ email: input.to }],
      subject: input.subject,
      ...(input.text ? { textContent: input.text } : {}),
      ...(input.html ? { htmlContent: input.html } : {}),
    },
    config.timeoutMs
  );
  const json = parseJsonSafe(text);
  if (status >= 200 && status < 300 && typeof json?.messageId === 'string') {
    return { ok: true, provider: 'brevo', providerMessageId: json.messageId, simulated: false, error: null };
  }
  return failure('brevo', `HTTP ${status} — ${text.slice(0, 300)}`);
}

async function sendViaGeneric(
  config: EmailConfig,
  input: EmailSendInput,
  fetchFn: typeof fetch
): Promise<EmailSendResult> {
  if (!config.webhookUrl) return failure('generic', 'EMAIL_WEBHOOK_URL manquante pour le prestataire générique.');
  const headers: Record<string, string> = {};
  if (config.webhookApiKey) headers.Authorization = `Bearer ${config.webhookApiKey}`;
  const from = (input.from ?? config.from).trim();
  const { status, text } = await postJson(
    fetchFn,
    config.webhookUrl,
    headers,
    {
      to: input.to,
      ...(from ? { from } : {}),
      subject: input.subject,
      html: input.html ?? null,
      text: input.text ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
    },
    config.timeoutMs
  );
  const json = parseJsonSafe(text);
  if (status >= 200 && status < 300) {
    const id = json && (typeof json.id === 'string' || typeof json.messageId === 'string')
      ? String(json.id ?? json.messageId)
      : `gw_${Date.now().toString(36)}`;
    return { ok: true, provider: 'generic', providerMessageId: id, simulated: false, error: null };
  }
  return failure('generic', `HTTP ${status} — ${text.slice(0, 300)}`);
}

/**
 * Envoie un e-mail via le prestataire configuré. Ne lève jamais : tout
 * échec (configuration, réseau, HTTP) est retourné dans `error` pour
 * persistance par l'appelant. Sans prestataire (`none`), retourne un
 * échec explicite — l'e-mail n'est jamais simulé.
 */
export async function sendEmail(input: EmailSendInput, deps: SendEmailDeps = {}): Promise<EmailSendResult> {
  const config = deps.config ?? getEmailConfig();
  const fetchFn = deps.fetchFn ?? fetch;
  const to = input.to?.trim() ?? '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    return failure(config.provider, `Adresse e-mail destinataire invalide : ${input.to}`);
  }
  const subject = input.subject?.trim() ?? '';
  if (!subject) return failure(config.provider, 'Objet e-mail vide.');
  if (!input.text && !input.html) return failure(config.provider, 'Contenu e-mail vide (html ou text requis).');
  if (config.provider === 'none') {
    return failure(
      'none',
      'Aucun prestataire e-mail configuré sur le serveur (EMAIL_PROVIDER / RESEND_API_KEY / BREVO_API_KEY / EMAIL_WEBHOOK_URL).'
    );
  }
  const normalized: EmailSendInput = { ...input, to, subject };
  try {
    switch (config.provider) {
      case 'resend':
        return await sendViaResend(config, normalized, fetchFn);
      case 'brevo':
        return await sendViaBrevo(config, normalized, fetchFn);
      case 'generic':
        return await sendViaGeneric(config, normalized, fetchFn);
      default:
        return failure('none', 'Aucun prestataire e-mail configuré sur le serveur.');
    }
  } catch (err) {
    return failure(
      config.provider,
      err instanceof Error ? err.message : 'Erreur réseau inconnue lors de l’envoi e-mail.'
    );
  }
}

// ---------------------------------------------------------------------------
// Gabarit d'invitation Gérante
// ---------------------------------------------------------------------------

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface ManagerInvitationEmailContent {
  subject: string;
  html: string;
  text: string;
}

/**
 * E-mail d'invitation à rejoindre un établissement comme Gérant. Le lien
 * contient le jeton à usage unique (48 h) : il est adressé uniquement à
 * la personne invitée, à l'initiative du Propriétaire de l'organisation.
 */
export function buildManagerInvitationEmail(input: {
  organizationName: string;
  establishmentName: string;
  invitedByName: string;
  acceptUrl: string;
  expiresAtLabel: string;
}): ManagerInvitationEmailContent {
  const org = input.organizationName.trim() || 'votre organisation';
  const est = input.establishmentName.trim() || 'l’établissement';
  const inviter = input.invitedByName.trim();
  const subject = `Invitation à rejoindre ${est} comme Gérant`;
  const intro = inviter
    ? `${inviter} vous invite à gérer l’établissement ${est} (${org}) sur Hairycut.`
    : `Vous êtes invité(e) à gérer l’établissement ${est} (${org}) sur Hairycut.`;
  const text = [
    `Bonjour,`,
    ``,
    intro,
    ``,
    `Acceptez l’invitation (compte gratuit, définissez votre mot de passe) :`,
    input.acceptUrl,
    ``,
    `Ce lien est à usage unique et expire le ${input.expiresAtLabel}.`,
    `Si vous n’êtes pas à l’origine de cette invitation, ignorez ce message : quelqu’un a peut-être saisi votre adresse par erreur.`,
    ``,
    `— L’équipe Hairycut`,
  ].join('\n');
  const html = [
    `<p>Bonjour,</p>`,
    `<p>${escapeHtml(intro)}</p>`,
    `<p>Acceptez l’invitation (compte gratuit, définissez votre mot de passe) :</p>`,
    `<p><a href="${escapeHtml(input.acceptUrl)}" style="display:inline-block;padding:10px 18px;background:#111827;color:#ffffff;text-decoration:none;border-radius:8px">Accepter l’invitation</a></p>`,
    `<p>Ce lien est à usage unique et expire le <strong>${escapeHtml(input.expiresAtLabel)}</strong>.</p>`,
    `<p style="color:#6b7280;font-size:13px">Si vous n’êtes pas à l’origine de cette invitation, ignorez ce message : quelqu’un a peut-être saisi votre adresse par erreur.</p>`,
    `<p>— L’équipe Hairycut</p>`,
  ].join('\n');
  return { subject, html, text };
}
