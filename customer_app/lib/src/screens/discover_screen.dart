import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../core/theme.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'restaurant_detail_screen.dart';

enum _BrowseSection { all, featured, popular, nearby }

class DiscoverScreen extends StatefulWidget {
  const DiscoverScreen({super.key, required this.appState, this.initialCuisine});
  final ZabeatAppState appState;
  final String? initialCuisine;

  @override
  State<DiscoverScreen> createState() => _DiscoverScreenState();
}

class _DiscoverScreenState extends State<DiscoverScreen> {
  final TextEditingController _searchCtrl = TextEditingController();
  Timer? _debounce;

  _BrowseSection _section = _BrowseSection.all;
  String? _cuisineFilter;
  bool _halalVerifiedOnly = false;
  bool _openNowOnly = false;
  int? _priceTier;
  double? _minRating;
  String _sort = 'recommended';

  bool _loading = false;
  bool _loadingMore = false;
  String? _error;
  int _page = 1;
  int _total = 0;
  static const int _pageSize = 12;
  List<RestaurantModel> _results = <RestaurantModel>[];
  List<FoodItemModel> _foodItems = <FoodItemModel>[];

  @override
  void initState() {
    super.initState();
    _cuisineFilter = widget.initialCuisine;
    _runSearch(resetPage: true);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _searchCtrl.dispose();
    super.dispose();
  }

