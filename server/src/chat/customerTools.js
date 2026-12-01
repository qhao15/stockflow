// The assistant's lookups in the customer app. They show only what the customer app itself shows
// that customer (customerPortal.js): the catalog with availability labels, and their own orders.
// The customer always comes from the login (account), never from the question or the model, so
// another customer's orders can't be reached whatever is asked.
import { pool } from '../db/pool.js';
import { pad } from '../services/format.js';
import { getOwnSalesOrder, listCatalog, listOwnOrders, toCustomerOrder } from '../services/customerPortal.js';

const MAX_ROWS = 5;
const text = (description) => ({ type: 'string', description });
const input = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const STATUSES = ['pending', 'completed', 'rejected', 'cancelled'];

// "so 123", "SO-000123" and "000123" are the same order.
export const orderNumber = (value) => {
  const digits = String(value ?? '').match(/\d+/)?.[0];
  return digits ? `SO-${pad(Number(digits))}` : null;
};

// An order as the assistant may tell it: the customer's view, without ids it doesn't need.
const orderFacts = (order) => {
  const { items, ...rest } = toCustomerOrder(order);
  return { ...rest, lines: items.map(({ productId, sku, name, quantity, unitPrice, lineTotal }) => ({ productId, sku, name, quantity, unitPrice, lineTotal })) };
};

export const CUSTOMER_TOOLS = [
  {
    name: 'search_products',
    description: 'Find products in the catalog by name, SKU or brand, with the sale price and availability (in_stock, low or out_of_stock). Never gives stock numbers.',
    input: input({ query: text('Part of a product name, SKU or brand') }, ['query']),
    async run({ query }) {
      const { rows, total } = await listCatalog({ search: query }, { limit: MAX_ROWS });
      return {
        total,
        products: rows.map(({ id, sku, name, brand, unit, salePrice, availability }) => ({ id, sku, name, brand, unit, salePrice, availability })),
      };
    },
  },
  {
    name: 'my_orders',
    description: "This customer's latest orders, newest first, optionally only one status. pending: sent, waiting for the shop to confirm it; completed; rejected (with the shop's reason); cancelled.",
    input: input({ status: { type: 'string', enum: STATUSES, description: 'Only orders with this status' } }),
    async run({ status }, account) {
      const { rows, total } = await listOwnOrders(account.customer.id, { status }, { limit: MAX_ROWS });
      return { total, orders: rows };
    },
  },
  {
    name: 'order_details',
    description: "One of this customer's orders by its number (e.g. SO-000123): status, dates, lines, totals, and the reason if it was rejected or cancelled.",
    input: input({ orderNumber: text('The order number, e.g. SO-000123') }, ['orderNumber']),
    async run({ orderNumber: value }, account) {
      const number = orderNumber(value);
      const [[row]] = number
        ? await pool.query('SELECT id FROM sales_orders WHERE order_number = ? AND customer_id = ?', [number, account.customer.id])
        : [[]];
      // Another customer's order is "not found", the same as one that doesn't exist.
      const order = row && await getOwnSalesOrder(account.customer.id, row.id);
      return order ? orderFacts(order) : { message: `No order ${number ?? value} for this customer` };
    },
  },
  {
    name: 'last_purchase',
    description: "What this customer bought last: their latest completed order with its lines.",
    input: input(),
    async run(args, account) {
      const { rows } = await listOwnOrders(account.customer.id, { status: 'completed' }, { limit: 1 });
      const order = rows[0] && await getOwnSalesOrder(account.customer.id, rows[0].id);
      return order ? orderFacts(order) : { message: 'This customer has no completed orders yet' };
    },
  },
];

// Runs a lookup for the signed-in customer login (req.customerAccount).
export async function runCustomerTool(name, args, account) {
  const tool = CUSTOMER_TOOLS.find((t) => t.name === name);
  if (!tool) throw Object.assign(new Error(`Unknown tool: ${name}`), { status: 400 });
  return tool.run(args ?? {}, account);
}
