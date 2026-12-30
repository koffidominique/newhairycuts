import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  acceptManagerInvitationAsUserOnServer,
  acceptManagerInvitationOnServer,
  createManagerInvitationOnServer,
  listManagerInvitationsOnServer,
  listOrganizationManagersOnServer,
  previewManagerInvitationOnServer,
  resendManagerInvitationOnServer,
  revokeManagerInvitationOnServer,
  setManagerCustomPermissionsOnServer,
  setManagerMembershipActiveOnServer,
} from '../server/managerInvitations';
import { getMembershipsForUser, loginUser, verifyUserSession } from '../server/userAuth';
import { hashToken } from '../server/passwords';
import type { TenantActor } from '../server/tenantResources';
import type { HairyCutDatabase } from '../src/types/domain';

const ownerM: TenantActor = { id: 'usr_owner_m', fullName: 'Owner M', email: 'owner.m@salon.ci' };
const ownerQ: TenantActor = { id: 'usr_owner_q', fullName: 'Owner Q', email: 'owner.q@salon.ci' };
const managerQ: TenantActor = { id: 'usr_mgr_q', fullName: 'Manager Q', email: 'mgr.q@salon.ci' };
const ownerF: TenantActor = { id: 'usr_owner_f', fullName: 'Owner F', email: 'owner.f@salon.ci' };
const plainUser: TenantActor = { id: 'usr_plain', fullName: 'Plain User', email: 'plain@salon.ci' };
const otherUser: TenantActor = { id: 'usr_plain', fullName: 'Plain User', email: 'autre@salon.ci' };

const FUTURE = new Date(Date.now() + 20 * 86400_000).toISOString();

function openingHours() {
  return ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'].map((day) => ({
    day,
    open: '09:00',
    close: '18:00',
    closed: false,
  }));
}

function establishmentFixture(id: string, organizationId: string, name: string) {
  return {
    id,
    organizationId,
    name,
    slug: id,
    description: '',
    phone: '',
    email: '',
    address: 'Rue Test',
    commune: 'Cocody',
    city: 'Abidjan',
    country: "Côte d'Ivoire",
    rating: 5,
    reviewCount: 1,
    seatCount: 3,
    isPublished: true,
    status: 'active' as const,
    openingHours: openingHours(),
    onboarding: { infoCompleted: true, servicesCompleted: true, teamCompleted: true, hoursCompleted: true, cashCompleted: true, published: true },
    defaultCommissionRate: 30,
    productCommissionRate: 10,
    createdAt: '2026-01-01T00:00:00Z',
  };
}

