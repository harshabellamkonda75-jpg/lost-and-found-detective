import { useCallback, useEffect, useState } from 'react';
import type { AppPage, NotificationRecord, PublicUser } from '../shared/types.ts';
import { PublicLayout, WorkspaceShell } from './components/Layout.tsx';
import { api, setAuthToken } from './lib/api.ts';
import { AdminPage } from './pages/AdminPage.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { BrowsePage } from './pages/BrowsePage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { MatchesPage } from './pages/MatchesPage.tsx';
import { MyReportsPage } from './pages/MyReportsPage.tsx';
import { ReportFormPage } from './pages/ReportFormPage.tsx';
import { VerifyPage } from './pages/VerifyPage.tsx';

const PATH_TO_PAGE: Record<string, AppPage> = {
  '/': 'landing',
  '/auth': 'auth',
  '/login': 'auth',
  '/register': 'auth',
  '/dashboard': 'dashboard',
  '/report-lost': 'report-lost',
  '/report-found': 'report-found',
  '/browse': 'browse',
  '/my-reports': 'my-reports',
  '/matches': 'matches',
  '/verify': 'verify',
  '/admin': 'admin',
};

const PAGE_TO_PATH: Record<AppPage, string> = {
  landing: '/',
  auth: '/auth',
  dashboard: '/dashboard',
  'report-lost': '/report-lost',
  'report-found': '/report-found',
  browse: '/browse',
  'my-reports': '/my-reports',
  matches: '/matches',
  verify: '/verify',
  admin: '/admin',
};

const PAGE_TITLES: Record<AppPage, string> = {
  landing: 'Home',
  auth: 'Account Access',
  dashboard: 'Dashboard',
  'report-lost': 'Report Lost Item',
  'report-found': 'Report Found Item',
  browse: 'Browse Items',
  'my-reports': 'My Reports',
  matches: 'AI Match Results',
  verify: 'Ownership Verification',
  admin: 'Admin Dashboard',
};

const PROTECTED_PAGES = new Set<AppPage>([
  'dashboard',
  'report-lost',
  'report-found',
  'my-reports',
  'matches',
  'verify',
  'admin',
]);

function readRouteFromWindow(): { page: AppPage; params: URLSearchParams } {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const page = PATH_TO_PAGE[pathname] ?? 'landing';
  return { page, params: new URLSearchParams(window.location.search) };
}

