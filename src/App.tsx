import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import type { AppUniverse, HairyCutDatabase, SalonNavSection } from './types/domain';
import { loadDatabase, saveDatabase } from './services/hairycutStore';
import { fetchNeonState, pushNeonState } from './services/neonSync';
import { logoutAdminAccount, verifyPrivateAdminRoute } from './services/authClient';
import { PublicPortal, type CartEntry } from './components/public/PublicPortal';
import { CustomerPortal } from './components/customer/CustomerPortal';
import { SalonDashboard } from './components/salon/SalonDashboard';
import { ManagerInvitationAccept } from './components/salon/ManagerInvitationAccept';
import { SuperadminPortal } from './components/superadmin/SuperadminPortal';
import { SuperadminAuthGate } from './components/auth/SuperadminAuthGate';
import { ElevatedCard, MotionButton, ToastHost, type ToastMessage } from './components/ui/MotionPrimitives';
import { OfflineBanner } from './components/shared/PWAControls';
import { SalonSignupModal } from './components/auth/SalonSignupModal';
import { UserAccountModal } from './components/auth/UserAccountModal';
import {
  clearStoredUserToken,
  fetchCurrentUser,
  getStoredUserToken,
  logoutUserAccount,
  storeUserToken,
  type AuthMembership,
  type AuthUser,
} from './services/userAuthClient';
import { fetchMySalonApplications } from './services/salonApplicationsClient';
import { generateId } from './utils/format';

