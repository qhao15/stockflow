// Orders from the customer app: sent as pending without touching stock, then confirmed by Staff
// (stock taken from the warehouse they pick) or rejected, or withdrawn by the customer. Two
// people confirming at once take the stock once, and stock always equals its movements.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { withTransaction } from '../src/db/pool.js';
import { changeStock } from '../src/services/stockLedger.js';
import { MAX_PENDING_ORDERS } from '../src/services/salesOrders.js';
import { cleanupUsers, createUser, login, newTag, pool, startApi } from './helpers.js';

const tag = newTag('CO');
let api;
let staff;
let staffToken;
let adminToken;
const ids = { customers: [], products: {}, warehouses: {} };
const shops = {};
const PASSWORD = 'App-pass-123';

const insert = async (sql, params) => (await pool.query(sql, params))[0].insertId;

before(async () => {
  api = await startApi();
  staff = await createUser(tag, 'staff');
  staffToken = await login(api.call, staff);
  adminToken = await login(api.call, await createUser(tag, 'admin'));

  ids.category = await insert('INSERT INTO categories (code, name) VALUES (?, ?)', [tag, `Test ${tag}`]);
  for (const key of ['main', 'empty']) {
    ids.warehouses[key] = await insert("INSERT INTO warehouses (code, name, city) VALUES (?, ?, 'Test')", [`${tag}${key[0].toUpperCase()}`, `Test ${tag} ${key}`]);
  }
  for (const [key, price, cost, stock, active] of [['cable', 25, 10, 10, 1], ['plug', 4, 1.5, 100, 1], ['old', 9, 3, 0, 0]]) {
    ids.products[key] = await insert(
      'INSERT INTO products (sku, name, category_id, cost_price, sale_price, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      [`TEST-${tag}-${key.toUpperCase()}`, `Test ${tag} ${key}`, ids.category, cost, price, active]
    );
    if (stock) {
      await withTransaction((conn) => changeStock(conn, {
        productId: ids.products[key], warehouseId: ids.warehouses.main, change: stock, type: 'adjustment', note: 'test setup', userId: staff.id,
      }));
    }
  }
  for (const name of ['first', 'second', 'busy']) {
    const { body } = await api.call('POST', '/customers', { token: staffToken, body: { name: `${tag} ${name}` } });
    ids.customers.push(body.customer.id);
    const email = `${tag.toLowerCase()}-${name}@test.invalid`;
    const invited = await api.call('POST', `/customers/${body.customer.id}/accounts`, { token: staffToken, body: { name: `Buyer ${name}`, email } });
    const accepted = await api.call('POST', '/customer/auth/accept-invite', { body: { email, code: invited.body.code, password: PASSWORD } });
    shops[name] = { customer: body.customer, token: accepted.body.token, account: accepted.body.account };
  }
});

after(async () => {
  try {
    const products = Object.values(ids.products);
    if (ids.customers.length) {
      await pool.query('DELETE FROM sales_orders WHERE customer_id IN (?)', [ids.customers]);
      await pool.query("DELETE FROM audit_logs WHERE entity_type = 'customer' AND entity_id IN (?)", [ids.customers]);
      await pool.query('DELETE FROM customers WHERE id IN (?)', [ids.customers]);
    }
    if (products.length) {
      await pool.query('DELETE FROM stock_movements WHERE product_id IN (?)', [products]);
      await pool.query('DELETE FROM stock WHERE product_id IN (?)', [products]);
      await pool.query('DELETE FROM products WHERE id IN (?)', [products]);
    }
    await pool.query('DELETE FROM categories WHERE id = ?', [ids.category]);
    await pool.query('DELETE FROM warehouses WHERE id IN (?)', [Object.values(ids.warehouses)]);
    await cleanupUsers();
  } finally {
    await api?.close();
    await pool.end();
  }
});

const send = (shop, items, note) => api.call('POST', '/customer/orders', { token: shops[shop].token, body: { items, note } });
const staffCall = (method, path, body) => api.call(method, path, { token: staffToken, body });
const stockOf = async (key, warehouse = 'main') => {
  const [[row]] = await pool.query('SELECT quantity FROM stock WHERE product_id = ? AND warehouse_id = ?', [ids.products[key], ids.warehouses[warehouse]]);
  return row?.quantity ?? 0;
};
const line = (key, quantity) => ({ productId: ids.products[key], quantity });

