import { useState, useEffect, lazy, Suspense } from 'react';
import { HashRouter as Router, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { VaultProvider, useVault } from './context/VaultContext';
import Sidebar from './components/Sidebar';
import Spinner from './components/Spinner';
import AnnouncementBanner from './components/AnnouncementBanner';
import UpdateBanner from './components/UpdateBanner';
import WarningModal from './components/WarningModal';
import api from './api';
import { useSwapMotion } from './hooks/useOriginMotion';

import SignIn          from './pages/SignIn';
import Onboarding      from './pages/Onboarding';
import Dashboard       from './pages/Dashboard';
import Settings        from './pages/Settings';
import AccountStatus   from './pages/AccountStatus';
import AccountStanding from './pages/AccountStanding';
import Vault           from './pages/Vault';

// Loaded when first opened: Journal carries the editor, the other two are rarely used.
const Journal    = lazy(() => import('./pages/Journal'));
const ArcStats   = lazy(() => import('./pages/ArcWrapped'));
const AdminPanel = lazy(() => import('./pages/AdminPanel'));

function LoadingScreen() {
  return (
    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16 }}>
      <Spinner size={32} />
      <p style={{ color: 'var(--muted)', fontFamily: 'var(--font-display)', fontSize: 13 }}>Loading ArcJournal...</p>
    </div>
  );
}

function WarningCheck({ children }) {
  const { user } = useAuth();
  const [pendingWarnings, setPending] = useState(null);

  useEffect(() => {
    if (!user) return;
    api.get('/warnings/unacknowledged')
      .then(r => setPending(r.data.warnings || []))
      .catch(() => setPending([]));
  }, [user]);

  if (pendingWarnings === null) return children;
  if (pendingWarnings.length > 0) {
    return (
      <>
        {children}
        <WarningModal warnings={pendingWarnings} onDismiss={() => setPending([])} />
      </>
    );
  }
  return children;
}

function AuthLayout() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (user) {
    if (['suspended', 'terminated', 'deleted'].includes(user.status)) return <Navigate to="/account-status" replace />;
    return <Navigate to={user.onboardingComplete ? '/app' : '/onboarding'} replace />;
  }
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, overflow: 'hidden' }}><Outlet /></div>
    </div>
  );
}

function OnboardingLayout() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/signin" replace />;
  if (['suspended', 'terminated', 'deleted'].includes(user.status)) return <Navigate to="/account-status" replace />;
  if (user.onboardingComplete) return <Navigate to="/app" replace />;
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, overflow: 'hidden' }}><Outlet /></div>
    </div>
  );
}

function MigrationNotice() {
  const { migration, retryMigration, dismissMigration } = useVault();
  if (!migration) return null;
  const bar = (color, glow) => ({
    display: 'flex', alignItems: 'center', gap: 12, padding: '8px 16px', fontSize: 12,
    color, background: glow, borderBottom: '1px solid var(--border)',
  });
  const small = { padding: '3px 10px', fontSize: 12 };
  if (migration.status === 'running') {
    return (
      <div role="status" style={bar('var(--accent)', 'var(--accent-glow)')}>
        Encrypting your older entries ({migration.done} of {migration.total}). Keep ArcJournal open until this finishes.
      </div>
    );
  }
  if (migration.status === 'failed') {
    return (
      <div role="alert" style={bar('var(--error)', 'var(--error-glow)')}>
        <span style={{ flex: 1 }}>{migration.error} Entries that were not encrypted yet are unchanged.</span>
        <button className="btn btn-ghost" style={small} onClick={retryMigration}>Try again</button>
      </div>
    );
  }
  return (
    <div role="status" style={bar('var(--text)', 'var(--success-glow)')}>
      <span style={{ flex: 1 }}>
        Encrypted {migration.count} older {migration.count === 1 ? 'entry' : 'entries'}. An unencrypted backup was saved
        to {migration.backup}. Delete it once you have checked your journal.
      </span>
      {window.electronAPI?.platform !== 'browser' && (
        <button className="btn btn-ghost" style={small} onClick={() => window.electronAPI.backups.reveal(migration.backup)}>Show file</button>
      )}
      <button className="btn btn-ghost" style={small} onClick={dismissMigration}>Done</button>
    </div>
  );
}

// Sidebar order: a page lower in the list comes in from below, a higher one from above.
const NAV_ORDER = ['/app', '/app/journal', '/app/stats', '/app/settings', '/app/account-standing', '/app/admin'];
const byNavOrder = (prev, next) => (NAV_ORDER.indexOf(next) > NAV_ORDER.indexOf(prev) ? 'bottom' : 'top');

function JournalGate() {
  const { state } = useVault();
  const mainRef = useSwapMotion(useLocation().pathname, byNavOrder);
  if (state !== 'unlocked') {
    return (
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, overflow: 'hidden' }}><Vault /></div>
      </div>
    );
  }
  return (
    <WarningCheck>
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <UpdateBanner />
        <AnnouncementBanner />
        <MigrationNotice />
        <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>
          <Sidebar />
          <main ref={mainRef} style={{ flex: 1, display: 'flex', overflow: 'hidden' }}><Outlet /></main>
        </div>
      </div>
    </WarningCheck>
  );
}

function ProtectedLayout() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/signin" replace />;
  if (['suspended', 'terminated', 'deleted'].includes(user.status)) return <Navigate to="/account-status" replace />;
  if (!user.onboardingComplete) return <Navigate to="/onboarding" replace />;
  return (
    <VaultProvider>
      <JournalGate />
    </VaultProvider>
  );
}

function AdminRoute() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user || user.role !== 'admin') return <Navigate to="/app" replace />;
  return <Outlet />;
}

function StatusRoute() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingScreen />;
  if (!user) return <Navigate to="/signin" replace />;
  if (user.status === 'active') return <Navigate to="/app" replace />;
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: 1, overflow: 'hidden' }}><Outlet /></div>
    </div>
  );
}

export default function App() {
  return (
    <Router>
      <AuthProvider>
        <ToastProvider>
          <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
            <Routes>
              <Route element={<AuthLayout />}>
                <Route path="/signin" element={<SignIn />} />
                <Route path="/signup" element={<Navigate to="/signin" replace />} />
              </Route>
              <Route element={<OnboardingLayout />}>
                <Route path="/onboarding" element={<Onboarding />} />
              </Route>
              <Route element={<StatusRoute />}>
                <Route path="/account-status" element={<AccountStatus />} />
              </Route>
              <Route path="/app" element={<ProtectedLayout />}>
                <Route index element={<Dashboard />} />
                <Route path="journal"          element={<Suspense fallback={<LoadingScreen />}><Journal /></Suspense>} />
                <Route path="stats"            element={<Suspense fallback={<LoadingScreen />}><ArcStats /></Suspense>} />
                <Route path="settings"         element={<Settings />} />
                <Route path="account-standing" element={<AccountStanding />} />
                <Route element={<AdminRoute />}>
                  <Route path="admin" element={<Suspense fallback={<LoadingScreen />}><AdminPanel /></Suspense>} />
                </Route>
              </Route>
              <Route path="*" element={<Navigate to="/app" replace />} />
            </Routes>
          </div>
        </ToastProvider>
      </AuthProvider>
    </Router>
  );
}