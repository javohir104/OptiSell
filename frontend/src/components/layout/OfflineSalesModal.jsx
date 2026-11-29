import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, CheckCircle2, Clock, RotateCcw, Trash2 } from 'lucide-react';
import Modal from '../common/Modal';
import { Badge, Button } from '../common/ui';
import { useI18n } from '../../i18n';
import { cn } from '../../utils/cn';
import { formatDateTime, formatMoney } from '../../utils/format';
import {
  QUEUE_EVENT, STATUS, discardSale, listSales, reduceSale, resendWithServerTime, retrySale,
} from '../../utils/offline';

const TABS = [
  { id: 'failed', statuses: [STATUS.FAILED] },
  { id: 'pending', statuses: [STATUS.PENDING, STATUS.SYNCING] },
  { id: 'synced', statuses: [STATUS.SYNCED] },
];

/** Product name for a line: from the cart copy, else from the server's stock details. */
const lineName = (rec, productId) =>
  rec.lines?.find((l) => l.productId === productId)?.name
  || rec.lastError?.details?.find?.((d) => d.product_id === productId)?.name
  || productId.slice(0, 8);

/** After a 409: lower quantities / remove lines only (inputs are capped at the original amount). */
function StockFix({ rec, onDone }) {
  const { t } = useI18n();
  const available = Object.fromEntries((rec.lastError?.details || []).map((d) => [d.product_id, Number(d.available)]));
  const [qty, setQty] = useState(() => Object.fromEntries(rec.body.items.map((it) => [
    it.product_id, String(Math.min(it.quantity, available[it.product_id] ?? it.quantity)),
  ])));
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (Object.values(qty).some((v) => String(v).trim() === '')) { toast.error(t('offq.enterQty')); return; }
    setBusy(true);
    try {
      await reduceSale(rec.userId, rec.key, qty);
      onDone();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 space-y-2 rounded-lg border border-zinc-200 p-3 dark:border-zinc-700">
      <p className="text-xs text-zinc-500">{t('offq.fixHint')}</p>
      {rec.body.items.map((it) => (
        <label key={it.product_id} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate" title={lineName(rec, it.product_id)}>{lineName(rec, it.product_id)}</span>
          {available[it.product_id] !== undefined && (
            <span className="text-xs text-zinc-500">{t('offq.available', { n: available[it.product_id] })}</span>
          )}
          <input type="number" inputMode="decimal" min="0" max={it.quantity} step="any"
            className="input num h-8 w-20 text-right" value={qty[it.product_id]}
            aria-label={`${lineName(rec, it.product_id)}: ${t('offq.newQty')}`}
            onChange={(e) => {
              const v = e.target.value === '' ? '' : String(Math.max(0, Math.min(it.quantity, Number(e.target.value))));
              setQty((q) => ({ ...q, [it.product_id]: v }));
            }} />
          <span className="w-10 text-xs text-zinc-500">/ {it.quantity}</span>
        </label>
      ))}
      <div className="flex justify-end">
        <Button size="sm" loading={busy} onClick={save}>{t('offq.saveAndSend')}</Button>
      </div>
    </div>
  );
}

