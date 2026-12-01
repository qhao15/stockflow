// The customer app's API (/api/customer). Every route needs a customer login (requireCustomer)
// and only ever answers about that login's own customer. Sign-in is in customerAuth.js.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { pool, withTransaction } from '../db/pool.js';
import { apiLimiter, customerChatDailyLimiter, customerChatLimiter } from '../auth/rateLimit.js';
import { answerCustomer, customerAssistantKind } from '../chat/customerAssistant.js';
import { CUSTOMER_TOOLS } from '../chat/customerTools.js';
import { streamAnswer } from './chat.js';
import { publicAccount, ACCOUNT_SQL, requireCustomer, signCustomerToken } from '../auth/customerAuth.js';
import { audit, auditContext } from '../services/audit.js';
import { buildInvoicePdf } from '../services/invoicePdf.js';
import { sendAppError } from '../services/errors.js';
import { cancelPendingOrder, requestSalesOrder } from '../services/salesOrders.js';
import { validateCustomerOrder } from '../validators/salesOrder.js';
import {
  PROFILE_FIELDS, getCatalogProduct, getOwnSalesOrder, getProfile, listCatalog, listCatalogCategories, listOwnOrders,
  toCustomerOrder,
} from '../services/customerPortal.js';
import { validateContact } from '../validators/contact.js';
import { MIN_PASSWORD_LENGTH } from '../validators/common.js';

const router = Router();

router.use(apiLimiter);
router.use(requireCustomer);

const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const paging = (query, { limit = 30, max = 100 } = {}) => ({
  offset: Math.max(0, Number.parseInt(query.offset, 10) || 0),
  limit: Math.min(max, Math.max(1, Number.parseInt(query.limit, 10) || limit)),
});

const customerId = (req) => req.customerAccount.customer.id;

