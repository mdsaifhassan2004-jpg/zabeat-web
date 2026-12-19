import 'package:flutter/material.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';

class RestaurantDetailScreen extends StatefulWidget {
  const RestaurantDetailScreen({super.key, required this.appState, required this.restaurantId});
  final ZabeatAppState appState;
  final String restaurantId;

  @override
  State<RestaurantDetailScreen> createState() => _RestaurantDetailScreenState();
}

class _RestaurantDetailScreenState extends State<RestaurantDetailScreen> {
  bool _loading = true;
  String? _error;
  RestaurantModel? _restaurant;
  List<MenuCategorySection> _menu = <MenuCategorySection>[];
  List<Map<String, dynamic>> _reviews = <Map<String, dynamic>>[];

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final Map<String, dynamic> res = await widget.appState.api.getRestaurantDetail(widget.restaurantId);
      setState(() {
        _restaurant = RestaurantModel.fromJson(res['restaurant'] as Map<String, dynamic>);
        _menu = (res['menu'] as List<dynamic>? ?? const <dynamic>[])
            .whereType<Map<String, dynamic>>()
            .map(MenuCategorySection.fromJson)
            .toList();
        _reviews = (res['reviews'] as List<dynamic>? ?? const <dynamic>[])
            .whereType<Map<String, dynamic>>()
            .toList();
      });
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openAddSheet(FoodItemModel item) async {
    final Set<String> selectedIds = <String>{};
    final TextEditingController notesCtrl = TextEditingController();

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (BuildContext sheetCtx) => StatefulBuilder(
        builder: (BuildContext ctx, StateSetter setSheetState) {
          return Padding(
            padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.of(ctx).viewInsets.bottom),
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      VegIndicator(isVeg: item.isVeg),
                      const SizedBox(width: 8),
                      Expanded(child: Text(item.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800))),
                      Text(formatCurrency(item.price), style: const TextStyle(fontWeight: FontWeight.w700)),
                    ],
                  ),
                  const SizedBox(height: 6),
                  HalalStatusBadge(status: item.halalStatus),
                  if (item.description.isNotEmpty) ...<Widget>[
                    const SizedBox(height: 8),
                    Text(item.description, style: const TextStyle(color: ZabeatColors.textMuted)),
                  ],
                  if (item.customizations.isNotEmpty) ...<Widget>[
                    const SizedBox(height: 14),
                    const Text('Customize', style: TextStyle(fontWeight: FontWeight.w700)),
                    ...item.customizations.map((FoodCustomization c) => CheckboxListTile(
                          dense: true,
                          contentPadding: EdgeInsets.zero,
                          value: selectedIds.contains(c.id),
                          title: Text('${c.groupName}: ${c.optionName}'),
                          secondary: Text('+${formatCurrency(c.priceDelta)}'),
                          onChanged: (bool? v) {
                            setSheetState(() {
                              if (v == true) {
                                selectedIds.add(c.id);
                              } else {
                                selectedIds.remove(c.id);
                              }
                            });
                          },
                        )),
                  ],
                  const SizedBox(height: 12),
                  TextField(
                    controller: notesCtrl,
                    decoration: const InputDecoration(labelText: 'Special cooking instructions (optional)'),
                  ),
                  const SizedBox(height: 16),
                  FilledButton(
                    onPressed: () async {
                      Navigator.of(sheetCtx).pop();
                      await _performAdd(item, selectedIds.toList(), notesCtrl.text.trim(), false);
                    },
                    child: const Text('Add to Cart'),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
    notesCtrl.dispose();
  }

