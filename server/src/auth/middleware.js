import jwt from 'jsonwebtoken';
import { pool } from '../db/pool.js';
import { hasPermission, permissionsFor } from './permissions.js';

export function signToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '1d',
  });
}

export function publicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    permissions: permissionsFor(user.role),
  };
}

// Verifies the Bearer token and reloads the user, so a deactivated account or
// changed role takes effect immediately instead of when the token expires.
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Authentication required' });

  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return res.status(401).json({ message: 'Session expired, please log in again' });
  }
  // A customer app login is never a staff login: its id is a customer_accounts id, which could
  // also be a users id.
  if (payload.typ === 'customer') return res.status(401).json({ message: 'Sign in with a staff account' });

  try {
    // Compared by the database, in its own time zone: the change time may have been written by
    // a script on a computer in another time zone than this server's.
    const [rows] = await pool.query(
      `SELECT id, name, email, role, is_active, password_changed_at > FROM_UNIXTIME(?) AS password_changed_since
       FROM users WHERE id = ?`,
      [payload.iat, payload.sub]
    );
    const user = rows[0];
    if (!user || !user.is_active) return res.status(401).json({ message: 'Account not available' });
    // A password change signs out every session that logged in with the old password.
    if (user.password_changed_since) {
      return res.status(401).json({ message: 'Your password was changed, please log in again' });
    }
    req.user = publicUser(user);
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user?.role)) {
      return res.status(403).json({ message: 'You do not have permission to do this' });
    }
    next();
  };
}

// Preferred over requireRole: the role -> permission mapping lives in permissions.js.
export function requirePermission(permission) {
  return (req, res, next) => {
    if (!hasPermission(req.user?.role, permission)) {
      return res.status(403).json({ message: 'You do not have permission to do this' });
    }
    next();
  };
}
