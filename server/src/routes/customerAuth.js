// Sign-in for the customer app (/api/customer/auth). Logins are only made by a Staff invite:
// there is no sign-up here.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool, withTransaction } from '../db/pool.js';
import { apiLimiter, authLimiter } from '../auth/rateLimit.js';
import { ACCOUNT_SQL, publicAccount, requireCustomer, signCustomerToken } from '../auth/customerAuth.js';
import { acceptInvite } from '../services/customerAccounts.js';
import { sendAppError } from '../services/errors.js';

const router = Router();

router.use(apiLimiter);

const loadAccount = async (where, value) => (await pool.query(`${ACCOUNT_SQL} WHERE ${where} = ?`, [value]))[0][0];

// POST /api/customer/auth/accept-invite { email, code, password } - sets the password with the
// code from Staff, and signs in.
router.post('/accept-invite', authLimiter, async (req, res, next) => {
  try {
    const id = await withTransaction((conn) => acceptInvite(conn, req.ip ?? null, req.body));
    const account = await loadAccount('a.id', id);
    res.json({ token: signCustomerToken(account), account: publicAccount(account) });
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// POST /api/customer/auth/login { email, password }
router.post('/login', authLimiter, async (req, res, next) => {
  const email = String(req.body.email ?? '').trim().toLowerCase();
  const password = String(req.body.password ?? '');
  if (!email || !password) return res.status(400).json({ message: 'Email and password are required' });
  try {
    const account = await loadAccount('a.email', email);
    // Same message for an unknown email, a wrong password and an invite not accepted yet.
    if (!account?.password_hash || !(await bcrypt.compare(password, account.password_hash))) {
      return res.status(401).json({ message: 'Invalid email or password' });
    }
    if (!account.is_active || !account.customer_active) return res.status(403).json({ message: 'This login has been deactivated' });
    await pool.query('UPDATE customer_accounts SET last_login_at = NOW() WHERE id = ?', [account.id]);
    res.json({ token: signCustomerToken(account), account: publicAccount(account) });
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/auth/me - the signed-in customer login, to restore the app's session.
router.get('/me', requireCustomer, (req, res) => {
  res.json({ account: req.customerAccount });
});

export default router;
