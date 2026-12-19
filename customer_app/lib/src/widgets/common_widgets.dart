import 'package:flutter/material.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';

/// Displays explicit Halal Verification status — never auto-claims verified status.
class HalalStatusBadge extends StatelessWidget {
  const HalalStatusBadge({super.key, required this.status});
  final String status;

  @override
  Widget build(BuildContext context) {
    Color bg = ZabeatColors.canvas;
    Color fg = ZabeatColors.textMuted;
    IconData icon = Icons.help_outline;
    String label = 'Halal Unverified';

    switch (status) {
      case 'verified':
        bg = ZabeatColors.emeraldSoft;
        fg = ZabeatColors.emerald;
        icon = Icons.verified_outlined;
        label = 'Halal Verified';
        break;
      case 'pending_review':
        bg = ZabeatColors.saffronSoft;
        fg = const Color(0xFF995C06);
        icon = Icons.hourglass_bottom_rounded;
        label = 'Verification Pending';
        break;
      case 'rejected':
      case 'expired':
        bg = ZabeatColors.dangerSoft;
        fg = ZabeatColors.danger;
        icon = Icons.error_outline;
        label = 'Halal ${humanizeStatus(status)}';
        break;
      case 'not_applicable':
        bg = ZabeatColors.infoSoft;
        fg = ZabeatColors.info;
        icon = Icons.eco_outlined;
        label = 'Plant / N/A';
        break;
    }

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          Icon(icon, size: 13, color: fg),
          const SizedBox(width: 4),
          Text(
            label,
            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: fg),
          ),
        ],
      ),
    );
  }
}

class VegIndicator extends StatelessWidget {
  const VegIndicator({super.key, required this.isVeg});
  final bool isVeg;

  @override
  Widget build(BuildContext context) {
    final Color color = isVeg ? const Color(0xFF1D8A4E) : const Color(0xFFB33939);
    return Semantics(
      label: isVeg ? 'Vegetarian' : 'Non-vegetarian',
      child: Container(
        width: 15,
        height: 15,
        decoration: BoxDecoration(
          border: Border.all(color: color, width: 1.5),
          borderRadius: BorderRadius.circular(3),
        ),
        alignment: Alignment.center,
        child: Container(
          width: 7,
          height: 7,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
      ),
    );
  }
}

class RestaurantCard extends StatelessWidget {
  const RestaurantCard({
    super.key,
    required this.restaurant,
    required this.onTap,
  });

  final RestaurantModel restaurant;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Container(
              height: 112,
              width: double.infinity,
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  colors: <Color>[ZabeatColors.emeraldDark, ZabeatColors.emerald],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
              ),
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: <Widget>[
                  HalalStatusBadge(status: restaurant.halal.status),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          restaurant.cuisineTypes.isEmpty ? restaurant.city : restaurant.cuisineTypes.join(' · '),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(color: Colors.white70, fontSize: 12, fontWeight: FontWeight.w500),
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                        decoration: BoxDecoration(
                          color: Colors.black26,
                          borderRadius: BorderRadius.circular(6),
                        ),
                        child: Text(
                          '${restaurant.estimatedDeliveryMin} min',
                          style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w600),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Expanded(
                        child: Text(
                          restaurant.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                        ),
                      ),
                      const Icon(Icons.star_rounded, size: 16, color: ZabeatColors.saffron),
                      const SizedBox(width: 2),
                      Text(
                        restaurant.ratingCount > 0 ? restaurant.ratingAvg.toStringAsFixed(1) : 'New',
                        style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${priceTierLabel(restaurant.priceTier)} · Delivery ${formatCurrency(restaurant.baseDeliveryFee)}${restaurant.distanceKm != null ? ' · ${restaurant.distanceKm!.toStringAsFixed(1)} km' : ''}',
                    style: const TextStyle(color: ZabeatColors.textMuted, fontSize: 12),
                  ),
                  if (!restaurant.isAcceptingOrders)
                    const Padding(
                      padding: EdgeInsets.only(top: 6),
                      child: Text(
                        'Currently closed for orders',
                        style: TextStyle(color: ZabeatColors.danger, fontSize: 11, fontWeight: FontWeight.w600),
                      ),
                    ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class EmptyStateView extends StatelessWidget {
  const EmptyStateView({
    super.key,
    required this.icon,
    required this.title,
    required this.subtitle,
    this.action,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            CircleAvatar(
              radius: 28,
              backgroundColor: ZabeatColors.emeraldSoft,
              child: Icon(icon, color: ZabeatColors.emerald, size: 28),
            ),
            const SizedBox(height: 14),
            Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: const TextStyle(color: ZabeatColors.textMuted, fontSize: 13),
            ),
            if (action != null) ...<Widget>[const SizedBox(height: 16), action!],
          ],
        ),
      ),
    );
  }
}
