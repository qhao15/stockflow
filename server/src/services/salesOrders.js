import { pool } from '../db/pool.js';
import { AppError } from './errors.js';
import { StockError, changeStock } from './stockLedger.js';
import { cents, escapeLike, fromCents, pad } from './format.js';

// Selling to customers. An order made by Staff is completed as soon as it's created: its stock
// is deducted in the same transaction. Cancelling returns the stock. An order sent from the
// customer app is pending, with no warehouse and no stock taken, until Staff confirm it (the
// stock is taken then) or reject it. Prices and costs are copied onto the lines, so later price
// changes never rewrite old invoices.

export const SO_STATUSES = ['pending', 'completed', 'cancelled', 'rejected'];
// At most this many orders waiting for one customer, so the app can't flood the list.
export const MAX_PENDING_ORDERS = 10;

const SELECT_ORDERS = `
  SELECT so.id, so.order_number, so.status, so.order_date, so.subtotal, so.discount, so.total_amount, so.note,
         so.customer_id, c.code AS customer_code, c.name AS customer_name, c.contact_name AS customer_contact,
         c.email AS customer_email, c.phone AS customer_phone, c.address AS customer_address, c.city AS customer_city,
         so.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
         so.created_by, cu.name AS created_by_name, so.created_at,
         so.customer_account_id, ca.name AS customer_account_name,
         so.confirmed_by, fu.name AS confirmed_by_name, so.confirmed_at,
         so.cancelled_by, xu.name AS cancelled_by_name, so.cancelled_at, so.cancel_reason,
         (SELECT COUNT(*) FROM sales_order_items i WHERE i.sales_order_id = so.id) AS item_count,
         (SELECT COALESCE(SUM(i.quantity), 0) FROM sales_order_items i WHERE i.sales_order_id = so.id) AS unit_count
  FROM sales_orders so
  JOIN customers c ON c.id = so.customer_id
  LEFT JOIN warehouses w ON w.id = so.warehouse_id
  LEFT JOIN users cu ON cu.id = so.created_by
  LEFT JOIN customer_accounts ca ON ca.id = so.customer_account_id
  LEFT JOIN users fu ON fu.id = so.confirmed_by
  LEFT JOIN users xu ON xu.id = so.cancelled_by`;

const person = (id, name, at) => (id ? { id, name, at } : null);

function toOrder(row) {
  return {
    id: row.id,
    orderNumber: row.order_number,
    status: row.status,
    orderDate: row.order_date,
    subtotal: Number(row.subtotal),
    discount: Number(row.discount),
    totalAmount: Number(row.total_amount),
    note: row.note,
    customer: {
      id: row.customer_id,
      code: row.customer_code,
      name: row.customer_name,
      contactName: row.customer_contact,
      email: row.customer_email,
      phone: row.customer_phone,
      address: row.customer_address,
      city: row.customer_city,
    },
    // null while pending: Staff pick it when they confirm.
    warehouse: row.warehouse_id ? { id: row.warehouse_id, code: row.warehouse_code, name: row.warehouse_name } : null,
    itemCount: Number(row.item_count),
    unitCount: Number(row.unit_count),
    createdBy: person(row.created_by, row.created_by_name, row.order_date),
    // Sent from the customer app by this customer login (null for staff orders).
    sentBy: row.customer_account_id || row.customer_account_name ? { id: row.customer_account_id, name: row.customer_account_name ?? 'Deleted login', at: row.created_at } : null,
    confirmedBy: person(row.confirmed_by, row.confirmed_by_name, row.confirmed_at),
    // Also who rejected a pending order. null when the customer cancelled it themselves.
    cancelledBy: person(row.cancelled_by, row.cancelled_by_name, row.cancelled_at),
    cancelledAt: row.cancelled_at,
    cancelReason: row.cancel_reason,
    createdAt: row.created_at,
  };
}

const SORTS = {
  orderNumber: 'so.id',
  orderDate: 'so.order_date',
  customer: 'c.name',
  warehouse: 'w.code',
  status: 'so.status',
  totalAmount: 'so.total_amount',
};

