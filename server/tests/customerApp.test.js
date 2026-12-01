// The customer app's API: the catalog shows availability but never cost or stock numbers, each
// customer sees only their own orders and invoices, and their own contact details and password.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { withTransaction } from '../src/db/pool.js';
import { changeStock } from '../src/services/stockLedger.js';
import { cancelSalesOrder, createSalesOrder } from '../src/services/salesOrders.js';
import { cleanupUsers, createUser, login, newTag, pool, startApi } from './helpers.js';

const tag = newTag('CP');
let api;
let staff;
let staffToken;
const ids = { customers: [], products: {} };
const shops = {}; // name -> { customer, account, email, token }
const orders = {};
const PASSWORD = 'App-pass-123';

const insert = async (sql, params) => (await pool.query(sql, params))[0].insertId;

before(async () => {
  api = await startApi();
  staff = await createUser(tag, 'staff');
  staffToken = await login(api.call, staff);

  ids.category = await insert('INSERT INTO categories (code, name) VALUES (?, ?)', [tag, `Test ${tag}`]);
  ids.warehouse = await insert("INSERT INTO warehouses (code, name, city) VALUES (?, ?, 'Test')", [tag, `Test ${tag}`]);
  // plenty: 50 in stock; few: 3, at or below its minimum of 5; none: no stock; hidden: inactive.
  for (const [key, price, stock, active] of [['plenty', 30, 50, 1], ['few', 10, 3, 1], ['none', 20, 0, 1], ['hidden', 15, 10, 0]]) {
    const id = await insert(
      'INSERT INTO products (sku, name, brand, category_id, cost_price, sale_price, min_stock, is_active) VALUES (?, ?, ?, ?, 4.25, ?, 5, ?)',
      [`TEST-${tag}-${key.toUpperCase()}`, `Test ${tag} ${key}`, `Brand${tag}`, ids.category, price, active]
    );
    ids.products[key] = id;
    if (stock) {
      await withTransaction((conn) => changeStock(conn, {
        productId: id, warehouseId: ids.warehouse, change: stock, type: 'adjustment', note: 'test setup', userId: staff.id,
      }));
    }
  }

  // Two customers, each with a login and orders of their own.
  for (const name of ['first', 'second']) {
    const { body } = await api.call('POST', '/customers', { token: staffToken, body: { name: `${tag} ${name}`, phone: '0900 000 000' } });
    ids.customers.push(body.customer.id);
    const email = `${tag.toLowerCase()}-${name}@test.invalid`;
    const invited = await api.call('POST', `/customers/${body.customer.id}/accounts`, { token: staffToken, body: { name: `Buyer ${name}`, email } });
    const accepted = await api.call('POST', '/customer/auth/accept-invite', { body: { email, code: invited.body.code, password: PASSWORD } });
    shops[name] = { customer: body.customer, account: accepted.body.account, email, token: accepted.body.token };
  }
  const sell = (customer, quantity) => withTransaction((conn) => createSalesOrder(conn, {
    customerId: customer.id, warehouseId: ids.warehouse, discount: 0, note: null, items: [{ productId: ids.products.plenty, quantity }],
  }, staff.id));
  orders.completed = await sell(shops.first.customer, 2);
  orders.cancelled = await sell(shops.first.customer, 1);
  await withTransaction((conn) => cancelSalesOrder(conn, orders.cancelled.id, 'Changed their mind', staff.id));
  orders.other = await sell(shops.second.customer, 1);
});

after(async () => {
  try {
    if (ids.customers.length) {
      await pool.query('DELETE FROM sales_orders WHERE customer_id IN (?)', [ids.customers]);
      await pool.query("DELETE FROM audit_logs WHERE entity_type = 'customer' AND entity_id IN (?)", [ids.customers]);
      await pool.query('DELETE FROM customers WHERE id IN (?)', [ids.customers]);
    }
    const products = Object.values(ids.products);
    if (products.length) {
      await pool.query('DELETE FROM stock_movements WHERE product_id IN (?)', [products]);
      await pool.query('DELETE FROM stock WHERE product_id IN (?)', [products]);
      await pool.query('DELETE FROM products WHERE id IN (?)', [products]);
    }
    if (ids.category) await pool.query('DELETE FROM categories WHERE id = ?', [ids.category]);
    if (ids.warehouse) await pool.query('DELETE FROM warehouses WHERE id = ?', [ids.warehouse]);
    await cleanupUsers();
  } finally {
    await api?.close();
    await pool.end();
  }
});

