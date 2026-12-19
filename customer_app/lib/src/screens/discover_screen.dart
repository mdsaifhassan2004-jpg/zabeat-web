import 'package:flutter/material.dart';

import '../models/models.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'restaurant_detail_screen.dart';

class DiscoverScreen extends StatefulWidget {
  const DiscoverScreen({super.key, required this.appState, this.initialCuisine});
  final ZabeatAppState appState;
  final String? initialCuisine;

  @override
  State<DiscoverScreen> createState() => _DiscoverScreenState();
}

class _DiscoverScreenState extends State<DiscoverScreen> {
  final TextEditingController _searchCtrl = TextEditingController();
  bool _halalVerifiedOnly = false;
  int? _priceTier;
  double? _minRating;
  bool _loading = false;
  String? _error;
  List<RestaurantModel> _results = <RestaurantModel>[];

  @override
  void initState() {
    super.initState();
    if (widget.initialCuisine != null) {
      _searchCtrl.text = widget.initialCuisine!;
    }
    _runSearch();
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _runSearch() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final List<RestaurantModel> list = await widget.appState.api.searchRestaurants(
        query: _searchCtrl.text.trim(),
        priceTier: _priceTier,
        minRating: _minRating,
        halalVerifiedOnly: _halalVerifiedOnly,
      );
      if (mounted) setState(() => _results = list);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Discover Restaurants')),
      body: Column(
        children: <Widget>[
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            child: Column(
              children: <Widget>[
                TextField(
                  controller: _searchCtrl,
                  onSubmitted: (_) => _runSearch(),
                  decoration: InputDecoration(
                    hintText: 'Search cuisine, dish, restaurant, or city...',
                    prefixIcon: const Icon(Icons.search),
                    suffixIcon: IconButton(icon: const Icon(Icons.arrow_forward), onPressed: _runSearch),
                  ),
                ),
                const SizedBox(height: 10),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: <Widget>[
                      FilterChip(
                        label: const Text('Halal Verified Only'),
                        selected: _halalVerifiedOnly,
                        onSelected: (bool v) {
                          setState(() => _halalVerifiedOnly = v);
                          _runSearch();
                        },
                      ),
                      const SizedBox(width: 8),
                      FilterChip(
                        label: const Text('Rating 4.0+'),
                        selected: _minRating == 4.0,
                        onSelected: (bool v) {
                          setState(() => _minRating = v ? 4.0 : null);
                          _runSearch();
                        },
                      ),
                      const SizedBox(width: 8),
                      FilterChip(
                        label: const Text('Budget (₹₹)'),
                        selected: _priceTier == 2,
                        onSelected: (bool v) {
                          setState(() => _priceTier = v ? 2 : null);
                          _runSearch();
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
                        action: FilledButton(onPressed: _runSearch, child: const Text('Retry')),
                      )
                    : _results.isEmpty
                        ? const EmptyStateView(
                            icon: Icons.search_off,
                            title: 'No matching restaurants',
                            subtitle: 'Try adjusting your search or halal/rating filters.',
                          )
                        : ListView.separated(
                            padding: const EdgeInsets.all(16),
                            itemCount: _results.length,
                            separatorBuilder: (_, __) => const SizedBox(height: 12),
                            itemBuilder: (_, int idx) {
                              final RestaurantModel r = _results[idx];
                              return RestaurantCard(
                                restaurant: r,
                                onTap: () => Navigator.of(context).push(
                                  MaterialPageRoute<void>(
                                    builder: (_) => RestaurantDetailScreen(appState: widget.appState, restaurantId: r.id),
                                  ),
                                ),
                              );
                            },
                          ),
          ),
        ],
      ),
    );
  }
}
