import { SelectedOption } from './types';

export interface GuestCartItem {
  product_id: string;
  quantity: number;
  selected_options: SelectedOption[] | null;
}

const KEY = 'guest_cart';

export function getGuestCart(): GuestCartItem[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function save(items: GuestCartItem[]) {
  try { localStorage.setItem(KEY, JSON.stringify(items)); } catch {}
}

function optionsMatch(a: SelectedOption[] | null, b: SelectedOption[] | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  return a.every((o, i) => o.name === b[i].name && o.value === b[i].value && o.price_addition === b[i].price_addition);
}

export function addToGuestCart(productId: string, quantity: number, selectedOptions?: SelectedOption[]) {
  const items = getGuestCart();
  const opts = selectedOptions && selectedOptions.length > 0 ? selectedOptions : null;
  const idx = items.findIndex((it) => it.product_id === productId && optionsMatch(it.selected_options, opts));
  if (idx >= 0) items[idx].quantity += quantity;
  else items.push({ product_id: productId, quantity, selected_options: opts });
  save(items);
}

export function updateGuestCartItem(index: number, quantity: number) {
  const items = getGuestCart();
  if (quantity <= 0) items.splice(index, 1);
  else if (items[index]) items[index].quantity = quantity;
  save(items);
}

export function removeGuestCartItem(index: number) {
  const items = getGuestCart();
  items.splice(index, 1);
  save(items);
}

export function clearGuestCart() {
  try { localStorage.removeItem(KEY); } catch {}
}
