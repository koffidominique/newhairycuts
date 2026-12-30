import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildManagerInvitationEmail, getEmailConfig, sendEmail } from '../server/email';

const ENV_KEYS = [
  'EMAIL_PROVIDER',
  'EMAIL_FROM',
  'RESEND_API_KEY',
  'BREVO_API_KEY',
  'EMAIL_WEBHOOK_URL',
  'EMAIL_API_KEY',
  'EMAIL_TIMEOUT_MS',
] as const;

let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = {};
  for (const key of ENV_KEYS) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

interface FetchCall {
  url: string;
  init?: RequestInit;
}

function fakeFetch(handler: (url: string, init?: RequestInit) => { status: number; body: unknown }) {
  const calls: FetchCall[] = [];
  const fetchFn = (async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init });
    const { status, body } = handler(u, init);
    return {
      status,
      text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    } as unknown as Response;
  }) as typeof fetch;
  return { calls, fetchFn };
}

function bodyJson(call: FetchCall): Record<string, unknown> {
  return JSON.parse(String(call.init?.body ?? '{}')) as Record<string, unknown>;
}

function headersOf(call: FetchCall): Record<string, string> {
  return (call.init?.headers ?? {}) as Record<string, string>;
}

const input = {
  to: 'gerante@salon.ci',
  subject: 'Invitation',
  text: 'Bonjour',
  html: '<p>Bonjour</p>',
};

