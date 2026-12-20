import 'package:material_ui/material_ui.dart';

class ZabeatColors {
  static const Color orange = Color(0xFFF97316);
  static const Color orangeDark = Color(0xFFEA580C);
  static const Color orangeSoft = Color(0xFFFFF3E8);
  static const Color emerald = Color(0xFF0F5C4D);
  static const Color emeraldDark = Color(0xFF0A3E34);
  static const Color emeraldSoft = Color(0xFFE6F2EF);
  static const Color saffron = Color(0xFFD98A1B);
  static const Color saffronSoft = Color(0xFFFCF3E3);
  static const Color surface = Color(0xFFFFFFFF);
  static const Color canvas = Color(0xFFFAF9F7);
  static const Color border = Color(0xFFE7E2DC);
  static const Color textPrimary = Color(0xFF1C1917);
  static const Color textMuted = Color(0xFF6B6560);
  static const Color danger = Color(0xFFC0392B);
  static const Color dangerSoft = Color(0xFFFDECEA);
  static const Color info = Color(0xFF1F6F8B);
  static const Color infoSoft = Color(0xFFE8F4F8);
}

ThemeData buildZabeatTheme() {
  final ColorScheme scheme = ColorScheme.fromSeed(
    seedColor: ZabeatColors.orange,
    primary: ZabeatColors.orange,
    secondary: ZabeatColors.emerald,
    surface: ZabeatColors.surface,
    error: ZabeatColors.danger,
  );

  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: ZabeatColors.canvas,
    appBarTheme: const AppBarTheme(
      backgroundColor: ZabeatColors.surface,
      foregroundColor: ZabeatColors.textPrimary,
      elevation: 0,
      scrolledUnderElevation: 1,
      centerTitle: false,
      titleTextStyle: TextStyle(
        color: ZabeatColors.textPrimary,
        fontSize: 19,
        fontWeight: FontWeight.w700,
        letterSpacing: -0.2,
      ),
    ),
    cardTheme: CardThemeData(
      color: ZabeatColors.surface,
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: ZabeatColors.border),
      ),
      margin: EdgeInsets.zero,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: ZabeatColors.surface,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: ZabeatColors.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: ZabeatColors.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: ZabeatColors.orange, width: 1.5),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: ZabeatColors.orange,
        foregroundColor: Colors.white,
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 13),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        textStyle: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: ZabeatColors.orangeDark,
        side: const BorderSide(color: ZabeatColors.border),
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
    ),
  );
}
