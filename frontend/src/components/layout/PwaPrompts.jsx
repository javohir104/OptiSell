import { useEffect, useState } from 'react';
import { Download, RefreshCw, Share, SquarePlus, X } from 'lucide-react';
import { useI18n } from '../../i18n';
import { isTelegram } from '../../telegram';
import { PWA_EVENT, applyUpdate, canPromptInstall, isIOS, isStandalone, promptInstall, updateReady } from '../../utils/pwa';

const DISMISS_KEY = 'optisell_install_dismissed';
const DISMISS_DAYS = 14;

function dismissedRecently() {
  try {
    const at = Number(localStorage.getItem(DISMISS_KEY));
    return Boolean(at) && Date.now() - at < DISMISS_DAYS * 86400000;
  } catch { return false; }
}

/**
 * Thin bars under the header (like OfflineBar): "new version ready -> Update", and
 * "install OptiSell" (Android / desktop: the browser's dialog; iPhone / iPad: Share instructions).
 * Hidden inside Telegram and when the app already runs installed.
 */
export default function PwaPrompts() {
  const { t } = useI18n();
  const [, setTick] = useState(0);
  const [dismissed, setDismissed] = useState(dismissedRecently);

  useEffect(() => {
    const onChange = () => setTick((n) => n + 1);
    window.addEventListener(PWA_EVENT, onChange);
    return () => window.removeEventListener(PWA_EVENT, onChange);
  }, []);

  const dismiss = () => {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch { /* ignore */ }
    setDismissed(true);
  };

  const showUpdate = updateReady();
  const installable = !isTelegram && !isStandalone() && !dismissed && (canPromptInstall() || isIOS());
  if (!showUpdate && !installable) return null;

  return (
    <>
      {showUpdate && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-brand-600 px-4 py-2 text-center text-xs font-medium text-white" role="status">
          <span>{t('pwa.updateReady')}</span>
          <button type="button" onClick={applyUpdate} className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2.5 py-1 font-semibold hover:bg-white/25">
            <RefreshCw className="h-3.5 w-3.5" /> {t('pwa.update')}
          </button>
        </div>
      )}
      {!showUpdate && installable && (
        <div className="flex items-center gap-3 border-b border-brand-100 bg-brand-50 px-4 py-2.5 text-xs text-brand-900 dark:border-brand-500/20 dark:bg-brand-500/10 dark:text-brand-100">
          <img src="/icons/icon-192.png" alt="" width="32" height="32" className="h-8 w-8 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{t('pwa.installTitle')}</p>
            {canPromptInstall() ? (
              <p className="text-brand-800/80 dark:text-brand-100/70">{t('pwa.installDesc')}</p>
            ) : (
              <p className="text-brand-800/80 dark:text-brand-100/70">
                <Share className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />{t('pwa.iosStep1')}{' '}
                <SquarePlus className="mx-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />{t('pwa.iosStep2')}
              </p>
            )}
          </div>
          {canPromptInstall() && (
            <button type="button" onClick={() => promptInstall().then((outcome) => outcome === 'dismissed' && dismiss())}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white hover:bg-brand-700">
              <Download className="h-3.5 w-3.5" /> {t('pwa.install')}
            </button>
          )}
          <button type="button" onClick={dismiss} aria-label={t('pwa.dismiss')} title={t('pwa.dismiss')}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-brand-800/70 hover:bg-brand-100 dark:text-brand-100/70 dark:hover:bg-brand-500/20">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </>
  );
}
