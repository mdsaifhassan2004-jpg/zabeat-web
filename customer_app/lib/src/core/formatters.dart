const List<String> kOrderLifecycle = <String>[
  'pending',
  'confirmed',
  'preparing',
  'ready_for_pickup',
  'assigned_to_delivery_partner',
  'picked_up',
  'out_for_delivery',
  'delivered',
];

String formatCurrency(double amount, [String currency = 'INR']) {
  final String symbol = currency == 'INR' ? '₹' : '$currency ';
  return '$symbol${amount.toStringAsFixed(2)}';
}

String humanizeStatus(String status) {
  return status
      .split('_')
      .map((String w) => w.isEmpty ? '' : '${w[0].toUpperCase()}${w.substring(1)}')
      .join(' ');
}

String priceTierLabel(int tier) {
  final int clamped = tier.clamp(1, 4);
  return '₹' * clamped;
}

String formatShortDate(String? iso) {
  if (iso == null || iso.isEmpty) return '';
  final DateTime? dt = DateTime.tryParse(iso);
  if (dt == null) return iso;
  final DateTime local = dt.toLocal();
  final String hh = local.hour.toString().padLeft(2, '0');
  final String mm = local.minute.toString().padLeft(2, '0');
  return '${local.day}/${local.month}/${local.year} $hh:$mm';
}
