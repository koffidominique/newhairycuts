import React, { useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import type { AppUniverse, HairyCutDatabase } from './types/domain';
import { loadDatabase, saveDatabase } from './services/hairycutStore';
import { fetchNeonState, pushNeonState } from './services/neonSync';
import { logoutAdminAccount } from './services/authClient';
import { PublicPortal, type CartEntry } from './components/public/PublicPortal';
import { CustomerPortal } from './components/customer/CustomerPortal';
import { SalonDashboard } from './components/salon/SalonDashboard';
import { SuperadminPortal } from './components/superadmin/SuperadminPortal';
import { SuperadminAuthGate } from './components/auth/SuperadminAuthGate';
import { ToastHost, type ToastMessage } from './components/ui/MotionPrimitives';
import { OfflineBanner } from './components/shared/PWAControls';
import { SalonSignupModal } from './components/auth/SalonSignupModal';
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
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminEmail, setAdminEmail] = useState<string>('');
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
    try {
      window.localStorage.setItem('hairycut_theme', darkMode ? 'dark' : 'light');
    } catch {
      // Ignore storage error
    }
  }, [darkMode]);

  useEffect(() => {
    let active = true;
    (async () => {
      const result = await fetchNeonState();
      if (!active || !result.connected) return;
      neonConnectedRef.current = true;
      if (result.payload && Array.isArray(result.payload.establishments) && result.payload.establishments.length > 0) {
        setDb(result.payload);
        saveDatabase(result.payload);
      } else {
        await pushNeonState(loadDatabase());
      }
    })();
    return () => {
      active = false;
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
    };
  }, []);

  function handleUpdateDb(next: HairyCutDatabase) {
    setDb(next);
    saveDatabase(next);
    if (!neonConnectedRef.current) return;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
    }
    syncTimerRef.current = window.setTimeout(() => {
      void pushNeonState(next).then((ok) => {
        if (!ok) {
          notify('Synchronisation Neon en attente (copie locale conservée).', 'error');
        }
      });
    }, 450);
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

  return (
    <MotionConfig reducedMotion="user">
      {universe === 'public' && (
        <PublicPortal
          db={db}
          onUpdateDb={handleUpdateDb}
          onNavigateUniverse={setUniverse}
          onOpenSignup={() => setSignupOpen(true)}
          cart={cart}
          onChangeCart={setCart}
          onNotify={notify}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
        />
      )}
      {universe === 'customer' && (
        <CustomerPortal
          db={db}
          onUpdateDb={handleUpdateDb}
          onNavigateUniverse={setUniverse}
          onNotify={notify}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
        />
      )}
      {universe === 'salon' && (
        <SalonDashboard
          db={db}
          initialEstId={preferredEstId}
          initialOperatorId={preferredOperatorId}
          onUpdateDb={handleUpdateDb}
          onNavigateUniverse={setUniverse}
          onNotify={notify}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
        />
      )}
      {universe === 'superadmin' && !adminToken && (
        <SuperadminAuthGate
          token={adminToken}
          onAuthenticated={(tok, mail) => {
            setAdminToken(tok);
            setAdminEmail(mail);
            notify('Session Superadmin vérifiée.', 'success');
          }}
          onBack={() => setUniverse('public')}
        />
      )}
      {universe === 'superadmin' && adminToken && (
        <SuperadminPortal
          db={db}
          onUpdateDb={handleUpdateDb}
          onNavigateUniverse={setUniverse}
          onNotify={notify}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          authToken={adminToken}
          adminEmail={adminEmail}
          onLogout={() => {
            void logoutAdminAccount(adminToken);
            setAdminToken(null);
            setAdminEmail('');
            setUniverse('public');
            notify('Déconnecté de l’espace Superadmin.', 'info');
          }}
        />
      )}
      <SalonSignupModal
        open={signupOpen}
        onClose={() => setSignupOpen(false)}
        db={db}
        onNotify={notify}
        onSuccess={(nextDb, newEstId, newOwnerStaffId) => {
          handleUpdateDb(nextDb);
          setPreferredEstId(newEstId);
          setPreferredOperatorId(newOwnerStaffId);
          setUniverse('salon');
        }}
      />
      <OfflineBanner />
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </MotionConfig>
  );
}