// GET /api/customer/products?search=&categoryId=&inStock=&sort=&dir=&offset=&limit= - the
// catalog: active products with the sale price and availability, never cost or stock numbers.
router.get('/products', async (req, res, next) => {
  try {
    res.json(await listCatalog(req.query, paging(req.query)));
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/products/:id
router.get('/products/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  try {
    const product = id && await getCatalogProduct(id);
    if (!product) return res.status(404).json({ message: 'Product not found' });
    res.json({ product });
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/categories - categories with active products, for the filter.
router.get('/categories', async (req, res, next) => {
  try {
    res.json({ categories: await listCatalogCategories() });
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/orders?status=&offset=&limit= - this customer's orders, newest first.
router.get('/orders', async (req, res, next) => {
  try {
    res.json(await listOwnOrders(customerId(req), req.query, paging(req.query, { limit: 20 })));
  } catch (err) {
    next(err);
  }
});

// POST /api/customer/orders { items: [{ productId, quantity }], note } - send an order. It waits
// as pending until Staff confirm it; no stock is taken until then.
router.post('/orders', async (req, res, next) => {
  const { values, error } = validateCustomerOrder(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const order = await withTransaction(async (conn) => {
      const created = await requestSalesOrder(conn, { ...values, customerId: customerId(req), accountId: req.customerAccount.id });
      await audit(conn, auditContext(req), {
        action: 'create', entity: 'sales_order', entityId: created.id, label: created.orderNumber,
        after: {
          customer: created.customer.name, status: 'pending', subtotal: created.subtotal, note: created.note,
          lines: created.items.map((i) => `${i.sku} × ${i.quantity} @ ${i.unitPrice}`).join('; '),
        },
      });
      return created;
    });
    res.status(201).json({ order: toCustomerOrder(order) });
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// POST /api/customer/orders/:id/cancel - withdraw an own order while it is still pending.
router.post('/orders/:id/cancel', async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: 'Order not found' });
  try {
    const order = await withTransaction(async (conn) => {
      const cancelled = await cancelPendingOrder(conn, id, customerId(req));
      await audit(conn, auditContext(req), {
        action: 'cancel', entity: 'sales_order', entityId: cancelled.id, label: cancelled.orderNumber,
        changes: { status: ['pending', 'cancelled'], reason: cancelled.cancelReason },
      });
      return cancelled;
    });
    res.json({ order: toCustomerOrder(order) });
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// GET /api/customer/orders/:id - one of this customer's orders with its lines. Another
// customer's order is 404, the same as one that doesn't exist.
router.get('/orders/:id', async (req, res, next) => {
  const id = parseId(req.params.id);
  try {
    const order = id && await getOwnSalesOrder(customerId(req), id);
    if (!order) return res.status(404).json({ message: 'Order not found' });
    res.json({ order: toCustomerOrder(order) });
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/orders/:id/invoice.pdf - the same invoice as in the staff app.
router.get('/orders/:id/invoice.pdf', async (req, res, next) => {
  const id = parseId(req.params.id);
  try {
    const order = id && await getOwnSalesOrder(customerId(req), id);
    if (!order) return res.status(404).json({ message: 'Order not found' });
    if (order.status !== 'completed') return res.status(409).json({ message: 'Only a completed order has an invoice' });
    const pdf = await buildInvoicePdf(order);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="invoice-${order.orderNumber}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// GET /api/customer/profile - the signed-in login and its company's contact details.
router.get('/profile', async (req, res, next) => {
  try {
    res.json({ account: req.customerAccount, customer: await getProfile(customerId(req)) });
  } catch (err) {
    next(err);
  }
});

// PATCH /api/customer/profile - contact person, email, phone, city and address. The code,
// company name and notes can only be changed by Staff.
router.patch('/profile', async (req, res, next) => {
  const sent = Object.fromEntries(Object.keys(PROFILE_FIELDS).filter((f) => req.body[f] !== undefined).map((f) => [f, req.body[f]]));
  if (Object.keys(sent).length === 0) {
    return res.status(400).json({ message: `Send at least one of: ${Object.keys(PROFILE_FIELDS).join(', ')}` });
  }
  const { values, error } = validateContact(sent, { partial: true });
  if (error) return res.status(400).json({ message: error });
  const columns = Object.keys(values);
  try {
    const customer = await withTransaction(async (conn) => {
      const before = await getProfile(customerId(req), conn);
      await conn.query(`UPDATE customers SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [
        ...columns.map((c) => values[c]), customerId(req),
      ]);
      const after = await getProfile(customerId(req), conn);
      await audit(conn, auditContext(req), { action: 'update', entity: 'customer', entityId: after.id, label: after.name, before, after });
      return after;
    });
    res.json({ customer });
  } catch (err) {
    next(err);
  }
});

// POST /api/customer/profile/password { currentPassword, newPassword } - other devices are
// signed out (see requireCustomer); this one gets a new token.
router.post('/profile/password', async (req, res, next) => {
  const currentPassword = String(req.body.currentPassword ?? '');
  const newPassword = String(req.body.newPassword ?? '');
  if (!currentPassword) return res.status(400).json({ message: 'Current password is required' });
  if (newPassword.length < MIN_PASSWORD_LENGTH) {
    return res.status(400).json({ message: `New password must be at least ${MIN_PASSWORD_LENGTH} characters` });
  }
  if (newPassword === currentPassword) return res.status(400).json({ message: 'New password must be different from the current one' });

  try {
    const { id, email } = req.customerAccount;
    const [[row]] = await pool.query('SELECT password_hash FROM customer_accounts WHERE id = ?', [id]);
    if (!(await bcrypt.compare(currentPassword, row.password_hash))) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }
    // Whole seconds, like the token's iat (see the staff password change in account.js).
    const changedAt = Math.floor(Date.now() / 1000);
    const passwordHash = await bcrypt.hash(newPassword, 10);
    await withTransaction(async (conn) => {
      // A new code that was still waiting is not needed any more.
      await conn.query(
        `UPDATE customer_accounts SET password_hash = ?, password_changed_at = FROM_UNIXTIME(?), invite_code_hash = NULL,
           invite_expires_at = NULL WHERE id = ?`,
        [passwordHash, changedAt, id]
      );
      await audit(conn, auditContext(req), {
        action: 'password_change', entity: 'customer', entityId: customerId(req), label: req.customerAccount.customer.name, changes: { login: email },
      });
    });
    const [[account]] = await pool.query(`${ACCOUNT_SQL} WHERE a.id = ?`, [id]);
    res.json({ token: signCustomerToken(account), account: publicAccount(account) });
  } catch (err) {
    next(err);
  }
});

// ---------- the assistant ----------

// GET /api/customer/chat/options - whether the AI or the basic assistant answers, and its lookups.
router.get('/chat/options', (req, res) => {
  res.json({ enabled: true, assistant: customerAssistantKind(), tools: CUSTOMER_TOOLS.map((t) => t.name) });
});

// POST /api/customer/chat { messages } - the answer as server-sent events, like /api/chat. It
// only looks up the catalog and this customer's own orders. 10 a minute and 100 a day per login.
router.post('/chat', customerChatLimiter, customerChatDailyLimiter, (req, res) => streamAnswer(req, res, ({ messages, signal, answered }) => (
  answerCustomer({ messages, account: req.customerAccount, signal, answered })
)));

export default router;