function payloadFixture(): HairyCutDatabase {
  const org = (id: string, name: string, ownerUserId: string, planId: string) => ({
    id,
    name,
    ownerUserId,
    subscriptionPlanId: planId,
    subscriptionStatus: 'active' as const,
    subscriptionRenewsAt: FUTURE,
    gracePeriodDays: 5,
    status: 'active' as const,
    createdAt: '2026-01-01T00:00:00Z',
  });
  return {
    users: [],
    organizations: [
      org('org_m', 'Org M', 'usr_owner_m', 'pro'),
      org('org_q', 'Org Q', 'usr_owner_q', 'reseau'),
      org('org_f', 'Org F', 'usr_owner_f', 'essentiel'),
      org('org_r', 'Org R', 'usr_owner_r', 'pro_mail'),
    ],
    establishments: [
      establishmentFixture('est_m', 'org_m', 'Salon M'),
      establishmentFixture('est_q', 'org_q', 'Salon Q'),
      establishmentFixture('est_f', 'org_f', 'Salon F'),
      establishmentFixture('est_r', 'org_r', 'Salon R'),
    ],
    staff: [],
    services: [],
    products: [],
    inventoryMovements: [],
    customers: [],
    seats: [],
    tickets: [],
    bookings: [],
    expenses: [],
    commissions: [],
    cashClosings: [],
    orders: [],
    plans: [
      {
        id: 'pro', name: 'Pro', description: '', monthlyPriceXof: 29_900, trialDays: 14,
        maxEstablishments: 3, maxStaff: 20, maxManagerAccounts: 2,
        features: ['pos', 'team.basic', 'manager.accounts'],
        marketplaceEnabled: false, advancedReportsEnabled: false,
        visible: true, sortOrder: 3, version: 1,
      },
      {
        id: 'reseau', name: 'Réseau', description: '', monthlyPriceXof: 69_900, trialDays: 14,
        maxEstablishments: 15, maxStaff: 100, maxManagerAccounts: 1,
        features: ['pos', 'team.basic', 'manager.accounts'],
        marketplaceEnabled: false, advancedReportsEnabled: false,
        visible: true, sortOrder: 4, version: 1,
      },
      {
        id: 'essentiel', name: 'Essentiel', description: '', monthlyPriceXof: 9_900, trialDays: 14,
        maxEstablishments: 1, maxStaff: 6, maxManagerAccounts: 5,
        features: ['pos', 'team.basic'],
        marketplaceEnabled: false, advancedReportsEnabled: false,
        visible: true, sortOrder: 2, version: 1,
      },
      {
        id: 'pro_mail', name: 'Pro Mail', description: '', monthlyPriceXof: 29_900, trialDays: 14,
        maxEstablishments: 3, maxStaff: 20, maxManagerAccounts: 5,
        features: ['pos', 'team.basic', 'manager.accounts'],
        marketplaceEnabled: false, advancedReportsEnabled: false,
        visible: true, sortOrder: 5, version: 1,
      },
    ],
    paymentRequests: [],
    supportTickets: [],
    auditLogs: [],
    notifications: [],
    platformSettings: {
      platformName: 'HairyCut', supportPhone: '', supportEmail: '', defaultCurrency: 'XOF',
      timezone: 'Africa/Abidjan', marketplaceCommissionRate: 40, deliveryFeeXof: 1000, maintenanceMode: false,
    },
    idempotencyKeys: [],
    cashSessionOpenByEst: { est_m: null, est_q: null, est_f: null, est_r: null },
  } as unknown as HairyCutDatabase;
}