  void _onQueryChanged(String value) {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 280), () {
      if (mounted) _runSearch(resetPage: true);
    });
    setState(() {});
  }

  void _resetFilters() {
    _debounce?.cancel();
    _searchCtrl.clear();
    setState(() {
      _section = _BrowseSection.all;
      _cuisineFilter = null;
      _halalVerifiedOnly = false;
      _openNowOnly = false;
      _priceTier = null;
      _minRating = null;
      _sort = 'recommended';
    });
    _runSearch(resetPage: true);
  }

  Future<void> _runSearch({bool resetPage = true}) async {
    final int targetPage = resetPage ? 1 : (_page + 1);
    setState(() {
      if (resetPage) {
        _loading = true;
        _error = null;
      } else {
        _loadingMore = true;
      }
    });

    try {
      final AddressModel? addr = widget.appState.activeAddress;
      final String effectiveSort = _section == _BrowseSection.popular ? 'popular' : _sort;
      final ({List<RestaurantModel> restaurants, List<FoodItemModel> foodItems, int total, int page, int limit}) res =
          await widget.appState.api.searchRestaurantsPaged(
        query: _searchCtrl.text.trim(),
        cuisine: _cuisineFilter,
        priceTier: _priceTier,
        minRating: _minRating,
        halalVerifiedOnly: _halalVerifiedOnly,
        openNowOnly: _openNowOnly,
        sort: effectiveSort,
        page: targetPage,
        limit: _pageSize,
        lat: addr?.latitude,
        lng: addr?.longitude,
      );

      List<RestaurantModel> incoming = res.restaurants;
      if (_section == _BrowseSection.featured) {
        incoming = incoming.where((RestaurantModel r) => r.isFeatured).toList();
      } else if (_section == _BrowseSection.nearby && addr?.latitude != null) {
        incoming.sort((RestaurantModel a, RestaurantModel b) {
          final double da = a.distanceKm ?? 9999;
          final double db = b.distanceKm ?? 9999;
          return da.compareTo(db);
        });
      }

      if (!mounted) return;
      setState(() {
        _page = res.page;
        _total = res.total;
        _foodItems = res.foodItems;
        if (resetPage) {
          _results = incoming;
        } else {
          _results = <RestaurantModel>[..._results, ...incoming];
        }
      });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) {
        setState(() {
          _loading = false;
          _loadingMore = false;
        });
      }
    }
  }

  List<String> get _suggestions {
    final Set<String> out = <String>{};
    for (final CategoryModel c in widget.appState.categories) {
      if (c.name.trim().isNotEmpty) out.add(c.name.trim());
    }
    for (final FoodItemModel d in widget.appState.popularDishes) {
      if (d.name.trim().isNotEmpty) out.add(d.name.trim());
    }
    return out.take(6).toList();
  }

  @override
  Widget build(BuildContext context) {
    final bool hasMore = _results.length < _total && _section != _BrowseSection.featured;

    return Scaffold(
      appBar: AppBar(
        title: const Text('Explore Restaurants'),
        actions: <Widget>[
          PopupMenuButton<String>(
            tooltip: 'Sort restaurants',
            icon: const Icon(Icons.sort_rounded),
            initialValue: _sort,
            onSelected: (String value) {
              setState(() => _sort = value);
              _runSearch(resetPage: true);
            },
            itemBuilder: (_) => const <PopupMenuEntry<String>>[
              PopupMenuItem<String>(value: 'recommended', child: Text('Sort: Recommended')),
              PopupMenuItem<String>(value: 'rating', child: Text('Sort: Top Rated')),
              PopupMenuItem<String>(value: 'popular', child: Text('Sort: Most Popular')),
              PopupMenuItem<String>(value: 'delivery_time', child: Text('Sort: Fastest Delivery')),
              PopupMenuItem<String>(value: 'price_low', child: Text('Sort: Price Low to High')),
            ],
          ),
        ],
      ),
      body: Column(
        children: <Widget>[
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 8),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                TextField(
                  controller: _searchCtrl,
                  onChanged: _onQueryChanged,
                  onSubmitted: (_) => _runSearch(resetPage: true),
                  textInputAction: TextInputAction.search,
                  decoration: InputDecoration(
                    hintText: 'Search restaurants, dishes, cuisines, or city...',
                    prefixIcon: const Icon(Icons.search_rounded, color: ZabeatColors.orangeDark),
                    suffixIcon: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        if (_searchCtrl.text.isNotEmpty)
                          IconButton(
                            tooltip: 'Clear search',
                            icon: const Icon(Icons.close_rounded, size: 20),
                            onPressed: () {
                              _searchCtrl.clear();
                              _runSearch(resetPage: true);
                            },
                          ),
                        IconButton(
                          tooltip: 'Search',
                          icon: const Icon(Icons.arrow_forward_rounded),
                          onPressed: () => _runSearch(resetPage: true),
                        ),
                      ],
                    ),
                  ),
                ),
                if (_suggestions.isNotEmpty && _searchCtrl.text.isEmpty) ...<Widget>[
                  const SizedBox(height: 8),
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: <Widget>[
                        const Text('Try: ', style: TextStyle(fontSize: 12, color: ZabeatColors.textMuted, fontWeight: FontWeight.w600)),
                        ..._suggestions.map(
                          (String s) => Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: ActionChip(
                              visualDensity: VisualDensity.compact,
                              label: Text(s, style: const TextStyle(fontSize: 12)),
                              onPressed: () {
                                _searchCtrl.text = s;
                                _runSearch(resetPage: true);
                              },
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
                const SizedBox(height: 8),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: <Widget>[
                      _sectionChip('All', _BrowseSection.all),
                      const SizedBox(width: 6),
                      _sectionChip('Featured', _BrowseSection.featured),
                      const SizedBox(width: 6),
                      _sectionChip('Popular', _BrowseSection.popular),
                      const SizedBox(width: 6),
                      _sectionChip('Nearby', _BrowseSection.nearby),
                    ],
                  ),
                ),
                const SizedBox(height: 8),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: <Widget>[
                      if (_cuisineFilter != null && _cuisineFilter!.isNotEmpty) ...<Widget>[
                        InputChip(
                          label: Text('Cuisine: $_cuisineFilter'),
                          onDeleted: () {
                            setState(() => _cuisineFilter = null);
                            _runSearch(resetPage: true);
                          },
                        ),
                        const SizedBox(width: 8),
                      ],
                      FilterChip(
                        label: const Text('Open Now'),
                        selected: _openNowOnly,
                        onSelected: (bool v) {
                          setState(() => _openNowOnly = v);
                          _runSearch(resetPage: true);
                        },
                      ),
                      const SizedBox(width: 8),
                      FilterChip(
                        label: const Text('Halal Verified'),
                        selected: _halalVerifiedOnly,
                        onSelected: (bool v) {
                          setState(() => _halalVerifiedOnly = v);
                          _runSearch(resetPage: true);
                        },
                      ),
                      const SizedBox(width: 8),
                      FilterChip(
                        label: const Text('Rating 4.0+'),
                        selected: _minRating == 4.0,
                        onSelected: (bool v) {
                          setState(() => _minRating = v ? 4.0 : null);
                          _runSearch(resetPage: true);
                        },
                      ),
                      const SizedBox(width: 8),
                      FilterChip(
                        label: const Text('Budget (₹₹)'),
                        selected: _priceTier == 2,
                        onSelected: (bool v) {
                          setState(() => _priceTier = v ? 2 : null);
                          _runSearch(resetPage: true);
                        },
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null
                    ? EmptyStateView(
                        icon: Icons.cloud_off,
                        title: 'Could not load restaurants',
                        subtitle: _error!,
                        action: FilledButton.icon(
                          onPressed: () => _runSearch(resetPage: true),
                          icon: const Icon(Icons.refresh_rounded),
                          label: const Text('Retry'),
                        ),
                      )
                    : _results.isEmpty && _foodItems.isEmpty
                        ? EmptyStateView(
                            icon: Icons.search_off_rounded,
                            title: 'No matching restaurants',
                            subtitle: 'Try adjusting your search query or filters.',
                            action: OutlinedButton(
                              onPressed: _resetFilters,
                              child: const Text('Reset Filters'),
                            ),
                          )
                        : RefreshIndicator(
                            onRefresh: () => _runSearch(resetPage: true),
                            child: ListView(
                              padding: const EdgeInsets.all(16),
                              children: <Widget>[
                                if (_searchCtrl.text.trim().isNotEmpty && _foodItems.isNotEmpty) ...<Widget>[
                                  const Text('Matching Dishes', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
                                  const SizedBox(height: 8),
                                  ..._foodItems.map(
                                    (FoodItemModel item) => Card(
                                      margin: const EdgeInsets.only(bottom: 8),
                                      child: ListTile(
                                        leading: ClipRRect(
                                          borderRadius: BorderRadius.circular(8),
                                          child: ZabeatNetworkImage(
                                            imageUrl: item.imageUrl,
                                            width: 48,
                                            height: 48,
                                            fallbackIcon: Icons.lunch_dining_outlined,
                                          ),
                                        ),
                                        title: Row(
                                          children: <Widget>[
                                            VegIndicator(isVeg: item.isVeg),
                                            const SizedBox(width: 6),
                                            Expanded(child: Text(item.name, style: const TextStyle(fontWeight: FontWeight.w700))),
                                          ],
                                        ),
                                        subtitle: Text(item.restaurantName ?? ''),
                                        trailing: Text('₹${item.price.toStringAsFixed(0)}', style: const TextStyle(fontWeight: FontWeight.w800)),
                                        onTap: item.restaurantId == null
                                            ? null
                                            : () => Navigator.of(context).push(
                                                  MaterialPageRoute<void>(
                                                    builder: (_) => RestaurantDetailScreen(
                                                      appState: widget.appState,
                                                      restaurantId: item.restaurantId!,
                                                    ),
                                                  ),
                                                ),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(height: 14),
                                ],
                                if (_results.isNotEmpty) ...<Widget>[
                                  if (_searchCtrl.text.trim().isNotEmpty && _foodItems.isNotEmpty)
                                    const Padding(
                                      padding: EdgeInsets.only(bottom: 8),
                                      child: Text('Matching Restaurants', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800)),
                                    ),
                                  ..._results.map(
                                    (RestaurantModel r) => Padding(
                                      padding: const EdgeInsets.only(bottom: 12),
                                      child: RestaurantCard(
                                        restaurant: r,
                                        currency: widget.appState.currency,
                                        onTap: () => Navigator.of(context).push(
                                          MaterialPageRoute<void>(
                                            builder: (_) => RestaurantDetailScreen(
                                              appState: widget.appState,
                                              restaurantId: r.id,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                                if (hasMore)
                                  Center(
                                    child: OutlinedButton(
                                      onPressed: _loadingMore ? null : () => _runSearch(resetPage: false),
                                      child: Text(_loadingMore ? 'Loading...' : 'Load More Restaurants'),
                                    ),
                                  ),
                              ],
                            ),
                          ),
          ),
        ],
      ),
    );
  }

  Widget _sectionChip(String label, _BrowseSection value) {
    return ChoiceChip(
      label: Text(label),
      selected: _section == value,
      onSelected: (_) {
        setState(() => _section = value);
        _runSearch(resetPage: true);
      },
    );
  }
}
