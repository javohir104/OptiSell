import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import Logo from './Logo';
import { isTelegram } from '../../telegram';
import { HomeRedirect } from './FeatureRoute';
import { isAdminHost } from '../../utils/host';

function FullScreenLoader() {
  return (
    <div className="grid min-h-screen place-items-center">
      <div className="flex flex-col items-center gap-3">
        <Logo />
        <div className="h-1 w-24 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div className="h-full w-1/2 animate-pulse rounded-full bg-brand-500" />
        </div>
      </div>
    </div>
  );
}

function AdminAccessDenied() {
  const { user, logout } = useAuth();
  return (
    <div className="grid min-h-screen place-items-center px-4">
      <div className="card max-w-md p-6 text-center">
        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-400">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">Superadmin ruxsati talab qilinadi</h1>
        <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">
          <span className="font-medium text-zinc-700 dark:text-zinc-200">{user?.email}</span> hisobida superadmin huquqi yo&apos;q.
        </p>
        <div className="mt-5 flex justify-center gap-2">
          <a href="https://app.optisell.uz" className="btn btn-secondary">Ilovaga qaytish</a>
          <button type="button" onClick={logout} className="btn btn-primary">Boshqa hisob bilan kirish</button>
        </div>
      </div>
    </div>
  );
}

export default function ProtectedRoute() {
  const { isAuthenticated, booting } = useAuth();
  const location = useLocation();
  if (booting) return <FullScreenLoader />;
  if (!isAuthenticated) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/**
 * Only for role 'admin'; everyone else is sent back to the dashboard. This only hides the page:
 * the real protection is the backend, which answers 403 to non-admins on every /api/admin call.
 * `denied` replaces the redirect where "/" itself leads back here (admin.optisell.uz).
 */
export function AdminRoute({ denied = null }) {
  const { user } = useAuth();
  if (user?.role !== 'admin') {
    if (isAdminHost()) return <AdminAccessDenied />;
    return denied ?? <Navigate to="/" replace />;
  }
  return <Outlet />;
}

/**
 * "/": on admin.optisell.uz goes to /admin (or /login); otherwise landing for visitors, app for signed-in users.
 */
export function RootRoute({ landing }) {
  const { user, isAuthenticated, booting } = useAuth();
  if (booting) return <FullScreenLoader />;
  if (isAdminHost()) {
    if (!isAuthenticated) return <Navigate to="/login" replace />;
    if (user?.role !== 'admin') return <AdminAccessDenied />;
    return <Navigate to="/admin" replace />;
  }
  if (isAuthenticated) return <HomeRedirect />;
  if (isTelegram) return <Navigate to="/login" replace />;
  return landing;
}

export function GuestRoute() {
  const { user, isAuthenticated, booting } = useAuth();
  if (booting) return <FullScreenLoader />;
  if (isAuthenticated) {
    if (isAdminHost()) return <Navigate to={user?.role === 'admin' ? '/admin' : '/'} replace />;
    return <Navigate to="/" replace />;
  }
  return <Outlet />;
}
