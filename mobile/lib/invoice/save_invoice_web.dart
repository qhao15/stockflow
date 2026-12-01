import 'dart:js_interop';
import 'dart:typed_data';

import 'package:web/web.dart' as web;

// The browser downloads it like any file.
Future<String> saveInvoice(Uint8List bytes, String fileName) async {
  final blob = web.Blob([bytes.toJS].toJS, web.BlobPropertyBag(type: 'application/pdf'));
  final url = web.URL.createObjectURL(blob);
  final link = web.HTMLAnchorElement()
    ..href = url
    ..download = fileName;
  web.document.body?.append(link);
  link.click();
  link.remove();
  web.URL.revokeObjectURL(url);
  return 'Invoice downloaded';
}
