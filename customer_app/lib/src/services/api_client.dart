import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

import '../core/config.dart';
import '../models/models.dart';
import 'token_storage.dart';

class ApiException implements Exception {
  ApiException(this.statusCode, this.code, this.message);
  final int statusCode;
  final String code;
  final String message;

  @override
  String toString() => message;
}

class ApiClient {
  ApiClient({
    String? baseUrl,
    this.onAuthExpired,
    http.Client? httpClient,
    TokenStorage? tokenStorage,
  })  : baseUrl = baseUrl ?? ZabeatConfig.apiBaseUrl,
        _http = httpClient ?? http.Client(),
        _storage = tokenStorage ?? TokenStorage();

  final String baseUrl;
  final http.Client _http;
  final TokenStorage _storage;
  void Function()? onAuthExpired;
  AuthTokens? _tokens;

  AuthTokens? get tokens => _tokens;

  Future<AuthTokens?> restoreTokens() async {
    _tokens = await _storage.read();
    return _tokens;
  }

  void setTokens(AuthTokens? tokens) {
    _tokens = tokens;
    unawaited(_storage.write(tokens));
  }

  Future<Map<String, dynamic>> request(
    String method,
    String path, {
    Map<String, dynamic>? body,
    Map<String, String>? headers,
    bool retryOn401 = true,
  }) async {
    final Uri uri = Uri.parse('$baseUrl$path');
    final Map<String, String> reqHeaders = <String, String>{
      'Accept': 'application/json',
      if (_tokens != null && _tokens!.accessToken.isNotEmpty)
        'Authorization': 'Bearer ${_tokens!.accessToken}',
      if (body != null) 'Content-Type': 'application/json; charset=utf-8',
      ...?headers,
    };

    try {
      final http.Request req = http.Request(method.toUpperCase(), uri)
        ..headers.addAll(reqHeaders);
      if (body != null) {
        req.body = jsonEncode(body);
      }

      final http.StreamedResponse streamed =
          await _http.send(req).timeout(ZabeatConfig.requestTimeout);
      final http.Response res =
          await http.Response.fromStream(streamed).timeout(ZabeatConfig.requestTimeout);
      final String raw = utf8.decode(res.bodyBytes);
      final Map<String, dynamic> decoded =
          raw.isEmpty ? <String, dynamic>{} : (jsonDecode(raw) as Map<String, dynamic>);

      if (res.statusCode == 401 && retryOn401 && !path.startsWith('/api/auth/')) {
        if (_tokens?.refreshToken.isNotEmpty == true) {
          final bool refreshed = await _tryRefresh();
          if (refreshed) {
            return await request(method, path, body: body, headers: headers, retryOn401: false);
          }
        } else {
          setTokens(null);
          onAuthExpired?.call();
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
    } catch (_) {
      throw ApiException(0, 'NETWORK_ERROR', 'Unable to connect to Zabeat server ($baseUrl).');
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
      setTokens(AuthTokens.fromJson(res['tokens'] as Map<String, dynamic>));
      return true;
    } catch (_) {
      setTokens(null);
      onAuthExpired?.call();
      return false;
    }
  }
}
