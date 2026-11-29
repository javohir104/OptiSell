import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import Logo from './Logo';
import { useAuth } from '../../context/AuthContext';

/**
 * Frame for admin.optisell.uz: logo, signed-in email and sign-out. No shop menu here,
 * the admin site only has the admin panel. (Admin panel contents: AdminPage.jsx.)
 */
export default function AdminLayout({ fallback = null }) {
  const { user, logout } = useAuth();
  return (
    <div className="min-h-screen">
      <header className="border-b border-zinc-200 dark:border-zinc-800">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2">
            <Logo />
            <span className="rounded-md bg-zinc-100 px-2 py-0.5 text-xs font-semibold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">Admin</span>
          </div>
          <div className="flex min-w-0 items-center gap-3">
            <span className="hidden truncate text-sm text-zinc-500 sm:block">{user?.email}</span>
            <button type="button" onClick={logout} className="btn btn-ghost" aria-label="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:py-8">
        <Suspense fallback={fallback}><Outlet /></Suspense>
      </main>
    </div>
  );
}