export default function App() {
  const [route, setRoute] = useState<{ page: AppPage; params: URLSearchParams }>(() =>
    readRouteFromWindow()
  );
  const [user, setUser] = useState<PublicUser | null>(null);
  const [returnTarget, setReturnTarget] = useState<{ page: AppPage; query?: string } | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const navigate = useCallback((page: AppPage, query?: string) => {
    const nextUrl = `${PAGE_TO_PATH[page]}${query ? `?${query}` : ''}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.pushState({ page, query }, '', nextUrl);
    }
    setRoute({ page, params: new URLSearchParams(query ?? '') });
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const handlePopState = () => {
      setRoute(readRouteFromWindow());
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const refreshNotifications = useCallback(() => {
    api
      .listNotifications()
      .then((res) => {
        setNotifications(res.notifications);
        setUnreadCount(res.unreadCount);
      })
      .catch(() => {
        // Ignore transient notification refresh failure.
      });
  }, []);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    refreshNotifications();
  }, [user, refreshNotifications]);

  // Enforce authentication gate for protected SPA views while preserving return destination.
  const activePage: AppPage = !user && PROTECTED_PAGES.has(route.page) ? 'auth' : route.page;

  useEffect(() => {
    const label = PAGE_TITLES[activePage];
    document.title =
      activePage === 'landing'
        ? 'The Lost & Found Detective'
        : `${label} — The Lost & Found Detective`;
  }, [activePage]);

  const handleNavigateGuarded = useCallback(
    (page: AppPage, query?: string) => {
      if (!user && PROTECTED_PAGES.has(page)) {
        setReturnTarget({ page, query });
        setAuthNotice(`Sign in or register to open ${PAGE_TITLES[page]}.`);
        navigate('auth');
        return;
      }
      setAuthNotice(null);
      navigate(page, query);
    },
    [user, navigate]
  );

  const handleAuthenticated = (token: string, authedUser: PublicUser) => {
    setAuthToken(token);
    setUser(authedUser);
    setAuthNotice(null);

    if (returnTarget) {
      const target = returnTarget;
      setReturnTarget(null);
      navigate(target.page, target.query);
    } else if (PROTECTED_PAGES.has(route.page)) {
      navigate(route.page, route.params.toString() || undefined);
    } else {
      navigate(authedUser.role === 'admin' ? 'admin' : 'dashboard');
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // Always clear local runtime token even if the server session has already expired.
    }
    setAuthToken(null);
    setUser(null);
    setReturnTarget(null);
    navigate('landing');
  };

  const handleMarkRead = async (id: string) => {
    try {
      await api.markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.notificationId === id ? { ...n, isRead: true } : n))
      );
      setUnreadCount((count) => Math.max(0, count - 1));
    } catch {
      // Keep UI state honest if update failed.
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
    } catch {
      // Keep UI state honest if update failed.
    }
  };

  if (activePage === 'landing') {
    return (
      <PublicLayout currentPage="landing" user={user} onNavigate={handleNavigateGuarded}>
        <LandingPage user={user} onNavigate={handleNavigateGuarded} />
      </PublicLayout>
    );
  }

  if (activePage === 'auth') {
    const notice =
      authNotice ??
      (PROTECTED_PAGES.has(route.page)
        ? `Sign in or create an account to continue to ${PAGE_TITLES[route.page]}.`
        : null);
    return (
      <PublicLayout currentPage="auth" user={user} onNavigate={handleNavigateGuarded}>
        <AuthPage
          onAuthenticated={handleAuthenticated}
          onNavigate={handleNavigateGuarded}
          notice={notice}
        />
      </PublicLayout>
    );
  }

  if (activePage === 'browse' && !user) {
    return (
      <PublicLayout currentPage="browse" user={null} onNavigate={handleNavigateGuarded}>
        <div className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6 lg:px-8">
          <BrowsePage
            user={null}
            initialItemId={route.params.get('item')}
            onNavigate={handleNavigateGuarded}
          />
        </div>
      </PublicLayout>
    );
  }

  // Authenticated 10-page workspace shell
  const currentUser = user!;

  return (
    <WorkspaceShell
      currentPage={activePage}
      pageTitle={PAGE_TITLES[activePage]}
      user={currentUser}
      notifications={notifications}
      unreadCount={unreadCount}
      onNavigate={handleNavigateGuarded}
      onLogout={handleLogout}
      onMarkRead={handleMarkRead}
      onMarkAllRead={handleMarkAllRead}
    >
      {activePage === 'dashboard' && (
        <DashboardPage
          user={currentUser}
          notifications={notifications}
          onMarkRead={handleMarkRead}
          onNavigate={handleNavigateGuarded}
        />
      )}
      {activePage === 'report-lost' && (
        <ReportFormPage
          key="report-lost"
          reportType="lost"
          onNavigate={handleNavigateGuarded}
          onReportSubmitted={refreshNotifications}
        />
      )}
      {activePage === 'report-found' && (
        <ReportFormPage
          key="report-found"
          reportType="found"
          onNavigate={handleNavigateGuarded}
          onReportSubmitted={refreshNotifications}
        />
      )}
      {activePage === 'browse' && (
        <BrowsePage
          user={currentUser}
          initialItemId={route.params.get('item')}
          onNavigate={handleNavigateGuarded}
        />
      )}
      {activePage === 'my-reports' && <MyReportsPage onNavigate={handleNavigateGuarded} />}
      {activePage === 'matches' && (
        <MatchesPage
          user={currentUser}
          onNavigate={handleNavigateGuarded}
          onRefreshNotifications={refreshNotifications}
        />
      )}
      {activePage === 'verify' && (
        <VerifyPage
          user={currentUser}
          initialMatchId={route.params.get('matchId')}
          onNavigate={handleNavigateGuarded}
          onClaimSubmitted={refreshNotifications}
        />
      )}
      {activePage === 'admin' && (
        <AdminPage
          user={currentUser}
          onNavigate={handleNavigateGuarded}
          onRefreshNotifications={refreshNotifications}
        />
      )}
    </WorkspaceShell>
  );
}