export default function App() {
  const [db, setDb] = useState<HairyCutDatabase>(() => loadDatabase());
  const neonConnectedRef = useRef(false);
  const syncTimerRef = useRef<number | null>(null);
  const [universe, setUniverse] = useState<AppUniverse>('public');
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [signupOpen, setSignupOpen] = useState(false);
  const [preferredEstId, setPreferredEstId] = useState<string | undefined>(undefined);
  const [preferredOperatorId, setPreferredOperatorId] = useState<string | undefined>(undefined);
  const [preferredSalonSection, setPreferredSalonSection] = useState<SalonNavSection | undefined>(undefined);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [userToken, setUserToken] = useState<string | null>(() => getStoredUserToken());
  const [invitationToken, setInvitationToken] = useState<string | null>(() => {
    const match = window.location.hash.match(/#\/manager-invitation\?t=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  });

  useEffect(() => {
    const onHashChange = () => {
      const match = window.location.hash.match(/#\/manager-invitation\?t=([^&]+)/);
      setInvitationToken(match ? decodeURIComponent(match[1]) : null);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  const [userSession, setUserSession] = useState<{ user: AuthUser; memberships: AuthMembership[] } | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const localFallbackDbRef = useRef<HairyCutDatabase | null>(null);
  if (localFallbackDbRef.current === null) {
    localFallbackDbRef.current = db;
  }
  const activeMemberships = useMemo(
    () => (userSession?.memberships ?? []).filter((m) => m.active),
    [userSession]
  );
  const allowedEstablishmentIds = useMemo(
    () => activeMemberships.map((m) => m.establishmentId),
    [activeMemberships]
  );
  const [adminEmail, setAdminEmail] = useState<string>('');
  const [adminNextPath, setAdminNextPath] = useState<string | null>(null);
  const [privateRouteUnlocked, setPrivateRouteUnlocked] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('hairycut_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    // Barre de navigateur / chrome mobile assortie au fond du thème actif
    try {
      const themeColorMeta = document.querySelector('meta[name="theme-color"]');
      themeColorMeta?.setAttribute('content', darkMode ? '#190b18' : '#fbf5f8');
    } catch {
      // meta absente : ignorer
    }
    try {
      window.localStorage.setItem('hairycut_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
  }, [darkMode]);

  useEffect(() => {
    let active = true;
    (async () => {
      const token = getStoredUserToken();
      if (!token) return;
      const me = await fetchCurrentUser(token);
      if (!active) return;
      if (!me.ok || !me.user) {
        clearStoredUserToken();
        setUserToken(null);
        return;
      }
      await applyAuthenticatedUser(token, me.user, me.memberships ?? [], {
        navigate: false,
        checkApplications: false,
      });
    })();
    return () => {
      active = false;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
    };
    // Restauration unique au chargement : applyAuthenticatedUser est stable (déclaration de fonction).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    async function checkRoute() {
      const path = window.location.pathname;
      if (!path || path === '/') {
        if (active) setPrivateRouteUnlocked(false);
        return;
      }
      const allowed = await verifyPrivateAdminRoute(path);
      if (!active) return;
      if (allowed) {
        setPrivateRouteUnlocked(true);
        setUniverse('superadmin');
      } else {
        setPrivateRouteUnlocked(false);
      }
    }
    void checkRoute();
    const onPopState = () => {
      void checkRoute();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      active = false;
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    const existing = document.querySelector('meta[name="robots"]');
    if (universe === 'superadmin') {
      if (existing) {
        existing.setAttribute('content', 'noindex, nofollow, noarchive');
      } else {
        const meta = document.createElement('meta');
        meta.name = 'robots';
        meta.content = 'noindex, nofollow, noarchive';
        document.head.appendChild(meta);
      }
    } else if (existing) {
      existing.remove();
    }
  }, [universe]);

  function navigateUniverse(next: AppUniverse) {
    if (next === 'superadmin' && !privateRouteUnlocked) {
      return;
    }
    if (next !== 'superadmin' && window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
      setPrivateRouteUnlocked(false);
    }
    setUniverse(next);
  }


  function findOperatorIdFor(
    payload: HairyCutDatabase,
    user: AuthUser,
    establishmentId: string
  ): string | undefined {
    const staff = payload.staff.filter(
      (s) => s.establishmentId === establishmentId && s.active !== false
    );
    return (
      staff.find((s) => s.userId === user.id)?.id ??
      staff.find(
        (s) => s.role === 'owner' && s.fullName.trim().toLowerCase() === user.fullName.trim().toLowerCase()
      )?.id ??
      staff.find((s) => s.role === 'owner')?.id ??
      staff[0]?.id
    );
  }

  function onboardingIncomplete(
    est: HairyCutDatabase['establishments'][number] | undefined
  ): boolean {
    if (!est?.onboarding) return false;
    const o = est.onboarding;
    return !(o.infoCompleted && o.servicesCompleted && o.teamCompleted && o.hoursCompleted && o.cashCompleted && o.published);
  }

  async function hydrateUserState(token: string): Promise<HairyCutDatabase | null> {
    const result = await fetchNeonState(token);
    if (result.connected && result.payload) {
      neonConnectedRef.current = true;
      setDb(result.payload);
      return result.payload;
    }
    return null;
  }

  async function applyAuthenticatedUser(
    token: string,
    user: AuthUser,
    memberships: AuthMembership[],
    opts: { navigate: boolean; checkApplications: boolean }
  ): Promise<{ payload: HairyCutDatabase | null; actives: AuthMembership[]; hasApplications: boolean }> {
    storeUserToken(token);
    setUserToken(token);
    setUserSession({ user, memberships });
    const payload = await hydrateUserState(token);
    const actives = memberships.filter((m) => m.active);

    if (actives.length > 0 && payload) {
      const first = actives[0];
      setPreferredEstId(first.establishmentId);
      const operatorId = findOperatorIdFor(payload, user, first.establishmentId);
      if (operatorId) setPreferredOperatorId(operatorId);
      const est = payload.establishments.find((e) => e.id === first.establishmentId);
      setPreferredSalonSection(onboardingIncomplete(est) ? 'onboarding' : 'overview');
      if (opts.navigate) {
        setAccountOpen(false);
        setUniverse('salon');
      }
      return { payload, actives, hasApplications: false };
    }

    let hasApplications = false;
    if (opts.checkApplications) {
      try {
        const res = await fetchMySalonApplications(token);
        hasApplications = (res.applications ?? []).length > 0;
      } catch {
        hasApplications = false;
      }
    }
    if (opts.navigate) {
      setAccountOpen(false);
      if (hasApplications) {
        setUniverse('public');
        setAccountOpen(true);
      } else {
        setUniverse('customer');
      }
    }
    return { payload, actives, hasApplications };
  }

  async function handleUserAuthSuccess(token: string, user: AuthUser, memberships: AuthMembership[]) {
    const { actives, hasApplications } = await applyAuthenticatedUser(token, user, memberships, {
      navigate: true,
      checkApplications: true,
    });
    if (actives.length > 0) {
      notify(`Connexion réussie — bienvenue dans votre espace Pro, ${user.fullName.split(' ')[0]}.`, 'success');
    } else if (hasApplications) {
      notify('Compte connecté. Votre demande salon est en attente de validation par le Webmaster.', 'info');
    } else {
      notify('Connexion réussie — bienvenue dans votre espace client.', 'success');
    }
  }

  async function refreshUserStateFromServer() {
    const token = userToken ?? getStoredUserToken();
    if (!token) return;
    await hydrateUserState(token);
  }

  async function refreshUserSession(): Promise<AuthMembership[]> {
    const token = userToken ?? getStoredUserToken();
    if (!token) return [];
    const me = await fetchCurrentUser(token);
    if (!me.ok || !me.user) {
      handleUserLogout();
      return [];
    }
    const { actives } = await applyAuthenticatedUser(token, me.user, me.memberships ?? [], {
      navigate: false,
      checkApplications: false,
    });
    if (actives.length > 0) {
      setAccountOpen(false);
      setUniverse('salon');
      notify('Salon approuvé — bienvenue dans votre espace Pro.', 'success');
    }
    return actives;
  }

  function handleUserLogout() {
    const token = userToken ?? getStoredUserToken();
    void logoutUserAccount(token);
    setUserToken(null);
    setUserSession(null);
    setAccountOpen(false);
    neonConnectedRef.current = false;
    setPreferredEstId(undefined);
    setPreferredOperatorId(undefined);
    setPreferredSalonSection(undefined);
    const fallback = localFallbackDbRef.current;
    setDb(fallback ?? loadDatabase());
    navigateUniverse('public');
    notify('Déconnecté de votre compte.', 'info');
  }

  function handleUpdateDb(next: HairyCutDatabase) {
    setDb(next);
    // En session utilisateur salon/client, le snapshot local conserve la démo
    // pré-connexion : seule la copie scopée serveur fait foi.
    if (!userToken || adminToken) {
      saveDatabase(next);
    }
    if (!neonConnectedRef.current) return;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      void pushNeonState(next, adminToken ?? userToken).then((ok) => {
        if (!ok) {
          notify('Synchronisation serveur en attente (copie locale conservée).', 'error');
        }
      });
    }, 450);
  }

  async function refreshServerStateFromServer() {
    if (!adminToken) return;
    const result = await fetchNeonState(adminToken);
    if (result.connected && result.payload && Array.isArray(result.payload.establishments)) {
      neonConnectedRef.current = true;
      setDb(result.payload);
      saveDatabase(result.payload);
    }
  }

  function notify(title: string, kind: ToastMessage['kind'] = 'info') {
    const id = generateId('toast');
    setToasts((prev) => [...prev, { id, title, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }

  function dismissToast(id: string) {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }

  if (invitationToken) {
    const clearInvitationHash = () => {
      window.history.replaceState({}, '', `${window.location.pathname}${window.location.search}`);
      setInvitationToken(null);
    };
    return (
      <ManagerInvitationAccept
        invitationToken={invitationToken}
        currentUserToken={userToken}
        onAuthenticated={(token, user, memberships) => {
          clearInvitationHash();
          void applyAuthenticatedUser(token, user, memberships, {
            navigate: true,
            checkApplications: false,
          });
        }}
        onClose={clearInvitationHash}
      />
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      {universe === 'public' && (
        <PublicPortal
          db={db}
          onUpdateDb={handleUpdateDb}
          onNavigateUniverse={navigateUniverse}
          onOpenSignup={() => setSignupOpen(true)}
          onOpenAccount={() => setAccountOpen(true)}
          accountLabel={userSession ? userSession.user.fullName.split(' ')[0] : undefined}
          cart={cart}
          onChangeCart={setCart}
          onNotify={notify}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          userToken={userSession ? userToken : null}
          onServerSynced={refreshUserStateFromServer}
        />
      )}
      {universe === 'customer' && (
        <CustomerPortal
          db={db}
          onUpdateDb={handleUpdateDb}
          onNavigateUniverse={navigateUniverse}
          onNotify={notify}
          onOpenAccount={() => setAccountOpen(true)}
          accountLabel={userSession ? userSession.user.fullName.split(' ')[0] : undefined}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          userToken={userSession ? userToken : null}
          onServerSynced={refreshUserStateFromServer}
          cart={cart}
          onChangeCart={setCart}
        />
      )}
      {universe === 'salon' && userSession && activeMemberships.length === 0 && (
        <div className="min-h-screen flex items-center justify-center p-6 bg-white dark:bg-black">
          <ElevatedCard interactive={false} className="p-8 max-w-lg w-full text-center space-y-4">
            <h2 className="text-lg font-bold">Tableau de bord en attente de validation</h2>
            <p className="text-sm leading-relaxed text-black dark:text-white">
              Votre compte ({userSession.user.email}) n’a pas encore d’accès salon. Si vous avez
              soumis une demande d’inscription, son statut et le motif éventuel du Webmaster sont
              consultables dans « Mon compte ». L’accès s’ouvre dès l’approbation.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <MotionButton variant="accent" size="sm" onClick={() => setAccountOpen(true)}>
                Suivre ma demande
              </MotionButton>
              <MotionButton variant="secondary" size="sm" onClick={() => navigateUniverse('public')}>
                Retour à l’accueil
              </MotionButton>
              <MotionButton variant="ghost" size="sm" onClick={handleUserLogout}>
                Se déconnecter
              </MotionButton>
            </div>
          </ElevatedCard>
        </div>
      )}
      {universe === 'salon' && !(userSession && activeMemberships.length === 0) && (
        <SalonDashboard
          db={db}
          initialEstId={preferredEstId}
          initialOperatorId={preferredOperatorId}
          initialSection={preferredSalonSection}
          onUpdateDb={handleUpdateDb}
          onNavigateUniverse={navigateUniverse}
          onNotify={notify}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          allowedEstablishmentIds={userSession ? allowedEstablishmentIds : undefined}
          connectedAccountLabel={userSession ? userSession.user.email : undefined}
          onLogoutAccount={userSession ? handleUserLogout : undefined}
          userToken={userSession ? userToken : undefined}
          onRefreshServerState={refreshUserStateFromServer}
        />
      )}
      {universe === 'superadmin' && privateRouteUnlocked && !adminToken && (
        <SuperadminAuthGate
          token={adminToken}
          onAuthenticated={async (tok, mail, nextPath) => {
            setAdminToken(tok);
            setAdminEmail(mail);
            setAdminNextPath(nextPath ?? null);
            const result = await fetchNeonState(tok);
            if (result.connected && result.payload && Array.isArray(result.payload.establishments) && result.payload.establishments.length > 0) {
              neonConnectedRef.current = true;
              setDb(result.payload);
              saveDatabase(result.payload);
              notify('Session Superadmin vérifiée — données serveur chargées.', 'success');
            } else {
              notify('Session Superadmin vérifiée.', 'success');
            }
          }}
          onBack={() => navigateUniverse('public')}
        />
      )}
      {universe === 'superadmin' && privateRouteUnlocked && adminToken && (
        <SuperadminPortal
          db={db}
          onUpdateDb={handleUpdateDb}
          onNavigateUniverse={navigateUniverse}
          onNotify={notify}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          authToken={adminToken}
          adminEmail={adminEmail}
          newAdminPath={adminNextPath}
          onConsumeNewAdminPath={() => setAdminNextPath(null)}
          onRefreshDb={refreshServerStateFromServer}
          onLogout={() => {
            void logoutAdminAccount(adminToken);
            setAdminToken(null);
            setAdminEmail('');
            setAdminNextPath(null);
            navigateUniverse('public');
            notify('Déconnecté de l’espace Superadmin.', 'info');
          }}
        />
      )}
      <SalonSignupModal
        open={signupOpen}
        onClose={() => setSignupOpen(false)}
        onNotify={notify}
        onSubmitted={async (token) => {
          if (!token) return;
          const me = await fetchCurrentUser(token);
          if (me.ok && me.user) {
            await applyAuthenticatedUser(token, me.user, me.memberships ?? [], {
              navigate: false,
              checkApplications: false,
            });
          }
          setAccountOpen(true);
        }}
      />
      <UserAccountModal
        open={accountOpen}
        onClose={() => setAccountOpen(false)}
        token={userToken}
        user={userSession?.user ?? null}
        memberships={userSession?.memberships ?? []}
        onNotify={notify}
        onAuthSuccess={handleUserAuthSuccess}
        onLogout={handleUserLogout}
        onRefreshSession={refreshUserSession}
        onEnterSalon={() => {
          setAccountOpen(false);
          setUniverse('salon');
        }}
        onOpenCustomerSpace={() => {
          setAccountOpen(false);
          setUniverse('customer');
        }}
        onOpenSignup={() => setSignupOpen(true)}
      />
      <OfflineBanner />
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </MotionConfig>
  );
}
