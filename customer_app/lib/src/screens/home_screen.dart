import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'cart_checkout_screen.dart';
import 'notifications_screen.dart';
import 'restaurant_detail_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({
    super.key,
    required this.appState,
    required this.onOpenDiscover,
    this.onOpenProfile,
  });

  final ZabeatAppState appState;
  final ValueChanged<String?> onOpenDiscover;
  final VoidCallback? onOpenProfile;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final TextEditingController _searchCtrl = TextEditingController();
  final PageController _bannerCtrl = PageController(viewportFraction: 0.94);

  Timer? _searchDebounce;
  String _searchQuery = '';
  bool _searching = false;
  String? _searchError;
  List<RestaurantModel> _searchRestaurants = <RestaurantModel>[];
  List<FoodItemModel> _searchFoodItems = <FoodItemModel>[];
  int _bannerIndex = 0;
  String? _addingDishId;

  ZabeatAppState get appState => widget.appState;

  bool get _hasContent =>
      appState.banners.isNotEmpty ||
      appState.categories.isNotEmpty ||
      appState.offers.isNotEmpty ||
      appState.featured.isNotEmpty ||
      appState.nearby.isNotEmpty ||
      appState.recommended.isNotEmpty ||
      appState.popularDishes.isNotEmpty ||
      appState.recentlyOrdered.isNotEmpty;

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _searchCtrl.dispose();
    _bannerCtrl.dispose();
    super.dispose();
  }

  void _onSearchChanged(String value) {
    final String trimmed = value.trim();
    setState(() {
      _searchQuery = trimmed;
      _searchError = null;
    });
    _searchDebounce?.cancel();
    if (trimmed.isEmpty) {
      setState(() {
        _searching = false;
        _searchRestaurants = <RestaurantModel>[];
        _searchFoodItems = <FoodItemModel>[];
      });
      return;
    }
    _searchDebounce = Timer(const Duration(milliseconds: 280), () => _runSearch(trimmed));
  }

  Future<void> _runSearch(String query) async {
    setState(() {
      _searching = true;
      _searchError = null;
    });
    try {
      final AddressModel? addr = appState.activeAddress;
      final ({List<RestaurantModel> restaurants, List<FoodItemModel> foodItems, int total, int page, int limit}) res =
          await appState.api.searchRestaurantsPaged(
        query: query,
        lat: addr?.latitude,
        lng: addr?.longitude,
      );
      if (mounted && _searchQuery == query) {
        setState(() {
          _searchRestaurants = res.restaurants;
          _searchFoodItems = res.foodItems;
        });
      }
    } catch (e) {
      if (mounted && _searchQuery == query) {
        setState(() => _searchError = e.toString());
      }
    } finally {
      if (mounted && _searchQuery == query) {
        setState(() => _searching = false);
      }
    }
  }

  void _clearSearch() {
    _searchDebounce?.cancel();
    _searchCtrl.clear();
    setState(() {
      _searchQuery = '';
      _searching = false;
      _searchError = null;
      _searchRestaurants = <RestaurantModel>[];
      _searchFoodItems = <FoodItemModel>[];
    });
  }

  Future<void> _addPopularDishToCart(FoodItemModel item) async {
    setState(() => _addingDishId = item.id);
    try {
      await appState.addItemToCart(foodItemId: item.id, quantity: 1);
      if (!mounted) return;
      ScaffoldMessenger.maybeOf(context)?.clearSnackBars();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString()), behavior: SnackBarBehavior.floating),
      );
    } finally {
      if (mounted) setState(() => _addingDishId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final AddressModel? addr = appState.activeAddress;

    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 70,
        titleSpacing: 16,
        title: Row(
          children: <Widget>[
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: <Color>[ZabeatColors.orange, ZabeatColors.orangeDark],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                borderRadius: BorderRadius.circular(12),
                boxShadow: <BoxShadow>[
                  BoxShadow(
                    color: ZabeatColors.orange.withValues(alpha: 0.25),
                    blurRadius: 8,
                    offset: const Offset(0, 3),
                  ),
                ],
              ),
              alignment: Alignment.center,
              child: const Text(
                'Z',
                style: TextStyle(color: Colors.white, fontSize: 21, fontWeight: FontWeight.w900),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: InkWell(
                borderRadius: BorderRadius.circular(10),
                onTap: () => _showAddressPicker(context),
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4, horizontal: 4),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: <Widget>[
                      const Row(
                        children: <Widget>[
                          Text(
                            'Zabeat',
                            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800, color: ZabeatColors.orangeDark),
                          ),
                          SizedBox(width: 6),
                          Icon(Icons.location_on, size: 13, color: ZabeatColors.orange),
                          SizedBox(width: 2),
                          Text(
                            'Deliver to',
                            style: TextStyle(fontSize: 11, color: ZabeatColors.textMuted, fontWeight: FontWeight.w600),
                          ),
                        ],
                      ),
                      Row(
                        children: <Widget>[
                          Flexible(
                            child: Text(
                              addr != null ? addr.shortText : 'Select delivery address',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w700, color: ZabeatColors.textPrimary),
                            ),
                          ),
                          const SizedBox(width: 4),
                          const Text(
                            'Change',
                            style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: ZabeatColors.orangeDark),
                          ),
                          const Icon(Icons.keyboard_arrow_down_rounded, size: 17, color: ZabeatColors.orangeDark),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
        actions: <Widget>[
          IconButton(
            tooltip: 'Cart',
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(builder: (_) => CartCheckoutScreen(appState: appState)),
            ),
            icon: Badge(
              isLabelVisible: appState.cart.itemCount > 0,
              label: Text('${appState.cart.itemCount}'),
              child: const Icon(Icons.shopping_bag_outlined),
            ),
          ),
          IconButton(
            tooltip: 'Notifications',
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(builder: (_) => NotificationsScreen(appState: appState)),
            ),
            icon: Badge(
              isLabelVisible: appState.unreadNotifications > 0,
              label: Text('${appState.unreadNotifications}'),
              child: const Icon(Icons.notifications_outlined),
            ),
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: appState.refreshAll,
        child: _buildBody(context, addr),
      ),
    );
  }

  Widget _buildBody(BuildContext context, AddressModel? addr) {
    if (appState.homeLoading && !_hasContent) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(24),
        children: const <Widget>[
          SizedBox(height: 120),
          Center(child: CircularProgressIndicator()),
          SizedBox(height: 16),
          Center(
            child: Text(
              'Loading fresh halal kitchens nearby...',
              style: TextStyle(color: ZabeatColors.textMuted, fontWeight: FontWeight.w600),
            ),
          ),
        ],
      );
    }

    if (appState.homeError != null && !_hasContent) {
      return ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(24),
        children: <Widget>[
          const SizedBox(height: 60),
          const Icon(Icons.wifi_off_rounded, size: 52, color: ZabeatColors.textMuted),
          const SizedBox(height: 14),
          const Text(
            'Could not load home feed',
            textAlign: TextAlign.center,
            style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Text(
            appState.homeError!,
            textAlign: TextAlign.center,
            style: const TextStyle(color: ZabeatColors.textMuted, fontSize: 13),
          ),
          const SizedBox(height: 18),
          Center(
            child: FilledButton.icon(
              onPressed: appState.refreshAll,
              icon: const Icon(Icons.refresh_rounded),
              label: const Text('Try Again'),
            ),
          ),
        ],
      );
    }

    return ListView(
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 28),
      children: <Widget>[
        _buildSearchBar(context),
        const SizedBox(height: 16),
        if (_searchQuery.isNotEmpty) ...<Widget>[
          _buildSearchResults(context),
        ] else ...<Widget>[
          if (appState.homeLoading)
            const Padding(
              padding: EdgeInsets.only(bottom: 12),
              child: LinearProgressIndicator(minHeight: 2),
            ),
          if (appState.banners.isNotEmpty) ...<Widget>[
            _buildBannerCarousel(),
            const SizedBox(height: 20),
          ],
          if (appState.categories.isNotEmpty) ...<Widget>[
            _SectionHeader(
              title: 'Food Categories',
              actionLabel: 'Explore all',
              onAction: () => widget.onOpenDiscover(null),
            ),
            const SizedBox(height: 12),
            SizedBox(
              height: 98,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: appState.categories.length,
                separatorBuilder: (_, __) => const SizedBox(width: 14),
                itemBuilder: (_, int idx) {
                  final CategoryModel cat = appState.categories[idx];
                  return CategoryTile(
                    category: cat,
                    onTap: () => widget.onOpenDiscover(cat.name),
                  );
                },
              ),
            ),
            const SizedBox(height: 22),
          ],
          if (appState.featured.isEmpty &&
              appState.popularDishes.isEmpty &&
              appState.nearby.isEmpty &&
              appState.recommended.isEmpty)
            const EmptyStateView(
              icon: Icons.restaurant_outlined,
              title: 'No approved restaurants yet',
              subtitle: 'Verified restaurants will appear here once they are published.',
            )
          else ...<Widget>[
            if (appState.featured.isNotEmpty) ...<Widget>[
              _RestaurantSection(
                title: 'Featured Restaurants',
                items: appState.featured,
                appState: appState,
                onSeeAll: () => widget.onOpenDiscover(null),
              ),
              const SizedBox(height: 22),
            ],
            if (appState.popularDishes.isNotEmpty) ...<Widget>[
              _SectionHeader(
                title: 'Popular Food',
                actionLabel: 'Browse menu',
                onAction: () => widget.onOpenDiscover(null),
              ),
              const SizedBox(height: 10),
              SizedBox(
                height: 216,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: appState.popularDishes.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 12),
                  itemBuilder: (BuildContext context, int idx) {
                    final FoodItemModel item = appState.popularDishes[idx];
                    return PopularDishCard(
                      dish: item,
                      currency: appState.currency,
                      addingToCart: _addingDishId == item.id,
                      onAddToCart: item.isAvailable ? () => _addPopularDishToCart(item) : null,
                      onTap: item.restaurantId == null
                          ? () => widget.onOpenDiscover(item.name)
                          : () => _openRestaurant(context, item.restaurantId!),
                    );
                  },
                ),
              ),
              const SizedBox(height: 22),
            ],
            if (appState.nearby.isNotEmpty) ...<Widget>[
              _RestaurantSection(
                title: addr != null && addr.city.isNotEmpty
                    ? 'Nearby Restaurants · ${addr.city}'
                    : 'Nearby Restaurants',
                items: appState.nearby,
                appState: appState,
                onSeeAll: () => widget.onOpenDiscover(null),
              ),
              const SizedBox(height: 22),
            ],
            if (appState.offers.isNotEmpty) ...<Widget>[
              const _SectionHeader(title: 'Special Offers'),
              const SizedBox(height: 10),
              SizedBox(
                height: 88,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: appState.offers.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 10),
                  itemBuilder: (_, int idx) => _OfferCard(offer: appState.offers[idx]),
                ),
              ),
              const SizedBox(height: 22),
            ],
            if (appState.recommended.isNotEmpty) ...<Widget>[
              _RestaurantSection(
                title: 'Recommended For You',
                items: appState.recommended,
                appState: appState,
                onSeeAll: () => widget.onOpenDiscover(null),
              ),
              const SizedBox(height: 22),
            ],
          ],
          if (appState.recentlyOrdered.isNotEmpty) ...<Widget>[
            const _SectionHeader(title: 'Order Again'),
            const SizedBox(height: 10),
            ...appState.recentlyOrdered.take(4).map(
                  (FoodItemModel item) => Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    child: ListTile(
                      leading: ClipRRect(
                        borderRadius: BorderRadius.circular(8),
                        child: ZabeatNetworkImage(
                          imageUrl: item.imageUrl,
                          width: 48,
                          height: 48,
                          fallbackIcon: Icons.fastfood_outlined,
                        ),
                      ),
                      title: Row(
                        children: <Widget>[
                          VegIndicator(isVeg: item.isVeg),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(item.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700)),
                          ),
                        ],
                      ),
                      subtitle: Text(item.restaurantName ?? 'Zabeat Partner', maxLines: 1, overflow: TextOverflow.ellipsis),
                      trailing: Text(
                        formatCurrency(item.price, appState.currency),
                        style: const TextStyle(fontWeight: FontWeight.w800),
                      ),
                      onTap: item.restaurantId == null ? null : () => _openRestaurant(context, item.restaurantId!),
                    ),
                  ),
                ),
          ],
        ],
      ],
    );
  }

  Widget _buildSearchBar(BuildContext context) {
    return TextField(
      controller: _searchCtrl,
      onChanged: _onSearchChanged,
      textInputAction: TextInputAction.search,
      onSubmitted: (String value) {
        final String trimmed = value.trim();
        if (trimmed.isNotEmpty) {
          _runSearch(trimmed);
        }
      },
      decoration: InputDecoration(
        hintText: 'Search restaurants, dishes, or cuisines...',
        prefixIcon: const Icon(Icons.search_rounded, color: ZabeatColors.orangeDark),
        suffixIcon: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            if (_searchQuery.isNotEmpty)
              IconButton(
                tooltip: 'Clear search',
                onPressed: _clearSearch,
                icon: const Icon(Icons.close_rounded, size: 20),
              ),
            IconButton(
              tooltip: 'Open Explore filters',
              onPressed: () => widget.onOpenDiscover(_searchQuery.isEmpty ? null : _searchQuery),
              icon: const Icon(Icons.tune_rounded, size: 20, color: ZabeatColors.textMuted),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSearchResults(BuildContext context) {
    final String lower = _searchQuery.toLowerCase();
    final List<CategoryModel> matchedCuisines = appState.categories
        .where((CategoryModel c) => c.name.toLowerCase().contains(lower))
        .toList();
    final List<FoodItemModel> matchedDishes = _searchFoodItems.isNotEmpty
        ? _searchFoodItems
        : appState.popularDishes
            .where(
              (FoodItemModel d) =>
                  d.name.toLowerCase().contains(lower) ||
                  (d.restaurantName ?? '').toLowerCase().contains(lower),
            )
            .toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: <Widget>[
            Expanded(
              child: Text(
                'Results for "$_searchQuery"',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
              ),
            ),
            TextButton(
              onPressed: _clearSearch,
              child: const Text('Clear'),
            ),
          ],
        ),
        if (_searching)
          const Padding(
            padding: EdgeInsets.symmetric(vertical: 16),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (_searchError != null)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(
                children: <Widget>[
                  const Icon(Icons.error_outline, color: ZabeatColors.danger),
                  const SizedBox(width: 10),
                  Expanded(child: Text(_searchError!, style: const TextStyle(fontSize: 13))),
                  TextButton(
                    onPressed: () => _runSearch(_searchQuery),
                    child: const Text('Retry'),
                  ),
                ],
              ),
            ),
          )
        else ...<Widget>[
          if (matchedCuisines.isNotEmpty) ...<Widget>[
            const SizedBox(height: 8),
            const Text('Matching Cuisines', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: matchedCuisines
                  .map(
                    (CategoryModel c) => ActionChip(
                      label: Text(c.name),
                      onPressed: () => widget.onOpenDiscover(c.name),
                    ),
                  )
                  .toList(),
            ),
          ],
          if (matchedDishes.isNotEmpty) ...<Widget>[
            const SizedBox(height: 16),
            const Text('Matching Food Items', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
            const SizedBox(height: 8),
            ...matchedDishes.map(
              (FoodItemModel d) => Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  leading: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: ZabeatNetworkImage(
                      imageUrl: d.imageUrl,
                      width: 48,
                      height: 48,
                      fallbackIcon: Icons.lunch_dining_outlined,
                    ),
                  ),
                  title: Text(d.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text(d.restaurantName ?? ''),
                  trailing: Text(formatCurrency(d.price, appState.currency), style: const TextStyle(fontWeight: FontWeight.w800)),
                  onTap: d.restaurantId == null ? null : () => _openRestaurant(context, d.restaurantId!),
                ),
              ),
            ),
          ],
          const SizedBox(height: 16),
          const Text('Restaurants', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
          const SizedBox(height: 8),
          if (_searchRestaurants.isEmpty && matchedDishes.isEmpty && matchedCuisines.isEmpty)
            const EmptyStateView(
              icon: Icons.search_off_rounded,
              title: 'No matching restaurants or dishes',
              subtitle: 'Try another restaurant name, food item, or cuisine.',
            )
          else if (_searchRestaurants.isEmpty)
            const Text(
              'No restaurants directly matched this query.',
              style: TextStyle(color: ZabeatColors.textMuted, fontSize: 13),
            )
          else
            ..._searchRestaurants.map(
              (RestaurantModel r) => Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: RestaurantCard(
                  restaurant: r,
                  currency: appState.currency,
                  onTap: () => _openRestaurant(context, r.id),
                ),
              ),
            ),
        ],
      ],
    );
  }

  Widget _buildBannerCarousel() {
    return Column(
      children: <Widget>[
        SizedBox(
          height: 152,
          child: PageView.builder(
            controller: _bannerCtrl,
            itemCount: appState.banners.length,
            onPageChanged: (int idx) => setState(() => _bannerIndex = idx),
            itemBuilder: (_, int idx) => Padding(
              padding: const EdgeInsets.only(right: 10),
              child: _PromoBannerCard(banner: appState.banners[idx]),
            ),
          ),
        ),
        if (appState.banners.length > 1) ...<Widget>[
          const SizedBox(height: 10),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: List<Widget>.generate(
              appState.banners.length,
              (int idx) => AnimatedContainer(
                duration: const Duration(milliseconds: 220),
                margin: const EdgeInsets.symmetric(horizontal: 3),
                height: 6,
                width: _bannerIndex == idx ? 20 : 6,
                decoration: BoxDecoration(
                  color: _bannerIndex == idx ? ZabeatColors.orange : ZabeatColors.border,
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
            ),
          ),
        ],
      ],
    );
  }

  void _openRestaurant(BuildContext context, String restaurantId) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => RestaurantDetailScreen(appState: appState, restaurantId: restaurantId),
      ),
    );
  }

  void _showAddressPicker(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (BuildContext sheetContext) {
        final List<AddressModel> addresses = appState.addresses;
        final String? activeId = appState.activeAddress?.id;
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const Text('Choose Delivery Location', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                const SizedBox(height: 10),
                if (addresses.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 16),
                    child: Text(
                      'No saved delivery addresses yet. Add one in your Profile tab.',
                      style: TextStyle(color: ZabeatColors.textMuted),
                    ),
                  )
                else
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 280),
                    child: ListView.builder(
                      shrinkWrap: true,
                      itemCount: addresses.length,
                      itemBuilder: (_, int idx) {
                        final AddressModel a = addresses[idx];
                        final bool selected = a.id == activeId;
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: Icon(
                            selected ? Icons.radio_button_checked : Icons.radio_button_off,
                            color: selected ? ZabeatColors.orange : ZabeatColors.textMuted,
                          ),
                          title: Text(a.label, style: const TextStyle(fontWeight: FontWeight.w700)),
                          subtitle: Text('${a.line1}, ${a.city}, ${a.state} ${a.postalCode}'),
                          onTap: () {
                            appState.selectAddress(a.id);
                            Navigator.of(sheetContext).pop();
                          },
                        );
                      },
                    ),
                  ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: () {
                      Navigator.of(sheetContext).pop();
                      widget.onOpenProfile?.call();
                    },
                    icon: const Icon(Icons.edit_location_alt_outlined),
                    label: const Text('Manage Saved Addresses'),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}

