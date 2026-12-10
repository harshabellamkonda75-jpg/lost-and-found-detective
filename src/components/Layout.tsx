import { useState, type ReactNode } from 'react';
import { Bell, LogOut, Menu, X } from 'lucide-react';
import type { AppPage, NotificationRecord, PublicUser } from '../../shared/types.ts';
import { formatShortDate } from '../lib/format.ts';

interface PublicLayoutProps {
  currentPage: AppPage;
  user: PublicUser | null;
  onNavigate: (page: AppPage, query?: string) => void;
  children: ReactNode;
}

const PUBLIC_NAV: Array<{ label: string; page: AppPage; hash?: string }> = [
  { label: 'Browse', page: 'browse' },
  { label: 'How It Works', page: 'landing', hash: '#how-it-works' },
  { label: 'Report Lost', page: 'report-lost' },
  { label: 'Report Found', page: 'report-found' },
];

export function PublicLayout({ currentPage, user, onNavigate, children }: PublicLayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleLinkClick = (item: { page: AppPage; hash?: string }) => {
    setMobileMenuOpen(false);
    onNavigate(item.page);
    if (item.hash) {
      window.setTimeout(() => {
        const el = document.querySelector(item.hash!);
        el?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#080E1A] text-slate-100">
      {/* Strict 3-zone top navigation bar separated by gap-8 */}
      <header className="sticky top-0 z-40 h-14 border-b border-slate-800/80 bg-[#080E1A]/95 backdrop-blur-sm lg:h-16">
        <div className="mx-auto flex h-full max-w-[1200px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => onNavigate('landing')}
            className="font-display text-sm font-bold tracking-tight text-slate-100 transition-colors hover:text-blue-400 whitespace-nowrap shrink-0 sm:text-[15px]"
          >
            THE LOST &amp; FOUND DETECTIVE
          </button>

          <nav aria-label="Primary navigation" className="hidden items-center gap-7 md:flex">
            {PUBLIC_NAV.map((item) => {
              const active = currentPage === item.page && !item.hash;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => handleLinkClick(item)}
                  className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 hover:underline hover:underline-offset-4 ${
                    active ? 'text-blue-400' : 'text-slate-300 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate(user ? 'dashboard' : 'auth')}
              className="hidden min-h-9 items-center justify-center rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0 md:inline-flex"
            >
              {user ? 'Dashboard' : 'Sign In'}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-public-nav"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-200 transition-colors hover:bg-[#0F1A2E] md:hidden"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav
            id="mobile-public-nav"
            aria-label="Mobile navigation"
            className="border-b border-slate-800 bg-[#0B1324] px-4 py-4 md:hidden"
          >
            <div className="flex flex-col gap-1">
              {PUBLIC_NAV.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => handleLinkClick(item)}
                  className="min-h-11 rounded-md px-3 py-2 text-left text-sm font-medium text-slate-200 hover:bg-[#16233B]"
                >
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate(user ? 'dashboard' : 'auth');
                }}
                className="mt-2 min-h-11 rounded-md bg-blue-600 px-4 py-2 text-center text-sm font-medium text-white hover:bg-blue-500"
              >
                {user ? 'Dashboard' : 'Sign In'}
              </button>
            </div>
          </nav>
        )}
      </header>

      <main id="main-content" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-slate-800/80 bg-[#0B1324]">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
          <div className="space-y-1">
            <p className="font-display text-sm font-semibold text-slate-100">
              THE LOST &amp; FOUND DETECTIVE
            </p>
            <p className="text-xs text-slate-400">
              Campus recovery platform with private verification and administrator-approved handovers.
            </p>
          </div>
          <nav aria-label="Footer navigation" className="flex flex-wrap items-center gap-6 text-xs text-slate-300">
            <button type="button" onClick={() => onNavigate('browse')} className="hover:text-white">
              Browse Catalog
            </button>
            <button type="button" onClick={() => onNavigate('report-lost')} className="hover:text-white">
              Report Lost
            </button>
            <button type="button" onClick={() => onNavigate('report-found')} className="hover:text-white">
              Report Found
            </button>
            <button type="button" onClick={() => onNavigate(user ? 'dashboard' : 'auth')} className="hover:text-white">
              {user ? 'Workspace' : 'Account Access'}
            </button>
          </nav>
        </div>
      </footer>
    </div>
  );
}

interface WorkspaceShellProps {
  currentPage: AppPage;
  pageTitle: string;
  user: PublicUser;
  notifications: NotificationRecord[];
  unreadCount: number;
  onNavigate: (page: AppPage, query?: string) => void;
  onLogout: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  children: ReactNode;
}

const WORKSPACE_LINKS: Array<{ label: string; page: AppPage; adminOnly?: boolean }> = [
  { label: 'Dashboard', page: 'dashboard' },
  { label: 'Report Lost Item', page: 'report-lost' },
  { label: 'Report Found Item', page: 'report-found' },
  { label: 'Browse Items', page: 'browse' },
  { label: 'My Reports', page: 'my-reports' },
  { label: 'AI Match Results', page: 'matches' },
  { label: 'Ownership Verification', page: 'verify' },
  { label: 'Admin Dashboard', page: 'admin', adminOnly: true },
];

export function WorkspaceShell({
  currentPage,
  pageTitle,
  user,
  notifications,
  unreadCount,
  onNavigate,
  onLogout,
  onMarkRead,
  onMarkAllRead,
  children,
}: WorkspaceShellProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const visibleLinks = WORKSPACE_LINKS.filter((link) => !link.adminOnly || user.role === 'admin');

  const selectPage = (page: AppPage, query?: string) => {
    setSidebarOpen(false);
    setNotifOpen(false);
    onNavigate(page, query);
  };

  const sidebarBody = (
    <div className="flex h-full flex-col justify-between p-4">
      <div>
        <button
          type="button"
          onClick={() => selectPage('landing')}
          className="block w-full px-3 py-2 text-left font-display text-xs font-bold tracking-tight text-slate-100 hover:text-blue-400"
        >
          THE LOST &amp; FOUND DETECTIVE
        </button>

        <nav aria-label="Workspace navigation" className="mt-6 flex flex-col gap-1">
          {visibleLinks.map((link) => {
            const active = currentPage === link.page;
            return (
              <button
                key={link.page}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => selectPage(link.page)}
                className={`min-h-10 w-full rounded-md px-3 py-2 text-left text-sm font-medium transition-colors whitespace-nowrap truncate ${
                  active
                    ? 'bg-[#16233B] text-white'
                    : 'text-slate-300 hover:bg-[#0F1A2E] hover:text-slate-100'
                }`}
              >
                {link.label}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="border-t border-slate-800/80 pt-4">
        <div className="px-3">
          <p className="truncate text-sm font-medium text-slate-100">{user.name}</p>
          <p className="mt-0.5 truncate text-xs text-slate-400">
            {user.role === 'admin' ? 'Administrator' : 'Student'} · {user.email}
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="mt-3 flex min-h-10 w-full items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-[#0F1A2E] hover:text-white"
        >
          <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#080E1A] text-slate-100">
      <aside className="hidden w-[252px] shrink-0 border-r border-slate-800/80 bg-[#0B1324] lg:block">
        <div className="sticky top-0 h-screen overflow-y-auto">{sidebarBody}</div>
      </aside>

      {sidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Workspace menu">
          <div className="w-[268px] max-w-[85vw] border-r border-slate-800 bg-[#0B1324]">
            <div className="flex items-center justify-end border-b border-slate-800/80 px-3 py-2">
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close workspace menu"
                className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-300 hover:bg-[#16233B]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="h-[calc(100vh-57px)] overflow-y-auto">{sidebarBody}</div>
          </div>
          <button
            type="button"
            aria-label="Dismiss menu backdrop"
            className="flex-1 bg-slate-950/70"
            onClick={() => setSidebarOpen(false)}
          />
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-800/80 bg-[#080E1A]/95 px-4 backdrop-blur-sm sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open workspace menu"
              className="inline-flex h-10 w-10 items-center justify-center rounded-md text-slate-200 hover:bg-[#0F1A2E] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-sm">
              <button
                type="button"
                onClick={() => selectPage('dashboard')}
                className="hidden text-slate-400 transition-colors hover:text-slate-200 sm:inline whitespace-nowrap shrink-0"
              >
                Workspace
              </button>
              <span className="hidden text-slate-600 sm:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate font-medium text-slate-100">{pageTitle}</span>
            </nav>
          </div>

          <div className="relative flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-expanded={notifOpen}
              aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ''}`}
              className="inline-flex min-h-9 items-center gap-2 rounded-md border border-slate-800 bg-[#0F1A2E] px-3 py-1.5 text-sm text-slate-200 transition-colors hover:bg-[#16233B] whitespace-nowrap shrink-0"
            >
              <Bell className="h-4 w-4 text-slate-300" aria-hidden="true" />
              <span className="font-mono text-xs tabular-nums">{unreadCount}</span>
            </button>

            <button
              type="button"
              onClick={() => selectPage(currentPage === 'report-lost' ? 'report-found' : 'report-lost')}
              className="hidden min-h-9 items-center justify-center rounded-md bg-blue-600 px-4 py-1.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0 sm:inline-flex"
            >
              {currentPage === 'report-lost' ? 'Report Found' : 'Report Lost'}
            </button>

            {notifOpen && (
              <div
                role="region"
                aria-label="Recent notifications"
                className="absolute top-12 right-0 z-50 w-[340px] max-w-[calc(100vw-2rem)] rounded-lg border border-slate-700/80 bg-[#0F1A2E] p-4"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <h2 className="text-sm font-semibold text-slate-100">Notifications</h2>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="text-xs font-medium text-blue-400 hover:text-blue-300"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                {notifications.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    No alerts yet. You will be notified when a potential match or verification update occurs.
                  </p>
                ) : (
                  <ul className="mt-2 max-h-80 divide-y divide-slate-800/80 overflow-y-auto">
                    {notifications.slice(0, 8).map((n) => (
                      <li key={n.notificationId} className="py-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (!n.isRead) onMarkRead(n.notificationId);
                            const q =
                              n.linkPage === 'verify' && n.referenceId
                                ? `matchId=${encodeURIComponent(n.referenceId)}`
                                : undefined;
                            selectPage(n.linkPage, q);
                          }}
                          className="block w-full text-left"
                        >
                          <div className="flex items-baseline justify-between gap-2">
                            <span
                              className={`text-xs font-medium ${
                                n.isRead ? 'text-slate-300' : 'text-white'
                              }`}
                            >
                              {n.title}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums shrink-0">
                              {formatShortDate(n.createdAt)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-slate-400">{n.message}</p>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </header>

        <main id="main-content" className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="mx-auto max-w-[1160px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