const as = (name) => (method, path, body) => api.call(method, path, { token: shops[name].token, body });

test('the catalog: active products, the sale price and availability, never cost or stock numbers', async () => {
  const first = as('first');
  const res = await first('GET', `/customer/products?search=${tag}`);
  assert.equal(res.status, 200, res.body?.message);
  assert.equal(res.body.total, 3, 'the inactive product is left out');
  const bySku = Object.fromEntries(res.body.rows.map((p) => [p.sku.split('-').at(-1), p]));
  assert.deepEqual(
    [bySku.PLENTY.availability, bySku.FEW.availability, bySku.NONE.availability],
    ['in_stock', 'low', 'out_of_stock']
  );
  assert.equal(bySku.PLENTY.salePrice, 30);
  assert.equal(bySku.PLENTY.categoryName, `Test ${tag}`);
  const text = JSON.stringify(res.body);
  assert.doesNotMatch(text, /cost|4\.25/i, 'no cost price');
  for (const field of ['stock', 'minStock', 'quantity', 'quantities', 'lowWarehouses', 'version']) {
    assert.ok(!(field in bySku.PLENTY), `no ${field}`);
  }

  // Filters and sorting.
  const names = async (q) => (await first('GET', `/customer/products?search=${tag}&${q}`)).body.rows.map((p) => p.sku.split('-').at(-1));
  assert.deepEqual(await names('inStock=true&sort=price&dir=desc'), ['PLENTY', 'FEW']);
  assert.deepEqual(await names('sort=price'), ['FEW', 'NONE', 'PLENTY']);
  assert.equal((await first('GET', `/customer/products?search=Brand${tag}&categoryId=${ids.category}&limit=2`)).body.rows.length, 2, 'by brand, with paging');

  const one = await first('GET', `/customer/products/${ids.products.few}`);
  assert.equal(one.body.product.availability, 'low');
  assert.equal((await first('GET', `/customer/products/${ids.products.hidden}`)).status, 404, 'an inactive product is not found');

  const categories = await first('GET', '/customer/categories');
  assert.equal(categories.body.categories.find((c) => c.id === ids.category).productCount, 3);
});

test('each customer sees only their own orders, without warehouse or staff names', async () => {
  const first = as('first');
  const list = await first('GET', '/customer/orders');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.rows.map((o) => o.id).sort(), [orders.completed.id, orders.cancelled.id].sort());
  assert.equal(list.body.total, 2);
  assert.deepEqual((await first('GET', '/customer/orders?status=cancelled')).body.rows.map((o) => o.id), [orders.cancelled.id]);
  assert.deepEqual((await as('second')('GET', '/customer/orders')).body.rows.map((o) => o.id), [orders.other.id]);

  const detail = await first('GET', `/customer/orders/${orders.completed.id}`);
  assert.equal(detail.status, 200);
  const { order } = detail.body;
  assert.equal(order.totalAmount, 60);
  assert.deepEqual(order.items.map(({ sku, quantity, unitPrice, lineTotal }) => ({ sku, quantity, unitPrice, lineTotal })), [
    { sku: `TEST-${tag}-PLENTY`, quantity: 2, unitPrice: 30, lineTotal: 60 },
  ]);
  for (const field of ['warehouse', 'createdBy', 'cancelledBy', 'customer']) assert.ok(!(field in order), `no ${field}`);
  assert.doesNotMatch(JSON.stringify(order), /cost|Test staff/i);

  const cancelled = await first('GET', `/customer/orders/${orders.cancelled.id}`);
  assert.equal(cancelled.body.order.cancelReason, 'Changed their mind');
  assert.ok(cancelled.body.order.cancelledAt);

  // Another customer's order looks the same as one that doesn't exist.
  const other = await first('GET', `/customer/orders/${orders.other.id}`);
  assert.equal(other.status, 404);
  assert.equal((await first('GET', '/customer/orders/999999999')).body.message, other.body.message);
});

