class ZabeatConfig {
  /// Configure at build/run time with:
  /// flutter run --dart-define=API_BASE_URL=https://api.yourdomain.com
  static const String apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://10.0.2.2:4000',
  );

  static const String appName = 'Zabeat';
  static const Duration requestTimeout = Duration(seconds: 20);
}
