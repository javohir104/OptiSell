import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, CloudUpload, LogIn, WifiOff } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n';
import { salesApi } from '../../api/sales.api';
import { QUEUE_EVENT, queueCounts, syncQueue } from '../../utils/offline';
import OfflineSalesModal from './OfflineSalesModal';

const EMPTY = { pending: 0, attention: 0, failed: 0, synced: 0, otherUsers: 0 };

/**
 * Thin bar under the header: "no internet", "N sales waiting", "N sales refused — review".
 * Sends the queued offline sales when the connection is back, when the app returns to the
 * foreground and every 30 s while some are waiting (respecting each sale's backoff).
 */
export default function OfflineBar() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [counts, setCounts] = useState(EMPTY);
  const [paused, setPaused] = useState(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const pendingRef = useRef(0);
  // Latest translator and user for async callbacks: changing the language must not restart the
  // listeners / timer (or trigger an extra sync), and a late answer must not show another user's counts.
  const tRef = useRef(t);
  tRef.current = t;
  const userIdRef = useRef(user?.id);
  userIdRef.current = user?.id;

  const refresh = useCallback(async () => {
    const uid = user?.id;
    try {
      const c = await queueCounts(uid);
      if (userIdRef.current !== uid) return;
      pendingRef.current = c.pending;
      setCounts(c);
    } catch { /* storage not readable right now */ }
  }, [user?.id]);

  const send = useCallback(async (force = false) => {
    if (!user?.id) return;
    let res;
    try {
      res = await syncQueue(user.id, salesApi.postQueued, { force, sessionUserId: salesApi.sessionUserId });
    } catch {
      return; // storage error: everything stays where it is, next run tries again
    }
    if (userIdRef.current !== user.id) return; // signed out / switched meanwhile
    const t = tRef.current;
    setPaused(res.paused === 'auth' ? 'auth' : null);
    if (res.sent) toast.success(t('sales.offlineSent', { n: res.sent }));
    if (res.failed?.length) {
      toast.error((x) => (
        <span>
          {t('offq.refusedToast', { n: res.failed.length })}{' '}
          <button type="button" className="font-semibold underline" onClick={() => { toast.dismiss(x.id); setReviewOpen(true); }}>{t('offq.review')}</button>
        </span>
      ), { duration: 10000 });
    }
    refresh();
  }, [user?.id, refresh]);

  useEffect(() => {
    refresh();
    // Connection back / app start: try right away (ignore backoff). Timer and foreground: respect it.
    const on = () => { setOnline(true); send(true); };
    const off = () => setOnline(false);
    const visible = () => { if (document.visibilityState === 'visible' && navigator.onLine) send(); };
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    window.addEventListener(QUEUE_EVENT, refresh);
    document.addEventListener('visibilitychange', visible);
    send(true);
    const timer = setInterval(() => { if (navigator.onLine && pendingRef.current) send(); }, 30_000);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      window.removeEventListener(QUEUE_EVENT, refresh);
      document.removeEventListener('visibilitychange', visible);
      clearInterval(timer);
    };
  }, [send, refresh]);

  const show = !online || counts.pending || counts.failed || counts.otherUsers;
  return (
    <>
      {show ? (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-amber-100 px-4 py-2 text-center text-xs font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200" role="status">
          {!online && <span className="flex items-center gap-1.5"><WifiOff className="h-3.5 w-3.5" /> {t('offline.banner')}</span>}
          {counts.pending > 0 && (
            <span className="flex items-center gap-1.5">
              <CloudUpload className="h-3.5 w-3.5" /> {t('offline.pending', { n: counts.pending })}
              {online && paused !== 'auth' && <button type="button" className="underline" onClick={() => send(true)}>{t('offline.sendNow')}</button>}
            </span>
          )}
          {counts.pending > 0 && paused === 'auth' && (
            <span className="flex items-center gap-1.5"><LogIn className="h-3.5 w-3.5" /> {t('offq.signInAgain')}</span>
          )}
          {counts.failed > 0 && (
            <button type="button" className="flex items-center gap-1.5 text-red-700 underline dark:text-red-300" onClick={() => setReviewOpen(true)}>
              <AlertTriangle className="h-3.5 w-3.5" /> {t('offq.failedBar', { n: counts.failed })}
            </button>
          )}
          {counts.pending > 0 && !counts.failed && (
            <button type="button" className="underline" onClick={() => setReviewOpen(true)}>{t('offq.review')}</button>
          )}
          {counts.otherUsers > 0 && <span>{t('offq.otherUsers', { n: counts.otherUsers })}</span>}
        </div>
      ) : null}
      <OfflineSalesModal open={reviewOpen} onClose={() => setReviewOpen(false)} userId={user?.id} onSyncRequest={() => send(true)} />
    </>
  );
}
