import { Router } from 'express';
import { pool, withTransaction } from '../db/pool.js';
import { audit, auditContext } from '../services/audit.js';
import { requireAuth, requirePermission } from '../auth/middleware.js';
import { apiLimiter } from '../auth/rateLimit.js';
import { getCustomer, listCities, listCustomers } from '../services/customers.js';
import { listSalesOrders } from '../services/salesOrders.js';
import { validateContact } from '../validators/contact.js';
import { inviteAccount, listAccounts, newCode, setAccountActive, validateInvite } from '../services/customerAccounts.js';
import { sendAppError } from '../services/errors.js';

const router = Router();
const canView = requirePermission('customers.view');
const canManage = requirePermission('customers.manage');

router.use(apiLimiter);
router.use(requireAuth);

const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const paging = (query) => ({
  offset: Math.max(0, Number.parseInt(query.offset, 10) || 0),
  limit: Math.min(500, Math.max(1, Number.parseInt(query.limit, 10) || 50)),
});

// GET /api/customers?offset=&limit=&sort=&dir=&search=&city=&status= - also used by the
// customer picker (status=active, small limit).
router.get('/', canView, async (req, res, next) => {
  try {
    res.json(await listCustomers(req.query, paging(req.query)));
  } catch (err) {
    next(err);
  }
});

// GET /api/customers/cities - for the city filter.
router.get('/cities', canView, async (req, res, next) => {
  try {
    res.json({ cities: await listCities() });
  } catch (err) {
    next(err);
  }
});

// GET /api/customers/:id - contact details and sales totals.
router.get('/:id', canView, async (req, res, next) => {
  const id = parseId(req.params.id);
  try {
    const customer = id && await getCustomer(id);
    if (!customer) return res.status(404).json({ message: 'Customer not found' });
    res.json({ customer });
  } catch (err) {
    next(err);
  }
});

// GET /api/customers/:id/orders?offset=&limit=&status= - order history, newest first.
router.get('/:id/orders', canView, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: 'Customer not found' });
  try {
    res.json(await listSalesOrders({ customerId: id, status: req.query.status }, paging(req.query)));
  } catch (err) {
    next(err);
  }
});

// ---------- customer app logins ----------

// GET /api/customers/:id/accounts - the customer's logins for the app, with their status.
router.get('/:id/accounts', canView, async (req, res, next) => {
  const id = parseId(req.params.id);
  try {
    const customer = id && await getCustomer(id);
    if (!customer) return res.status(404).json({ message: 'Customer not found' });
    res.json({ accounts: await listAccounts(id) });
  } catch (err) {
    next(err);
  }
});

// POST /api/customers/:id/accounts { name, email } - invites a person. The code is in this
// answer only: Staff pass it on to the customer.
router.post('/:id/accounts', canManage, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: 'Customer not found' });
  const { values, error } = validateInvite(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const result = await withTransaction((conn) => inviteAccount(conn, auditContext(req), id, values));
    res.status(201).json(result);
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// POST /api/customers/:id/accounts/:accountId/invite - a new code: the invite expired, or the
// customer forgot their password.
router.post('/:id/accounts/:accountId/invite', canManage, async (req, res, next) => {
  const id = parseId(req.params.id);
  const accountId = parseId(req.params.accountId);
  if (!id || !accountId) return res.status(404).json({ message: 'Login not found' });
  try {
    res.json(await withTransaction((conn) => newCode(conn, auditContext(req), id, accountId)));
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// PATCH /api/customers/:id/accounts/:accountId { isActive } - turn a login off or on again.
router.patch('/:id/accounts/:accountId', canManage, async (req, res, next) => {
  const id = parseId(req.params.id);
  const accountId = parseId(req.params.accountId);
  if (!id || !accountId) return res.status(404).json({ message: 'Login not found' });
  if (typeof req.body.isActive !== 'boolean') return res.status(400).json({ message: 'isActive must be true or false' });
  try {
    const account = await withTransaction((conn) => setAccountActive(conn, auditContext(req), id, accountId, req.body.isActive));
    res.json({ account });
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// POST /api/customers - the code (CUS-00042) comes from the id.
router.post('/', canManage, async (req, res, next) => {
  const { values, error } = validateContact(req.body);
  if (error) return res.status(400).json({ message: error });
  const columns = Object.keys(values);
  try {
    const saved = await withTransaction(async (conn) => {
      const [result] = await conn.query(
        `INSERT INTO customers (code, ${columns.join(', ')}) VALUES (UUID_SHORT(), ${columns.map(() => '?').join(', ')})`,
        columns.map((c) => values[c])
      );
      const id = result.insertId;
      await conn.query('UPDATE customers SET code = ? WHERE id = ?', [`CUS-${String(id).padStart(5, '0')}`, id]);
      const customer = await getCustomer(id, conn);
      await audit(conn, auditContext(req), { action: 'create', entity: 'customer', entityId: id, label: customer.name, after: customer });
      return customer;
    });
    res.status(201).json({ customer: saved });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/customers/:id - any fields, including isActive.
router.patch('/:id', canManage, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: 'Customer not found' });
  const { values, error } = validateContact(req.body, { partial: true });
  if (error) return res.status(400).json({ message: error });
  const columns = Object.keys(values);
  if (columns.length === 0) return res.status(400).json({ message: 'Nothing to update' });
  try {
    const saved = await withTransaction(async (conn) => {
      const before = await getCustomer(id, conn);
      if (!before) return null;
      await conn.query(`UPDATE customers SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
        ...columns.map((c) => values[c]), id,
      ]);
      const after = await getCustomer(id, conn);
      await audit(conn, auditContext(req), { action: 'update', entity: 'customer', entityId: id, label: after.name, before, after });
      return after;
    });
    if (!saved) return res.status(404).json({ message: 'Customer not found' });
    res.json({ customer: saved });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/customers/:id - only a customer without orders. One with orders is kept
// (deactivate it instead), so its invoices and history stay complete.
router.delete('/:id', canManage, async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: 'Customer not found' });
  const inUse = (name) => res.status(409).json({
    reason: 'in_use',
    message: `"${name}" has orders, so it can't be deleted. Deactivate it instead to hide it from new orders.`,
  });
  let customer;
  try {
    customer = await getCustomer(id);
    if (!customer) return res.status(404).json({ message: 'Customer not found' });
    if (customer.inUse) return inUse(customer.name);
    await withTransaction(async (conn) => {
      await conn.query('DELETE FROM customers WHERE id = ?', [id]);
      await audit(conn, auditContext(req), { action: 'delete', entity: 'customer', entityId: id, label: customer.name, before: customer });
    });
    res.status(204).end();
  } catch (err) {
    // An order was created between the check and the delete; the foreign key refuses.
    if (err.code === 'ER_ROW_IS_REFERENCED_2') return inUse(customer.name);
    next(err);
  }
});

export default router;
