/**
 * /admin (and admin.optisell.uz) — Superadmin panel.
 * Reachable only for role 'admin' (AdminRoute + hidden menu item), and every request is checked
 * again on the backend (role 'admin' in the database), so bypassing the UI gets a 403.
 */
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import {
  Activity,
  AlertTriangle,
  Ban,
  CalendarPlus,
  CheckCircle2,
  Copy,
  CreditCard,
  DatabaseBackup,
  Download,
  FileClock,
  FileUp,
  LayoutDashboard,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Store,
  TrendingUp,
  Unlock,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorState, Select, StatCard, TableSkeleton } from '../components/common/ui';
import { CountBarChart, MoneyTrendChart } from '../components/charts/charts';
import { API_URL, getErrorMessage } from '../api/axios';
import { adminApi } from '../api/admin.api';
import { useAuth } from '../context/AuthContext';
import { formatDateTime, formatMoney, formatNumber } from '../utils/format';
import { cn } from '../utils/cn';
import { sentryClientStatus } from '../utils/sentry';

const PLAN_TONE = { free: 'neutral', pro: 'info', max: 'success' };
const STATUS_TONE = { paid: 'success', pending: 'warning', cancelled: 'danger' };
const STATUS_LABEL = { paid: "To'langan", pending: 'Kutilmoqda', cancelled: 'Bekor qilingan' };
const HEALTH_TONE = { ok: 'success', warning: 'warning', degraded: 'danger' };
const HEALTH_LABEL = { ok: 'Barqaror (OK)', warning: 'Ogohlantirish', degraded: 'Nosozlik' };

const ACTION_LABEL = {
  'admin.login': 'Admin kirdi',
  'admin.login_failed': "Noto'g'ri parol",
  'admin.login_refused': 'Admin emas — rad etildi',
  'admin.created': 'Admin yaratildi (.env)',
  'role.grant': 'Admin huquqi berildi',
  'role.revoke': 'Admin huquqi olindi',
  'user.update': "Foydalanuvchi o'zgartirildi",
  'user.block': "Do'kon bloklandi",
  'user.unblock': "Do'kon blokdan chiqarildi",
  'plan.update': "Tarif o'zgartirildi / uzaytirildi",
  'user.reset_link': 'Parol tiklash havolasi yaratildi',
  'backup.create': 'Backup yaratildi',
  'backup.download': 'Backup yuklab olindi',
  'backup.verify': 'Backup tiklab tekshirildi',
  'backup.restore': 'Backup tiklandi',
};

function actionTone(action) {
  if (action === 'admin.login' || action === 'user.unblock' || action === 'backup.restore') return 'success';
  if (action.includes('fail') || action.includes('refused') || action === 'user.block') return 'danger';
  if (action === 'plan.update' || action === 'backup.verify') return 'info';
  return 'neutral';
}

function daysLeft(expiresAt) {
  if (!expiresAt) return null;
  const diff = Math.ceil((Date.parse(expiresAt) - Date.now()) / 86_400_000);
  return diff;
}

