import 'package:material_ui/material_ui.dart';

import '../core/config.dart';
import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';

String? resolveMediaUrl(String? rawUrl) {
  if (rawUrl == null || rawUrl.trim().isEmpty) return null;
  final String trimmed = rawUrl.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return '${ZabeatConfig.apiBaseUrl}$trimmed';
  }
  return '${ZabeatConfig.apiBaseUrl}/$trimmed';
}

/// Renders backend or remote images with graceful loading and fallback states.
class ZabeatNetworkImage extends StatelessWidget {
  const ZabeatNetworkImage({
    super.key,
    required this.imageUrl,
    this.width,
    this.height,
    this.fit = BoxFit.cover,
    this.fallbackIcon = Icons.restaurant,
    this.borderRadius,
  });

  final String? imageUrl;
  final double? width;
  final double? height;
  final BoxFit fit;
  final IconData fallbackIcon;
  final BorderRadius? borderRadius;

  @override
  Widget build(BuildContext context) {
    final String? resolved = resolveMediaUrl(imageUrl);
    final Widget fallback = Container(
      width: width,
      height: height,
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          colors: <Color>[ZabeatColors.emeraldDark, ZabeatColors.emerald],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
      ),
      alignment: Alignment.center,
      child: Icon(fallbackIcon, color: Colors.white54, size: 32),
    );

    final Widget content = resolved == null
        ? fallback
        : Image.network(
            resolved,
            width: width,
            height: height,
            fit: fit,
            loadingBuilder: (BuildContext ctx, Widget child, ImageChunkEvent? progress) {
              if (progress == null) return child;
              return Container(
                width: width,
                height: height,
                color: ZabeatColors.emeraldSoft,
                alignment: Alignment.center,
                child: const SizedBox(
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              );
            },
            errorBuilder: (_, __, ___) => fallback,
          );

    if (borderRadius != null) {
      return ClipRRect(borderRadius: borderRadius!, child: content);
    }
    return content;
  }
}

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
      case 'pending_review':
        bg = ZabeatColors.saffronSoft;
        fg = const Color(0xFF995C06);
        icon = Icons.hourglass_bottom_rounded;
        label = 'Verification Pending';
      case 'rejected':
      case 'expired':
        bg = ZabeatColors.dangerSoft;
        fg = ZabeatColors.danger;
        icon = Icons.error_outline;
        label = 'Halal ${humanizeStatus(status)}';
      case 'not_applicable':
        bg = ZabeatColors.infoSoft;
        fg = ZabeatColors.info;
        icon = Icons.eco_outlined;
        label = 'Plant / N/A';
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

class CategoryTile extends StatelessWidget {
  const CategoryTile({
    super.key,
    required this.category,
    required this.onTap,
  });

  final CategoryModel category;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: SizedBox(
        width: 78,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            Container(
              width: 58,
              height: 58,
              decoration: BoxDecoration(
                color: ZabeatColors.emeraldSoft,
                shape: BoxShape.circle,
                border: Border.all(color: ZabeatColors.border),
              ),
              clipBehavior: Clip.antiAlias,
              child: category.imageUrl != null && category.imageUrl!.isNotEmpty
                  ? ZabeatNetworkImage(
                      imageUrl: category.imageUrl,
                      width: 58,
                      height: 58,
                      fallbackIcon: Icons.fastfood_outlined,
                    )
                  : const Icon(Icons.restaurant_menu, color: ZabeatColors.emerald, size: 24),
            ),
            const SizedBox(height: 6),
            Text(
              category.name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
            ),
          ],
        ),
      ),
    );
  }
}

class PopularDishCard extends StatelessWidget {
  const PopularDishCard({
    super.key,
    required this.dish,
    this.currency = 'INR',
    this.onTap,
    this.onAddToCart,
    this.addingToCart = false,
  });

  final FoodItemModel dish;
  final String currency;
  final VoidCallback? onTap;
  final VoidCallback? onAddToCart;
  final bool addingToCart;

