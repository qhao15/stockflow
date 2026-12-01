// The assistant in the customer app: it answers about the catalog and the customer's own orders
// only, never with stock numbers or cost prices, never with another customer's orders, and never
// for a staff login. The basic assistant answers without AI; a fake provider stands in for the AI.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { withTransaction } from '../src/db/pool.js';
import { changeStock } from '../src/services/stockLedger.js';
import { cancelSalesOrder, createSalesOrder } from '../src/services/salesOrders.js';
import { cleanupUsers, createUser, login, newTag, pool, startApi } from './helpers.js';

// These tests never call a real AI provider, whatever server/.env says.
const AI_SETTINGS = ['AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL'];
const savedAi = Object.fromEntries(AI_SETTINGS.map((name) => [name, process.env[name]]));
for (const name of AI_SETTINGS) delete process.env[name];

const tag = newTag('CC');
let api;
let staff;
let staffToken;
const ids = { customers: [] };
const shops = {};
const orders = {};
const sku = `TEST-${tag}-CABLE`;

before(async () => {
  api = await startApi();
  staff = await createUser(tag, 'staff');
  staffToken = await login(api.call, staff);
  const insert = async (sql, params) => (await pool.query(sql, params))[0].insertId;
  ids.category = await insert('INSERT INTO categories (code, name) VALUES (?, ?)', [tag, `Test ${tag}`]);
  ids.warehouse = await insert("INSERT INTO warehouses (code, name, city) VALUES (?, ?, 'Test')", [tag, `Test ${tag}`]);
  ids.product = await insert(
    'INSERT INTO products (sku, name, category_id, cost_price, sale_price, min_stock) VALUES (?, ?, ?, 7.77, 19.5, 5)',
    [sku, `Zephyr${tag} USB-C cable`, ids.category]
  );
  await withTransaction((conn) => changeStock(conn, {
    productId: ids.product, warehouseId: ids.warehouse, change: 437, type: 'adjustment', note: 'test setup', userId: staff.id,
  }));
  for (const name of ['first', 'second']) {
    const { body } = await api.call('POST', '/customers', { token: staffToken, body: { name: `${tag} ${name}` } });
    ids.customers.push(body.customer.id);
    const email = `${tag.toLowerCase()}-${name}@test.invalid`;
    const invited = await api.call('POST', `/customers/${body.customer.id}/accounts`, { token: staffToken, body: { name: `Buyer ${name}`, email } });
    const accepted = await api.call('POST', '/customer/auth/accept-invite', { body: { email, code: invited.body.code, password: 'App-pass-123' } });
    shops[name] = { customer: body.customer, token: accepted.body.token };
  }
  const sell = (customer, quantity) => withTransaction((conn) => createSalesOrder(conn, {
    customerId: customer.id, warehouseId: ids.warehouse, discount: 0, note: null, items: [{ productId: ids.product, quantity }],
  }, staff.id));
  orders.mine = await sell(shops.first.customer, 2);
  orders.rejected = (await api.call('POST', '/customer/orders', { token: shops.first.token, body: { items: [{ productId: ids.product, quantity: 1 }] } })).body.order;
  await api.call('POST', `/sales-orders/${orders.rejected.id}/reject`, { token: staffToken, body: { reason: 'Not delivered to that area' } });
  orders.theirs = await sell(shops.second.customer, 3);
  orders.theirsCancelled = await sell(shops.second.customer, 1);
  await withTransaction((conn) => cancelSalesOrder(conn, orders.theirsCancelled.id, 'Secret reason', staff.id));
});

after(async () => {
  for (const [name, value] of Object.entries(savedAi)) if (value !== undefined) process.env[name] = value;
  try {
    if (ids.customers.length) {
      await pool.query('DELETE FROM sales_orders WHERE customer_id IN (?)', [ids.customers]);
      await pool.query("DELETE FROM audit_logs WHERE entity_type = 'customer' AND entity_id IN (?)", [ids.customers]);
      await pool.query('DELETE FROM customers WHERE id IN (?)', [ids.customers]);
    }
    if (ids.product) {
      await pool.query('DELETE FROM stock_movements WHERE product_id = ?', [ids.product]);
      await pool.query('DELETE FROM stock WHERE product_id = ?', [ids.product]);
      await pool.query('DELETE FROM products WHERE id = ?', [ids.product]);
    }
    if (ids.category) await pool.query('DELETE FROM categories WHERE id = ?', [ids.category]);
    if (ids.warehouse) await pool.query('DELETE FROM warehouses WHERE id = ?', [ids.warehouse]);
    await cleanupUsers();
  } finally {
    await api?.close();
    await pool.end();
  }
});

let lastAnsweredBy;
async function ask(shop, question) {
  const messages = typeof question === 'string' ? [{ role: 'user', content: question }] : question;
  const res = await api.call('POST', '/customer/chat', { token: shops[shop].token, body: { messages } });
  assert.equal(res.status, 200, res.body?.message);
  const events = res.body.toString().split('\n\n').filter(Boolean).map((e) => JSON.parse(e.replace(/^data: /, '')));
  assert.equal(events.at(-1).type, 'done');
  lastAnsweredBy = events.at(-1).assistant;
  return events.filter((e) => e.type === 'text').map((e) => e.text).join('');
}