function formatUptime(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}k ${h}s ${m}d`;
  if (h > 0) return `${h}s ${m}d`;
  return `${m} daq`;
}

/** Load data with loading / error state; reload() refetches. */
function useLoad(fn, deps) {
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true, error: null }));
    fn()
      .then((data) => setState({ data, loading: false, error: null }))
      .catch((error) => setState({ data: null, loading: false, error }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

function SimpleTable({ cols, rows, loading, empty = "Ma'lumot yo'q", onRow }) {
  if (loading) return <TableSkeleton rows={5} cols={cols.length} />;
  if (!rows?.length) return <EmptyState title={empty} className="py-10" />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-zinc-100 text-xs uppercase tracking-wide text-zinc-500 dark:border-zinc-800">
          <tr>{cols.map(([h]) => <th key={h} className="whitespace-nowrap px-4 py-2.5 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {rows.map((r, i) => (
            <tr
              key={r.id ?? r.name ?? i}
              onClick={onRow ? () => onRow(r) : undefined}
              className={cn(onRow && 'cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900')}
            >
              {cols.map(([h, render]) => (
                <td key={h} className="whitespace-nowrap px-4 py-2.5 text-zinc-700 dark:text-zinc-300">{render(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Pager({ meta, page, setPage }) {
  if (!meta || meta.total_pages <= 1) return null;
  return (
    <div className="flex items-center justify-between border-t border-zinc-100 px-4 py-3 text-sm text-zinc-500 dark:border-zinc-800">
      <span>Jami {formatNumber(meta.total)}</span>
      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Oldingi</Button>
        <span>{page} / {meta.total_pages}</span>
        <Button variant="secondary" size="sm" disabled={page >= meta.total_pages} onClick={() => setPage(page + 1)}>Keyingi</Button>
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------- Overview
function RangePicker({ days, setDays }) {
  return (
    <Select aria-label="Davr" value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-36">
      <option value={7}>7 kun</option>
      <option value={30}>30 kun</option>
      <option value={90}>90 kun</option>
      <option value={365}>1 yil</option>
    </Select>
  );
}

const isoDay = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const rangeOf = (days) => ({ from: isoDay(new Date(Date.now() - (days - 1) * 86400000)), to: isoDay(new Date()) });

function OverviewTab() {
  const [days, setDays] = useState(30);
  const range = rangeOf(days);
  const interval = days > 120 ? 'month' : days > 31 ? 'week' : 'day';
  const ov = useLoad(() => adminApi.overview(range), [days]);
  const ch = useLoad(() => adminApi.chart({ ...range, interval }), [days]);
  const tr = useLoad(() => adminApi.traffic(range), [days]);

  if (ov.error) return <ErrorState message={getErrorMessage(ov.error)} onRetry={ov.reload} />;
  const d = ov.data;
  const series = (ch.data?.series || []).map((r) => ({ ...r, date: r.period }));
  const shops = d?.shops || {};
  const mrr = d?.mrr || {};

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-500">Test/demo akkauntlar va &quot;test&quot; to&apos;lovlar statistikaga kirmaydi.</p>
        <RangePicker days={days} setDays={setDays} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="MRR (Oylik takroriy)"
          icon={TrendingUp}
          loading={ov.loading}
          value={formatMoney(mrr.amount ?? 0)}
          hint={d && `ARR ${formatMoney(mrr.arr ?? 0)} · ${mrr.paying_shops ?? 0} ta to'laydigan do'kon`}
        />
        <StatCard
          label="Do'konlar (Jami / Yangi)"
          icon={Store}
          loading={ov.loading}
          value={formatNumber(shops.total ?? d?.users.total)}
          hint={d && `+${shops.new_in_range ?? d.users.registered_in_range} shu davrda · bugun +${shops.new_today ?? d.users.registered_today} · blok ${shops.blocked ?? 0}`}
        />
        <StatCard
          label="Faol do'konlar (7 kun)"
          icon={UserCheck}
          loading={ov.loading}
          value={formatNumber(shops.active_last_7_days ?? d?.users.active_last_7_days)}
          hint={d && `24s: ${shops.active_last_24h ?? d.users.active_last_24h} · 30k: ${shops.active_last_30_days ?? d.users.active_last_30_days} · sotuvli: ${shops.with_sales_in_range ?? 0}`}
        />
        <StatCard
          label="Daromad (shu davr)"
          icon={Wallet}
          loading={ov.loading}
          value={formatMoney(d?.revenue.range.amount)}
          hint={d && `${d.revenue.range.sales} ta to'lov · jami ${formatMoney(d.revenue.all_time.amount)}`}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Pro / Max (amalda)"
          tone="neutral"
          loading={ov.loading}
          value={d && `${d.users.pro} / ${d.users.max}`}
          hint={d && `${d.users.paying} to'lagan · ${d.users.trial} sinov · ${d.users.free} free`}
        />
        <StatCard
          label="ARPU (O'rtacha chek / oy)"
          tone="neutral"
          loading={ov.loading}
          value={formatMoney(mrr.arpu ?? 0)}
          hint={d && `Pro MRR: ${formatMoney(mrr.by_plan?.pro?.mrr ?? 0)} · Max MRR: ${formatMoney(mrr.by_plan?.max?.mrr ?? 0)}`}
        />
        <StatCard
          label="Hozir onlayn"
          tone="neutral"
          loading={ov.loading}
          value={d && formatNumber(d.online.visitors_online)}
          hint={d && `${d.online.users_online} kirgan do'kon · ${d.visitors.today.page_views} ko'rish bugun`}
        />
        <StatCard
          label="To'lovlar holati"
          tone="neutral"
          loading={ov.loading}
          value={d && `${d.revenue.payments_by_status.paid.count} / ${d.revenue.payments_by_status.pending.count} / ${d.revenue.payments_by_status.cancelled.count}`}
          hint="to'langan / kutilmoqda / bekor"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Daromad" subtitle="Click / Payme orqali tasdiqlangan to'lovlar" />
          <div className="p-4">
            {ch.loading ? <TableSkeleton rows={4} cols={1} /> : <MoneyTrendChart data={series} series={[{ key: 'revenue', label: 'Daromad', colorKey: 'revenue' }]} height={240} />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Yangi do'konlar" subtitle="Kunlik / haftalik ro'yxatdan o'tishlar" />
          <div className="p-4">
            {ch.loading ? <TableSkeleton rows={4} cols={1} /> : <CountBarChart data={series} dataKey="registrations" label="Yangi do'kon" height={240} />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Tashrifchilar" subtitle="Unikal brauzerlar" />
          <div className="p-4">
            {ch.loading ? <TableSkeleton rows={4} cols={1} /> : <CountBarChart data={series} dataKey="unique_visitors" label="Tashrifchi" colorKey="revenue" height={240} />}
          </div>
        </Card>
        <Card>
          <CardHeader title="Eng ko'p ochilgan sahifalar" />
          <SimpleTable
            loading={tr.loading}
            rows={tr.data?.top_pages}
            empty="Hali tashrif yo'q"
            cols={[
              ['Sahifa', (r) => <span className="font-mono text-xs">{r.path}</span>],
              ["Ko'rish", (r) => formatNumber(r.page_views)],
              ['Tashrifchi', (r) => formatNumber(r.unique_visitors)],
            ]}
          />
        </Card>
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------- Shops (Do'konlar)
function ShopDetail({ id, onClose, onChanged }) {
  const u = useLoad(() => adminApi.user(id), [id]);
  const [busy, setBusy] = useState('');
  const [planForm, setPlanForm] = useState({ plan: 'pro', months: '1', days: '', note: '' });
  const [blockReason, setBlockReason] = useState('');

  useEffect(() => {
    if (u.data) {
      setPlanForm((prev) => ({ ...prev, plan: u.data.plan === 'free' ? 'pro' : u.data.plan }));
      setBlockReason(u.data.blocked_reason || '');
    }
  }, [u.data]);

  const toggleTest = async () => {
    setBusy('test');
    try {
      await adminApi.setTestAccount(id, !u.data.is_test_account);
      toast.success('Saqlandi');
      u.reload();
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const toggleBlock = async () => {
    const blocking = u.data.is_active !== false;
    if (blocking && !window.confirm(`${u.data.business_name || u.data.full_name} do'konini bloklaysizmi? Egasi va sotuvchilari kira olmay qoladi.`)) {
      return;
    }
    setBusy('block');
    try {
      await adminApi.setBlocked(id, !blocking, blocking ? (blockReason.trim() || null) : null);
      toast.success(blocking ? "Do'kon bloklandi" : "Do'kon blokdan chiqarildi");
      u.reload();
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const handlePlanSubmit = async (e) => {
    e.preventDefault();
    setBusy('plan');
    try {
      const payload = { plan: planForm.plan };
      if (planForm.plan !== 'free') {
        if (planForm.days) payload.days = Number(planForm.days);
        else payload.months = Number(planForm.months || 1);
      }
      if (planForm.note.trim()) payload.note = planForm.note.trim();
      await adminApi.updatePlan(id, payload);
      toast.success('Tarif yangilandi');
      setPlanForm((p) => ({ ...p, note: '', days: '' }));
      u.reload();
      onChanged();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setBusy('');
    }
  };

  const d = u.data;
  const remaining = d ? daysLeft(d.plan_expires_at) : null;

  return (
    <Card className="card-pad space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold text-zinc-900 dark:text-zinc-50">{d?.business_name || d?.full_name || '…'}</h3>
            {d && (
              <Badge tone={d.is_active === false ? 'danger' : 'success'}>
                {d.is_active === false ? 'Bloklangan' : 'Faol'}
              </Badge>
            )}
          </div>
          <p className="truncate text-sm text-zinc-500">{d?.full_name} · {d?.email}</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose}>Yopish</Button>
      </div>

      {u.error && <ErrorState message={getErrorMessage(u.error)} onRetry={u.reload} />}

      {d && (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-zinc-500">Tarif</dt>
            <dd className="flex flex-wrap items-center gap-1">
              <Badge tone={PLAN_TONE[d.plan]}>{d.plan.toUpperCase()}</Badge>
              {d.is_trial && <span className="text-xs text-zinc-500">sinov</span>}
            </dd>
            <dt className="text-zinc-500">Tugaydi</dt>
            <dd>
              {d.plan_expires_at ? (
                <>
                  {formatDateTime(d.plan_expires_at)}
                  {remaining !== null && <span className={cn('ml-1 text-xs', remaining <= 3 ? 'text-red-500' : 'text-zinc-500')}>({remaining} kun)</span>}
                </>
              ) : '—'}
            </dd>
            <dt className="text-zinc-500">Telefon</dt><dd>{d.phone || '—'}</dd>
            <dt className="text-zinc-500">Manzil</dt><dd className="truncate" title={d.shop_location?.address || ''}>{d.shop_location?.address || '—'}</dd>
            <dt className="text-zinc-500">Ro&apos;yxatdan</dt><dd>{formatDateTime(d.registered_at)}</dd>
            <dt className="text-zinc-500">Oxirgi faollik</dt><dd>{d.last_active_at ? formatDateTime(d.last_active_at) : '—'}</dd>
            <dt className="text-zinc-500">Mahsulot / Xodim</dt><dd>{formatNumber(d.usage.products)} ta · {formatNumber(d.usage.staff)} xodim</dd>
            <dt className="text-zinc-500">Sotuvlar</dt><dd>{formatNumber(d.usage.sales)} · {formatMoney(d.usage.sales_total)}</dd>
            <dt className="text-zinc-500">To&apos;lagan</dt><dd>{d.payments.paid_count} ta · {formatMoney(d.payments.paid_total)}</dd>
          </dl>

          {d.is_active === false && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300">
              <div className="font-medium">Bloklangan: {d.blocked_at ? formatDateTime(d.blocked_at) : ''}</div>
              {d.blocked_reason && <div className="mt-0.5">Sabab: {d.blocked_reason}</div>}
            </div>
          )}

          {d.role === 'user' && (
            <form onSubmit={handlePlanSubmit} className="space-y-2.5 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                <CalendarPlus className="h-3.5 w-3.5" /> Tarifni uzaytirish / o&apos;zgartirish
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Select aria-label="Yangi tarif" value={planForm.plan} onChange={(e) => setPlanForm((p) => ({ ...p, plan: e.target.value }))}>
                  <option value="free">FREE (Bepul)</option>
                  <option value="pro">PRO</option>
                  <option value="max">MAX</option>
                </Select>
                {planForm.plan !== 'free' && (
                  <Select aria-label="Muddat" value={planForm.months} onChange={(e) => setPlanForm((p) => ({ ...p, months: e.target.value, days: '' }))}>
                    <option value="1">+1 oy</option>
                    <option value="3">+3 oy</option>
                    <option value="6">+6 oy</option>
                    <option value="12">+12 oy</option>
                  </Select>
                )}
              </div>
              {planForm.plan !== 'free' && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min="1"
                    max="365"
                    className="input text-xs"
                    placeholder="Yoki kun (ixtiyoriy)"
                    value={planForm.days}
                    onChange={(e) => setPlanForm((p) => ({ ...p, days: e.target.value }))}
                  />
                  <input
                    className="input text-xs"
                    placeholder="Izoh (ixtiyoriy)"
                    value={planForm.note}
                    onChange={(e) => setPlanForm((p) => ({ ...p, note: e.target.value }))}
                  />
                </div>
              )}
              <Button type="submit" size="sm" className="w-full" loading={busy === 'plan'}>
                Tarifni saqlash
              </Button>
            </form>
          )}

          {d.role === 'user' && (
            <div className="space-y-2 rounded-xl border border-zinc-200 p-3 dark:border-zinc-800">
              <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Kirishni boshqarish</div>
              {d.is_active !== false && (
                <input
                  className="input text-xs"
                  placeholder="Bloklash sababi (ixtiyoriy)"
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                />
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant={d.is_active === false ? 'primary' : 'secondary'}
                  size="sm"
                  icon={d.is_active === false ? Unlock : Ban}
                  loading={busy === 'block'}
                  className={d.is_active !== false ? 'text-red-600 hover:text-red-700 dark:text-red-400' : ''}
                  onClick={toggleBlock}
                >
                  {d.is_active === false ? 'Blokdan chiqarish' : "Do'konni bloklash"}
                </Button>
                <Button variant="secondary" size="sm" loading={busy === 'test'} onClick={toggleTest}>
                  {d.is_test_account ? 'Haqiqiy akkaunt' : 'Test deb belgilash'}
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={async () => {
                try {
                  const link = await adminApi.resetLink(id);
                  const url = `${window.location.origin}${link.path}`;
                  try {
                    await navigator.clipboard.writeText(url);
                    toast.success('Parol tiklash havolasi nusxalandi (24 soat)');
                  } catch {
                    window.prompt('Havola (24 soat):', url);
                  }
                } catch (err) {
                  toast.error(getErrorMessage(err));
                }
              }}
            >
              Parol tiklash havolasi
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}

function ShopsTab() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [plan, setPlan] = useState('');
  const [status, setStatus] = useState('all');
  const [test, setTest] = useState('exclude');
  const [sort, setSort] = useState('last_active_at');
  const [selected, setSelected] = useState(null);

  const list = useLoad(
    () => adminApi.users({
      page,
      limit: 20,
      role: 'user',
      status,
      test,
      sort,
      order: sort === 'business_name' ? 'asc' : 'desc',
      ...(q && { search: q }),
      ...(plan && { plan }),
    }),
    [page, q, plan, status, test, sort],
  );

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
      <Card>
        <form
          className="flex flex-wrap gap-2 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setQ(search.trim());
          }}
        >
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input className="input pl-9" placeholder="Do'kon nomi, egasi, email, telefon" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select aria-label="Tarif" value={plan} onChange={(e) => { setPage(1); setPlan(e.target.value); }} className="w-32">
            <option value="">Barcha tariflar</option>
            <option value="free">Free</option>
            <option value="pro">Pro</option>
            <option value="max">Max</option>
          </Select>
          <Select aria-label="Holat" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} className="w-32">
            <option value="all">Hammasi</option>
            <option value="active">Faol</option>
            <option value="blocked">Bloklangan</option>
          </Select>
          <Select aria-label="Test" value={test} onChange={(e) => { setPage(1); setTest(e.target.value); }} className="w-36">
            <option value="exclude">Haqiqiy do&apos;konlar</option>
            <option value="include">Test bilan birga</option>
            <option value="only">Faqat test</option>
          </Select>
          <Select aria-label="Saralash" value={sort} onChange={(e) => { setPage(1); setSort(e.target.value); }} className="w-40">
            <option value="last_active_at">Oxirgi faollik</option>
            <option value="created_at">Yangi do&apos;konlar</option>
            <option value="plan_expires_at">Tarif tugashi</option>
            <option value="business_name">Nomi bo&apos;yicha</option>
          </Select>
          <Button type="submit" variant="secondary">Qidirish</Button>
        </form>

        {list.error ? (
          <ErrorState message={getErrorMessage(list.error)} onRetry={list.reload} />
        ) : (
          <SimpleTable
            loading={list.loading}
            rows={list.data?.data}
            empty="Do'konlar topilmadi"
            onRow={(r) => setSelected(r.id)}
            cols={[
              [
                "Do'kon / Egasi",
                (r) => (
                  <div>
                    <div className="font-medium text-zinc-900 dark:text-zinc-100">{r.business_name || r.full_name}</div>
                    <div className="text-xs text-zinc-500">{r.full_name} · {r.email}</div>
                  </div>
                ),
              ],
              [
                'Tarif',
                (r) => {
                  const left = daysLeft(r.plan_expires_at);
                  return (
                    <div>
                      <div className="flex items-center gap-1">
                        <Badge tone={PLAN_TONE[r.plan]}>{r.plan.toUpperCase()}</Badge>
                        {r.is_trial && <span className="text-xs text-zinc-500">sinov</span>}
                      </div>
                      {r.plan !== 'free' && r.plan_expires_at && (
                        <div className={cn('mt-0.5 text-[11px]', left !== null && left <= 3 ? 'text-red-500' : 'text-zinc-400')}>
                          {left !== null ? `${left} kun qoldi` : formatDateTime(r.plan_expires_at)}
                        </div>
                      )}
                    </div>
                  );
                },
              ],
              [
                'Holat',
                (r) => (
                  <div className="flex items-center gap-1">
                    <Badge tone={r.is_active === false ? 'danger' : 'success'}>
                      {r.is_active === false ? 'Bloklangan' : 'Faol'}
                    </Badge>
                    {r.is_test_account && <Badge>test</Badge>}
                  </div>
                ),
              ],
              ['Oxirgi faollik', (r) => (r.last_active_at ? formatDateTime(r.last_active_at) : '—')],
              ["To'lagan", (r) => formatMoney(r.payments.paid_total)],
            ]}
          />
        )}
        <Pager meta={list.data?.meta} page={page} setPage={setPage} />
      </Card>

      {selected ? (
        <ShopDetail id={selected} onClose={() => setSelected(null)} onChanged={list.reload} />
      ) : (
        <Card className="card-pad text-sm text-zinc-500">
          Batafsil ma&apos;lumot, tarifni uzaytirish yoki bloklash uchun ro&apos;yxatdan do&apos;konni tanlang.
        </Card>
      )}
    </div>
  );
}

// --------------------------------------------------------------------------- Payments
function PaymentsTab() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [provider, setProvider] = useState('');
  const [test, setTest] = useState('exclude');

  const list = useLoad(
    () => adminApi.payments({
      page,
      limit: 20,
      test,
      ...(q && { search: q }),
      ...(status && { status }),
      ...(provider && { provider }),
    }),
    [page, q, status, provider, test],
  );
  const meta = list.data?.meta;

  return (
    <Card>
      <form
        className="flex flex-wrap items-center gap-2 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(search.trim());
        }}
      >
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input className="input pl-9" placeholder="#buyurtma, email, do'kon, txn ID" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select aria-label="Holat" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }} className="w-36">
          <option value="">Barcha holatlar</option>
          <option value="paid">To&apos;langan</option>
          <option value="pending">Kutilmoqda</option>
          <option value="cancelled">Bekor qilingan</option>
        </Select>
        <Select aria-label="Tizim" value={provider} onChange={(e) => { setPage(1); setProvider(e.target.value); }} className="w-36">
          <option value="">Barcha tizimlar</option>
          <option value="click">Click</option>
          <option value="payme">Payme</option>
          <option value="points">Ball</option>
          <option value="contest">Tanlov</option>
          <option value="test">Test</option>
        </Select>
        <Select aria-label="Test" value={test} onChange={(e) => { setPage(1); setTest(e.target.value); }} className="w-40">
          <option value="exclude">Faqat haqiqiy</option>
          <option value="include">Hammasi</option>
          <option value="only">Faqat test</option>
        </Select>
        <Button type="submit" variant="secondary">Qidirish</Button>
        {meta && (
          <span className="ml-auto text-sm text-zinc-500">
            Haqiqiy daromad: <b className="text-zinc-900 dark:text-zinc-100">{formatMoney(meta.real_paid_total)}</b> ({meta.real_paid_count} ta)
          </span>
        )}
      </form>
      {list.error ? (
        <ErrorState message={getErrorMessage(list.error)} onRetry={list.reload} />
      ) : (
        <SimpleTable
          loading={list.loading}
          rows={list.data?.data}
          empty="To'lovlar yo'q"
          cols={[
            ['№', (r) => `#${r.order_no}`],
            [
              "Do'kon / Foydalanuvchi",
              (r) => (
                <div>
                  <div>{r.user.business_name || r.user.full_name}</div>
                  <div className="text-xs text-zinc-500">{r.user.email}</div>
                </div>
              ),
            ],
            ['Tarif', (r) => `${r.plan.toUpperCase()} · ${r.months} oy`],
            ['Summa', (r) => formatMoney(r.amount)],
            ['Tizim', (r) => <>{r.provider}{r.is_test && <Badge className="ml-1">test</Badge>}</>],
            ['Holat', (r) => <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status] || r.status}</Badge>],
            ['Yaratilgan', (r) => formatDateTime(r.created_at)],
            ["To'langan", (r) => (r.paid_at ? formatDateTime(r.paid_at) : '—')],
          ]}
        />
      )}
      <Pager meta={meta} page={page} setPage={setPage} />
    </Card>
  );
}

