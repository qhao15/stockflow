import 'dart:io';
import 'dart:typed_data';

import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

// Saved in the app's own folder, then opened in the phone's PDF app. Returns what happened.
Future<String> saveInvoice(Uint8List bytes, String fileName) async {
  final folder = await getApplicationDocumentsDirectory();
  final file = File('${folder.path}${Platform.pathSeparator}$fileName');
  await file.writeAsBytes(bytes, flush: true);
  final result = await OpenFilex.open(file.path, type: 'application/pdf');
  return result.type == ResultType.done ? 'Invoice opened' : 'Invoice saved, but no app to open PDF files was found';
}