// Filters: status, customerId, warehouseId, from / to (order date, YYYY-MM-DD) and
// search (order number or customer name).
export async function listSalesOrders(query, { offset = 0, limit = 50 } = {}) {
  const where = [];
  const params = [];
  if (SO_STATUSES.includes(query.status)) {
    where.push('so.status = ?');
    params.push(query.status);
  }
  for (const [key, column] of [['customerId', 'so.customer_id'], ['warehouseId', 'so.warehouse_id']]) {
    const id = Number(query[key]);
    if (Number.isInteger(id) && id > 0) {
      where.push(`${column} = ?`);
      params.push(id);
    }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(query.from ?? '')) {
    where.push('so.order_date >= ?');
    params.push(query.from);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(query.to ?? '')) {
    where.push('so.order_date < ? + INTERVAL 1 DAY');
    params.push(query.to);
  }
  const search = String(query.search ?? '').trim();
  if (search) {
    where.push('(so.order_number LIKE ? OR c.name LIKE ?)');
    params.push(`%${escapeLike(search)}%`, `%${escapeLike(search)}%`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const dir = query.dir === 'asc' ? 'ASC' : 'DESC';
  const order = SORTS[query.sort] ? `ORDER BY ${SORTS[query.sort]} ${dir}, so.id ${dir}` : 'ORDER BY so.id DESC';

  const [rows] = await pool.query(`${SELECT_ORDERS} ${whereSql} ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM sales_orders so JOIN customers c ON c.id = so.customer_id ${whereSql}`,
    params
  );
  return { rows: rows.map(toOrder), total };
}

// One order with its lines; null if it doesn't exist.
export async function getSalesOrder(id, conn = pool) {
  const [[row]] = await conn.query(`${SELECT_ORDERS} WHERE so.id = ?`, [id]);
  if (!row) return null;
  const [items] = await conn.query(
    `SELECT i.id, i.product_id, p.sku, p.name, p.unit, i.quantity, i.unit_price, i.line_total
     FROM sales_order_items i JOIN products p ON p.id = i.product_id
     WHERE i.sales_order_id = ? ORDER BY i.id`,
    [id]
  );
  return {
    ...toOrder(row),
    items: items.map((i) => ({
      id: i.id,
      productId: i.product_id,
      sku: i.sku,
      name: i.name,
      unit: i.unit,
      quantity: i.quantity,
      unitPrice: Number(i.unit_price),
      lineTotal: Number(i.line_total),
    })),
  };
}

// The warehouse row is share-locked, so it can't be deactivated while this runs.
async function loadWarehouse(conn, warehouseId) {
  const [[warehouse]] = await conn.query('SELECT id, name, is_active FROM warehouses WHERE id = ? LOCK IN SHARE MODE', [warehouseId]);
  if (!warehouse) throw new AppError('Warehouse not found', 400);
  return warehouse;
}

// Takes the stock of an order's lines from the warehouse. If a line is short, the error names
// the product, and the caller's transaction rolls everything back.
async function deductStock(conn, id, lines, warehouse, userId) {
  // Deduct in product order, the order every stock change uses, so two orders with
  // overlapping products wait for each other instead of deadlocking.
  for (const line of [...lines].sort((a, b) => a.productId - b.productId)) {
    try {
      await changeStock(conn, {
        productId: line.productId,
        warehouseId: warehouse.id,
        change: -line.quantity,
        type: 'sale',
        referenceType: 'sales_order',
        referenceId: id,
        userId,
      });
    } catch (err) {
      if (!(err instanceof StockError) || err.details.reason !== 'insufficient_stock') throw err;
      const { available } = err.details;
      throw new AppError(
        available === 0
          ? `${line.sku} is out of stock in ${warehouse.name}`
          : `Only ${available} × ${line.sku} left in ${warehouse.name} (${line.quantity} ordered)`,
        409,
        { reason: 'insufficient_stock', productId: line.productId, available }
      );
    }
  }
}

// Creates a completed order and deducts its stock, all in the caller's transaction.
// If any line is short, nothing is saved and the error names the product.
export async function createSalesOrder(conn, { customerId, warehouseId, discount, note, items }, userId) {
  const [[customer]] = await conn.query('SELECT name, is_active FROM customers WHERE id = ?', [customerId]);
  if (!customer) throw new AppError('Customer not found', 400);
  if (!customer.is_active) throw new AppError(`${customer.name} is inactive`, 400);
  const warehouse = await loadWarehouse(conn, warehouseId);
  if (!warehouse.is_active) throw new AppError(`${warehouse.name} is inactive`, 400);

  const [products] = await conn.query(
    'SELECT id, sku, sale_price, cost_price, is_active FROM products WHERE id IN (?)',
    [items.map((i) => i.productId)]
  );
  const byId = new Map(products.map((p) => [p.id, p]));
  let subtotal = 0;
  const lines = items.map((item, i) => {
    const product = byId.get(item.productId);
    if (!product) throw new AppError(`Line ${i + 1}: product not found`, 400);
    if (!product.is_active) throw new AppError(`Line ${i + 1}: ${product.sku} is inactive and can't be sold`, 400);
    const lineTotal = item.quantity * cents(product.sale_price);
    subtotal += lineTotal;
    return { ...item, sku: product.sku, product, lineTotal };
  });
  if (cents(discount) > subtotal) {
    throw new AppError(`The discount (${fromCents(cents(discount))}) can't be more than the subtotal (${fromCents(subtotal)})`, 400);
  }

  // The number comes from the id, so insert with a unique placeholder first.
  const [result] = await conn.query(
    `INSERT INTO sales_orders (order_number, customer_id, warehouse_id, status, order_date, subtotal, discount, total_amount, note, created_by)
     VALUES (UUID_SHORT(), ?, ?, 'completed', NOW(), ?, ?, ?, ?, ?)`,
    [customerId, warehouseId, fromCents(subtotal), fromCents(cents(discount)), fromCents(subtotal - cents(discount)), note, userId]
  );
  const id = result.insertId;
  await conn.query('UPDATE sales_orders SET order_number = ? WHERE id = ?', [`SO-${pad(id)}`, id]);
  await conn.query(
    'INSERT INTO sales_order_items (sales_order_id, product_id, quantity, unit_price, unit_cost, line_total) VALUES ?',
    [lines.map((l) => [id, l.productId, l.quantity, l.product.sale_price, l.product.cost_price, fromCents(l.lineTotal)])]
  );

  await deductStock(conn, id, lines, warehouse, userId);
  return getSalesOrder(id, conn);
}

// Returns the stock of a completed order. The guarded UPDATE runs first, so cancelling
// twice (two tabs, a double click) returns the stock only once.
export async function cancelSalesOrder(conn, id, reason, userId) {
  const [result] = await conn.query(
    `UPDATE sales_orders SET status = 'cancelled', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ?
     WHERE id = ? AND status = 'completed'`,
    [userId, reason, id]
  );
  if (result.affectedRows === 0) {
    const order = await getSalesOrder(id, conn);
    if (!order) throw new AppError('Sales order not found', 404);
    const message = order.status === 'pending'
      ? `${order.orderNumber} is waiting for confirmation: reject it instead`
      : `${order.orderNumber} is ${order.status}, so it can't be cancelled`;
    throw new AppError(message, 409, { reason: 'wrong_status', salesOrder: order });
  }

  const [[order]] = await conn.query('SELECT warehouse_id FROM sales_orders WHERE id = ?', [id]);
  const warehouse = await loadWarehouse(conn, order.warehouse_id);
  if (!warehouse.is_active) {
    throw new AppError(`${warehouse.name} is inactive. Reactivate it before cancelling, so the stock has somewhere to go.`, 409);
  }

  const [items] = await conn.query(
    'SELECT product_id, quantity FROM sales_order_items WHERE sales_order_id = ? ORDER BY product_id',
    [id]
  );
  for (const item of items) {
    await changeStock(conn, {
      productId: item.product_id,
      warehouseId: order.warehouse_id,
      change: item.quantity,
      type: 'sale_cancel',
      referenceType: 'sales_order',
      referenceId: id,
      note: reason.slice(0, 255),
      userId,
    });
  }
  return getSalesOrder(id, conn);
}

// ---------- orders from the customer app ----------

// Loads an order for a status change, locked, so two people acting on it at once go one after
// the other. Throws 404, or 409 if it is no longer pending: for Staff with the latest order
// (forCustomer: without it, since it holds staff-only details such as the warehouse).
async function lockPending(conn, id, action, { forCustomer = false } = {}) {
  const [[row]] = await conn.query('SELECT id, customer_id, subtotal, status FROM sales_orders WHERE id = ? FOR UPDATE', [id]);
  if (!row) throw new AppError('Sales order not found', 404);
  if (row.status !== 'pending') {
    const order = await getSalesOrder(id, conn);
    throw new AppError(`${order.orderNumber} is already ${order.status}, so it can't be ${action}`, 409, {
      reason: 'wrong_status', ...(forCustomer ? { status: order.status } : { salesOrder: order }),
    });
  }
  return row;
}

// A customer sends an order from the app: pending, at today's sale prices, no stock taken yet.
// accountId: the customer login that sent it.
export async function requestSalesOrder(conn, { customerId, accountId, note, items }) {
  const [[customer]] = await conn.query('SELECT name, is_active FROM customers WHERE id = ? FOR UPDATE', [customerId]);
  if (!customer?.is_active) throw new AppError('This customer account is inactive', 403);
  const [[{ pending }]] = await conn.query("SELECT COUNT(*) AS pending FROM sales_orders WHERE customer_id = ? AND status = 'pending'", [customerId]);
  if (pending >= MAX_PENDING_ORDERS) {
    throw new AppError(`You already have ${pending} orders waiting for confirmation. Please wait until we have confirmed them.`, 409, { reason: 'too_many_pending' });
  }

  const [products] = await conn.query('SELECT id, sku, name, sale_price, cost_price, is_active FROM products WHERE id IN (?)', [items.map((i) => i.productId)]);
  const byId = new Map(products.map((p) => [p.id, p]));
  let subtotal = 0;
  const lines = items.map((item, i) => {
    const product = byId.get(item.productId);
    if (!product?.is_active) throw new AppError(`Line ${i + 1}: this product is not available any more`, 400, { productId: item.productId });
    const lineTotal = item.quantity * cents(product.sale_price);
    subtotal += lineTotal;
    return { ...item, product, lineTotal };
  });

  const [result] = await conn.query(
    `INSERT INTO sales_orders (order_number, customer_id, warehouse_id, status, order_date, subtotal, discount, total_amount, note, customer_account_id)
     VALUES (UUID_SHORT(), ?, NULL, 'pending', NOW(), ?, 0, ?, ?, ?)`,
    [customerId, fromCents(subtotal), fromCents(subtotal), note, accountId]
  );
  const id = result.insertId;
  await conn.query('UPDATE sales_orders SET order_number = ? WHERE id = ?', [`SO-${pad(id)}`, id]);
  await conn.query(
    'INSERT INTO sales_order_items (sales_order_id, product_id, quantity, unit_price, unit_cost, line_total) VALUES ?',
    [lines.map((l) => [id, l.productId, l.quantity, l.product.sale_price, l.product.cost_price, fromCents(l.lineTotal)])]
  );
  return getSalesOrder(id, conn);
}

// Staff confirm a pending order: pick the warehouse (and maybe a discount), and the stock is
// taken now. The prices stay those the customer saw; the cost is taken at this moment, like a
// staff order. The order date becomes now, the day of the sale in the reports; the customer
// still sees when they sent it (created_at). Not enough stock: nothing changes.
export async function confirmSalesOrder(conn, id, { warehouseId, discount = 0 }, userId) {
  const order = await lockPending(conn, id, 'confirmed');
  const [[customer]] = await conn.query('SELECT name, is_active FROM customers WHERE id = ?', [order.customer_id]);
  if (!customer.is_active) throw new AppError(`${customer.name} is inactive. Reject the order, or activate the customer first.`, 409);
  const warehouse = await loadWarehouse(conn, warehouseId);
  if (!warehouse.is_active) throw new AppError(`${warehouse.name} is inactive`, 400);
  const subtotal = cents(order.subtotal);
  if (cents(discount) > subtotal) {
    throw new AppError(`The discount (${fromCents(cents(discount))}) can't be more than the subtotal (${fromCents(subtotal)})`, 400);
  }

  const [lines] = await conn.query(
    `SELECT i.product_id AS productId, i.quantity, p.sku FROM sales_order_items i JOIN products p ON p.id = i.product_id
     WHERE i.sales_order_id = ?`,
    [id]
  );
  await conn.query(
    'UPDATE sales_order_items i JOIN products p ON p.id = i.product_id SET i.unit_cost = p.cost_price WHERE i.sales_order_id = ?',
    [id]
  );
  await conn.query(
    `UPDATE sales_orders SET status = 'completed', warehouse_id = ?, discount = ?, total_amount = ?, order_date = NOW(),
       confirmed_by = ?, confirmed_at = NOW() WHERE id = ? AND status = 'pending'`,
    [warehouseId, fromCents(cents(discount)), fromCents(subtotal - cents(discount)), userId, id]
  );
  await deductStock(conn, id, lines, warehouse, userId);
  return getSalesOrder(id, conn);
}

// Staff reject a pending order, with a reason the customer sees. No stock was taken.
export async function rejectSalesOrder(conn, id, reason, userId) {
  await lockPending(conn, id, 'rejected');
  await conn.query(
    "UPDATE sales_orders SET status = 'rejected', cancelled_by = ?, cancelled_at = NOW(), cancel_reason = ? WHERE id = ? AND status = 'pending'",
    [userId, reason, id]
  );
  return getSalesOrder(id, conn);
}

// The customer withdraws their own order while it is still pending.
export async function cancelPendingOrder(conn, id, customerId) {
  const [[row]] = await conn.query('SELECT customer_id FROM sales_orders WHERE id = ? FOR UPDATE', [id]);
  // Another customer's order is "not found", the same as one that doesn't exist.
  if (!row || row.customer_id !== customerId) throw new AppError('Order not found', 404);
  await lockPending(conn, id, 'cancelled', { forCustomer: true });
  await conn.query(
    "UPDATE sales_orders SET status = 'cancelled', cancelled_at = NOW(), cancel_reason = 'Cancelled by the customer' WHERE id = ? AND status = 'pending'",
    [id]
  );
  return getSalesOrder(id, conn);
}
