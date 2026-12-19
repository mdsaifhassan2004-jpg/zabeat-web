import 'dart:convert';
import 'dart:io';

import '../core/config.dart';
import '../models/models.dart';

class ApiException implements Exception {
  ApiException(this.statusCode, this.code, this.message);
  final int statusCode;
  final String code;
  final String message;

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient({String? baseUrl}) : baseUrl = baseUrl ?? ZabeatConfig.apiBaseUrl;

  final String baseUrl;
  AuthTokens? _tokens;

  AuthTokens? get tokens => _tokens;

  void setTokens(AuthTokens? tokens) {
    _tokens = tokens;
  }

  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? headers,
    bool retryOn401 = true,
  }) async {
    final Uri uri = Uri.parse('$baseUrl$path');
    final HttpClient client = HttpClient()..connectionTimeout = ZabeatConfig.requestTimeout;
    try {
      final HttpClientRequest req = await client.openUrl(method, uri);
      req.headers.set(HttpHeaders.acceptHeader, 'application/json');
      if (_tokens != null && _tokens!.accessToken.isNotEmpty) {
        req.headers.set(HttpHeaders.authorizationHeader, 'Bearer ${_tokens!.accessToken}');
      }
      if (headers != null) {
        headers.forEach(req.headers.set);
      }
      if (body != null) {
        final String encoded = jsonEncode(body);
        req.headers.contentType = ContentType.json;
        req.add(utf8.encode(encoded));
      }

      final HttpClientResponse res = await req.close().timeout(ZabeatConfig.requestTimeout);
      final String raw = await res.transform(utf8.decoder).join();
      final Map<String, dynamic> decoded =
          raw.isEmpty ? <String, dynamic>{} : (jsonDecode(raw) as Map<String, dynamic>);

      if (res.statusCode == 401 && retryOn401 && _tokens?.refreshToken.isNotEmpty == true && !path.startsWith('/api/auth/login')) {
        final bool refreshed = await _tryRefresh();
        if (refreshed) {
          return request(method, path, body: body, headers: headers, retryOn401: false);
        }
      }

      if (res.statusCode >= 400) {
        final Map<String, dynamic>? err = decoded['error'] as Map<String, dynamic>?;
        throw ApiException(
          res.statusCode,
          err?['code'] as String? ?? 'HTTP_ERROR',
          err?['message'] as String? ?? 'Request failed (${res.statusCode})',
        );
      }
      return decoded;
    } on ApiException {
      rethrow;
    } catch (e) {
      throw ApiException(0, 'NETWORK_ERROR', 'Unable to connect to Zabeat server ($baseUrl).');
    } finally {
      client.close(force: true);
    }
  }

  Future<bool> _tryRefresh() async {
    try {
      final Map<String, dynamic> res = await request(
        'POST',
        '/api/auth/refresh',
        body: <String, dynamic>{'refreshToken': _tokens!.refreshToken},
        retryOn401: false,
      );
      _tokens = AuthTokens.fromJson(res['tokens'] as Map<String, dynamic>);
      return true;
    } catch (_) {
      _tokens = null;
      return false;
    }
  }
}
