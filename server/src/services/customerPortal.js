// What the customer app may read: active products with their sale price and an availability
// label, and the signed-in customer's own orders. Staff-only data (cost prices, exact stock,
// warehouses, staff names, other customers) is never selected here, so it can't leak by mistake.
import { pool } from '../db/pool.js';
import { escapeLike } from './format.js';
import { getSalesOrder } from './salesOrders.js';

// "In stock", "Low" or "Out of stock" instead of a number: customers don't see exact stock.
// Low: at or below the product's minimum stock, summed over the active warehouses.
const availability = (total, minStock) => {
  if (total <= 0) return 'out_of_stock';
  return total <= minStock ? 'low' : 'in_stock';
};

const SELECT_PRODUCTS = `
  SELECT p.id, p.sku, p.name, p.brand, p.unit, p.sale_price, p.min_stock, p.image_url, p.description,
         p.category_id, c.name AS category_name, COALESCE(s.total, 0) AS total
  FROM products p
  JOIN categories c ON c.id = p.category_id
  LEFT JOIN (
    SELECT st.product_id, SUM(st.quantity) AS total
    FROM stock st JOIN warehouses w ON w.id = st.warehouse_id AND w.is_active = 1
    GROUP BY st.product_id
  ) s ON s.product_id = p.id`;

const toProduct = (row) => ({
  id: row.id,
  sku: row.sku,
  name: row.name,
  brand: row.brand,
  unit: row.unit,
  categoryId: row.category_id,
  categoryName: row.category_name,
  salePrice: Number(row.sale_price),
  imageUrl: row.image_url,
  description: row.description,
  availability: availability(Number(row.total), row.min_stock),
});

const PRODUCT_SORTS = { name: 'p.name', price: 'p.sale_price' };

// Filters: search (SKU, name or brand), categoryId, inStock (true: hide out-of-stock).
// Sorted by name, or by price with sort=price.
export async function listCatalog(query, { offset = 0, limit = 30 } = {}) {
  const where = ['p.is_active = 1'];
  const params = [];
  const search = String(query.search ?? '').trim();
  if (search) {
    const like = `%${escapeLike(search)}%`;
    where.push('(p.sku LIKE ? OR p.name LIKE ? OR p.brand LIKE ?)');
    params.push(like, like, like);
  }
  const categoryId = Number(query.categoryId);
  if (Number.isInteger(categoryId) && categoryId > 0) {
    where.push('p.category_id = ?');
    params.push(categoryId);
  }
  if (query.inStock === 'true') where.push('COALESCE(s.total, 0) > 0');
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const dir = query.dir === 'desc' ? 'DESC' : 'ASC';
  const order = `ORDER BY ${PRODUCT_SORTS[query.sort] ?? 'p.name'} ${dir}, p.id`;

  const [rows] = await pool.query(`${SELECT_PRODUCTS} ${whereSql} ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]);
  const [[{ total }]] = await pool.query(
    `SELECT COUNT(*) AS total FROM (${SELECT_PRODUCTS} ${whereSql}) counted`,
    params
  );
  return { rows: rows.map(toProduct), total };
}

// One active product; null if it doesn't exist or is inactive.
export async function getCatalogProduct(id) {
  const [[row]] = await pool.query(`${SELECT_PRODUCTS} WHERE p.id = ? AND p.is_active = 1`, [id]);
  return row ? toProduct(row) : null;
}

// Categories that have active products, for the filter.
export async function listCatalogCategories() {
  const [rows] = await pool.query(
    `SELECT c.id, c.name, COUNT(*) AS productCount
     FROM categories c JOIN products p ON p.category_id = c.id AND p.is_active = 1
     GROUP BY c.id, c.name ORDER BY c.name`
  );
  return rows.map((r) => ({ id: r.id, name: r.name, productCount: Number(r.productCount) }));
}

// ---------- the customer's own orders ----------

const ORDER_STATUSES = ['pending', 'completed', 'cancelled', 'rejected'];

// placedAt: when it was sent (or made by Staff); orderDate: the day of the sale, which for an
// order from the app is the day Staff confirmed it.
const toOrderSummary = (row) => ({
  id: row.id,
  orderNumber: row.order_number,
  status: row.status,
  placedAt: row.created_at,
  orderDate: row.order_date,
  totalAmount: Number(row.total_amount),
  itemCount: Number(row.item_count),
  unitCount: Number(row.unit_count),
});

// Newest first. Filter: status.
export async function listOwnOrders(customerId, query, { offset = 0, limit = 20 } = {}) {
  const where = ['so.customer_id = ?'];
  const params = [customerId];
  if (ORDER_STATUSES.includes(query.status)) {
    where.push('so.status = ?');
    params.push(query.status);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const [rows] = await pool.query(
    `SELECT so.id, so.order_number, so.status, so.created_at, so.order_date, so.total_amount,
            COUNT(i.id) AS item_count, COALESCE(SUM(i.quantity), 0) AS unit_count
     FROM sales_orders so LEFT JOIN sales_order_items i ON i.sales_order_id = so.id
     ${whereSql} GROUP BY so.id ORDER BY so.id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM sales_orders so ${whereSql}`, params);
  return { rows: rows.map(toOrderSummary), total };
}

// The full order as the staff app has it, if it belongs to this customer; otherwise null, so
// another customer's order looks the same as one that doesn't exist.
export async function getOwnSalesOrder(customerId, id) {
  const order = await getSalesOrder(id);
  return order && order.customer.id === customerId ? order : null;
}

// What the customer sees of one of their orders: no warehouse, no staff names. sentFromApp:
// sent by one of their logins (it could also be an order taken by Staff).
export const toCustomerOrder = (order) => ({
  id: order.id,
  orderNumber: order.orderNumber,
  status: order.status,
  placedAt: order.createdAt,
  orderDate: order.orderDate,
  sentFromApp: Boolean(order.sentBy),
  sentBy: order.sentBy?.name ?? null,
  confirmedAt: order.confirmedBy?.at ?? null,
  subtotal: order.subtotal,
  discount: order.discount,
  totalAmount: order.totalAmount,
  note: order.note,
  // Rejected: when and why (the reason Staff gave). Cancelled: when, and the reason.
  cancelledAt: order.cancelledAt,
  cancelReason: order.cancelReason,
  items: order.items.map(({ id, productId, sku, name, unit, quantity, unitPrice, lineTotal }) => ({
    id, productId, sku, name, unit, quantity, unitPrice, lineTotal,
  })),
});

// ---------- profile ----------

// The contact details a customer may change themselves. The code, company name and notes stay
// with Staff.
export const PROFILE_FIELDS = { contactName: 'contact_name', email: 'email', phone: 'phone', city: 'city', address: 'address' };

export async function getProfile(customerId, conn = pool) {
  const [[row]] = await conn.query(
    'SELECT id, code, name, contact_name, email, phone, city, address FROM customers WHERE id = ?',
    [customerId]
  );
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    contactName: row.contact_name,
    email: row.email,
    phone: row.phone,
    city: row.city,
    address: row.address,
  };
}
