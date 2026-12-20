import 'dart:convert';
import 'dart:io';

import '../../models/models.dart';

/// Persists authentication tokens locally across app launches.
/// In production Android/iOS builds, swap the storage backend with
/// `flutter_secure_storage` once keystore dependencies are enabled.
class TokenStorage {
  TokenStorage({this.memoryOnly = false});

  final bool memoryOnly;
  AuthTokens? _cached;

  File _resolveFile() {
    final String base = Platform.environment['LOCALAPPDATA'] ??
        Platform.environment['HOME'] ??
        Directory.systemTemp.path;
    return File('$base${Platform.pathSeparator}.zabeat_customer_session.json');
  }

  Future<AuthTokens?> read() async {
    if (_cached != null) return _cached;
    if (memoryOnly) return null;
    try {
      final File file = _resolveFile();
      if (!await file.exists()) return null;
      final String raw = await file.readAsString();
      if (raw.trim().isEmpty) return null;
      final Map<String, dynamic> data = jsonDecode(raw) as Map<String, dynamic>;
      final AuthTokens tokens = AuthTokens.fromJson(data);
      if (tokens.accessToken.isEmpty && tokens.refreshToken.isEmpty) return null;
      _cached = tokens;
      return tokens;
    } catch (_) {
      return null;
    }
  }

  Future<void> write(AuthTokens? tokens) async {
    _cached = tokens;
    if (memoryOnly) return;
    try {
      final File file = _resolveFile();
      if (tokens == null) {
        if (await file.exists()) {
          await file.delete();
        }
        return;
      }
      await file.writeAsString(
        jsonEncode(<String, String>{
          'accessToken': tokens.accessToken,
          'refreshToken': tokens.refreshToken,
        }),
      );
    } catch (_) {}
  }
}
