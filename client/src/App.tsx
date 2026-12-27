import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';

import { authClient } from './services/auth.service';
import { UserProfile } from './types/auth.types';
import { AppShell, HealthData } from './components/layout/AppShell';
import { getNavItems, isTabId, TabId } from './components/layout/nav';
import { LogoMark } from './components/ui/Logo';
import { apiFetch } from './lib/api';

const LandingPage = lazy(() => import('./pages/LandingPage').then((m) => ({ default: m.LandingPage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const IdentityPage = lazy(() => import('./pages/IdentityPage').then((m) => ({ default: m.IdentityPage })));
const AssetsPage = lazy(() => import('./pages/AssetsPage').then((m) => ({ default: m.AssetsPage })));
const VerifyPage = lazy(() => import('./pages/VerifyPage').then((m) => ({ default: m.VerifyPage })));
const AuditPage = lazy(() => import('./pages/AuditPage').then((m) => ({ default: m.AuditPage })));
const AdminPortalPage = lazy(() => import('./pages/AdminPortalPage').then((m) => ({ default: m.AdminPortalPage })));
const LegalPage = lazy(() => import('./pages/LegalPage').then((m) => ({ default: m.LegalPage })));

// reload pe active tab hash se utha rahe
function tabFromHash(): TabId {
  const raw = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  if (!raw || raw === 'landing' || raw === 'home') {
    return 'landing';
  }
  return isTabId(raw) ? raw : 'dashboard';
}

const LEGAL_TAB_IDS = ['privacy', 'terms', 'security', 'compliance'] as const;
type LegalTabId = (typeof LEGAL_TAB_IDS)[number];
function isLegalTab(tab: string): tab is LegalTabId {
  return (LEGAL_TAB_IDS as readonly string[]).includes(tab);
}

function SessionSplash({ label = 'Verifying session' }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-5 bg-canvas">
      <LogoMark className="h-8 w-8 animate-pulse" />
      <p className="meta">{label}</p>
    </div>
  );
}

export function App() {
  const [health, setHealth] = useState<HealthData | null>(null);
  const [loadingHealth, setLoadingHealth] = useState<boolean>(true);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [checkingAuth, setCheckingAuth] = useState<boolean>(true);
  const [currentTab, setCurrentTab] = useState<TabId>(tabFromHash);
  const [pendingAuthMode, setPendingAuthMode] = useState<'login' | 'register' | null>(null);

  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('authentra_theme');
    if (saved) return saved === 'dark';
    return true;
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    localStorage.setItem('authentra_theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  const toggleTheme = () => setIsDark((prev) => !prev);

  const refreshHealth = () => {
    setLoadingHealth(true);
    apiFetch('/api/health')
      .then((res) => res.json())
      .then((data: HealthData) => {
        setHealth(data);
        setLoadingHealth(false);
      })
      .catch(() => {
        setLoadingHealth(false);
      });
  };

  // cookie se session verify hoga yaha
  useEffect(() => {
    refreshHealth();

    authClient
      .getMe()
      .then((res) => {
        setUser(res.data.user);
        localStorage.setItem('authentra_user', JSON.stringify(res.data.user));
        setCheckingAuth(false);
      })
      .catch(() => {
        localStorage.removeItem('authentra_user');
        setUser(null);
        setCheckingAuth(false);
      });

    const handleAuthChange = () => {
      const stored = localStorage.getItem('authentra_user');
      if (!stored) {
        setUser(null);
        return;
      }
      try {
        setUser(JSON.parse(stored));
      } catch {
        localStorage.removeItem('authentra_user');
        setUser(null);
      }
    };

    window.addEventListener('authentra_auth_change', handleAuthChange);
    return () => window.removeEventListener('authentra_auth_change', handleAuthChange);
  }, []);

  useEffect(() => {
    const onHashChange = () => setCurrentTab(tabFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    const titles: Record<TabId, string> = {
      landing: 'Authentra — Identity & Asset Custody, Proven On-Chain',
      dashboard: 'Overview · Authentra Console',
      identity: 'Identity (W3C DID) · Authentra',
      assets: 'Digital Assets · Authentra',
      verify: 'Dual-Consensus Verifier · Authentra',
      audit: 'Audit Log · Authentra',
      admin: 'Admin Governance · Authentra',
      privacy: 'Privacy Policy · Authentra',
      terms: 'Terms of Service · Authentra',
      security: 'Security Architecture · Authentra',
      compliance: 'Compliance & Standards · Authentra',
    };
    document.title = titles[currentTab] ?? titles.landing;
  }, [currentTab]);

  const navigate = useCallback((tab: TabId) => {
    if (tab === 'landing') {
      if (window.location.hash) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } else if (`#/${tab}` !== window.location.hash) {
      window.location.hash = `/${tab}`;
    }
    setCurrentTab(tab);
    window.scrollTo({ top: 0 });
  }, []);

  const handleLogout = async () => {
    await authClient.logout();
    setUser(null);
    history.replaceState(null, '', window.location.pathname + window.location.search);
    setCurrentTab('landing');
    refreshHealth();
  };

  const roles = user?.roles ?? [];
  const isAdminOrManager = roles.includes('ADMIN') || roles.includes('MANAGER');

  if (checkingAuth) {
    return <SessionSplash />;
  }

  if (isLegalTab(currentTab)) {
    return (
      <Suspense fallback={<SessionSplash label="Loading document" />}>
        <LegalPage
          key={currentTab}
          initialDoc={currentTab}
          onGoHome={() => {
            navigate('landing');
          }}
          onGoToDashboard={user ? () => navigate('dashboard') : undefined}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          onOpenAuth={
            !user
              ? (mode) => {
                  setPendingAuthMode(mode);
                  navigate('landing');
                }
              : undefined
          }
        />
      </Suspense>
    );
  }

  if (currentTab === 'landing' || !user) {
    return (
      <Suspense fallback={<SessionSplash label="Loading" />}>
        <LandingPage
          user={user}
          initialAuthMode={pendingAuthMode}
          onConsumeInitialAuth={() => setPendingAuthMode(null)}
          onGoToDashboard={() => navigate('dashboard')}
          onLoginSuccess={(loggedUser) => {
            setUser(loggedUser);
            navigate('dashboard');
          }}
          isDark={isDark}
          onToggleTheme={toggleTheme}
        />
      </Suspense>
    );
  }

  const navItems = getNavItems(isAdminOrManager);
  // agar hash me koi restricted tab hai toh dashboard pe fallback kar do
  const hasTabAccess = navItems.some((item) => item.id === currentTab);
  const activeTab: TabId = hasTabAccess ? currentTab : 'dashboard';

  const renderPage = () => {
    switch (activeTab) {
      case 'identity':
        return <IdentityPage />;
      case 'assets':
        return <AssetsPage />;
      case 'verify':
        return <VerifyPage />;
      case 'audit':
        return <AuditPage />;
      case 'admin':
        return <AdminPortalPage />;
      default:
        return <DashboardPage user={user} canAdminister={isAdminOrManager} onNavigate={navigate} />;
    }
  };

  return (
    <AppShell
      user={user}
      navItems={navItems}
      currentTab={activeTab}
      onNavigate={navigate}
      onLogout={handleLogout}
      isDark={isDark}
      onToggleTheme={toggleTheme}
      health={health}
      loadingHealth={loadingHealth}
    >
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
          className="flex w-full flex-1 flex-col"
        >
          <Suspense fallback={<div className="skeleton h-[60vh] rounded-xl" />}>{renderPage()}</Suspense>
        </motion.div>
      </AnimatePresence>
    </AppShell>
  );
}