  @override
  Widget build(BuildContext context) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: SizedBox(
          width: 186,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Stack(
                children: <Widget>[
                  ZabeatNetworkImage(
                    imageUrl: dish.imageUrl,
                    width: double.infinity,
                    height: 98,
                    fallbackIcon: Icons.lunch_dining_outlined,
                  ),
                  Positioned(
                    top: 8,
                    left: 8,
                    child: Container(
                      padding: const EdgeInsets.all(3),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(5),
                      ),
                      child: VegIndicator(isVeg: dish.isVeg),
                    ),
                  ),
                  if (!dish.isAvailable)
                    Positioned(
                      top: 8,
                      right: 8,
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                        decoration: BoxDecoration(
                          color: Colors.black87,
                          borderRadius: BorderRadius.circular(6),
                        ),
                        child: const Text(
                          'Unavailable',
                          style: TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w700),
                        ),
                      ),
                    ),
                ],
              ),
              Padding(
                padding: const EdgeInsets.all(10),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      dish.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      dish.restaurantName ?? '',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 11, color: ZabeatColors.textMuted),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: <Widget>[
                        Expanded(
                          child: Text(
                            formatCurrency(dish.price, currency),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              fontSize: 13,
                              color: ZabeatColors.textPrimary,
                            ),
                          ),
                        ),
                        const SizedBox(width: 6),
                        if (dish.isAvailable && onAddToCart != null)
                          SizedBox(
                            height: 28,
                            child: FilledButton(
                              onPressed: addingToCart ? null : onAddToCart,
                              style: FilledButton.styleFrom(
                                padding: const EdgeInsets.symmetric(horizontal: 10),
                                minimumSize: Size.zero,
                                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                                textStyle: const TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
                              ),
                              child: Text(addingToCart ? '...' : '+ Add'),
                            ),
                          )
                        else
                          Text(
                            dish.isAvailable ? 'Available' : 'Sold out',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              color: dish.isAvailable ? ZabeatColors.emerald : ZabeatColors.danger,
                            ),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
            ],
          ),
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
    this.currency = 'INR',
  });

  final RestaurantModel restaurant;
  final VoidCallback onTap;
  final String currency;

  @override
  Widget build(BuildContext context) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            SizedBox(
              height: 122,
              width: double.infinity,
              child: Stack(
                fit: StackFit.expand,
                children: <Widget>[
                  ZabeatNetworkImage(
                    imageUrl: restaurant.coverImageUrl ?? restaurant.logoUrl,
                    width: double.infinity,
                    height: 122,
                    fallbackIcon: Icons.storefront_outlined,
                  ),
                  Container(
                    decoration: const BoxDecoration(
                      gradient: LinearGradient(
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                        colors: <Color>[Colors.black26, Colors.black54],
                      ),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.all(10),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: <Widget>[
                        if (restaurant.halal.isVerified)
                          HalalStatusBadge(status: restaurant.halal.status)
                        else
                          const SizedBox.shrink(),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: <Widget>[
                            Expanded(
                              child: Text(
                                restaurant.cuisineTypes.isEmpty
                                    ? restaurant.city
                                    : restaurant.cuisineTypes.join(' · '),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Container(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                              decoration: BoxDecoration(
                                color: Colors.black54,
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                '${restaurant.estimatedDeliveryMin} min',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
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
                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                        ),
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                        decoration: BoxDecoration(
                          color: ZabeatColors.saffronSoft,
                          borderRadius: BorderRadius.circular(6),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: <Widget>[
                            const Icon(Icons.star_rounded, size: 15, color: ZabeatColors.saffron),
                            const SizedBox(width: 2),
                            Text(
                              restaurant.ratingCount > 0
                                  ? restaurant.ratingAvg.toStringAsFixed(1)
                                  : 'New',
                              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 5),
                  Text(
                    '${priceTierLabel(restaurant.priceTier)} · Delivery ${formatCurrency(restaurant.baseDeliveryFee, currency)}${restaurant.distanceKm != null ? ' · ${restaurant.distanceKm!.toStringAsFixed(1)} km' : ''}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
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