class _PromoBannerCard extends StatelessWidget {
  const _PromoBannerCard({required this.banner});
  final Map<String, dynamic> banner;

  @override
  Widget build(BuildContext context) {
    final String? imageUrl = banner['imageUrl'] as String? ?? banner['image_url'] as String?;
    final String title = banner['title'] as String? ?? '';
    final String subtitle = banner['subtitle'] as String? ?? '';

    return ClipRRect(
      borderRadius: BorderRadius.circular(18),
      child: Stack(
        fit: StackFit.expand,
        children: <Widget>[
          if (imageUrl != null && imageUrl.isNotEmpty)
            ZabeatNetworkImage(imageUrl: imageUrl, fallbackIcon: Icons.local_offer_outlined)
          else
            Container(
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  colors: <Color>[ZabeatColors.orangeDark, ZabeatColors.saffron],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
              ),
            ),
          Container(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.centerLeft,
                end: Alignment.centerRight,
                colors: <Color>[
                  Colors.black.withValues(alpha: 0.72),
                  Colors.black.withValues(alpha: 0.18),
                ],
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(18),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: <Widget>[
                Text(
                  title,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.w800),
                ),
                if (subtitle.isNotEmpty) ...<Widget>[
                  const SizedBox(height: 6),
                  Text(
                    subtitle,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: Colors.white70, fontSize: 12),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _OfferCard extends StatelessWidget {
  const _OfferCard({required this.offer});
  final Map<String, dynamic> offer;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 224,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: ZabeatColors.orangeSoft,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xFFF6D2B5)),
      ),
      child: Row(
        children: <Widget>[
          Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: const Color(0xFFFDE3CD),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(Icons.local_offer_rounded, color: ZabeatColors.orangeDark, size: 20),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: <Widget>[
                Text(
                  'CODE: ${offer['code'] ?? ''}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w800, color: ZabeatColors.orangeDark, fontSize: 12),
                ),
                const SizedBox(height: 3),
                Text(
                  offer['title'] as String? ?? '',
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({
    required this.title,
    this.actionLabel,
    this.onAction,
  });

  final String title;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: <Widget>[
        Expanded(
          child: Text(title, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
        ),
        if (actionLabel != null && onAction != null)
          TextButton(
            onPressed: onAction,
            style: TextButton.styleFrom(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              minimumSize: Size.zero,
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
            ),
            child: Text(actionLabel!, style: const TextStyle(fontWeight: FontWeight.w700)),
          ),
      ],
    );
  }
}

class _RestaurantSection extends StatelessWidget {
  const _RestaurantSection({
    required this.title,
    required this.items,
    required this.appState,
    this.onSeeAll,
  });

  final String title;
  final List<RestaurantModel> items;
  final ZabeatAppState appState;
  final VoidCallback? onSeeAll;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        _SectionHeader(
          title: title,
          actionLabel: onSeeAll != null ? 'See all' : null,
          onAction: onSeeAll,
        ),
        const SizedBox(height: 10),
        SizedBox(
          height: 232,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: items.length,
            separatorBuilder: (_, __) => const SizedBox(width: 12),
            itemBuilder: (BuildContext context, int idx) {
              final RestaurantModel r = items[idx];
              return SizedBox(
                width: 282,
                child: RestaurantCard(
                  restaurant: r,
                  currency: appState.currency,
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
