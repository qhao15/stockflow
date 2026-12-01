// Customer app logins: a Staff invite, accepting it with the one-time code, signing in, and the
// wall between customer and staff tokens. Failed sign-ins count towards the login rate limit
// (10 per address, per test file), so this file keeps them below that.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { cleanupUsers, createUser, login, newTag, pool, startApi } from './helpers.js';

const tag = newTag('CA');
let api;
let staff;
let token;
let adminToken;
const customers = [];

before(async () => {
  api = await startApi();
  staff = await createUser(tag, 'staff');
  token = await login(api.call, staff);
  adminToken = await login(api.call, await createUser(tag, 'admin'));
});

after(async () => {
  try {
    if (customers.length) {
      // Logins go with their customer (ON DELETE CASCADE); the audit rows written by them too.
      await pool.query("DELETE FROM audit_logs WHERE entity_type = 'customer' AND entity_id IN (?)", [customers]);
      await pool.query('DELETE FROM customers WHERE id IN (?)', [customers]);
    }
    await cleanupUsers();
  } finally {
    await api?.close();
    await pool.end();
  }
});

let count = 0;
async function newCustomer() {
  count += 1;
  const res = await api.call('POST', '/customers', { token, body: { name: `${tag} Shop ${count}` } });
  assert.equal(res.status, 201, res.body?.message);
  customers.push(res.body.customer.id);
  return res.body.customer;
}
const emailFor = (name) => `${tag.toLowerCase()}-${name}@test.invalid`;
const invite = (customerId, body) => api.call('POST', `/customers/${customerId}/accounts`, { token, body });
const accept = (body) => api.call('POST', '/customer/auth/accept-invite', { body });
const customerLogin = (email, password) => api.call('POST', '/customer/auth/login', { body: { email, password } });
const me = (customerToken) => api.call('GET', '/customer/auth/me', { token: customerToken });
const PASSWORD = 'App-pass-123';

// Invites and accepts a login; returns its account, email and token.
async function signedUp(customer, name) {
  const email = emailFor(name);
  const invited = await invite(customer.id, { name: `Buyer ${name}`, email });
  assert.equal(invited.status, 201, invited.body?.message);
  const accepted = await accept({ email, code: invited.body.code, password: PASSWORD });
  assert.equal(accepted.status, 200, accepted.body?.message);
  return { account: invited.body.account, email, token: accepted.body.token };
}

test('invite, accept with the code, sign in: the whole way', async () => {
  const customer = await newCustomer();
  const email = emailFor('anna');

  const invited = await invite(customer.id, { name: ' Anna Tran ', email: ` ${email.toUpperCase()} ` });
  assert.equal(invited.status, 201, invited.body?.message);
  const { account, code } = invited.body;
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{2}$/, 'an easy-to-read code');
  assert.doesNotMatch(code, /[01OIL]/, 'no characters that look alike');
  assert.equal(account.name, 'Anna Tran');
  assert.equal(account.email, email, 'stored lowercase');
  assert.equal(account.status, 'invited');
  assert.ok(new Date(account.inviteExpiresAt) > new Date(Date.now() + 6 * 24 * 3600 * 1000), 'valid for 7 days');

  const [[row]] = await pool.query('SELECT invite_code_hash, password_hash FROM customer_accounts WHERE id = ?', [account.id]);
  assert.equal(row.invite_code_hash.length, 64, 'only a hash of the code is stored');
  assert.ok(!row.invite_code_hash.includes(code.replaceAll('-', '')));
  assert.equal(row.password_hash, null);

  // Not usable before the invite is accepted. (1 failed attempt)
  assert.equal((await customerLogin(email, PASSWORD)).status, 401);

  // Typed in lowercase, with spaces instead of dashes: still the same code.
  const accepted = await accept({ email, code: code.toLowerCase().replaceAll('-', ' '), password: PASSWORD });
  assert.equal(accepted.status, 200, accepted.body?.message);
  assert.deepEqual(accepted.body.account, {
    id: account.id, name: 'Anna Tran', email, customer: { id: customer.id, code: customer.code, name: customer.name },
  });
  assert.equal((await me(accepted.body.token)).body.account.id, account.id);

  const signedIn = await customerLogin(email, PASSWORD);
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.body.account.customer.id, customer.id);

  const list = await api.call('GET', `/customers/${customer.id}/accounts`, { token });
  assert.equal(list.status, 200);
  assert.equal(list.body.accounts.length, 1);
  assert.equal(list.body.accounts[0].status, 'active');
  assert.ok(list.body.accounts[0].lastLoginAt, 'the last sign-in is shown to Staff');
  assert.equal(list.body.accounts[0].password_hash, undefined, 'no hashes in the answer');
  assert.equal(list.body.accounts[0].inviteCodeHash, undefined);

  // The audit log names Staff for the invite and the customer login for accepting it; never the code.
  const logs = await api.call('GET', `/audit-logs?entity=customer&entityId=${customer.id}`, { token: adminToken });
  const byAction = Object.fromEntries(logs.body.rows.map((r) => [r.action, r]));
  assert.equal(byAction.invite.user.id, staff.id);
  assert.equal(byAction.invite.changes.login, email);
  assert.equal(byAction.accept_invite.user, null);
  assert.equal(byAction.accept_invite.customerAccount.id, account.id);
  assert.ok(!JSON.stringify(logs.body.rows).includes(code), 'the code is never logged');
});

