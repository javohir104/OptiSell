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
    fireEvent.change(screen.getByLabelText(tr('cust.name')), { target: { value: 'Ali' } });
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

describe('Phase 3.2: new customer whose create request got no answer', () => {
  const NOW = () => new Date().toISOString();
  const OLD = { id: 'cust-old', name: 'Old Buyer', phone: '+998 90 000 00 01', balance: 0, createdAt: '2026-01-01T00:00:00.000Z' };
  const lost = () => Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', request: {} }); // no response
  const httpError = (status, code, message = code) => Object.assign(new Error(message), { response: { status, data: { error: { code, message } } } });
  const OK = { sale: SALE, offline: false, replayedDifferent: false };
  let serverCustomers;

  beforeEach(() => {
    serverCustomers = [OLD];
    customersApi.list.mockReset();
    customersApi.list.mockImplementation(async () => ({ items: [...serverCustomers] }));
    customersApi.create.mockReset();
  });

  async function newCustomerSale(name, phone = '') {
    await addBread();
    await waitFor(() => expect(customersApi.list).toHaveBeenCalled()); // dropdown list loaded on open
    fireEvent.change(document.querySelector('select'), { target: { value: '__new' } });
    fireEvent.change(screen.getByLabelText(tr('cust.name')), { target: { value: name } });
    if (phone) fireEvent.change(screen.getByLabelText(tr('field.phone')), { target: { value: phone } });
  }
  const retry = async () => {
    fireEvent.click(screen.getByRole('button', { name: tr('cart.retrySame') }));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  };

  it('label association: name and phone inputs are reachable by their labels', async () => {
    mount();
    await newCustomerSale('Ali', '+998 90 123 45 67');
    expect(screen.getByLabelText(tr('cust.name')).id).toBe('new-customer-name');
    expect(screen.getByLabelText(tr('field.phone')).id).toBe('new-customer-phone');
    expect(screen.getByLabelText(tr('field.phone')).value).toBe('+998 90 123 45 67');
  });

  it('1) saved on the server but the answer was lost: retry finds and REUSES it (no second create), same sale key', async () => {
    customersApi.create.mockImplementationOnce(async (c) => { serverCustomers.push({ id: 'cust-ali', name: c.name, phone: '', balance: 0, createdAt: NOW() }); throw lost(); });
    salesApi.createSale.mockResolvedValueOnce(OK);
    mount();
    await newCustomerSale('Ali');
    await submit();
    expect(await screen.findByText(tr('cart.customerUnknown'))).toBeTruthy();
    expect(salesApi.createSale).not.toHaveBeenCalled(); // no sale before the customer is known
    const key = stored().key;
    expect(stored().pendingCustomer).toMatchObject({ name: 'Ali', phone: '' });
    await retry();
    await waitFor(() => expect(salesApi.createSale).toHaveBeenCalledTimes(1));
    expect(customersApi.create).toHaveBeenCalledTimes(1);
    expect(salesApi.createSale.mock.calls[0][0].customerId).toBe('cust-ali');
    expect(keyOf(0)).toBe(key);
    expect(serverCustomers.filter((c) => c.name === 'Ali')).toHaveLength(1);
  });

  it('2) NOT saved on the server: retry creates exactly one customer', async () => {
    customersApi.create
      .mockRejectedValueOnce(lost())
      .mockImplementationOnce(async (c) => { const nc = { id: 'cust-vali', name: c.name, phone: '', balance: 0, createdAt: NOW() }; serverCustomers.push(nc); return nc; });
    salesApi.createSale.mockResolvedValueOnce(OK);
    mount();
    await newCustomerSale('Vali');
    await submit();
    await screen.findByText(tr('cart.customerUnknown'));
    await retry();
    await waitFor(() => expect(salesApi.createSale).toHaveBeenCalledTimes(1));
    expect(customersApi.create).toHaveBeenCalledTimes(2);
    expect(serverCustomers.filter((c) => c.name === 'Vali')).toHaveLength(1);
    expect(salesApi.createSale.mock.calls[0][0].customerId).toBe('cust-vali');
  });

  it('3) several matching customers: no automatic choice; the cashier picks, then the sale is sent with the same key', async () => {
    customersApi.create.mockImplementationOnce(async () => {
      serverCustomers.push({ id: 'cust-a1', name: 'Aziz', phone: '', balance: 0, createdAt: NOW() }, { id: 'cust-a2', name: 'Aziz', phone: '', balance: 0, createdAt: NOW() });
      throw lost();
    });
    salesApi.createSale.mockResolvedValueOnce(OK);
    mount();
    await newCustomerSale('Aziz');
    await submit();
    const key = stored().key;
    await retry();
    const choice = await screen.findByTestId('customer-choice');
    expect(choice.querySelectorAll('button')).toHaveLength(2);
    expect(salesApi.createSale).not.toHaveBeenCalled();
    expect(customersApi.create).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('button', { name: new RegExp(tr('cust.useThis', { name: 'Aziz' })) })[1]);
    expect(screen.queryByTestId('customer-choice')).toBeNull();
    await submit();
    expect(salesApi.createSale).toHaveBeenCalledTimes(1);
    expect(salesApi.createSale.mock.calls[0][0].customerId).toBe('cust-a2');
    expect(keyOf(0)).toBe(key);
  });

  it('4) 409 DUPLICATE_PHONE: list refreshed, the cashier confirms the existing customer', async () => {
    customersApi.create.mockRejectedValueOnce(httpError(409, 'DUPLICATE_PHONE', 'A customer with this phone number already exists'));
    salesApi.createSale.mockResolvedValueOnce(OK);
    mount();
    await newCustomerSale('Someone', '998900000001'); // same digits as OLD
    const listCallsBefore = customersApi.list.mock.calls.length;
    await submit();
    expect(await screen.findByText(tr('cust.duplicatePhone'))).toBeTruthy();
    expect(customersApi.list.mock.calls.length).toBeGreaterThan(listCallsBefore); // refreshed
    expect(salesApi.createSale).not.toHaveBeenCalled(); // nothing chosen automatically
    fireEvent.click(screen.getByRole('button', { name: new RegExp(tr('cust.useThis', { name: OLD.name })) }));
    await submit();
    expect(salesApi.createSale.mock.calls[0][0].customerId).toBe(OLD.id);
    expect(customersApi.create).toHaveBeenCalledTimes(1);
  });

  it('5) definite 400: no customer lookup, the server message is shown, nothing pending', async () => {
    customersApi.create.mockRejectedValueOnce(httpError(400, 'VALIDATION_ERROR', 'name: Too long'));
    mount();
    await newCustomerSale('X');
    const listCallsBefore = customersApi.list.mock.calls.length;
    await submit();
    expect(await screen.findByText('name: Too long')).toBeTruthy();
    expect(customersApi.list.mock.calls.length).toBe(listCallsBefore);
    expect(screen.queryByTestId('customer-choice')).toBeNull();
    expect(banner()).toBeNull();
    expect(stored()).toBeNull();
  });

  it('pending customer survives a reload; the lookup still runs first; same key', async () => {
    customersApi.create.mockImplementationOnce(async (c) => { serverCustomers.push({ id: 'cust-r', name: c.name, phone: '', balance: 0, createdAt: NOW() }); throw lost(); });
    mount();
    await newCustomerSale('Rustam');
    await submit();
    const key = stored().key;
    cleanup(); // reload
    salesApi.createSale.mockResolvedValueOnce(OK);
    mount();
    await screen.findByTestId('unfinished-sale');
    expect(screen.getByLabelText(tr('cust.name')).value).toBe('Rustam');
    await retry();
    await waitFor(() => expect(salesApi.createSale).toHaveBeenCalledTimes(1));
    expect(customersApi.create).toHaveBeenCalledTimes(1);
    expect(salesApi.createSale.mock.calls[0][0].customerId).toBe('cust-r');
    expect(keyOf(0)).toBe(key);
  });

  it('the lookup itself fails (still offline): nothing is created, still unfinished, same key', async () => {
    customersApi.create.mockRejectedValueOnce(lost());
    mount();
    await newCustomerSale('Bekzod');
    await submit();
    const key = stored().key;
    customersApi.list.mockRejectedValue(lost());
    await retry();
    expect(customersApi.create).toHaveBeenCalledTimes(1);
    expect(salesApi.createSale).not.toHaveBeenCalled();
    expect(banner()).toBeTruthy();
    expect(stored().key).toBe(key);
    expect(stored().pendingCustomer.name).toBe('Bekzod');
  });

  it('8) another user never sees or uses the first user\'s pending customer or sale', async () => {
    customersApi.create.mockRejectedValueOnce(lost());
    mount();
    await newCustomerSale('Ali');
    await submit();
    const key = stored().key;
    cleanup();
    state.user = U2;
    state.tokenOwner = U2.id;
    mount();
    await screen.findByRole('button', { name: /Non/ });
    expect(banner()).toBeNull();
    expect(screen.queryByLabelText(tr('cust.name'))).toBeNull();
    expect(stored(U2.id)).toBeNull();
    expect(stored(U1.id)).toMatchObject({ key, pendingCustomer: { name: 'Ali' } });
  });

  it('double submit during customer recovery still sends one lookup, one customer, one sale', async () => {
    customersApi.create.mockImplementationOnce(async (c) => { serverCustomers.push({ id: 'cust-d', name: c.name, phone: '', balance: 0, createdAt: NOW() }); throw lost(); });
    let finish;
    salesApi.createSale.mockImplementation(() => new Promise((r) => { finish = r; }));
    mount();
    await newCustomerSale('Dilshod');
    await submit();
    await act(async () => {
      const form = document.getElementById('cart-form');
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    await waitFor(() => expect(salesApi.createSale).toHaveBeenCalledTimes(1));
    expect(customersApi.create).toHaveBeenCalledTimes(1);
    await act(async () => finish(OK));
  });
});
