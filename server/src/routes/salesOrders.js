import { Router } from 'express';
import { withTransaction } from '../db/pool.js';
import { requireAuth, requirePermission } from '../auth/middleware.js';
import { apiLimiter } from '../auth/rateLimit.js';
import { sendAppError } from '../services/errors.js';
import {
  cancelSalesOrder, confirmSalesOrder, createSalesOrder, getSalesOrder, listSalesOrders, rejectSalesOrder,
} from '../services/salesOrders.js';
import { buildInvoicePdf } from '../services/invoicePdf.js';
import { validateConfirm, validateSalesOrder } from '../validators/salesOrder.js';
import { validateCancel } from '../validators/common.js';
import { audit, auditContext } from '../services/audit.js';

const router = Router();
const canView = requirePermission('sales_orders.view');

router.use(apiLimiter);
router.use(requireAuth);

const parseId = (value) => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

// GET /api/sales-orders?offset=&limit=&sort=&dir=&status=&customerId=&warehouseId=&from=&to=&search=
router.get('/', canView, async (req, res, next) => {
  const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
  const limit = Math.min(500, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  try {
    res.json(await listSalesOrders(req.query, { offset, limit }));
  } catch (err) {
    next(err);
  }
});

// GET /api/sales-orders/:id - with its lines.
router.get('/:id', canView, async (req, res, next) => {
  const id = parseId(req.params.id);
  try {
    const salesOrder = id && await getSalesOrder(id);
    if (!salesOrder) return res.status(404).json({ message: 'Sales order not found' });
    res.json({ salesOrder });
  } catch (err) {
    next(err);
  }
});

// GET /api/sales-orders/:id/invoice.pdf
router.get('/:id/invoice.pdf', canView, async (req, res, next) => {
  const id = parseId(req.params.id);
  try {
    const salesOrder = id && await getSalesOrder(id);
    if (!salesOrder) return res.status(404).json({ message: 'Sales order not found' });
    // A pending or rejected order never shipped: there is nothing to invoice.
    if (!salesOrder.warehouse) return res.status(409).json({ message: `${salesOrder.orderNumber} is ${salesOrder.status}: it has no invoice` });
    const pdf = await buildInvoicePdf(salesOrder);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="invoice-${salesOrder.orderNumber}.pdf"`);
    res.send(pdf);
  } catch (err) {
    next(err);
  }
});

// POST /api/sales-orders { customerId, warehouseId, discount, note, items: [{ productId, quantity }] }
// Deducts the stock in the same transaction; 409 names the product that is short.
router.post('/', requirePermission('sales_orders.create'), async (req, res, next) => {
  const { values, error } = validateSalesOrder(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const salesOrder = await withTransaction(async (conn) => {
      const order = await createSalesOrder(conn, values, req.user.id);
      await audit(conn, auditContext(req), {
        action: 'create', entity: 'sales_order', entityId: order.id, label: order.orderNumber,
        after: saleDetails(order),
      });
      return order;
    });
    res.status(201).json({ salesOrder });
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// The audit details of a completed order: what was sold, from where, for how much.
const saleDetails = (order) => ({
  customer: order.customer.name, warehouse: order.warehouse.code, subtotal: order.subtotal, discount: order.discount,
  total: order.totalAmount, note: order.note,
  lines: order.items.map((i) => `${i.sku} × ${i.quantity} @ ${i.unitPrice}`).join('; '),
});

// POST /api/sales-orders/:id/confirm { warehouseId, discount } - an order from the customer app:
// pending to completed. Takes the stock now; 409 names the product that is short.
router.post('/:id/confirm', requirePermission('sales_orders.create'), async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: 'Sales order not found' });
  const { values, error } = validateConfirm(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const salesOrder = await withTransaction(async (conn) => {
      const order = await confirmSalesOrder(conn, id, values, req.user.id);
      await audit(conn, auditContext(req), {
        action: 'confirm', entity: 'sales_order', entityId: order.id, label: order.orderNumber,
        changes: { status: ['pending', 'completed'], ...saleDetails(order) },
      });
      return order;
    });
    res.json({ salesOrder });
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// POST /api/sales-orders/:id/reject { reason } - an order from the customer app that won't be
// filled. The customer sees the reason. No stock was taken.
router.post('/:id/reject', requirePermission('sales_orders.create'), async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: 'Sales order not found' });
  const { values, error } = validateCancel(req.body);
  if (error) return res.status(400).json({ message: error.replace('cancelling', 'rejecting') });
  try {
    const salesOrder = await withTransaction(async (conn) => {
      const order = await rejectSalesOrder(conn, id, values.reason, req.user.id);
      await audit(conn, auditContext(req), {
        action: 'reject', entity: 'sales_order', entityId: order.id, label: order.orderNumber,
        changes: { status: ['pending', 'rejected'], reason: values.reason },
      });
      return order;
    });
    res.json({ salesOrder });
  } catch (err) {
    sendAppError(res, err, next);
  }
});

// POST /api/sales-orders/:id/cancel { reason } - returns the stock.
router.post('/:id/cancel', requirePermission('sales_orders.cancel'), async (req, res, next) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).json({ message: 'Sales order not found' });
  const { values, error } = validateCancel(req.body);
  if (error) return res.status(400).json({ message: error });
  try {
    const salesOrder = await withTransaction(async (conn) => {
      const order = await cancelSalesOrder(conn, id, values.reason, req.user.id);
      await audit(conn, auditContext(req), {
        action: 'cancel', entity: 'sales_order', entityId: order.id, label: order.orderNumber,
        changes: { status: ['completed', 'cancelled'], reason: values.reason, unitsReturned: order.unitCount },
      });
      return order;
    });
    res.json({ salesOrder });
  } catch (err) {
    sendAppError(res, err, next);
  }
});

export default router;
