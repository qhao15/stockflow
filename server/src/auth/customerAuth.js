// Sign-in for the customer app. Customer tokens carry typ: 'customer', so the staff check
// (requireAuth) refuses them and requireCustomer below refuses staff tokens: the two kinds of
// login never open each other's routes.
import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';

// The app stays signed in longer than the web app: people open it now and then on their phone.
export function signCustomerToken(account) {
  return jwt.sign({ sub: account.id, typ: 'customer' }, process.env.JWT_SECRET, {
    expiresIn: process.env.CUSTOMER_JWT_EXPIRES_IN || '30d',
  });
}

// What the app gets about the signed-in person: never the hashes or the invite state.
export const publicAccount = (row) => ({
  id: row.id,
  name: row.name,
  email: row.email,
  customer: { id: row.customer_id, code: row.customer_code, name: row.customer_name },
});

// The login with its customer, for sign-in and for every customer request.
export const ACCOUNT_SQL = `SELECT a.*, c.code AS customer_code, c.name AS customer_name, c.is_active AS customer_active
  FROM customer_accounts a JOIN customers c ON c.id = a.customer_id`;

// Verifies a customer token and reloads the login, so deactivating it or its customer, or a
// new password, takes effect on the next request. Sets req.customerAccount.
export async function requireCustomer(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Authentication required' });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: 'Session expired, please sign in again' });
  }
  if (payload.typ !== 'customer') return res.status(401).json({ message: 'Sign in with a customer account' });

  try {
    const [rows] = await pool.query(
      `${ACCOUNT_SQL.replace('SELECT a.*,', 'SELECT a.*, a.password_changed_at > FROM_UNIXTIME(?) AS password_changed_since,')} WHERE a.id = ?`,
      [payload.iat, payload.sub]
    );
    const account = rows[0];
    if (!account || !account.is_active || !account.customer_active || !account.password_hash) {
      return res.status(401).json({ message: 'Account not available' });
    }
    if (account.password_changed_since) {
      return res.status(401).json({ message: 'Your password was changed, please sign in again' });
    }
    req.customerAccount = publicAccount(account);
    next();
  } catch (err) {
    next(err);
  }
}
