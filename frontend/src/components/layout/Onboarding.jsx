import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { BarChart3, FlaskConical, Package, ShoppingCart, Sparkles, X } from 'lucide-react';
import Modal from '../common/Modal';
import { Button } from '../common/ui';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../i18n';
import { isStaff } from '../../utils/plans';
import { WELCOME_MS } from '../../utils/welcome';
import { getErrorMessage } from '../../api/axios';
import { onboardingApi } from '../../api/onboarding.api';
import { cn } from '../../utils/cn';

/**
 * First-run onboarding for shop owners:
 *   - OnboardingTour: a short 4-step intro, shown once per account (new accounts only),
 *     ending with "try it with demo products" or "add my own products".
 *   - DemoBanner: while demo products exist, a strip with a one-click "remove demo data".
 */

const NEW_ACCOUNT_DAYS = 14;
const DEMO_CHANGED = 'optisell:demo-changed';
const doneKey = (userId) => `optisell_tour_done_${userId}`;

const TX = {
  uz: {
    steps: [
      [Sparkles, 'OptiSell\'ga xush kelibsiz!', "Do'koningizni 3 qadamda ishga tushiramiz. Bu 30 soniya oladi."],
      [Package, "1. Mahsulot qo'shing", "«Mahsulotlar» bo'limida: qo'lda, Excel'dan yoki shtrix-kod skaneri bilan. Narx va qoldiqni kiriting."],
      [ShoppingCart, '2. Soting', "«Sotuv» bo'limida mahsulotni savatchaga qo'shing va chek chiqaring. Internet uzilsa ham sotuv saqlanadi."],
      [BarChart3, '3. Kuzating', "Bosh sahifada tushum, foyda va kam qolgan tovarlar. Ombor qoldig'i o'zi kamayadi."],
    ],
    lastTitle: 'Demo bilan sinab ko\'rasizmi?',
    lastText: "8 ta namuna mahsulot qo'shamiz (non, sut, guruch...). Ular bilan sotuvni sinab ko'ring, keyin bir tugma bilan o'chirasiz. Hisobotlarga soxta sotuv qo'shilmaydi.",
    demo: "Demo mahsulotlar qo'shish", own: "O'zim boshlayman", next: 'Keyingi', back: 'Orqaga', skip: "O'tkazib yuborish",
    added: (n) => `${n} ta demo mahsulot qo'shildi. Endi sotib ko'ring!`,
    banner: (n) => `Do'koningizda ${n} ta demo mahsulot bor.`, remove: "Demo ma'lumotni o'chirish", removed: "Demo mahsulotlar o'chirildi",
  },
  ru: {
    steps: [
      [Sparkles, 'Добро пожаловать в OptiSell!', 'Запустим ваш магазин за 3 шага. Это займёт 30 секунд.'],
      [Package, '1. Добавьте товары', 'В разделе «Товары»: вручную, из Excel или сканером штрихкодов. Укажите цену и остаток.'],
      [ShoppingCart, '2. Продавайте', 'В разделе «Продажи» добавьте товар в корзину и распечатайте чек. Без интернета продажа тоже сохранится.'],
      [BarChart3, '3. Следите', 'На главной — выручка, прибыль и заканчивающиеся товары. Остаток на складе уменьшается сам.'],
    ],
    lastTitle: 'Попробовать на демо-данных?',
    lastText: 'Добавим 8 товаров-примеров (хлеб, молоко, рис...). Попробуйте продать их, потом удалите одной кнопкой. Фиктивных продаж в отчётах не будет.',
    demo: 'Добавить демо-товары', own: 'Начну сам', next: 'Далее', back: 'Назад', skip: 'Пропустить',
    added: (n) => `Добавлено демо-товаров: ${n}. Попробуйте продать!`,
    banner: (n) => `В магазине ${n} демо-товаров.`, remove: 'Удалить демо-данные', removed: 'Демо-товары удалены',
  },
  en: {
    steps: [
      [Sparkles, 'Welcome to OptiSell!', "Let's get your shop running in 3 steps. It takes 30 seconds."],
      [Package, '1. Add products', 'In Products: by hand, from Excel or with a barcode scanner. Enter the price and stock.'],
      [ShoppingCart, '2. Sell', 'In Sales: add products to the cart and print a receipt. Sales are kept even without internet.'],
      [BarChart3, '3. Watch', 'The dashboard shows revenue, profit and low-stock items. Stock goes down by itself.'],
    ],
    lastTitle: 'Try it with demo data?',
    lastText: "We'll add 8 sample products (bread, milk, rice...). Try selling them, then remove them with one click. No fake sales are added to your reports.",
    demo: 'Add demo products', own: "I'll add my own", next: 'Next', back: 'Back', skip: 'Skip',
    added: (n) => `${n} demo products added. Try a sale!`,
    banner: (n) => `Your shop has ${n} demo products.`, remove: 'Remove demo data', removed: 'Demo products removed',
  },
};