test('a sent order waits as pending: no warehouse, no stock taken, no revenue', async () => {
  const sent = await send('first', [line('cable', 2), line('plug', 5)], 'Deliver after 2pm');
  assert.equal(sent.status, 201, sent.body?.message);
  const { order } = sent.body;
  assert.equal(order.status, 'pending');
  assert.equal(order.totalAmount, 70);
  assert.equal(order.sentFromApp, true);
  assert.equal(order.sentBy, 'Buyer first');
  assert.ok(order.placedAt);
  assert.equal(order.note, 'Deliver after 2pm');
  assert.ok(!('warehouse' in order));
  assert.equal(await stockOf('cable'), 10, 'no stock taken');

  // Staff see it in the list, marked as pending and sent from the app.
  const list = await staffCall('GET', `/sales-orders?status=pending&customerId=${shops.first.customer.id}`);
  assert.equal(list.body.total, 1);
  const row = list.body.rows[0];
  assert.equal(row.warehouse, null);
  assert.equal(row.createdBy, null);
  assert.equal(row.sentBy.name, 'Buyer first');
  assert.ok((await staffCall('GET', '/reports/summary')).body.pendingOrders >= 1, 'counted on the dashboard');
  const customer = (await staffCall('GET', `/customers/${shops.first.customer.id}`)).body.customer;
  assert.deepEqual([customer.orderCount, customer.revenue, customer.stats.pendingCount], [0, 0, 1], 'not a sale yet');

  // Nothing to invoice yet.
  assert.equal((await staffCall('GET', `/sales-orders/${order.id}/invoice.pdf`)).status, 409);
  assert.equal((await api.call('GET', `/customer/orders/${order.id}/invoice.pdf`, { token: shops.first.token })).status, 409);

  // Logged with the customer login as the author.
  const logs = await api.call('GET', `/audit-logs?entity=sales_order&entityId=${order.id}`, { token: adminToken });
  assert.equal(logs.body.rows[0].customerAccount.id, shops.first.account.id);
});

test('sending: checks on the lines', async () => {
  for (const [items, message] of [
    [[], /at least one product/],
    [[line('cable', 1), line('cable', 2)], /already on the order/],
    [[line('cable', 0)], /at least 1/],
    [[line('cable', 10_001)], /at most 10,000/],
    [[line('old', 1)], /not available/],
    [[{ productId: 999999999, quantity: 1 }], /not available/],
  ]) {
    const res = await send('second', items);
    assert.equal(res.status, 400, JSON.stringify(items));
    assert.match(res.body.message, message);
  }
  // The price comes from the product, never from the request.
  const sent = await send('second', [{ ...line('plug', 1), unitPrice: 0.01 }]);
  assert.equal(sent.body.order.items[0].unitPrice, 4);
  await api.call('POST', `/customer/orders/${sent.body.order.id}/cancel`, { token: shops.second.token });
});

