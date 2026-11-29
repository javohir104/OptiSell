// @vitest-environment jsdom
/**
 * NewSaleModal: one Idempotency-Key per real sale. Real component, real i18n and real
 * unfinished-sale storage (localStorage); only the network APIs and the signed-in user are mocked.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, tr } from '../../../i18n';

const state = vi.hoisted(() => ({ user: null, tokenOwner: null }));
const PRODUCTS = [{ id: 'p1', name: 'Non', sku: 'N1', barcode: '', price: 4000, stock: 10, unit: 'pcs', category: '' }];

vi.mock('../../../context/AuthContext', () => ({ useAuth: () => ({ user: state.user }) }));
vi.mock('../../../api/products.api', () => ({ productsApi: { list: vi.fn(async () => PRODUCTS), lookup: vi.fn() } }));
vi.mock('../../../api/customers.api', () => ({
  customersApi: { list: vi.fn(async () => ({ items: [] })), create: vi.fn(async (c) => ({ id: 'cust-new', name: c.name, phone: c.phone, balance: 0 })) },
}));
vi.mock('../../../api/sales.api', () => ({ salesApi: { createSale: vi.fn(), sessionUserId: vi.fn(() => state.tokenOwner) } }));
vi.mock('react-hot-toast', () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() });
  return { default: toast };
});

const { salesApi } = await import('../../../api/sales.api');
const { customersApi } = await import('../../../api/customers.api');
const toast = (await import('react-hot-toast')).default;
const { default: NewSaleModal } = await import('../NewSaleModal');

const U1 = { id: 'user-1', subscription: { plan: 'pro' } };
const U2 = { id: 'user-2', subscription: { plan: 'pro' } };
const SALE = { id: 's1', invoiceNo: 'INV-S1' };
const ambiguous = () => Object.assign(new Error('timeout'), { code: 'ECONNABORTED', request: {}, ambiguous: true });
const stored = (uid = U1.id) => JSON.parse(localStorage.getItem(`optisell_unfinished_sale:${uid}`) || 'null');
const keyOf = (call) => salesApi.createSale.mock.calls[call][1].idempotencyKey;

beforeAll(() => {
  window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
});
beforeEach(() => {
  localStorage.clear();
  state.user = U1;
  state.tokenOwner = U1.id;
  salesApi.createSale.mockReset();
  customersApi.create.mockClear();
  toast.success.mockClear();
});
afterEach(cleanup);

function mount(props = {}) {
  const handlers = { onClose: vi.fn(), onCreated: vi.fn() };
  const ui = (open) => <I18nProvider><NewSaleModal open={open} {...handlers} {...props} /></I18nProvider>;
  const view = render(ui(true));
  return { ...handlers, view, reopen: () => { view.rerender(ui(false)); view.rerender(ui(true)); } };
}

async function addBread() {
  fireEvent.click(await screen.findByRole('button', { name: /Non/ }));
  await screen.findByLabelText(tr('field.quantity'));
}
const submit = () => act(async () => { fireEvent.submit(document.getElementById('cart-form')); });
const banner = () => screen.queryByTestId('unfinished-sale');

describe('one Idempotency-Key per real sale', () => {
  it('retry after an unknown outcome uses the SAME key; success clears the unfinished sale', async () => {
    salesApi.createSale.mockRejectedValueOnce(ambiguous()).mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: false });
    const m = mount();
    await addBread();
    await submit();
    expect(await screen.findByText(tr('cart.unknownResult'))).toBeTruthy();
    expect(banner()).toBeTruthy();
    expect(stored().key).toBe(keyOf(0));
    fireEvent.click(screen.getByRole('button', { name: tr('cart.retrySame') }));
    await waitFor(() => expect(salesApi.createSale).toHaveBeenCalledTimes(2));
    expect(keyOf(1)).toBe(keyOf(0));
    await waitFor(() => expect(m.onClose).toHaveBeenCalled());
    expect(stored()).toBeNull();
  });

  it('double submit while the request is running: exactly one request', async () => {
    let finish;
    salesApi.createSale.mockImplementation(() => new Promise((r) => { finish = r; }));
    mount();
    await addBread();
    await act(async () => {
      const form = document.getElementById('cart-form');
      fireEvent.submit(form);
      fireEvent.submit(form); // second tap before React re-renders
      fireEvent.submit(form);
    });
    expect(salesApi.createSale).toHaveBeenCalledTimes(1);
    await act(async () => finish({ sale: SALE, offline: false, replayedDifferent: false }));
  });

  it('unfinished sale is restored after reopening AND after a reload, with the same key and cart', async () => {
    salesApi.createSale.mockRejectedValueOnce(ambiguous());
    const m = mount();
    await addBread();
    await submit();
    const key = keyOf(0);
    m.reopen();
    expect(await screen.findByTestId('unfinished-sale')).toBeTruthy();
    expect(screen.getByLabelText(tr('field.quantity')).value).toBe('1');
    cleanup(); // "reload": a brand-new component reading localStorage
    salesApi.createSale.mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: false });
    mount();
    expect(await screen.findByTestId('unfinished-sale')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: tr('cart.retrySame') }));
    await waitFor(() => expect(salesApi.createSale).toHaveBeenCalledTimes(2));
    expect(keyOf(1)).toBe(key);
  });

  it('"Start a new sale": empty cart, storage cleared, and the identical cart gets a NEW key', async () => {
    salesApi.createSale.mockRejectedValueOnce(ambiguous()).mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: false });
    mount();
    await addBread();
    await submit();
    fireEvent.click(screen.getByRole('button', { name: tr('cart.startNew') }));
    expect(banner()).toBeNull();
    expect(screen.getByText(tr('cart.empty'))).toBeTruthy();
    expect(stored()).toBeNull();
    await addBread(); // exactly the same sale again, on purpose
    await submit();
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it('a genuinely new identical sale after a success gets a new key', async () => {
    salesApi.createSale.mockResolvedValue({ sale: SALE, offline: false, replayedDifferent: false });
    const m = mount();
    await addBread();
    await submit();
    m.reopen();
    await addBread();
    await submit();
    expect(salesApi.createSale).toHaveBeenCalledTimes(2);
    expect(keyOf(1)).not.toBe(keyOf(0));
  });

  it('a definite refusal (409) keeps the key for the corrected cart and shows no unfinished banner', async () => {
    const conflict = Object.assign(new Error('409'), { ambiguous: false, response: { status: 409, data: { error: { code: 'INSUFFICIENT_STOCK', message: 'Not enough stock' } } } });
    salesApi.createSale.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: false });
    mount();
    await addBread();
    await submit();
    expect(await screen.findByText('Not enough stock')).toBeTruthy();
    expect(banner()).toBeNull();
    expect(stored()).toBeNull();
    await submit();
    expect(keyOf(1)).toBe(keyOf(0)); // nothing was saved under it: safe to keep
  });

  it('server replays an EARLIER, different attempt: warning, modal stays open, next Sell is a new sale', async () => {
    salesApi.createSale
      .mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: true })
      .mockResolvedValueOnce({ sale: { id: 's2', invoiceNo: 'INV-S2' }, offline: false, replayedDifferent: false });
    const m = mount();
    await addBread();
    await submit();
    expect(m.onClose).not.toHaveBeenCalled();
    expect(screen.getByText(tr('cart.replayedDifferentHint'))).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled(); // never "saved" for this cart
    await submit();
    expect(keyOf(1)).not.toBe(keyOf(0));
    await waitFor(() => expect(m.onClose).toHaveBeenCalled());
  });

  it('queued offline: no unfinished banner, closes, storage clear', async () => {
    salesApi.createSale.mockResolvedValueOnce({ sale: null, offline: true });
    const m = mount();
    await addBread();
    await submit();
    await waitFor(() => expect(m.onCreated).toHaveBeenCalledWith(null, { offline: true }));
    expect(m.onClose).toHaveBeenCalled();
    expect(stored()).toBeNull();
  });

  it('a new customer is created ONCE even when the sale is retried', async () => {
    salesApi.createSale.mockRejectedValueOnce(ambiguous()).mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: false });
    mount();
    await addBread();
    fireEvent.change(document.querySelector('select'), { target: { value: '__new' } });
    // (the existing input has no id, so its label is not linked: find it through the label's wrapper)
    fireEvent.change(screen.getByText(tr('cust.name')).parentElement.querySelector('input'), { target: { value: 'Ali' } });
    await submit();
    await screen.findByTestId('unfinished-sale');
    fireEvent.click(screen.getByRole('button', { name: tr('cart.retrySame') }));
    await waitFor(() => expect(salesApi.createSale).toHaveBeenCalledTimes(2));
    expect(customersApi.create).toHaveBeenCalledTimes(1);
    expect(salesApi.createSale.mock.calls[1][0].customerId).toBe('cust-new');
    expect(keyOf(1)).toBe(keyOf(0));
  });
});

describe('accounts and storage', () => {
  it('another account never sees, restores or sends the first user\'s unfinished sale', async () => {
    salesApi.createSale.mockRejectedValueOnce(ambiguous());
    mount();
    await addBread();
    await submit();
    const key = keyOf(0);
    cleanup();
    state.user = U2;
    state.tokenOwner = U2.id;
    salesApi.createSale.mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: false });
    mount();
    await screen.findByRole('button', { name: /Non/ });
    expect(banner()).toBeNull();
    expect(screen.getByText(tr('cart.empty'))).toBeTruthy();
    await addBread();
    await submit();
    expect(keyOf(1)).not.toBe(key);
    expect(stored(U1.id).key).toBe(key); // still waiting for user 1
  });

  it('token belongs to another account (switched in another tab): nothing is sent', async () => {
    state.tokenOwner = U2.id;
    mount();
    await addBread();
    await submit();
    expect(salesApi.createSale).not.toHaveBeenCalled();
    expect(screen.getByText(tr('cart.otherAccount'))).toBeTruthy();
  });

  it('storage unavailable: warns it is NOT stored, still retries with the same key in this session', async () => {
    salesApi.createSale.mockRejectedValueOnce(ambiguous()).mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: false });
    const m = mount();
    await addBread();
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new Error('QuotaExceededError'); };
    try {
      await submit();
      expect(await screen.findByText(tr('cart.unfinishedNotStored'))).toBeTruthy();
      expect(toast.success).not.toHaveBeenCalled();
      m.reopen(); // reopening in the same session keeps it (memory)
      expect(await screen.findByTestId('unfinished-sale')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: tr('cart.retrySame') }));
      await waitFor(() => expect(salesApi.createSale).toHaveBeenCalledTimes(2));
      expect(keyOf(1)).toBe(keyOf(0));
    } finally {
      Storage.prototype.setItem = setItem;
    }
  });

  it('a corrupted stored entry is ignored: fresh cart, new key', async () => {
    localStorage.setItem(`optisell_unfinished_sale:${U1.id}`, '{broken');
    salesApi.createSale.mockResolvedValueOnce({ sale: SALE, offline: false, replayedDifferent: false });
    mount();
    await addBread();
    expect(banner()).toBeNull();
    await submit();
    expect(keyOf(0)).toMatch(/^[A-Za-z0-9_\-:.]{8,100}$/);
  });
});