  Future<void> _performAdd(FoodItemModel item, List<String> customIds, String notes, bool replace) async {
    try {
      await widget.appState.addItemToCart(
        foodItemId: item.id,
        customizationIds: customIds,
        specialInstructions: notes,
        replaceCart: replace,
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Added ${item.name} to cart.')));
      }
    } on ApiException catch (e) {
      if (e.code == 'CART_DIFFERENT_RESTAURANT' && mounted) {
        final bool? confirm = await showDialog<bool>(
          context: context,
          builder: (BuildContext dlgCtx) => AlertDialog(
            title: const Text('Start a new cart?'),
            content: const Text('Your cart contains dishes from another restaurant. Replace it?'),
            actions: <Widget>[
              TextButton(onPressed: () => Navigator.of(dlgCtx).pop(false), child: const Text('Cancel')),
              FilledButton(onPressed: () => Navigator.of(dlgCtx).pop(true), child: const Text('Replace')),
            ],
          ),
        );
        if (confirm == true) {
          await _performAdd(item, customIds, notes, true);
        }
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_restaurant?.name ?? 'Restaurant')),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null || _restaurant == null
              ? EmptyStateView(icon: Icons.error_outline, title: 'Unable to load menu', subtitle: _error ?? 'Not found')
              : ListView(
                  padding: const EdgeInsets.all(16),
                  children: <Widget>[
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text(_restaurant!.name, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                            const SizedBox(height: 6),
                            HalalStatusBadge(status: _restaurant!.halal.status),
                            if (_restaurant!.halal.isVerified && _restaurant!.halal.authority != null) ...<Widget>[
                              const SizedBox(height: 6),
                              Text(
                                'Certified by ${_restaurant!.halal.authority} (Cert #${_restaurant!.halal.certificateNumber ?? '—'})',
                                style: const TextStyle(color: ZabeatColors.emerald, fontSize: 12, fontWeight: FontWeight.w600),
                              ),
                            ],
                            if (_restaurant!.description.isNotEmpty) ...<Widget>[
                              const SizedBox(height: 8),
                              Text(_restaurant!.description, style: const TextStyle(color: ZabeatColors.textMuted)),
                            ],
                            const SizedBox(height: 10),
                            Text(
                              '${_restaurant!.addressLine1}, ${_restaurant!.city} · ETA ${_restaurant!.estimatedDeliveryMin} min · Delivery ${formatCurrency(_restaurant!.baseDeliveryFee)}',
                              style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    if (_menu.isEmpty)
                      const EmptyStateView(icon: Icons.menu_book, title: 'Menu coming soon', subtitle: 'This restaurant has not added dishes yet.')
                    else
                      ..._menu.map((MenuCategorySection sec) => Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Padding(
                                padding: const EdgeInsets.symmetric(vertical: 10),
                                child: Text(sec.name, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                              ),
                              ...sec.items.map((FoodItemModel item) => Card(
                                    margin: const EdgeInsets.only(bottom: 10),
                                    child: Padding(
                                      padding: const EdgeInsets.all(14),
                                      child: Row(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: <Widget>[
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment: CrossAxisAlignment.start,
                                              children: <Widget>[
                                                Row(
                                                  children: <Widget>[
                                                    VegIndicator(isVeg: item.isVeg),
                                                    const SizedBox(width: 8),
                                                    Expanded(
                                                      child: Text(item.name, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                                                    ),
                                                  ],
                                                ),
                                                const SizedBox(height: 4),
                                                Text(formatCurrency(item.price), style: const TextStyle(fontWeight: FontWeight.w700)),
                                                if (item.description.isNotEmpty) ...<Widget>[
                                                  const SizedBox(height: 4),
                                                  Text(item.description, style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted)),
                                                ],
                                                const SizedBox(height: 6),
                                                HalalStatusBadge(status: item.halalStatus),
                                              ],
                                            ),
                                          ),
                                          const SizedBox(width: 12),
                                          FilledButton.tonal(
                                            onPressed: item.isAvailable ? () => _openAddSheet(item) : null,
                                            child: Text(item.isAvailable ? 'Add' : 'Sold Out'),
                                          ),
                                        ],
                                      ),
                                    ),
                                  )),
                            ],
                          )),
                    if (_reviews.isNotEmpty) ...<Widget>[
                      const SizedBox(height: 16),
                      const Text('Customer Reviews', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                      const SizedBox(height: 8),
                      ..._reviews.map((Map<String, dynamic> rv) => Card(
                            margin: const EdgeInsets.only(bottom: 8),
                            child: ListTile(
                              title: Text('${rv['customer_name'] ?? 'Customer'} · ★ ${rv['restaurant_rating']}/5'),
                              subtitle: Text(rv['comment'] as String? ?? ''),
                            ),
                          )),
                    ],
                  ],
                ),
    );
  }
}