test('confirm: Staff pick the warehouse and the stock is taken then; short stock changes nothing', async () => {
  const { order } = (await send('first', [line('cable', 3)])).body;

  // The other warehouse has none: refused, and the order is still pending.
  const short = await staffCall('POST', `/sales-orders/${order.id}/confirm`, { warehouseId: ids.warehouses.empty });
  assert.equal(short.status, 409);
  assert.match(short.body.message, /out of stock/);
  assert.equal((await staffCall('GET', `/sales-orders/${order.id}`)).body.salesOrder.status, 'pending');
  assert.equal(await stockOf('cable'), 10);

  assert.equal((await staffCall('POST', `/sales-orders/${order.id}/confirm`, {})).status, 400, 'a warehouse is needed');
  assert.match((await staffCall('POST', `/sales-orders/${order.id}/confirm`, { warehouseId: ids.warehouses.main, discount: 100 })).body.message, /can't be more than the subtotal/);

  const confirmed = await staffCall('POST', `/sales-orders/${order.id}/confirm`, { warehouseId: ids.warehouses.main, discount: '5.50' });
  assert.equal(confirmed.status, 200, confirmed.body?.message);
  const so = confirmed.body.salesOrder;
  assert.equal(so.status, 'completed');
  assert.equal(so.warehouse.id, ids.warehouses.main);
  assert.deepEqual([so.subtotal, so.discount, so.totalAmount], [75, 5.5, 69.5]);
  assert.equal(so.confirmedBy.id, staff.id);
  assert.equal(so.sentBy.name, 'Buyer first', 'still shows who sent it');
  assert.equal(await stockOf('cable'), 7);
  const [[item]] = await pool.query('SELECT unit_cost FROM sales_order_items WHERE sales_order_id = ?', [order.id]);
  assert.equal(Number(item.unit_cost), 10, 'cost at the time of the sale, for profit');
  const [[movement]] = await pool.query("SELECT quantity_change, reference_id FROM stock_movements WHERE reference_type = 'sales_order' AND reference_id = ?", [order.id]);
  assert.equal(movement.quantity_change, -3);

  // Now it is a sale: in the customer's totals, with an invoice, and done for good.
  const mine = (await api.call('GET', `/customer/orders/${order.id}`, { token: shops.first.token })).body.order;
  assert.equal(mine.status, 'completed');
  assert.ok(mine.confirmedAt);
  assert.equal((await api.call('GET', `/customer/orders/${order.id}/invoice.pdf`, { token: shops.first.token })).status, 200);
  const again = await staffCall('POST', `/sales-orders/${order.id}/confirm`, { warehouseId: ids.warehouses.main });
  assert.equal(again.status, 409);
  assert.match(again.body.message, /already completed/);
  assert.equal(await stockOf('cable'), 7, 'taken once');

  const logs = await api.call('GET', `/audit-logs?entity=sales_order&entityId=${order.id}&action=confirm`, { token: adminToken });
  assert.equal(logs.body.rows[0].user.id, staff.id);
});

test('reject: needs a reason, which the customer sees; no stock moves', async () => {
  const { order } = (await send('first', [line('plug', 10)])).body;
  assert.equal((await staffCall('POST', `/sales-orders/${order.id}/reject`, { reason: '' })).status, 400);

  const rejected = await staffCall('POST', `/sales-orders/${order.id}/reject`, { reason: 'We no longer ship to this address' });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.body.salesOrder.status, 'rejected');
  assert.equal(rejected.body.salesOrder.cancelledBy.id, staff.id);
  assert.equal(await stockOf('plug'), 100);

  const mine = (await api.call('GET', `/customer/orders/${order.id}`, { token: shops.first.token })).body.order;
  assert.equal(mine.status, 'rejected');
  assert.equal(mine.cancelReason, 'We no longer ship to this address');
  assert.equal((await staffCall('POST', `/sales-orders/${order.id}/confirm`, { warehouseId: ids.warehouses.main })).status, 409, "a rejected order can't be confirmed");
  assert.equal((await staffCall('POST', `/sales-orders/${order.id}/reject`, { reason: 'Again' })).status, 409);
});

test('the customer can withdraw their own pending order, and only that', async () => {
  const { order } = (await send('first', [line('plug', 1)])).body;
  const cancel = (shop, id) => api.call('POST', `/customer/orders/${id}/cancel`, { token: shops[shop].token });

  const other = await cancel('second', order.id);
  assert.equal(other.status, 404, "another customer's order is not found");

  // Staff don't cancel a pending order: they reject it.
  const staffCancel = await api.call('POST', `/sales-orders/${order.id}/cancel`, { token: adminToken, body: { reason: 'x' } });
  assert.equal(staffCancel.status, 409);
  assert.match(staffCancel.body.message, /reject it instead/);

  const done = await cancel('first', order.id);
  assert.equal(done.status, 200);
  assert.equal(done.body.order.status, 'cancelled');
  assert.equal(done.body.order.cancelReason, 'Cancelled by the customer');

  const twice = await cancel('first', order.id);
  assert.equal(twice.status, 409);
  assert.equal(twice.body.salesOrder, undefined, 'no staff details in the answer to a customer');
  assert.equal((await staffCall('POST', `/sales-orders/${order.id}/confirm`, { warehouseId: ids.warehouses.main })).status, 409);
});

test('two people confirming the same order at once take the stock once', async () => {
  const { order } = (await send('second', [line('cable', 4)])).body;
  const before = await stockOf('cable');
  const results = await Promise.all([
    staffCall('POST', `/sales-orders/${order.id}/confirm`, { warehouseId: ids.warehouses.main }),
    api.call('POST', `/sales-orders/${order.id}/confirm`, { token: adminToken, body: { warehouseId: ids.warehouses.main } }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await stockOf('cable'), before - 4);
});

test(`at most ${MAX_PENDING_ORDERS} orders waiting per customer`, async () => {
  for (let i = 0; i < MAX_PENDING_ORDERS; i += 1) assert.equal((await send('busy', [line('plug', 1)])).status, 201);
  const refused = await send('busy', [line('plug', 1)]);
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /waiting for confirmation/);
});

test('stock still equals the sum of its movements', async () => {
  for (const key of ['cable', 'plug']) {
    const [[{ moved }]] = await pool.query('SELECT COALESCE(SUM(quantity_change), 0) AS moved FROM stock_movements WHERE product_id = ? AND warehouse_id = ?', [ids.products[key], ids.warehouses.main]);
    assert.equal(Number(moved), await stockOf(key), key);
  }
});
