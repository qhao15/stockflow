// What the customer API sends back (see /api/docs, section "Customer app").

double _number(Object? value) => value is num ? value.toDouble() : double.tryParse('$value') ?? 0;
int _int(Object? value) => value is num ? value.toInt() : int.tryParse('$value') ?? 0;
String? _text(Object? value) => value == null || '$value'.isEmpty ? null : '$value';
// Server times are UTC; shown in the phone's own time zone.
DateTime? _date(Object? value) => value == null ? null : DateTime.tryParse('$value')?.toLocal();
Map<String, dynamic> _map(Object? value) => value is Map<String, dynamic> ? value : const {};
List<Map<String, dynamic>> _list(Object? value) => value is List ? value.whereType<Map<String, dynamic>>().toList() : const [];

class Account {
  Account({required this.id, required this.name, required this.email, required this.customerCode, required this.customerName});

  factory Account.fromJson(Map<String, dynamic> json) {
    final customer = _map(json['customer']);
    return Account(
      id: _int(json['id']),
      name: '${json['name'] ?? ''}',
      email: '${json['email'] ?? ''}',
      customerCode: '${customer['code'] ?? ''}',
      customerName: '${customer['name'] ?? ''}',
    );
  }

  final int id;
  final String name;
  final String email;
  final String customerCode;
  final String customerName;
}

// Customers see a label, never the stock number.
enum Availability {
  inStock('In stock'),
  low('Low stock'),
  outOfStock('Out of stock');

  const Availability(this.label);
  final String label;

  static Availability parse(Object? value) => switch (value) {
        'low' => Availability.low,
        'out_of_stock' => Availability.outOfStock,
        _ => Availability.inStock,
      };
}

class Product {
  Product({
    required this.id,
    required this.sku,
    required this.name,
    required this.salePrice,
    required this.availability,
    this.brand,
    this.unit = 'pcs',
    this.categoryName,
    this.description,
  });

  factory Product.fromJson(Map<String, dynamic> json) => Product(
        id: _int(json['id']),
        sku: '${json['sku'] ?? ''}',
        name: '${json['name'] ?? ''}',
        brand: _text(json['brand']),
        unit: _text(json['unit']) ?? 'pcs',
        categoryName: _text(json['categoryName']),
        salePrice: _number(json['salePrice']),
        description: _text(json['description']),
        availability: Availability.parse(json['availability']),
      );

  final int id;
  final String sku;
  final String name;
  final String? brand;
  final String unit;
  final String? categoryName;
  final double salePrice;
  final String? description;
  final Availability availability;
}

class Category {
  Category({required this.id, required this.name, required this.productCount});

  factory Category.fromJson(Map<String, dynamic> json) =>
      Category(id: _int(json['id']), name: '${json['name'] ?? ''}', productCount: _int(json['productCount']));

  final int id;
  final String name;
  final int productCount;
}

// A page of a list, and how many there are in total.
class ResultPage<T> {
  ResultPage(this.rows, this.total);

  factory ResultPage.fromJson(Map<String, dynamic> json, T Function(Map<String, dynamic>) item) =>
      ResultPage(_list(json['rows']).map(item).toList(), _int(json['total']));

  final List<T> rows;
  final int total;
}

// pending: sent, waiting for us to confirm it; completed; rejected (with a reason); cancelled.
const orderStatuses = ['pending', 'completed', 'rejected', 'cancelled'];

class OrderSummary {
  OrderSummary({
    required this.id,
    required this.orderNumber,
    required this.status,
    required this.totalAmount,
    required this.itemCount,
    this.placedAt,
  });

  factory OrderSummary.fromJson(Map<String, dynamic> json) => OrderSummary(
        id: _int(json['id']),
        orderNumber: '${json['orderNumber'] ?? ''}',
        status: '${json['status'] ?? ''}',
        placedAt: _date(json['placedAt']),
        totalAmount: _number(json['totalAmount']),
        itemCount: _int(json['itemCount']),
      );

  final int id;
  final String orderNumber;
  final String status;
  final DateTime? placedAt;
  final double totalAmount;
  final int itemCount;
}

class OrderLine {
  OrderLine({
    required this.productId,
    required this.sku,
    required this.name,
    required this.unit,
    required this.quantity,
    required this.unitPrice,
    required this.lineTotal,
  });

  factory OrderLine.fromJson(Map<String, dynamic> json) => OrderLine(
        productId: _int(json['productId']),
        sku: '${json['sku'] ?? ''}',
        name: '${json['name'] ?? ''}',
        unit: _text(json['unit']) ?? 'pcs',
        quantity: _int(json['quantity']),
        unitPrice: _number(json['unitPrice']),
        lineTotal: _number(json['lineTotal']),
      );

  final int productId;
  final String sku;
  final String name;
  final String unit;
  final int quantity;
  final double unitPrice;
  final double lineTotal;
}

class Order {
  Order({
    required this.id,
    required this.orderNumber,
    required this.status,
    required this.subtotal,
    required this.discount,
    required this.totalAmount,
    required this.items,
    this.placedAt,
    this.confirmedAt,
    this.cancelledAt,
    this.cancelReason,
    this.note,
    this.sentBy,
  });

  factory Order.fromJson(Map<String, dynamic> json) => Order(
        id: _int(json['id']),
        orderNumber: '${json['orderNumber'] ?? ''}',
        status: '${json['status'] ?? ''}',
        placedAt: _date(json['placedAt']),
        confirmedAt: _date(json['confirmedAt']),
        cancelledAt: _date(json['cancelledAt']),
        cancelReason: _text(json['cancelReason']),
        subtotal: _number(json['subtotal']),
        discount: _number(json['discount']),
        totalAmount: _number(json['totalAmount']),
        note: _text(json['note']),
        sentBy: _text(json['sentBy']),
        items: _list(json['items']).map(OrderLine.fromJson).toList(),
      );

  final int id;
  final String orderNumber;
  final String status;
  final DateTime? placedAt;
  final DateTime? confirmedAt;
  final DateTime? cancelledAt;
  final String? cancelReason;
  final double subtotal;
  final double discount;
  final double totalAmount;
  final String? note;
  final String? sentBy;
  final List<OrderLine> items;
}

// The company's contact details. The code and name are only changed by StockFlow staff.
class Profile {
  Profile({required this.code, required this.name, this.contactName, this.email, this.phone, this.city, this.address});

  factory Profile.fromJson(Map<String, dynamic> json) => Profile(
        code: '${json['code'] ?? ''}',
        name: '${json['name'] ?? ''}',
        contactName: _text(json['contactName']),
        email: _text(json['email']),
        phone: _text(json['phone']),
        city: _text(json['city']),
        address: _text(json['address']),
      );

  final String code;
  final String name;
  final String? contactName;
  final String? email;
  final String? phone;
  final String? city;
  final String? address;
}
