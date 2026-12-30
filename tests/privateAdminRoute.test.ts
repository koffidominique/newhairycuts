import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyPrivateAdminRoute } from '../server/auth.ts';

describe('private Webmaster route', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('refuse tout accès lorsque aucun chemin secret n’est configuré', () => {
    vi.stubEnv('SUPER_ADMIN_PATH', '');
    expect(verifyPrivateAdminRoute('/anything')).toBe(false);
  });

  it('autorise uniquement le chemin personnel configuré', () => {
    vi.stubEnv('SUPER_ADMIN_PATH', '/wm-private-example-long-token');
    expect(verifyPrivateAdminRoute('/wm-private-example-long-token')).toBe(true);
    expect(verifyPrivateAdminRoute('/webmaster')).toBe(false);
    expect(verifyPrivateAdminRoute('/wm-private-example-long-token/')).toBe(true);
  });
});