function SaleCard({ rec, onChanged }) {
  const { t } = useI18n();
  const [fixing, setFixing] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const reason = rec.lastError?.reason;

  const act = async (fn) => {
    try { await fn(rec.userId, rec.key); onChanged(); } catch (err) { toast.error(err.message); }
  };

  const tone = rec.status === STATUS.SYNCED ? 'success' : rec.status === STATUS.FAILED ? 'danger' : 'warning';
  const Icon = rec.status === STATUS.SYNCED ? CheckCircle2 : rec.status === STATUS.FAILED ? AlertTriangle : Clock;

  return (
    <li className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {(() => {
            const title = rec.lines?.length ? rec.lines.map((l) => `${l.name} × ${l.quantity}`).join(', ') : rec.label || t('offq.sale');
            return <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100" title={title}>{title}</p>;
          })()}
          <p className="text-xs text-zinc-500">
            {t('offq.soldAt')}: {rec.soldAt ? formatDateTime(rec.soldAt) : '—'}
            {rec.total != null && <> · <span className="num">{formatMoney(rec.total)}</span></>}
            {rec.serverSale?.invoiceNo && <> · {rec.serverSale.invoiceNo}</>}
          </p>
          {rec.status !== STATUS.SYNCED && rec.attempts > 0 && (
            <p className="text-xs text-zinc-500">{t('offq.attempts', { n: rec.attempts })}</p>
          )}
          {rec.lastError && rec.status !== STATUS.SYNCED && (
            <p className={cn('mt-1 text-xs', rec.status === STATUS.FAILED ? 'text-red-600 dark:text-red-400' : 'text-amber-700 dark:text-amber-300')}>
              {reason === 'stock' ? t('offq.reasonStock') : reason === 'clock' ? t('offq.reasonClock') : rec.lastError.message}
            </p>
          )}
        </div>
        <Badge tone={tone} icon={Icon}>{t(`offq.status.${rec.status}`)}</Badge>
      </div>

      {rec.status === STATUS.FAILED && (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => act(retrySale)}>{t('offq.retry')}</Button>
          {reason === 'stock' && !fixing && <Button size="sm" variant="secondary" onClick={() => setFixing(true)}>{t('offq.fix')}</Button>}
          {reason === 'clock' && <Button size="sm" variant="secondary" onClick={() => act(resendWithServerTime)}>{t('offq.useServerTime')}</Button>}
          {confirmDiscard ? (
            <>
              <Button size="sm" variant="danger" icon={Trash2} onClick={() => act(discardSale)}>{t('offq.confirmDiscard')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDiscard(false)}>{t('common.cancel')}</Button>
            </>
          ) : (
            <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setConfirmDiscard(true)}>{t('offq.discard')}</Button>
          )}
        </div>
      )}
      {fixing && <StockFix rec={rec} onDone={() => { setFixing(false); onChanged(); }} />}
    </li>
  );
}

/** Review screen for sales saved on this device: waiting, refused (with actions) and sent. */
export default function OfflineSalesModal({ open, onClose, userId, onSyncRequest }) {
  const { t } = useI18n();
  const [tab, setTab] = useState('failed');
  const [list, setList] = useState({ failed: [], pending: [], synced: [] });

  const load = useCallback(async () => {
    if (!userId) return;
    const all = await listSales(userId);
    setList(Object.fromEntries(TABS.map((x) => [x.id, all.filter((r) => x.statuses.includes(r.status))])));
  }, [userId]);

  useEffect(() => {
    if (!open) return undefined;
    load();
    window.addEventListener(QUEUE_EVENT, load);
    return () => window.removeEventListener(QUEUE_EVENT, load);
  }, [open, load]);

  // Open on the tab that needs attention.
  useEffect(() => {
    if (open) setTab((cur) => (list.failed.length ? 'failed' : list.pending.length ? 'pending' : cur));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, list.failed.length > 0, list.pending.length > 0]);

  const changed = () => { load(); onSyncRequest?.(); };
  const items = list[tab];

  return (
    <Modal open={open} onClose={onClose} title={t('offq.title')} description={t('offq.desc')} size="lg">
      <div className="mb-3 flex gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800" role="tablist">
        {TABS.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)}
            className={cn('flex-1 rounded-md px-2 py-1.5 text-xs font-medium', tab === x.id ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-900 dark:text-zinc-100' : 'text-zinc-500')}>
            {t(`offq.tab.${x.id}`)} ({list[x.id].length})
          </button>
        ))}
      </div>
      {tab === 'pending' && list.pending.length > 0 && (
        <div className="mb-3 flex justify-end"><Button size="sm" onClick={onSyncRequest}>{t('offline.sendNow')}</Button></div>
      )}
      {items.length ? (
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto">
          {items.map((rec) => <SaleCard key={rec.key} rec={rec} onChanged={changed} />)}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed border-zinc-200 px-4 py-6 text-center text-sm text-zinc-500 dark:border-zinc-700">{t('offq.empty')}</p>
      )}
    </Modal>
  );
}