describe('Prestataire e-mail (server/email.ts)', () => {
  it('défaut sans configuration : provider none, aucun appel réseau, jamais simulé', async () => {
    expect(getEmailConfig().provider).toBe('none');
    const { calls, fetchFn } = fakeFetch(() => ({ status: 200, body: { id: 'x' } }));
    const res = await sendEmail(input, { fetchFn });
    expect(res).toMatchObject({ ok: false, provider: 'none', simulated: false });
    expect(res.error).toContain('Aucun prestataire');
    expect(calls).toHaveLength(0);
  });

  it('Resend : payload et authentification conformes, id retourné', async () => {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_key';
    process.env.EMAIL_FROM = 'Hairycut <no-reply@hairycut.app>';
    const { calls, fetchFn } = fakeFetch(() => ({ status: 200, body: { id: 're_123' } }));
    const res = await sendEmail(input, { fetchFn });
    expect(res).toMatchObject({ ok: true, provider: 'resend', providerMessageId: 're_123', simulated: false });
    expect(calls[0].url).toBe('https://api.resend.com/emails');
    expect(headersOf(calls[0]).Authorization).toBe('Bearer re_key');
    const body = bodyJson(calls[0]);
    expect(body.from).toBe('Hairycut <no-reply@hairycut.app>');
    expect(body.to).toEqual(['gerante@salon.ci']);
    expect(body.subject).toBe('Invitation');
    expect(body.text).toBe('Bonjour');
  });

  it('Resend HTTP 422 : échec explicite avec le statut', async () => {
    process.env.RESEND_API_KEY = 're_key'; // détection automatique
    process.env.EMAIL_FROM = 'no-reply@hairycut.app';
    const { fetchFn } = fakeFetch(() => ({ status: 422, body: { message: 'invalid' } }));
    const res = await sendEmail(input, { fetchFn });
    expect(res.ok).toBe(false);
    expect(res.provider).toBe('resend');
    expect(res.error).toContain('422');
  });

  it('Resend sans EMAIL_FROM : échec avant tout appel réseau', async () => {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_key';
    const { calls, fetchFn } = fakeFetch(() => ({ status: 200, body: { id: 'x' } }));
    const res = await sendEmail(input, { fetchFn });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('EMAIL_FROM');
    expect(calls).toHaveLength(0);
  });

  it('Brevo : expéditeur décomposé nom/adresse, messageId retourné', async () => {
    process.env.EMAIL_PROVIDER = 'brevo';
    process.env.BREVO_API_KEY = 'xkeys';
    process.env.EMAIL_FROM = 'Hairycut <no-reply@hairycut.app>';
    const { calls, fetchFn } = fakeFetch(() => ({ status: 201, body: { messageId: '<abc@smtp-brevo.com>' } }));
    const res = await sendEmail(input, { fetchFn });
    expect(res).toMatchObject({ ok: true, provider: 'brevo', providerMessageId: '<abc@smtp-brevo.com>' });
    expect(calls[0].url).toContain('brevo.com');
    expect(headersOf(calls[0])['api-key']).toBe('xkeys');
    const body = bodyJson(calls[0]);
    expect(body.sender).toEqual({ name: 'Hairycut', email: 'no-reply@hairycut.app' });
    expect(body.to).toEqual([{ email: 'gerante@salon.ci' }]);
    expect(body.textContent).toBe('Bonjour');
    expect(body.htmlContent).toBe('<p>Bonjour</p>');
  });

  it('générique : webhook JSON avec clé d’idempotence', async () => {
    process.env.EMAIL_PROVIDER = 'generic';
    process.env.EMAIL_WEBHOOK_URL = 'https://relay.example/send';
    process.env.EMAIL_API_KEY = 'gwkey';
    const { calls, fetchFn } = fakeFetch(() => ({ status: 200, body: { id: 'gw_1' } }));
    const res = await sendEmail({ ...input, idempotencyKey: 'inv_1' }, { fetchFn });
    expect(res).toMatchObject({ ok: true, provider: 'generic', providerMessageId: 'gw_1' });
    const body = bodyJson(calls[0]);
    expect(body.to).toBe('gerante@salon.ci');
    expect(body.idempotencyKey).toBe('inv_1');
    expect(headersOf(calls[0]).Authorization).toBe('Bearer gwkey');
  });

  it('détection automatique depuis les clés présentes, EMAIL_PROVIDER prioritaire', () => {
    process.env.BREVO_API_KEY = 'k';
    expect(getEmailConfig().provider).toBe('brevo');
    process.env.RESEND_API_KEY = 'k2';
    expect(getEmailConfig().provider).toBe('resend');
    process.env.EMAIL_PROVIDER = 'none';
    expect(getEmailConfig().provider).toBe('none');
  });

  it('erreur réseau : aucune exception propagée, erreur retournée', async () => {
    process.env.EMAIL_PROVIDER = 'resend';
    process.env.RESEND_API_KEY = 're_key';
    process.env.EMAIL_FROM = 'no-reply@hairycut.app';
    const throwingFetch = (async () => {
      throw new Error('socket fermé');
    }) as unknown as typeof fetch;
    const res = await sendEmail(input, { fetchFn: throwingFetch });
    expect(res.ok).toBe(false);
    expect(res.error).toContain('socket fermé');
  });

  it('adresse invalide : rejet avant tout appel', async () => {
    process.env.EMAIL_WEBHOOK_URL = 'https://relay.example/send';
    const { calls, fetchFn } = fakeFetch(() => ({ status: 200, body: { id: 'x' } }));
    const res = await sendEmail({ ...input, to: 'pas-un-email' }, { fetchFn });
    expect(res.ok).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe('Gabarit d’invitation Gérante', () => {
  it('lien et échéance dans le texte, le HTML est échappé', () => {
    const content = buildManagerInvitationEmail({
      organizationName: 'Org <script>alert(1)</script>',
      establishmentName: 'Salon Riviéra',
      invitedByName: 'Awa Diop',
      acceptUrl: 'https://app.example/#/manager-invitation?t=tok123',
      expiresAtLabel: '12 mars 2026',
    });
    expect(content.subject).toContain('Salon Riviéra');
    expect(content.text).toContain('https://app.example/#/manager-invitation?t=tok123');
    expect(content.text).toContain('12 mars 2026');
    expect(content.text).toContain('Awa Diop');
    expect(content.html).not.toContain('<script>alert(1)</script>');
    expect(content.html).toContain('&lt;script&gt;');
  });
});