const useTx = () => {
  const { lang } = useI18n();
  return TX[lang] || TX.uz;
};

const isNewOwner = (user) => {
  // shopLocation: ShopLocationGate asks for it first; the tour waits so two dialogs never stack.
  if (!user || isStaff(user) || user.role === 'admin' || !user.shopLocation) return false;
  const created = Date.parse(user.createdAt || '');
  return Number.isFinite(created) && Date.now() - created < NEW_ACCOUNT_DAYS * 86_400_000;
};

function readDone(userId) {
  try { return localStorage.getItem(doneKey(userId)) === '1'; } catch { return true; }
}

function writeDone(userId) {
  try { localStorage.setItem(doneKey(userId), '1'); } catch { /* storage blocked: shows again next time */ }
}

export function OnboardingTour() {
  const { user } = useAuth();
  const x = useTx();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isNewOwner(user) || readDone(user.id)) return undefined;
    // After the sign-in welcome animation.
    const timer = setTimeout(() => setOpen(true), WELCOME_MS + 200);
    return () => clearTimeout(timer);
  }, [user]);

  const close = useCallback(() => {
    if (user) writeDone(user.id);
    setOpen(false);
  }, [user]);

  const own = () => { close(); navigate('/products'); };
  const demo = async () => {
    setBusy(true);
    try {
      const res = await onboardingApi.addDemo();
      toast.success(x.added(res.demoProducts));
      window.dispatchEvent(new Event(DEMO_CHANGED));
      close();
      navigate('/sales');
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const last = step === x.steps.length;
  const [Icon, title, text] = last ? [FlaskConical, x.lastTitle, x.lastText] : x.steps[step];

  return (
    <Modal open={open} onClose={close} title={title} size="sm"
      footer={(
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          {step > 0 ? <Button variant="ghost" onClick={() => setStep(step - 1)}>{x.back}</Button> : <Button variant="ghost" onClick={close}>{x.skip}</Button>}
          {last ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={own} disabled={busy}>{x.own}</Button>
              <Button onClick={demo} loading={busy}>{x.demo}</Button>
            </div>
          ) : <Button onClick={() => setStep(step + 1)}>{x.next}</Button>}
        </div>
      )}>
      <div className="flex flex-col items-center px-2 py-2 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-brand-500/10 dark:text-brand-400">
          <Icon className="h-7 w-7" />
        </div>
        <p className="mt-4 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">{text}</p>
        <div className="mt-5 flex gap-1.5" aria-hidden="true">
          {[...x.steps, null].map((_, i) => (
            <span key={i} className={cn('h-1.5 rounded-full transition-all', i === step ? 'w-6 bg-brand-500' : 'w-1.5 bg-zinc-300 dark:bg-zinc-700')} />
          ))}
        </div>
      </div>
    </Modal>
  );
}

export function DemoBanner() {
  const { user } = useAuth();
  const x = useTx();
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const owner = user && !isStaff(user) && user.role !== 'admin';

  const refresh = useCallback(() => {
    if (!owner) return;
    onboardingApi.demoStatus().then((s) => setCount(s.demoProducts)).catch(() => { /* banner is optional */ });
  }, [owner]);

  useEffect(() => {
    refresh();
    window.addEventListener(DEMO_CHANGED, refresh);
    return () => window.removeEventListener(DEMO_CHANGED, refresh);
  }, [refresh]);

  if (!owner || count === 0) return null;

  const remove = async () => {
    setBusy(true);
    try {
      await onboardingApi.removeDemo();
      setCount(0);
      toast.success(x.removed);
    } catch (e) {
      toast.error(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-b border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm sm:px-6">
        <FlaskConical className="h-4 w-4 shrink-0" />
        <span className="flex-1">{x.banner(count)}</span>
        <Button size="sm" variant="secondary" onClick={remove} loading={busy} icon={X}>{x.remove}</Button>
      </div>
    </div>
  );
}