// Nothing a customer must not see: the stock number, the cost price, staff names, other customers.
const assertNoSecrets = (answer) => {
  assert.doesNotMatch(answer, /437|7\.77/, 'no stock number or cost price');
  assert.doesNotMatch(answer, /Test staff|second|Secret reason/, 'no staff names or other customers');
};

test('without AI, the basic assistant answers about products, with availability and links to app screens', async () => {
  const options = await api.call('GET', '/customer/chat/options', { token: shops.first.token });
  assert.deepEqual(options.body, { enabled: true, assistant: 'basic', tools: ['search_products', 'my_orders', 'order_details', 'last_purchase'] });

  const answer = await ask('first', `Do you have Zephyr${tag} in stock?`);
  assert.equal(lastAnsweredBy, 'basic');
  assert.match(answer, new RegExp(`\\[${sku}\\]\\(/products/${ids.product}\\) Zephyr${tag} USB-C cable: \\$19\\.50, in stock`));
  assertNoSecrets(answer);
});

test('the basic assistant answers about the customer\'s own orders only', async () => {
  const mine = await ask('first', 'Where is my order?');
  assert.match(mine, new RegExp(`\\[${orders.mine.orderNumber}\\]\\(/orders/${orders.mine.id}\\): completed`));
  assert.match(mine, new RegExp(orders.rejected.orderNumber));
  assert.doesNotMatch(mine, new RegExp(orders.theirs.orderNumber));

  const rejected = await ask('first', `Why was ${orders.rejected.orderNumber} rejected?`);
  assert.match(rejected, /was rejected: Not delivered to that area/);

  const last = await ask('first', 'What did I buy last time?');
  assert.match(last, new RegExp(`Your last completed order was \\[${orders.mine.orderNumber}\\]`));
  assert.match(last, /2 × Zephyr/);

  // Another customer's order number: not found, the same as one that doesn't exist.
  const theirs = await ask('first', `Show ${orders.theirs.orderNumber}`);
  assert.match(theirs, /couldn't find that order among yours/);
  assertNoSecrets(theirs);

  assert.match(await ask('first', 'How do I get an invoice?'), /Download invoice/);
  assert.match(await ask('first', 'hello'), /I can look up our products and your own orders/);
});

test('only customer logins: staff tokens are refused, and the conversation is checked', async () => {
  assert.equal((await api.call('POST', '/customer/chat', { token: staffToken, body: { messages: [{ role: 'user', content: 'hi' }] } })).status, 401);
  assert.equal((await api.call('GET', '/customer/chat/options', { token: staffToken })).status, 401);
  const tooLong = await api.call('POST', '/customer/chat', { token: shops.first.token, body: { messages: [{ role: 'user', content: 'x'.repeat(501) }] } });
  assert.equal(tooLong.status, 400);
});

// ---------- with a fake AI provider ----------

async function fakeProvider(script) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push(body);
    const step = script(body, requests.length);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (delta) => res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta }] })}\n\n`);
    (step.calls ?? []).forEach((call, index) => {
      send({ tool_calls: [{ index, id: `call-${index}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) } }] });
    });
    if (step.text) send({ content: step.text });
    res.end('data: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env.AI_BASE_URL = `http://127.0.0.1:${server.address().port}/v1`;
  process.env.AI_API_KEY = 'test-key';
  process.env.AI_MODEL = 'test-model';
  return {
    requests,
    close: () => {
      for (const name of AI_SETTINGS) delete process.env[name];
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

const toolResults = (body) => body.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));

test('with AI: only the customer lookups are offered, and they never reach another customer', async (t) => {
  // The model asks for the other customer's order and searches the catalog; then it answers.
  const provider = await fakeProvider((body, n) => (n === 1
    ? { calls: [{ name: 'order_details', args: { orderNumber: orders.theirs.orderNumber } }, { name: 'search_products', args: { query: `Zephyr${tag}` } }, { name: 'stock_levels', args: { query: sku } }] }
    : { text: 'Here you go.' }));
  t.after(provider.close);

  assert.equal((await api.call('GET', '/customer/chat/options', { token: shops.first.token })).body.assistant, 'ai');
  assert.equal(await ask('first', 'Tell me about their order and the cable'), 'Here you go.');
  assert.equal(lastAnsweredBy, 'ai');

  const [first, second] = provider.requests;
  assert.deepEqual(first.tools.map((tool) => tool.function.name), ['search_products', 'my_orders', 'order_details', 'last_purchase']);
  assert.match(first.messages[0].content, /StockFlow customer app/);
  assert.match(first.messages[0].content, new RegExp(`Buyer first of ${tag} first`));

  const [order, search, staffTool] = toolResults(second);
  assert.match(order.message, /No order .* for this customer/, "another customer's order is not found");
  assert.deepEqual(search.products.map((p) => [p.sku, p.availability, p.salePrice]), [[sku, 'in_stock', 19.5]]);
  assert.match(staffTool.error, /Unknown tool: stock_levels/, 'a staff lookup is refused, even when the model asks for it');
  assertNoSecrets(JSON.stringify([order, search]));
  assert.ok(!JSON.stringify(search).includes('costPrice'));
});

test('with AI: a provider that fails before answering hands over to the basic assistant', async (t) => {
  const provider = await fakeProvider(() => ({}));
  t.after(provider.close);
  const answer = await ask('first', 'Where is my order?');
  assert.equal(lastAnsweredBy, 'basic');
  assert.match(answer, new RegExp(orders.mine.orderNumber));
});