test('a code works once, with its own email, before it expires (5 failed attempts)', async () => {
  const customer = await newCustomer();
  const email = emailFor('bao');
  const { body } = await invite(customer.id, { name: 'Bao', email });

  const wrongEmail = await accept({ email: emailFor('someone-else'), code: body.code, password: PASSWORD });
  assert.equal(wrongEmail.status, 400);
  assert.match(wrongEmail.body.message, /wrong or has expired/);
  assert.equal((await accept({ email, code: 'AAAA-BBBB-CC', password: PASSWORD })).status, 400, 'a wrong code');
  assert.match((await accept({ email, code: body.code, password: 'short' })).body.message, /at least 8/);

  assert.equal((await accept({ email, code: body.code, password: PASSWORD })).status, 200);
  assert.equal((await accept({ email, code: body.code, password: 'Another-pass-1' })).status, 400, 'used already');

  // An expired invite: refused, shown as expired, and a new code fixes it.
  const late = emailFor('late');
  const lateInvite = await invite(customer.id, { name: 'Late', email: late });
  await pool.query('UPDATE customer_accounts SET invite_expires_at = NOW() - INTERVAL 1 MINUTE WHERE id = ?', [lateInvite.body.account.id]);
  assert.equal((await accept({ email: late, code: lateInvite.body.code, password: PASSWORD })).status, 400);
  const list = await api.call('GET', `/customers/${customer.id}/accounts`, { token });
  assert.equal(list.body.accounts.find((a) => a.email === late).status, 'expired');

  const again = await api.call('POST', `/customers/${customer.id}/accounts/${lateInvite.body.account.id}/invite`, { token });
  assert.equal(again.status, 200, again.body?.message);
  assert.notEqual(again.body.code, lateInvite.body.code);
  assert.equal(again.body.account.status, 'invited');
  assert.equal((await accept({ email: late, code: again.body.code, password: PASSWORD })).status, 200);
});

test('a new code resets a forgotten password, and signs out the old sessions', async () => {
  const customer = await newCustomer();
  const { account, email } = await signedUp(customer, 'chi');
  // A session from before the reset, signed a minute ago (after the first password, set two minutes ago).
  await pool.query('UPDATE customer_accounts SET password_changed_at = NOW() - INTERVAL 2 MINUTE WHERE id = ?', [account.id]);
  const oldToken = jwt.sign({ sub: account.id, typ: 'customer', iat: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_SECRET);
  assert.equal((await me(oldToken)).status, 200);

  const reset = await api.call('POST', `/customers/${customer.id}/accounts/${account.id}/invite`, { token });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.account.status, 'active', 'still active');
  assert.equal(reset.body.account.newCodePending, true);
  assert.equal((await customerLogin(email, PASSWORD)).status, 200, 'the old password works until the code is used');

  assert.equal((await accept({ email, code: reset.body.code, password: 'New-pass-456' })).status, 200);
  const signedOut = await me(oldToken);
  assert.equal(signedOut.status, 401);
  assert.match(signedOut.body.message, /password was changed/);
  assert.equal((await customerLogin(email, 'New-pass-456')).status, 200);
});

