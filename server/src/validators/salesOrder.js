const MAX_ITEMS = 200;
const MAX_QUANTITY = 1_000_000;

const positiveId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

// A sales order: customer, warehouse it ships from, 1-200 lines (each product at most
// once), an optional discount amount and note. Prices are not taken from the request:
// the server uses each product's current sale price. Returns { values } or { error }.
export function validateSalesOrder(body) {
  const customerId = positiveId(body.customerId);
  const warehouseId = positiveId(body.warehouseId);
  if (!customerId) return { error: 'Choose a customer' };
  if (!warehouseId) return { error: 'Choose the warehouse the goods ship from' };

  const note = String(body.note ?? '').trim();
  if (note.length > 500) return { error: 'Note can be at most 500 characters' };

  const discount = parseDiscount(body.discount);
  if (discount === null) return { error: 'Discount must be an amount of 0 or more, with at most 2 decimals' };

  const { items, error } = validateItems(body.items, MAX_ITEMS);
  if (error) return { error };

  return { values: { customerId, warehouseId, discount, note: note || null, items } };
}

// Checked as text so 0.29 stays exactly 29 cents. null if invalid.
function parseDiscount(value) {
  const text = String(value ?? '').trim() || '0';
  return /^\d+(\.\d{1,2})?$/.test(text) ? Number(text) : null;
}

// 1 to max lines, each product at most once, whole quantities of at least 1.
function validateItems(list, max) {
  if (!Array.isArray(list) || list.length === 0) return { error: 'Add at least one product' };
  if (list.length > max) return { error: `An order can have at most ${max} lines` };
  const items = [];
  const seen = new Set();
  for (const [i, item] of list.entries()) {
    const line = `Line ${i + 1}`;
    const productId = positiveId(item?.productId);
    const quantity = Number(item?.quantity);
    if (!productId) return { error: `${line}: choose a product` };
    if (seen.has(productId)) return { error: `${line}: this product is already on the order` };
    seen.add(productId);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      return { error: `${line}: quantity must be a whole number of at least 1` };
    }
    items.push({ productId, quantity });
  }
  return { items };
}

// An order from the customer app: products and quantities, and an optional note. The customer
// comes from the login, the prices from the products, and the warehouse from Staff later.
const MAX_APP_ITEMS = 50;
const MAX_APP_QUANTITY = 10_000;
export function validateCustomerOrder(body) {
  const note = String(body.note ?? '').trim();
  if (note.length > 500) return { error: 'Note can be at most 500 characters' };
  const { items, error } = validateItems(body.items, MAX_APP_ITEMS);
  if (error) return { error };
  const tooMany = items.findIndex((i) => i.quantity > MAX_APP_QUANTITY);
  if (tooMany >= 0) return { error: `Line ${tooMany + 1}: at most ${MAX_APP_QUANTITY.toLocaleString('en-US')} per line` };
  return { values: { note: note || null, items } };
}

// Confirming a pending order: the warehouse it ships from, and an optional discount.
export function validateConfirm(body) {
  const warehouseId = positiveId(body.warehouseId);
  if (!warehouseId) return { error: 'Choose the warehouse the goods ship from' };
  const discount = parseDiscount(body.discount);
  if (discount === null) return { error: 'Discount must be an amount of 0 or more, with at most 2 decimals' };
  return { values: { warehouseId, discount } };
}