// --------------------------------------------------------------------------- Online
function OnlineTab() {
  const live = useLoad(() => adminApi.activeUsers({ minutes: 5 }), []);
  useEffect(() => {
    const id = setInterval(live.reload, 15000);
    return () => clearInterval(id);
  }, [live.reload]);
  const d = live.data;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="Onlayn tashrifchilar (5 daq)" icon={Activity} loading={!d && live.loading} value={formatNumber(d?.visitors_online)} hint="har 15 soniyada yangilanadi" />
        <StatCard label="Onlayn do'konlar" icon={UserCheck} loading={!d && live.loading} value={formatNumber(d?.users_online)} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="Faol do'konlar" />
          <SimpleTable
            loading={!d && live.loading}
            rows={d?.users}
            empty="Hozir hech kim yo'q"
            cols={[
              ["Do'kon / Foydalanuvchi", (r) => <div><div>{r.business_name || r.full_name}</div><div className="text-xs text-zinc-500">{r.email}</div></div>],
              ['Oxirgi', (r) => formatDateTime(r.last_active_at)],
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Hozir ochiq sahifalar" />
          <SimpleTable
            loading={!d && live.loading}
            rows={d?.current_pages}
            empty="Hozir hech kim yo'q"
            cols={[
              ['Sahifa', (r) => <span className="font-mono text-xs">{r.path}</span>],
              ['Tashrifchi', (r) => formatNumber(r.visitors)],
            ]}
          />
        </Card>
      </div>
    </div>
  );
}

// --------------------------------------------------------------------------- Audit
function AuditTab() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [action, setAction] = useState('');

  const list = useLoad(
    () => adminApi.auditLog({ page, limit: 30, ...(action && { action }), ...(q && { search: q }) }),
    [page, action, q],
  );

  return (
    <Card>
      <form
        className="flex flex-wrap gap-2 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(search.trim());
        }}
      >
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
          <input className="input pl-9" placeholder="Email, IP, tafsilotlar..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Select aria-label="Hodisa" value={action} onChange={(e) => { setPage(1); setAction(e.target.value); }} className="w-52">
          <option value="">Barcha hodisalar</option>
          {Object.entries(ACTION_LABEL).map(([k, label]) => (
            <option key={k} value={k}>{label}</option>
          ))}
        </Select>
        <Button type="submit" variant="secondary">Qidirish</Button>
      </form>
      {list.error ? (
        <ErrorState message={getErrorMessage(list.error)} onRetry={list.reload} />
      ) : (
        <SimpleTable
          loading={list.loading}
          rows={list.data?.data}
          empty="Audit yozuvlari yo'q"
          cols={[
            ['Vaqt', (r) => formatDateTime(r.created_at)],
            ['Hodisa', (r) => <Badge tone={actionTone(r.action)}>{ACTION_LABEL[r.action] || r.action}</Badge>],
            ['Admin', (r) => r.admin_email || '—'],
            ['Tafsilot', (r) => <span className="max-w-md truncate block text-xs text-zinc-500">{r.details?.email || r.details?.name || (r.details && Object.keys(r.details).length ? JSON.stringify(r.details) : '—')}</span>],
            ['IP', (r) => r.ip || '—'],
          ]}
        />
      )}
      <Pager meta={list.data?.meta} page={page} setPage={setPage} />
    </Card>
  );
}

