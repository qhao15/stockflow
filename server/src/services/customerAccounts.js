// Customer app logins: Staff invite a person of a customer, who sets a password with the one-time
// code. A new code works the same way for a forgotten password. Codes are random enough (50 bits)
// that a fast SHA-256 hash is safe to store and look up; passwords use bcrypt as for staff.
import { createHash, randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { pool } from '../db/pool.js';
import { AppError } from './errors.js';
import { audit } from './audit.js';
import { EMAIL_RE, MIN_PASSWORD_LENGTH } from '../validators/common.js';

export const INVITE_DAYS = 7;
// No 0/O, 1/I/L: the code is read out or typed from a message.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 10;

// "K7QM-4XPA-2C": easier to read out than ten letters in a row.
export function newInviteCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}

// Spaces, dashes and case don't matter when the code is typed in.
export const hashInviteCode = (code) => createHash('sha256').update(String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');

// invited: waiting for the first password; expired: that invite ran out; active: can sign in
// (newCodePending if a new code was given and not used yet); inactive: turned off by Staff.
function status(row) {
  if (!row.is_active) return 'inactive';
  if (!row.password_hash) return row.invite_expired ? 'expired' : 'invited';
  return 'active';
}

export const toAccount = (row) => ({
  id: row.id,
  customerId: row.customer_id,
  name: row.name,
  email: row.email,
  status: status(row),
  isActive: Boolean(row.is_active),
  newCodePending: Boolean(row.password_hash && row.invite_code_hash && !row.invite_expired),
  inviteExpiresAt: row.invite_expires_at,
  lastLoginAt: row.last_login_at,
  createdAt: row.created_at,
});

const SELECT = `SELECT a.*, a.invite_expires_at <= NOW() AS invite_expired FROM customer_accounts a`;

export async function listAccounts(customerId, conn = pool) {
  const [rows] = await conn.query(`${SELECT} WHERE a.customer_id = ? ORDER BY a.created_at, a.id`, [customerId]);
  return rows.map(toAccount);
}

async function getAccount(conn, customerId, accountId, { lock = false } = {}) {
  const [rows] = await conn.query(`${SELECT} WHERE a.id = ? AND a.customer_id = ?${lock ? ' FOR UPDATE' : ''}`, [accountId, customerId]);
  return rows[0] ?? null;
}

export function validateInvite(body) {
  const name = String(body.name ?? '').trim();
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!name || name.length > 100) return { error: 'Name is required (max 100 characters)' };
  if (!EMAIL_RE.test(email) || email.length > 255) return { error: 'Please enter a valid email' };
  return { values: { name, email } };
}

const audited = (conn, ctx, customer, action, changes) => audit(conn, ctx, {
  action, entity: 'customer', entityId: customer.id, label: customer.name, changes,
});

// Sets a fresh code on the login and returns it: the only time it is ever seen.
async function setNewCode(conn, accountId) {
  const code = newInviteCode();
  await conn.query(
    'UPDATE customer_accounts SET invite_code_hash = ?, invite_expires_at = NOW() + INTERVAL ? DAY WHERE id = ?',
    [hashInviteCode(code), INVITE_DAYS, accountId]
  );
  return code;
}

async function activeCustomer(conn, customerId) {
  const [[customer]] = await conn.query('SELECT id, name, is_active FROM customers WHERE id = ? FOR UPDATE', [customerId]);
  if (!customer) throw new AppError('Customer not found', 404);
  if (!customer.is_active) throw new AppError('This customer is inactive. Activate it first.', 409);
  return customer;
}

// A new login for a customer, with its invite code.
export async function inviteAccount(conn, ctx, customerId, { name, email }) {
  const customer = await activeCustomer(conn, customerId);
  let accountId;
  try {
    const [result] = await conn.query(
      'INSERT INTO customer_accounts (customer_id, name, email, created_by) VALUES (?, ?, ?, ?)',
      [customerId, name, email, ctx.userId]
    );
    accountId = result.insertId;
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError('This email already has an app login', 409);
    throw err;
  }
  const code = await setNewCode(conn, accountId);
  await audited(conn, ctx, customer, 'invite', { login: email, name });
  return { account: toAccount(await getAccount(conn, customerId, accountId)), code };
}

// A new code for an existing login: an invite that expired, or a forgotten password. The old
// password keeps working until the code is used.
export async function newCode(conn, ctx, customerId, accountId) {
  const customer = await activeCustomer(conn, customerId);
  const row = await getAccount(conn, customerId, accountId, { lock: true });
  if (!row) throw new AppError('Login not found', 404);
  if (!row.is_active) throw new AppError('This login is deactivated. Reactivate it first.', 409);
  const code = await setNewCode(conn, accountId);
  await audited(conn, ctx, customer, 'invite', { login: row.email, reason: row.password_hash ? 'New code' : 'New invite' });
  return { account: toAccount(await getAccount(conn, customerId, accountId)), code };
}

export async function setAccountActive(conn, ctx, customerId, accountId, isActive) {
  const row = await getAccount(conn, customerId, accountId, { lock: true });
  if (!row) throw new AppError('Login not found', 404);
  if (Boolean(row.is_active) !== isActive) {
    await conn.query('UPDATE customer_accounts SET is_active = ? WHERE id = ?', [isActive ? 1 : 0, accountId]);
    const [[customer]] = await conn.query('SELECT id, name FROM customers WHERE id = ?', [customerId]);
    await audited(conn, ctx, customer, 'update', { login: row.email, isActive: [Boolean(row.is_active), isActive] });
  }
  return toAccount(await getAccount(conn, customerId, accountId));
}

const WRONG_CODE = 'This code is wrong or has expired. Ask us for a new one.';

// The customer sets their password with the code. Returns the login's id.
export async function acceptInvite(conn, ip, { email, code, password }) {
  email = String(email ?? '').trim().toLowerCase();
  password = String(password ?? '');
  if (!email || !code) throw new AppError('Email and code are required', 400);
  if (password.length < MIN_PASSWORD_LENGTH) throw new AppError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`, 400);

  const codeHash = hashInviteCode(code);
  // The same answer for a wrong email and a wrong code, so the codes can't be used to find emails.
  const [[row]] = await conn.query(
    `SELECT a.id, a.email, a.is_active, c.id AS customer_id, c.name AS customer_name, c.is_active AS customer_active
     FROM customer_accounts a JOIN customers c ON c.id = a.customer_id
     WHERE a.invite_code_hash = ? AND a.email = ? AND a.invite_expires_at > NOW() FOR UPDATE`,
    [codeHash, email]
  );
  if (!row) throw new AppError(WRONG_CODE, 400);
  if (!row.is_active || !row.customer_active) throw new AppError('This login has been deactivated', 403);

  const passwordHash = await bcrypt.hash(password, 10);
  // Guarded by the code, so two tabs using the same code can't both succeed.
  const [result] = await conn.query(
    `UPDATE customer_accounts SET password_hash = ?, password_changed_at = NOW(), invite_code_hash = NULL,
       invite_expires_at = NULL, last_login_at = NOW() WHERE id = ? AND invite_code_hash = ?`,
    [passwordHash, row.id, codeHash]
  );
  if (result.affectedRows !== 1) throw new AppError(WRONG_CODE, 400);
  await audited(conn, { customerAccountId: row.id, ip }, { id: row.customer_id, name: row.customer_name }, 'accept_invite', { login: row.email });
  return row.id;
}
