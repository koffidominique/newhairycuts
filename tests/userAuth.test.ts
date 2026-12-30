import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteDatabase, type Database } from '../server/db';
import { runMigrations } from '../server/migrations';
import {
  loginUser,
  registerSalonOwnerApplication,
  registerUser,
  revokeUserSession,
  toAccessContext,
  verifyUserSession,
  type UserAuthResult,
} from '../server/userAuth';

function isOk<T extends { user: unknown }>(r: T | { ok: false }): r is T {
  return 'user' in r;
}

describe('Authentification réelle des comptes (RoaDV2 §4, §5)', () => {
  let db: Database;

  beforeAll(async () => {
    db = await createPgliteDatabase();
    await runMigrations(db);
  });

  afterAll(async () => {
    if (db) await db.close();
  });

  it('inscrit, connecte et déconnecte un client avec sessions hachées en base', async () => {
    const registered = await registerUser(db, {
      fullName: 'Awa Koné',
      email: 'Awa@Exemple.ci',
      phone: '+225 07 00 00 00 01',
      password: 'une-phrase-secret-42',
    });
    expect(isOk(registered)).toBe(true);
    const account = registered as UserAuthResult;
    expect(account.user.email).toBe('awa@exemple.ci');
    expect(account.memberships).toEqual([]);

    const duplicate = await registerUser(db, {
      fullName: 'Autre Awa',
      email: 'awa@exemple.ci',
      phone: '+225 07 00 00 00 02',
      password: 'une-phrase-secret-42',
    });
    expect(duplicate).toEqual({ ok: false, code: 'EMAIL_TAKEN' });

    const sessionRows = await db.query<{ token_hash: string; password_hash: string }>(
      `SELECT s.token_hash, u.password_hash
       FROM hairycut_app.user_sessions s
       JOIN hairycut_app.users u ON u.id = s.user_id
       WHERE u.email = 'awa@exemple.ci'`
    );
    expect(sessionRows.rows.length).toBeGreaterThan(0);
    expect(sessionRows.rows[0].token_hash).not.toContain(account.token);
    expect(sessionRows.rows[0].password_hash).not.toContain('une-phrase-secret-42');

    await expect(loginUser(db, 'awa@exemple.ci', 'mauvais-mot-de-passe')).resolves.toEqual({
      ok: false,
      code: 'INVALID_CREDENTIALS',
    });
    const loggedIn = await loginUser(db, 'awa@exemple.ci', 'une-phrase-secret-42');
    expect(isOk(loggedIn)).toBe(true);

    const verified = await verifyUserSession(db, `Bearer ${(loggedIn as UserAuthResult).token}`);
    expect(verified?.user.email).toBe('awa@exemple.ci');
    expect(toAccessContext(verified!.user, verified!.memberships).memberships).toEqual([]);

    await revokeUserSession(db, `Bearer ${(loggedIn as UserAuthResult).token}`);
    await expect(
      verifyUserSession(db, `Bearer ${(loggedIn as UserAuthResult).token}`)
    ).resolves.toBeNull();
  });

  it('crée un dossier salon EN ATTENTE sans aucun accès tenant, puis expose les memberships après attribution', async () => {
    const application = await registerSalonOwnerApplication(db, {
      organizationName: 'Studio Lumière CI',
      salonName: 'Studio Lumière — Cocody',
      ownerFullName: 'Moussa Diabaté',
      email: 'moussa@studio.ci',
      phone: '+225 07 00 00 00 03',
      commune: 'Cocody',
      address: 'Rue des Jardins, Abidjan',
      password: 'salon-secret-2026',
    });
    expect(application.ok).toBe(true);
    if (!application.ok) return;
    expect(application.status).toBe('PENDING_REVIEW');

    const pending = await loginUser(db, 'moussa@studio.ci', 'salon-secret-2026');
    expect(isOk(pending)).toBe(true);
    expect((pending as UserAuthResult).memberships).toEqual([]);

    const apps = await db.query<{ status: string; establishment_id: string | null }>(
      'SELECT status, establishment_id FROM hairycut_app.salon_applications'
    );
    expect(apps.rows).toEqual([{ status: 'PENDING_REVIEW', establishment_id: null }]);

    // Attribution (future validation Webmaster) : organisation + établissement + membership owner.
    await db.exec(`
      INSERT INTO hairycut_app.organizations (id, name, owner_user_id, subscription_plan_id, subscription_status, subscription_renews_at)
      VALUES ('org_test', 'Studio Lumière CI', '${application.user.id}', 'trial', 'trial', NOW() + INTERVAL '14 days');
      INSERT INTO hairycut_app.establishments (id, organization_id, name, slug)
      VALUES ('est_test', 'org_test', 'Studio Lumière — Cocody', 'studio-lumiere-cocody');
      INSERT INTO hairycut_app.user_tenant_memberships (id, user_id, establishment_id, organization_id, role_code)
      VALUES ('mem_test', '${application.user.id}', 'est_test', 'org_test', 'owner');
    `);

    const afterApproval = await loginUser(db, 'moussa@studio.ci', 'salon-secret-2026');
    expect(isOk(afterApproval)).toBe(true);
    const memberships = (afterApproval as UserAuthResult).memberships;
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ establishmentId: 'est_test', roleCode: 'owner' });

    const context = toAccessContext((afterApproval as UserAuthResult).user, memberships);
    expect(context.memberships[0]?.role).toBe('owner');
  });
});
