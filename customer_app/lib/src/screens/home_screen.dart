import 'package:flutter/material.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'notifications_screen.dart';
import 'restaurant_detail_screen.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({
    super.key,
    required this.appState,
    required this.onOpenDiscover,
  });

  final ZabeatAppState appState;
  final ValueChanged<String?> onOpenDiscover;

  @override
  Widget build(BuildContext context) {
    final AddressModel? addr = appState.activeAddress;

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            const Text('Deliver to', style: TextStyle(fontSize: 11, color: ZabeatColors.textMuted, fontWeight: FontWeight.w600)),
            Text(
              addr != null ? addr.shortText : 'Select delivery address',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700),
            ),
          ],
        ),
        actions: <Widget>[
          IconButton(
            tooltip: 'Notifications',
            onPressed: () {
              Navigator.of(context).push(
                MaterialPageRoute<void>(builder: (_) => NotificationsScreen(appState: appState)),
              );
            },
            icon: Badge(
              isLabelVisible: appState.unreadNotifications > 0,
              label: Text('${appState.unreadNotifications}'),
              child: const Icon(Icons.notifications_outlined),
            ),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: appState.refreshAll,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: <Widget>[
            InkWell(
              onTap: () => onOpenDiscover(null),
              borderRadius: BorderRadius.circular(12),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
                decoration: BoxDecoration(
                  color: ZabeatColors.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: ZabeatColors.border),
                ),
                child: const Row(
                  children: <Widget>[
                    Icon(Icons.search, color: ZabeatColors.textMuted),
                    SizedBox(width: 10),
                    Text('Search verified halal restaurants or dishes...', style: TextStyle(color: ZabeatColors.textMuted)),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 18),
            if (appState.banners.isNotEmpty) ...<Widget>[
              SizedBox(
                height: 120,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: appState.banners.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 12),
                  itemBuilder: (_, int idx) {
                    final Map<String, dynamic> b = appState.banners[idx];
                    return Container(
                      width: 280,
                      padding: const EdgeInsets.all(18),
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(colors: <Color>[ZabeatColors.emeraldDark, ZabeatColors.saffron]),
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: <Widget>[
                          Text(b['title'] as String? ?? '', style: const TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.w800)),
                          const SizedBox(height: 6),
                          Text(b['subtitle'] as String? ?? '', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white70, fontSize: 12)),
                        ],
                      ),
                    );
                  },
                ),
              ),
              const SizedBox(height: 18),
            ],
            if (appState.categories.isNotEmpty) ...<Widget>[
              const _SectionHeader(title: 'Food Categories'),
              const SizedBox(height: 10),
              SizedBox(
                height: 44,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: appState.categories.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 8),
                  itemBuilder: (_, int idx) {
                    final CategoryModel cat = appState.categories[idx];
                    return ActionChip(
                      label: Text(cat.name),
                      onPressed: () => onOpenDiscover(cat.name),
                    );
                  },
                ),
              ),
              const SizedBox(height: 18),
            ],
            if (appState.offers.isNotEmpty) ...<Widget>[
              const _SectionHeader(title: 'Special Offers'),
              const SizedBox(height: 10),
              SizedBox(
                height: 84,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: appState.offers.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 10),
                  itemBuilder: (_, int idx) {
                    final Map<String, dynamic> o = appState.offers[idx];
                    return Container(
                      width: 220,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: ZabeatColors.saffronSoft,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFFF0D39A)),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: <Widget>[
                          Text('CODE: ${o['code'] ?? ''}', style: const TextStyle(fontWeight: FontWeight.w800, color: Color(0xFF995C06), fontSize: 12)),
                          const SizedBox(height: 4),
                          Text(o['title'] as String? ?? '', maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12)),
                        ],
                      ),
                    );
                  },
                ),
              ),
              const SizedBox(height: 18),
            ],
            if (appState.featured.isEmpty && appState.nearby.isEmpty && appState.recommended.isEmpty)
              const EmptyStateView(
                icon: Icons.restaurant_outlined,
                title: 'No approved restaurants yet',
                subtitle: 'Restaurants appear here after onboarding and admin verification.',
              )
            else ...<Widget>[
              if (appState.featured.isNotEmpty) ...<Widget>[
                _RestaurantSection(title: 'Featured Restaurants', items: appState.featured, appState: appState),
                const SizedBox(height: 18),
              ],
              if (appState.nearby.isNotEmpty) ...<Widget>[
                _RestaurantSection(title: 'Nearby Restaurants', items: appState.nearby, appState: appState),
                const SizedBox(height: 18),
              ],
              if (appState.recommended.isNotEmpty) ...<Widget>[
                _RestaurantSection(title: 'Recommended for You', items: appState.recommended, appState: appState),
                const SizedBox(height: 18),
              ],
            ],
            if (appState.popularDishes.isNotEmpty) ...<Widget>[
              const _SectionHeader(title: 'Popular Dishes'),
              const SizedBox(height: 10),
              ...appState.popularDishes.take(8).map((FoodItemModel d) => Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    child: ListTile(
                      leading: VegIndicator(isVeg: d.isVeg),
                      title: Text(d.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: Text('${d.restaurantName ?? ''} · ${humanizeStatus(d.halalStatus)}'),
                      trailing: Text(formatCurrency(d.price), style: const TextStyle(fontWeight: FontWeight.w700)),
                      onTap: d.restaurantId == null
                          ? null
                          : () => Navigator.of(context).push(
                                MaterialPageRoute<void>(
                                  builder: (_) => RestaurantDetailScreen(appState: appState, restaurantId: d.restaurantId!),
                                ),
                              ),
                    ),
                  )),
              const SizedBox(height: 12),
            ],
            if (appState.recentlyOrdered.isNotEmpty) ...<Widget>[
              const _SectionHeader(title: 'Recently Ordered'),
              const SizedBox(height: 10),
              ...appState.recentlyOrdered.map((FoodItemModel item) => ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: VegIndicator(isVeg: item.isVeg),
                    title: Text(item.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text(item.restaurantName ?? ''),
                    trailing: Text(formatCurrency(item.price)),
                  )),
            ],
          ],
        ),
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({required this.title});
  final String title;

  @override
  Widget build(BuildContext context) {
    return Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800, letterSpacing: -0.2));
  }
}

class _RestaurantSection extends StatelessWidget {
  const _RestaurantSection({required this.title, required this.items, required this.appState});
  final String title;
  final List<RestaurantModel> items;
  final ZabeatAppState appState;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        _SectionHeader(title: title),
        const SizedBox(height: 10),
        SizedBox(
          height: 224,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: items.length,
            separatorBuilder: (_, __) => const SizedBox(width: 12),
            itemBuilder: (_, int idx) {
              final RestaurantModel r = items[idx];
              return SizedBox(
                width: 260,
                child: RestaurantCard(
                  restaurant: r,
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => RestaurantDetailScreen(appState: appState, restaurantId: r.id),
                    ),
                  ),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}