// --------------------------------------------------------------------------- Backups (Verify & Restore)
function VerifyReportCard({ report, onClose }) {
  if (!report) return null;
  const entries = Object.entries(report.collections || {});
  return (
    <Card className={cn('card-pad border', report.ok ? 'border-emerald-200 dark:border-emerald-900/60' : 'border-red-200 dark:border-red-900/60')}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          {report.ok ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <AlertTriangle className="h-5 w-5 text-red-600" />}
          <div>
            <div className="font-semibold text-zinc-900 dark:text-zinc-50">
              Tiklab ko&apos;rish natijasi: {report.ok ? 'Yaroqli' : 'Xatolik aniqlandi'}
            </div>
            <div className="text-xs text-zinc-500">
              Manba: {report.name || 'Yuklangan JSON fayl'} · Jami {formatNumber(report.total_rows)} qator · {report.duration_ms} ms
            </div>
          </div>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose}>Yopish</Button>
      </div>

      {report.errors?.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-red-600 dark:text-red-400">
          {report.errors.map((e, i) => <li key={i}>{e}</li>)}
        </ul>
      )}
      {report.warnings?.length > 0 && (
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-amber-600 dark:text-amber-400">
          {report.warnings.map((w, i) => <li key={i}>{w}</li>)}
        </ul>
      )}

      {entries.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {entries.map(([name, count]) => (
            <div key={name} className="rounded-lg bg-zinc-50 px-2.5 py-2 text-xs dark:bg-zinc-900">
              <div className="truncate font-mono text-zinc-500">{name}</div>
              <div className="mt-0.5 font-semibold text-zinc-900 dark:text-zinc-100">{formatNumber(count)}</div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function BackupsTab() {
  const list = useLoad(() => adminApi.backups(), []);
  const [busy, setBusy] = useState('');
  const [report, setReport] = useState(null);
  const [uploadedPayload, setUploadedPayload] = useState(null);
  const [uploadedName, setUploadedName] = useState('');

  const run = async (key, fn, ok) => {
    setBusy(key);
    try {
      const res = await fn();
      if (ok) toast.success(ok);
      list.reload();
      return res;
    } catch (err) {
      toast.error(getErrorMessage(err));
      return null;
    } finally {
      setBusy('');
    }
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      setUploadedPayload(json);
      setUploadedName(file.name);
      const res = await run('verify-file', () => adminApi.verifyBackupPayload(json));
      if (res) {
        setReport(res);
        toast[res.ok ? 'success' : 'error'](res.ok ? 'Fayl tekshirildi: tiklashga yaroqli' : 'Faylda xatolik aniqlandi');
      }
    } catch {
      toast.error("JSON faylni o'qib bo'lmadi");
    } finally {
      e.target.value = '';
    }
  };

  const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

  return (
    <div className="space-y-4">
      <Card className="overflow-hidden">
        <CardHeader
          title="Zaxira nusxalar (backup)"
          subtitle="Avtomatik yaratiladi (oxirgi 14 ta). Tiklashdan oldin har doim xavfsizlik nusxasi olinadi va 'Tiklab ko'rish' orqali ma'lumotlar yaxlitligi tekshiriladi."
          action={
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={Download} loading={busy === 'dl'} onClick={() => run('dl', adminApi.downloadBackup)}>
                Yuklab olish (JSON)
              </Button>
              <Button size="sm" icon={DatabaseBackup} loading={busy === 'new'} onClick={() => run('new', adminApi.createBackup, 'Zaxira nusxa yaratildi')}>
                Hozir zaxiralash
              </Button>
            </div>
          }
        />

        <div className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-zinc-200 p-3 dark:border-zinc-800">
          <div className="text-xs text-zinc-600 dark:text-zinc-400">
            <span className="font-medium text-zinc-900 dark:text-zinc-100">JSON fayldan tiklab ko&apos;rish / tiklash:</span>{' '}
            {uploadedName ? `Tanlangan: ${uploadedName}` : 'Oldin yuklab olingan optisell-backup-*.json faylni tanlang'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="btn btn-secondary btn-sm cursor-pointer">
              <FileUp className="h-4 w-4" />
              <span>Fayl tanlash va tekshirish</span>
              <input type="file" accept=".json,application/json" className="hidden" onChange={handleFileChange} />
            </label>
            {uploadedPayload && (
              <Button
                size="sm"
                icon={RotateCcw}
                loading={busy === 'restore-file'}
                onClick={async () => {
                  if (!window.confirm(`${uploadedName} faylidan bazani tiklaysizmi? Avval joriy holatdan xavfsizlik nusxasi olinadi.`)) return;
                  const res = await run(
                    'restore-file',
                    () => adminApi.restoreBackupPayload(uploadedPayload),
                    'Backup muvaffaqiyatli tiklandi',
                  );
                  if (res) setReport(null);
                }}
              >
                Fayldan tiklash
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3">
          {list.loading ? (
            <TableSkeleton rows={4} />
          ) : list.error ? (
            <ErrorState message={getErrorMessage(list.error)} onRetry={list.reload} />
          ) : !list.data?.length ? (
            <EmptyState
              title="Server diskida backup papkalari yo'q"
              message="Render/Postgres muhitida 'Yuklab olish (JSON)' orqali nusxa saqlang yoki 'Hozir zaxiralash' tugmasini bosing."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Sana</th>
                    <th>Papka</th>
                    <th className="text-right">Hajmi</th>
                    <th className="text-right">Amallar</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.map((b) => (
                    <tr key={b.name}>
                      <td>{formatDateTime(b.created_at)}</td>
                      <td className="font-mono text-xs text-zinc-500">data/backups/{b.name}</td>
                      <td className="num text-right">{size(b.size_bytes)}</td>
                      <td className="text-right">
                        <div className="inline-flex gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            loading={busy === `v-${b.name}`}
                            onClick={async () => {
                              const res = await run(`v-${b.name}`, () => adminApi.verifyBackupFolder(b.name));
                              if (res) {
                                setReport(res);
                                toast[res.ok ? 'success' : 'error'](res.ok ? 'Backup yaroqli' : 'Backupda xatolik topildi');
                              }
                            }}
                          >
                            Tiklab ko&apos;rish
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={RotateCcw}
                            loading={busy === `r-${b.name}`}
                            onClick={async () => {
                              if (!window.confirm(`${b.name} nusxasiga qaytarilsinmi? Avval joriy bazadan xavfsizlik nusxasi olinadi.`)) return;
                              await run(`r-${b.name}`, () => adminApi.restoreBackupFolder(b.name), 'Backup tiklandi');
                            }}
                          >
                            Tiklash
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      <VerifyReportCard report={report} onClose={() => setReport(null)} />
    </div>
  );
}

// --------------------------------------------------------------------------- Monitoring (Sentry + Uptime)
function MonitoringTab() {
  const mon = useLoad(() => adminApi.monitoring(), []);
  const [checking, setChecking] = useState(false);
  const clientSentry = sentryClientStatus();

  const handleCheck = async () => {
    setChecking(true);
    try {
      await adminApi.runMonitoringCheck();
      toast.success('Tekshiruv bajarildi');
      mon.reload();
    } catch (err) {
      toast.error(getErrorMessage(err));
    } finally {
      setChecking(false);
    }
  };

  if (mon.error) return <ErrorState message={getErrorMessage(mon.error)} onRetry={mon.reload} />;
  const d = mon.data;
  const healthUrl = API_URL.startsWith('http')
    ? `${API_URL.replace(/\/$/, '')}/health`
    : `${window.location.origin}${API_URL.replace(/\/$/, '')}/health`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-sm text-zinc-500">Tizim holati:</span>
          {d && <Badge tone={HEALTH_TONE[d.status]}>{HEALTH_LABEL[d.status] || d.status}</Badge>}
        </div>
        <Button size="sm" icon={RefreshCw} loading={checking} onClick={handleCheck}>
          Hozir tekshirish
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Uptime (tekshiruvlar)"
          icon={Server}
          loading={mon.loading}
          value={d ? `${d.uptime_percent}%` : '—'}
          hint={d && `ishlagan vaqt: ${formatUptime(d.uptime_seconds)} · ${d.checks_total} tekshiruv`}
        />
        <StatCard
          label="Saqlash / DB kechikish"
          icon={Activity}
          loading={mon.loading}
          value={d ? `${d.latest_check?.total_latency_ms ?? 0} ms` : '—'}
          hint={d && `${d.storage.kind} · o'rtacha ${d.avg_latency_ms} ms`}
        />
        <StatCard
          label="Xotira (RSS / Heap)"
          icon={ShieldCheck}
          loading={mon.loading}
          value={d ? `${d.process.memory_rss_mb} MB` : '—'}
          hint={d && `Heap: ${d.process.memory_heap_used_mb} / ${d.process.memory_heap_total_mb} MB · ${d.process.node_version}`}
        />
        <StatCard
          label="Oxirgi backup"
          icon={DatabaseBackup}
          loading={mon.loading}
          value={d ? `${d.backups.count} ta` : '—'}
          hint={d && (d.backups.age_hours !== null ? `${d.backups.age_hours} soat oldin (har ${d.backups.interval_hours}s)` : 'hali yaratilmagan')}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card className="card-pad space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Sentry xatolik kuzatuvi</h3>
            <ShieldAlert className="h-4 w-4 text-zinc-400" />
          </div>
          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between rounded-lg bg-zinc-50 px-3 py-2 dark:bg-zinc-900">
              <span>Backend (`SENTRY_DSN`)</span>
              <Badge tone={d?.sentry?.initialized ? 'success' : 'warning'}>
                {d?.sentry?.initialized ? `Faol (${d.sentry.environment})` : 'DSN kiritilmagan'}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-zinc-50 px-3 py-2 dark:bg-zinc-900">
              <span>Frontend (`VITE_SENTRY_DSN`)</span>
              <Badge tone={clientSentry.initialized ? 'success' : 'warning'}>
                {clientSentry.initialized ? `Faol (${clientSentry.environment})` : 'DSN kiritilmagan'}
              </Badge>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-zinc-50 px-3 py-2 dark:bg-zinc-900">
              <span>Uptime ogohlantirishlar (Telegram / Webhook)</span>
              <Badge tone={d?.alerts?.telegram_configured || d?.alerts?.webhook_configured ? 'success' : 'neutral'}>
                {d?.alerts?.telegram_configured || d?.alerts?.webhook_configured ? 'Ulangan' : 'Sozlanmagan'}
              </Badge>
            </div>
          </div>
        </Card>

        <Card className="card-pad space-y-3">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">Tashqi uptime kuzatuvi (UptimeRobot / Better Stack)</h3>
          <p className="text-xs text-zinc-500">
            Server to&apos;liq o&apos;chib qolganini bilish uchun tashqi monitor quyidagi manzilni har 1-5 daqiqada tekshirishi kerak (HTTP 200 kutiladi):
          </p>
          <div className="flex items-center gap-2 rounded-lg border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
            <code className="flex-1 truncate text-xs text-zinc-800 dark:text-zinc-200">{healthUrl}</code>
            <Button
              size="sm"
              variant="ghost"
              icon={Copy}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(healthUrl);
                  toast.success('Manzil nusxalandi');
                } catch {
                  window.prompt('Health endpoint:', healthUrl);
                }
              }}
            >
              Nusxa
            </Button>
          </div>
          <p className="text-xs text-zinc-500">
            Ichki tekshiruv har {d?.check_interval_minutes ?? 5} daqiqada bazani (`SELECT 1`) va backup holatini avtomatik tekshiradi.
          </p>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader title="So'nggi tekshiruvlar" />
          <SimpleTable
            loading={mon.loading}
            rows={d?.recent_checks}
            empty="Hali tekshiruv yo'q"
            cols={[
              ['Vaqt', (r) => formatDateTime(r.checked_at)],
              ['Holat', (r) => <Badge tone={HEALTH_TONE[r.status]}>{r.status}</Badge>],
              ['Manba', (r) => r.source],
              ['Kechikish', (r) => `${r.total_latency_ms} ms`],
            ]}
          />
        </Card>
        <Card>
          <CardHeader title="Hodisalar (Incidents)" />
          <SimpleTable
            loading={mon.loading}
            rows={d?.incidents}
            empty="Nosozlik hodisalari qayd etilmagan"
            cols={[
              ['Vaqt', (r) => formatDateTime(r.at)],
              ["O'tish", (r) => `${r.from} -> ${r.to}`],
              ['Xato', (r) => r.error || '—'],
            ]}
          />
        </Card>
      </div>
    </div>
  );
}

const TABS = [
  { id: 'overview', label: 'Umumiy', icon: LayoutDashboard, el: OverviewTab },
  { id: 'shops', label: "Do'konlar", icon: Store, el: ShopsTab },
  { id: 'payments', label: "To'lovlar", icon: CreditCard, el: PaymentsTab },
  { id: 'online', label: 'Onlayn', icon: Activity, el: OnlineTab },
  { id: 'audit', label: 'Audit', icon: FileClock, el: AuditTab },
  { id: 'backups', label: 'Backup', icon: DatabaseBackup, el: BackupsTab },
  { id: 'monitoring', label: 'Monitoring', icon: Server, el: MonitoringTab },
];

export default function AdminPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState('overview');
  const [key, setKey] = useState(0);
  const Tab = TABS.find((x) => x.id === tab).el;
  useEffect(() => {
    document.title = 'OptiSell Superadmin';
    return () => { document.title = 'OptiSell'; };
  }, []);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Superadmin panel</h1>
          <Badge tone="info" icon={ShieldCheck}>Admin</Badge>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden text-sm text-zinc-500 sm:inline">{user?.email}</span>
          <Button variant="ghost" size="icon" aria-label="Yangilash" onClick={() => setKey((k) => k + 1)}>
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-zinc-200 dark:border-zinc-800">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={cn(
              '-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium',
              tab === id ? 'border-brand-600 text-brand-700 dark:text-brand-400' : 'border-transparent text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200',
            )}
          >
            <Icon className="h-4 w-4" />{label}
          </button>
        ))}
      </nav>
      <Tab key={`${tab}-${key}`} />
    </div>
  );
}