describe('Invitations Gérants : jeton unique, quota réservé, gestion Owner (Phase 3)', () => {
  let db: Database;
  let firstToken = '';
  let firstInvitationId = '';
  let firstManagerUserId = '';
  let secondInvitationId = '';
  let secondToken = '';

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);

    await db.query(
      `INSERT INTO hairycut_app.users (id, full_name, email, phone, global_role, status, password_hash)
       VALUES
         ('usr_owner_m', 'Owner M', 'owner.m@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_owner_q', 'Owner Q', 'owner.q@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_mgr_q', 'Manager Q', 'mgr.q@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_owner_f', 'Owner F', 'owner.f@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_plain', 'Plain User', 'plain@salon.ci', '', 'customer', 'active', 'x'),
         ('usr_owner_r', 'Owner R', 'owner.r@salon.ci', '', 'customer', 'active', 'x')`
    );
    await db.query(
      `INSERT INTO hairycut_app.organizations
         (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at, grace_period_days, status)
       VALUES
         ('org_m', 'Org M', 'usr_owner_m', 'pro', 'active', NOW() + INTERVAL '20 days', 5, 'active'),
         ('org_q', 'Org Q', 'usr_owner_q', 'reseau', 'active', NOW() + INTERVAL '20 days', 5, 'active'),
         ('org_f', 'Org F', 'usr_owner_f', 'essentiel', 'active', NOW() + INTERVAL '20 days', 5, 'active'),
         ('org_r', 'Org R', 'usr_owner_r', 'pro_mail', 'active', NOW() + INTERVAL '20 days', 5, 'active')`
    );
    await db.query(
      `INSERT INTO hairycut_app.establishments
         (id, organization_id, name, slug, description, phone, email, address, commune, city, country,
          seat_count, is_published, status, default_commission_rate, product_commission_rate)
       VALUES
         ('est_m', 'org_m', 'Salon M', 'salon-m', '', '', '', 'Rue M', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_q', 'org_q', 'Salon Q', 'salon-q', '', '', '', 'Rue Q', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_f', 'org_f', 'Salon F', 'salon-f', '', '', '', 'Rue F', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10),
         ('est_r', 'org_r', 'Salon R', 'salon-r', '', '', '', 'Rue R', 'Cocody', 'Abidjan', 'Côte d''Ivoire', 3, TRUE, 'active', 30, 10)`
    );
    await db.query(
      `INSERT INTO hairycut_app.user_tenant_memberships
         (id, user_id, establishment_id, organization_id, role_code, custom_permissions, active)
       VALUES
         ('mem_m_owner', 'usr_owner_m', 'est_m', 'org_m', 'owner', '{}', TRUE),
         ('mem_q_owner', 'usr_owner_q', 'est_q', 'org_q', 'owner', '{}', TRUE),
         ('mem_q_mgr', 'usr_mgr_q', 'est_q', 'org_q', 'manager', '{}', TRUE),
         ('mem_f_owner', 'usr_owner_f', 'est_f', 'org_f', 'owner', '{}', TRUE),
         ('mem_r_owner', 'usr_owner_r', 'est_r', 'org_r', 'owner', '{}', TRUE)`
    );
    await db.query('INSERT INTO hairycut_app.app_state (id, payload) VALUES (1, $1::jsonb)', [
      JSON.stringify(payloadFixture()),
    ]);
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('crée une invitation : jeton retourné une fois, seul le hash est stocké', async () => {
    const created = await createManagerInvitationOnServer(db, 'org_m', ownerM, {
      establishmentId: 'est_m',
      email: ' Gerante@Salon.ci ',
      customPermissions: ['bookings.view'],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    firstToken = created.token;
    firstInvitationId = created.invitation.id;
    expect(created.token.length).toBeGreaterThanOrEqual(20);
    expect(created.invitation.status).toBe('pending');
    expect(created.invitation.email).toBe('gerante@salon.ci');
    expect(created.invitation.expiresAt > new Date().toISOString()).toBe(true);

    const stored = await db.query<{ token_hash: string; status: string }>(
      'SELECT token_hash, status FROM hairycut_app.manager_invitations WHERE id = $1',
      [firstInvitationId]
    );
    expect(stored.rows[0].token_hash).toBe(hashToken(firstToken));
    expect(stored.rows[0].token_hash).not.toBe(firstToken);
    expect(stored.rows[0].status).toBe('pending');
  });

  it('refuse un doublon pending pour le même e-mail/établissement', async () => {
    const duplicate = await createManagerInvitationOnServer(db, 'org_m', ownerM, {
      establishmentId: 'est_m',
      email: 'gerante@salon.ci',
    });
    expect(duplicate).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
  });

  it('aperçu public par jeton : noms publics, aucun secret', async () => {
    const preview = await previewManagerInvitationOnServer(db, firstToken);
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.preview.organizationName).toBe('Org M');
      expect(preview.preview.establishmentName).toBe('Salon M');
      expect(preview.preview.email).toBe('gerante@salon.ci');
      expect(preview.preview.status).toBe('pending');
    }
    const unknown = await previewManagerInvitationOnServer(db, 'jeton-inexistant-123456');
    expect(unknown).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });

  it('acceptation publique : compte + membership créés transactionnellement, jeton à usage unique', async () => {
    const wrong = await acceptManagerInvitationOnServer(db, 'mauvais-jeton-123456789', {
      fullName: 'Nadia Grah',
      password: 'motdepasse1',
    });
    expect(wrong).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });

    const accepted = await acceptManagerInvitationOnServer(db, firstToken, {
      fullName: 'Nadia Grah',
      password: 'motdepasse1',
    });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    firstManagerUserId = accepted.userId;
    expect(accepted.email).toBe('gerante@salon.ci');

    const login = await loginUser(db, 'gerante@salon.ci', 'motdepasse1');
    if (!('memberships' in login)) throw new Error('connexion refusée');
    const membership = login.memberships.find((m) => m.organizationId === 'org_m');
    expect(membership?.roleCode).toBe('manager');
    expect(membership?.customPermissions).toEqual(['bookings.view']);

    const replay = await acceptManagerInvitationOnServer(db, firstToken, {
      fullName: 'Nadia Grah',
      password: 'motdepasse1',
    });
    expect(replay).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
  });

  it('quota : invitations pending réservent une place (maxManagerAccounts)', async () => {
    // org_m : 1 Gérant actif, limite 2 → une invitation pending passe, la suivante bloque.
    const second = await createManagerInvitationOnServer(db, 'org_m', ownerM, {
      establishmentId: 'est_m',
      email: 'deuxieme@salon.ci',
    });
    expect(second.ok).toBe(true);
    if (second.ok) {
      secondInvitationId = second.invitation.id;
      secondToken = second.token;
    }
    const third = await createManagerInvitationOnServer(db, 'org_m', ownerM, {
      establishmentId: 'est_m',
      email: 'troisieme@salon.ci',
    });
    expect(third).toMatchObject({ ok: false, code: 'QUOTA_EXCEEDED' });
  });

  it('révocation : une invitation révoquée ne peut plus être acceptée', async () => {
    const revoked = await revokeManagerInvitationOnServer(db, 'org_m', secondInvitationId, ownerM);
    expect(revoked.ok).toBe(true);
    const accept = await acceptManagerInvitationOnServer(db, secondToken, {
      fullName: 'Deuxième',
      password: 'motdepasse1',
    });
    expect(accept).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });

    const list = await listManagerInvitationsOnServer(db, 'org_m', ownerM);
    expect(list.ok).toBe(true);
    if (list.ok) {
      expect(list.invitations.find((i) => i.id === secondInvitationId)?.status).toBe('revoked');
      expect(list.invitations.find((i) => i.id === firstInvitationId)?.status).toBe('accepted');
    }
  });

  it('expiration : une invitation échue est refusée à l’acceptation', async () => {
    const created = await createManagerInvitationOnServer(db, 'org_m', ownerM, {
      establishmentId: 'est_m',
      email: 'expiree@salon.ci',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await db.query(
      `UPDATE hairycut_app.manager_invitations SET expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1`,
      [created.invitation.id]
    );
    const preview = await previewManagerInvitationOnServer(db, created.token);
    expect(preview.ok && preview.preview.status).toBe('expired');
    const accept = await acceptManagerInvitationOnServer(db, created.token, {
      fullName: 'Expirée',
      password: 'motdepasse1',
    });
    expect(accept).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });
  });

  it('garde fonctionnalité : plan sans manager.accounts → FEATURE_NOT_INCLUDED', async () => {
    const created = await createManagerInvitationOnServer(db, 'org_f', ownerF, {
      establishmentId: 'est_f',
      email: 'quelquun@salon.ci',
    });
    expect(created).toMatchObject({ ok: false, code: 'FEATURE_NOT_INCLUDED' });
  });

  it('quota actif atteint + non-propriétaire refusé', async () => {
    // org_q (Réseau, max 1) a déjà 1 Gérant actif.
    const quota = await createManagerInvitationOnServer(db, 'org_q', ownerQ, {
      establishmentId: 'est_q',
      email: 'nouveau@salon.ci',
    });
    expect(quota).toMatchObject({ ok: false, code: 'QUOTA_EXCEEDED' });

    const asManager = await createManagerInvitationOnServer(db, 'org_q', managerQ, {
      establishmentId: 'est_q',
      email: 'nouveau@salon.ci',
    });
    expect(asManager).toMatchObject({ ok: false, code: 'FORBIDDEN' });
  });

  it('acceptation authentifiée : e-mail du compte vérifié contre l’invitation', async () => {
    const created = await createManagerInvitationOnServer(db, 'org_m', ownerM, {
      establishmentId: 'est_m',
      email: 'plain@salon.ci',
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const mismatch = await acceptManagerInvitationAsUserOnServer(db, created.token, otherUser);
    expect(mismatch).toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const accepted = await acceptManagerInvitationAsUserOnServer(db, created.token, plainUser);
    expect(accepted.ok).toBe(true);
    const memberships = await getMembershipsForUser(db, 'usr_plain');
    expect(memberships.some((m) => m.organizationId === 'org_m' && m.roleCode === 'manager')).toBe(true);
  });

  it('gestion Owner : permissions restrictives validées, suspension/réactivation avec révocation de sessions', async () => {
    const invalid = await setManagerCustomPermissionsOnServer(
      db, 'org_m', firstManagerUserId, 'est_m', ['subscriptions.manage'], ownerM
    );
    expect(invalid).toMatchObject({ ok: false, code: 'INVALID_PAYLOAD' });

    const valid = await setManagerCustomPermissionsOnServer(
      db, 'org_m', firstManagerUserId, 'est_m', ['bookings.view', 'sales.create'], ownerM
    );
    expect(valid.ok).toBe(true);

    const managers = await listOrganizationManagersOnServer(db, 'org_m', ownerM);
    expect(managers.ok).toBe(true);
    if (managers.ok) {
      const summary = managers.managers.find((m) => m.userId === firstManagerUserId);
      expect(summary?.memberships[0]?.customPermissions).toEqual(['bookings.view', 'sales.create']);
    }

    // Session active puis suspension : la session est révoquée côté serveur.
    const login = await loginUser(db, 'gerante@salon.ci', 'motdepasse1');
    if (!('token' in login)) throw new Error('connexion refusée');
    const before = await verifyUserSession(db, `Bearer ${login.token}`);
    expect(before?.user.id).toBe(firstManagerUserId);

    const suspended = await setManagerMembershipActiveOnServer(db, 'org_m', firstManagerUserId, null, false, ownerM);
    expect(suspended.ok).toBe(true);
    const afterSuspend = await verifyUserSession(db, `Bearer ${login.token}`);
    expect(afterSuspend).toBeNull();
    const membershipsAfter = await getMembershipsForUser(db, firstManagerUserId);
    expect(membershipsAfter.some((m) => m.organizationId === 'org_m')).toBe(false);

    const reactivated = await setManagerMembershipActiveOnServer(db, 'org_m', firstManagerUserId, null, true, ownerM);
    expect(reactivated.ok).toBe(true);
    const membershipsNow = await getMembershipsForUser(db, firstManagerUserId);
    expect(membershipsNow.some((m) => m.organizationId === 'org_m' && m.roleCode === 'manager')).toBe(true);
  });

  // --- Remise e-mail réelle (prestataire injecté) + renvoi ---
  const ownerR = { id: 'usr_owner_r', fullName: 'Owner R', email: 'owner.r@salon.ci' };
  type MailCall = { to: string; subject: string; text?: string; html?: string };
  const okMailer = (calls: MailCall[]) => async (input: MailCall) => {
    calls.push(input);
    return { ok: true as const, provider: 'resend' as const, providerMessageId: 're_test_1', simulated: false as const, error: null };
  };
  const failingMailer = (calls: MailCall[]) => async (input: MailCall) => {
    calls.push(input);
    return { ok: false as const, provider: 'resend' as const, providerMessageId: null, simulated: false as const, error: 'HTTP 422 — destinataire rejeté' };
  };
  const noneMailer = async () => ({
    ok: false as const,
    provider: 'none' as const,
    providerMessageId: null,
    simulated: false as const,
    error: 'Aucun prestataire e-mail configuré.',
  });

  it('e-mail réel : le lien d’acceptation est adressé à la personne invitée, statut persisté', async () => {
    const calls: MailCall[] = [];
    const created = await createManagerInvitationOnServer(
      db,
      'org_r',
      ownerR,
      { establishmentId: 'est_r', email: 'future@salon.ci' },
      { sendEmail: okMailer(calls), publicBaseUrl: 'https://app.example/' }
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(calls).toHaveLength(1);
    expect(calls[0].to).toBe('future@salon.ci');
    expect(calls[0].subject).toContain('Salon R');
    expect(calls[0].text).toContain(`https://app.example/#/manager-invitation?t=${created.token}`);
    expect(created.email).toMatchObject({ status: 'sent', provider: 'resend' });
    expect(created.invitation.emailStatus).toBe('sent');
    expect(created.invitation.emailAttempts).toBe(1);
    expect(created.invitation.emailSentAt).not.toBeNull();

    const listed = await listManagerInvitationsOnServer(db, 'org_r', ownerR);
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      const found = listed.invitations.find((i) => i.id === created.invitation.id);
      expect(found?.emailStatus).toBe('sent');
    }
  });

  it('échec prestataire : invitation toujours valide, lien retourné au Owner', async () => {
    const calls: MailCall[] = [];
    const created = await createManagerInvitationOnServer(
      db,
      'org_r',
      ownerR,
      { establishmentId: 'est_r', email: 'echec@salon.ci' },
      { sendEmail: failingMailer(calls), publicBaseUrl: 'https://app.example' }
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.email.status).toBe('failed');
    expect(created.email.error).toContain('422');
    expect(created.invitation.emailStatus).toBe('failed');
    expect(created.invitation.status).toBe('pending');
    const preview = await previewManagerInvitationOnServer(db, created.token);
    expect(preview.ok && preview.preview.status === 'pending').toBe(true);
  });

  it('sans prestataire configuré : statut not_configured, aucun envoi simulé', async () => {
    const created = await createManagerInvitationOnServer(
      db,
      'org_r',
      ownerR,
      { establishmentId: 'est_r', email: 'manuel@salon.ci' },
      { sendEmail: noneMailer, publicBaseUrl: 'https://app.example' }
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.email.status).toBe('not_configured');
    expect(created.invitation.emailStatus).toBe('not_configured');
    expect(created.token.length).toBeGreaterThanOrEqual(20);
  });

  it('renvoi : ancien lien révoqué, nouveau jeton émis et e-mail ré-envoyé', async () => {
    const firstCalls: MailCall[] = [];
    const created = await createManagerInvitationOnServer(
      db,
      'org_r',
      ownerR,
      { establishmentId: 'est_r', email: 'renvoi@salon.ci' },
      { sendEmail: okMailer(firstCalls), publicBaseUrl: 'https://app.example' }
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const resendCalls: MailCall[] = [];
    const resent = await resendManagerInvitationOnServer(db, 'org_r', created.invitation.id, ownerR, {
      sendEmail: okMailer(resendCalls),
      publicBaseUrl: 'https://app.example',
    });
    expect(resent.ok).toBe(true);
    if (!resent.ok) return;
    expect(resent.token).not.toBe(created.token);
    expect(resent.invitation.id).not.toBe(created.invitation.id);
    expect(resent.invitation.email).toBe('renvoi@salon.ci');
    expect(resent.invitation.emailStatus).toBe('sent');
    expect(resendCalls).toHaveLength(1);
    expect(resendCalls[0].text).toContain(resent.token);

    const oldPreview = await previewManagerInvitationOnServer(db, created.token);
    expect(oldPreview.ok && oldPreview.preview.status === 'revoked').toBe(true);
    const newPreview = await previewManagerInvitationOnServer(db, resent.token);
    expect(newPreview.ok && newPreview.preview.status === 'pending').toBe(true);

    const again = await resendManagerInvitationOnServer(db, 'org_r', created.invitation.id, ownerR, {
      sendEmail: okMailer([]),
      publicBaseUrl: 'https://app.example',
    });
    expect(again).toMatchObject({ ok: false, code: 'INVALID_TRANSITION' });

    const asNonOwner = await resendManagerInvitationOnServer(db, 'org_r', resent.invitation.id, plainUser, {
      sendEmail: okMailer([]),
      publicBaseUrl: 'https://app.example',
    });
    expect(asNonOwner).toMatchObject({ ok: false, code: 'FORBIDDEN' });

    const unknown = await resendManagerInvitationOnServer(db, 'org_r', 'mgrinv_absent', ownerR, {
      sendEmail: okMailer([]),
      publicBaseUrl: 'https://app.example',
    });
    expect(unknown).toMatchObject({ ok: false, code: 'NOT_FOUND' });
  });
});