test('customer and staff tokens never open each other\'s routes', async () => {
  const customer = await newCustomer();
  const { token: customerToken } = await signedUp(customer, 'dung');

  for (const path of ['/auth/me', '/products', '/customers', `/customers/${customer.id}/accounts`, '/reports/summary']) {
    const res = await api.call('GET', path, { token: customerToken });
    assert.equal(res.status, 401, `customer token on ${path}`);
  }
  const staffOnCustomer = await me(token);
  assert.equal(staffOnCustomer.status, 401, 'staff token on the customer app');
  assert.match(staffOnCustomer.body.message, /customer account/);
  assert.equal((await me(undefined)).status, 401);
});

test('deactivating a login, or its customer, ends its sessions (2 failed attempts)', async () => {
  const customer = await newCustomer();
  const { account, email, token: customerToken } = await signedUp(customer, 'em');
  const setActive = (isActive) => api.call('PATCH', `/customers/${customer.id}/accounts/${account.id}`, { token, body: { isActive } });

  const off = await setActive(false);
  assert.equal(off.status, 200);
  assert.equal(off.body.account.status, 'inactive');
  assert.equal((await me(customerToken)).status, 401);
  assert.equal((await customerLogin(email, PASSWORD)).status, 403);
  assert.equal((await api.call('POST', `/customers/${customer.id}/accounts/${account.id}/invite`, { token })).status, 409, 'no new code for a deactivated login');

  assert.equal((await setActive(true)).body.account.status, 'active');
  assert.equal((await me(customerToken)).status, 200, 'back on');

  // The whole customer turned off: its logins stop too, and no new invites.
  await api.call('PATCH', `/customers/${customer.id}`, { token, body: { isActive: false } });
  assert.equal((await me(customerToken)).status, 401);
  assert.equal((await customerLogin(email, PASSWORD)).status, 403);
  const refused = await invite(customer.id, { name: 'New', email: emailFor('new') });
  assert.equal(refused.status, 409);
  assert.match(refused.body.message, /inactive/);

  const logs = await api.call('GET', `/audit-logs?entity=customer&entityId=${customer.id}&action=update`, { token: adminToken });
  assert.ok(logs.body.rows.some((r) => r.changes.login === email && r.changes.isActive?.[1] === false), 'deactivation logged');
});

test('invites: validation, one login per email, and logins of another customer', async () => {
  const customer = await newCustomer();
  const other = await newCustomer();
  for (const [body, message] of [
    [{ name: '', email: emailFor('x') }, /Name is required/],
    [{ name: 'X', email: 'not-an-email' }, /valid email/],
  ]) {
    const res = await invite(customer.id, body);
    assert.equal(res.status, 400);
    assert.match(res.body.message, message);
  }
  const email = emailFor('giang');
  assert.equal((await invite(customer.id, { name: 'Giang', email })).status, 201);
  const duplicate = await invite(other.id, { name: 'Giang', email: email.toUpperCase() });
  assert.equal(duplicate.status, 409);
  assert.match(duplicate.body.message, /already has an app login/);

  assert.equal((await invite(999999999, { name: 'X', email: emailFor('nobody') })).status, 404);
  assert.equal((await api.call('GET', '/customers/999999999/accounts', { token })).status, 404);

  // A login is only reachable through its own customer.
  const [[{ id }]] = await pool.query('SELECT id FROM customer_accounts WHERE email = ?', [email]);
  assert.equal((await api.call('POST', `/customers/${other.id}/accounts/${id}/invite`, { token })).status, 404);
  assert.equal((await api.call('PATCH', `/customers/${other.id}/accounts/${id}`, { token, body: { isActive: false } })).status, 404);
  assert.equal((await api.call('PATCH', `/customers/${customer.id}/accounts/${id}`, { token, body: { isActive: 'no' } })).status, 400);
});