test('invoices: own completed orders only', async () => {
  const first = as('first');
  const pdf = await first('GET', `/customer/orders/${orders.completed.id}/invoice.pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
  assert.match(pdf.headers.get('content-disposition'), new RegExp(orders.completed.orderNumber));

  assert.equal((await first('GET', `/customer/orders/${orders.cancelled.id}/invoice.pdf`)).status, 409);
  assert.equal((await first('GET', `/customer/orders/${orders.other.id}/invoice.pdf`)).status, 404);
});

test('profile: contact details can be changed, the company name and code cannot', async () => {
  const second = as('second');
  const profile = await second('GET', '/customer/profile');
  assert.equal(profile.status, 200);
  assert.equal(profile.body.account.email, shops.second.email);
  assert.equal(profile.body.customer.name, `${tag} second`);
  assert.equal(profile.body.customer.notes, undefined, 'staff notes are not shown');

  const saved = await second('PATCH', '/customer/profile', {
    contactName: 'Hoa Le', phone: '+84 28 3822 1234', email: `Orders@${tag}.Example`, name: 'Hacked name', code: 'X', notes: 'x',
  });
  assert.equal(saved.status, 200, saved.body?.message);
  assert.equal(saved.body.customer.contactName, 'Hoa Le');
  assert.equal(saved.body.customer.email, `orders@${tag.toLowerCase()}.example`);
  assert.equal(saved.body.customer.name, `${tag} second`, 'the company name is unchanged');
  assert.equal(saved.body.customer.code, shops.second.customer.code);

  assert.equal((await second('PATCH', '/customer/profile', { name: 'Only the name' })).status, 400);
  assert.match((await second('PATCH', '/customer/profile', { phone: 'call me' })).body.message, /Phone/);

  // Staff see the change, with the customer login as its author.
  const adminToken = await login(api.call, await createUser(tag, 'admin'));
  const logs = await api.call('GET', `/audit-logs?entity=customer&entityId=${shops.second.customer.id}&action=update`, { token: adminToken });
  const row = logs.body.rows[0];
  assert.equal(row.customerAccount.id, shops.second.account.id);
  assert.deepEqual(row.changes.contactName, [null, 'Hoa Le']);
});

test('password: the current one is needed, and other devices are signed out', async () => {
  const { account, email } = shops.first;
  const change = (token, body) => api.call('POST', '/customer/profile/password', { token, body });
  // A session from another device, signed a minute ago (after the password was set two minutes ago).
  await pool.query('UPDATE customer_accounts SET password_changed_at = NOW() - INTERVAL 2 MINUTE WHERE id = ?', [account.id]);
  const otherDevice = jwt.sign({ sub: account.id, typ: 'customer', iat: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET);

  assert.match((await change(otherDevice, { currentPassword: 'wrong-one', newPassword: 'New-pass-456' })).body.message, /incorrect/);
  assert.match((await change(otherDevice, { currentPassword: PASSWORD, newPassword: 'short' })).body.message, /at least 8/);
  assert.equal((await change(otherDevice, { currentPassword: PASSWORD, newPassword: PASSWORD })).status, 400);

  const changed = await change(otherDevice, { currentPassword: PASSWORD, newPassword: 'New-pass-456' });
  assert.equal(changed.status, 200, changed.body?.message);
  assert.equal(changed.body.account.id, account.id);
  assert.equal((await api.call('GET', '/customer/profile', { token: changed.body.token })).status, 200, 'the new token works');
  assert.equal((await api.call('GET', '/customer/profile', { token: otherDevice })).status, 401, 'the other device is signed out');
  assert.equal((await api.call('POST', '/customer/auth/login', { body: { email, password: 'New-pass-456' } })).status, 200);
  shops.first.token = changed.body.token;
});

test('every customer route needs a customer login', async () => {
  for (const path of ['/customer/products', '/customer/categories', '/customer/orders', `/customer/orders/${orders.completed.id}`, '/customer/profile']) {
    assert.equal((await api.call('GET', path)).status, 401, `no token: ${path}`);
    assert.equal((await api.call('GET', path, { token: staffToken })).status, 401, `staff token: ${path}`);
  }
  // /api/customers (staff) and /api/customer (the app) are different places.
  assert.equal((await api.call('GET', `/customers/${shops.first.customer.id}`, { token: staffToken })).status, 200);
  assert.equal((await api.call('GET', `/customers/${shops.first.customer.id}`, { token: shops.first.token })).status, 401);
});
