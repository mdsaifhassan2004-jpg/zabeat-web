import 'package:material_ui/material_ui.dart';

import '../core/formatters.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../services/api_client.dart';
import '../state/app_state.dart';
import '../widgets/common_widgets.dart';
import 'cart_checkout_screen.dart';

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
  String? _selectedCategoryId;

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
      if (!mounted) return;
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
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openAddSheet(FoodItemModel item) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _AddItemSheet(
        item: item,
        currency: widget.appState.currency,
        onAdd: (List<String> selectedIds, int quantity, String notes) =>
            _performAdd(item, selectedIds, quantity, notes, false),
      ),
    );
  }

  Future<void> _performAdd(
    FoodItemModel item,
    List<String> customIds,
    int quantity,
    String notes,
    bool replace,
  ) async {
    try {
      await widget.appState.addItemToCart(
        foodItemId: item.id,
        quantity: quantity,
        customizationIds: customIds,
        specialInstructions: notes,
        replaceCart: replace,
      );
      if (mounted) {
        ScaffoldMessenger.maybeOf(context)?.clearSnackBars();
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
          await _performAdd(item, customIds, quantity, notes, true);
        }
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  String _formatOpeningHours(Map<String, dynamic> hours) {
    if (hours.isEmpty) return 'Hours not specified';
    final List<String> entries = <String>[];
    hours.forEach((String k, dynamic v) {
      if (v != null && v.toString().trim().isNotEmpty) {
        entries.add('$k: $v');
      }
    });
    return entries.isEmpty ? 'Hours not specified' : entries.take(2).join(' · ');
  }

  @override
  Widget build(BuildContext context) {
    final List<MenuCategorySection> visibleMenu = _selectedCategoryId == null
        ? _menu
        : _menu.where((MenuCategorySection s) => s.id == _selectedCategoryId).toList();

    return ListenableBuilder(
      listenable: widget.appState,
      builder: (BuildContext context, _) {
        final CartSummary cart = widget.appState.cart;
        return Scaffold(
          appBar: AppBar(
            title: Text(_restaurant?.name ?? 'Restaurant'),
            actions: <Widget>[
              IconButton(
                tooltip: 'Cart',
                onPressed: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(builder: (_) => CartCheckoutScreen(appState: widget.appState)),
                ),
                icon: Badge(
                  isLabelVisible: cart.itemCount > 0,
                  label: Text('${cart.itemCount}'),
                  child: const Icon(Icons.shopping_bag_outlined),
                ),
              ),
            ],
          ),
          bottomNavigationBar: cart.itemCount > 0
              ? SafeArea(
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 6, 16, 12),
                    child: FilledButton.icon(
                      onPressed: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => CartCheckoutScreen(appState: widget.appState),
                        ),
                      ),
                      icon: const Icon(Icons.shopping_bag_outlined),
                      label: Text(
                        'View Cart · ${cart.itemCount} ${cart.itemCount == 1 ? 'item' : 'items'} · ${formatCurrency(cart.totalAmount, cart.currency)}',
                      ),
                    ),
                  ),
                )
              : null,
          body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null || _restaurant == null
              ? EmptyStateView(
                  icon: Icons.error_outline,
                  title: 'Unable to load menu',
                  subtitle: _error ?? 'Restaurant not found',
                  action: FilledButton.icon(
                    onPressed: _load,
                    icon: const Icon(Icons.refresh_rounded),
                    label: const Text('Retry'),
                  ),
                )
              : RefreshIndicator(
                  onRefresh: _load,
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
                    children: <Widget>[
                      _buildHeaderCard(_restaurant!),
                      const SizedBox(height: 16),
                      if (_menu.isEmpty)
                        const EmptyStateView(
                          icon: Icons.menu_book_outlined,
                          title: 'Menu coming soon',
                          subtitle: 'This restaurant has not added dishes yet.',
                        )
                      else ...<Widget>[
                        SizedBox(
                          height: 40,
                          child: ListView(
                            scrollDirection: Axis.horizontal,
                            children: <Widget>[
                              ChoiceChip(
                                label: const Text('All'),
                                selected: _selectedCategoryId == null,
                                onSelected: (_) => setState(() => _selectedCategoryId = null),
                              ),
                              const SizedBox(width: 8),
                              ..._menu.map(
                                (MenuCategorySection sec) => Padding(
                                  padding: const EdgeInsets.only(right: 8),
                                  child: ChoiceChip(
                                    label: Text('${sec.name} (${sec.items.length})'),
                                    selected: _selectedCategoryId == sec.id,
                                    onSelected: (_) => setState(() => _selectedCategoryId = sec.id),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 12),
                        ...visibleMenu.map(
                          (MenuCategorySection sec) => Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Padding(
                                padding: const EdgeInsets.symmetric(vertical: 10),
                                child: Text(sec.name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
                              ),
                              ...sec.items.map((FoodItemModel item) => _buildMenuItemCard(item)),
                            ],
                          ),
                        ),
                      ],
                      if (_reviews.isNotEmpty) ...<Widget>[
                        const SizedBox(height: 18),
                        const Text('Customer Reviews', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                        const SizedBox(height: 8),
                        ..._reviews.map(
                          (Map<String, dynamic> rv) => Card(
                            margin: const EdgeInsets.only(bottom: 8),
                            child: ListTile(
                              title: Text('${rv['customer_name'] ?? 'Customer'} · ★ ${rv['restaurant_rating']}/5'),
                              subtitle: Text(rv['comment'] as String? ?? ''),
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
        );
      },
    );
  }

  Widget _buildHeaderCard(RestaurantModel r) {
    return Card(
      clipBehavior: Clip.antiAlias,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          SizedBox(
            height: 164,
            width: double.infinity,
            child: Stack(
              fit: StackFit.expand,
              children: <Widget>[
                ZabeatNetworkImage(
                  imageUrl: r.coverImageUrl ?? r.logoUrl,
                  fallbackIcon: Icons.storefront_outlined,
                ),
                Container(
                  decoration: const BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: <Color>[Colors.black12, Colors.black54],
                    ),
                  ),
                ),
                Positioned(
                  left: 12,
                  bottom: 12,
                  child: Container(
                    width: 56,
                    height: 56,
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: Colors.white, width: 2),
                    ),
                    clipBehavior: Clip.antiAlias,
                    child: ZabeatNetworkImage(
                      imageUrl: r.logoUrl ?? r.coverImageUrl,
                      fallbackIcon: Icons.restaurant,
                    ),
                  ),
                ),
                Positioned(
                  right: 12,
                  top: 12,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: r.isAcceptingOrders ? ZabeatColors.emerald : ZabeatColors.danger,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      r.isAcceptingOrders ? 'Open Now' : 'Closed',
                      style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: Text(r.name, style: const TextStyle(fontSize: 21, fontWeight: FontWeight.w800)),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      decoration: BoxDecoration(
                        color: ZabeatColors.orangeSoft,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: <Widget>[
                          const Icon(Icons.star_rounded, size: 15, color: ZabeatColors.orangeDark),
                          const SizedBox(width: 3),
                          Text(
                            r.ratingAvg > 0 ? '${r.ratingAvg.toStringAsFixed(1)} (${r.ratingCount})' : 'New',
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12, color: ZabeatColors.orangeDark),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                if (r.halal.isVerified) ...<Widget>[
                  const SizedBox(height: 8),
                  HalalStatusBadge(status: r.halal.status),
                  if (r.halal.authority != null) ...<Widget>[
                    const SizedBox(height: 4),
                    Text(
                      'Certified by ${r.halal.authority} (Cert #${r.halal.certificateNumber ?? '—'})',
                      style: const TextStyle(color: ZabeatColors.emerald, fontSize: 12, fontWeight: FontWeight.w600),
                    ),
                  ],
                ],
                if (r.description.isNotEmpty) ...<Widget>[
                  const SizedBox(height: 8),
                  Text(r.description, style: const TextStyle(color: ZabeatColors.textMuted, fontSize: 13)),
                ],
                const SizedBox(height: 10),
                Text(
                  '${r.addressLine1}, ${r.city}',
                  style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
                ),
                const SizedBox(height: 4),
                Text(
                  'ETA ${r.estimatedDeliveryMin} min · Delivery ${formatCurrency(r.baseDeliveryFee, widget.appState.currency)} · ${_formatOpeningHours(r.openingHours)}',
                  style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMenuItemCard(FoodItemModel item) {
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: ZabeatNetworkImage(
                imageUrl: item.imageUrl,
                width: 84,
                height: 84,
                fallbackIcon: Icons.lunch_dining_outlined,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      VegIndicator(isVeg: item.isVeg),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(item.name, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    formatCurrency(item.price, widget.appState.currency),
                    style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14),
                  ),
                  if (item.description.isNotEmpty) ...<Widget>[
                    const SizedBox(height: 4),
                    Text(
                      item.description,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12, color: ZabeatColors.textMuted),
                    ),
                  ],
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: <Widget>[
                      if (item.halalStatus == 'verified')
                        const HalalStatusBadge(status: 'verified'),
                      if (item.customizations.isNotEmpty)
                        const Text(
                          'Customizable',
                          style: TextStyle(fontSize: 11, color: ZabeatColors.orangeDark, fontWeight: FontWeight.w600),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            FilledButton(
              onPressed: item.isAvailable ? () => _openAddSheet(item) : null,
              style: FilledButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                minimumSize: Size.zero,
              ),
              child: Text(item.isAvailable ? 'Add' : 'Sold Out'),
            ),
          ],
        ),
      ),
    );
  }
}

class _AddItemSheet extends StatefulWidget {
  const _AddItemSheet({
    required this.item,
    required this.currency,
    required this.onAdd,
  });

  final FoodItemModel item;
  final String currency;
  final Future<void> Function(List<String> selectedIds, int quantity, String notes) onAdd;

  @override
  State<_AddItemSheet> createState() => _AddItemSheetState();
}

class _AddItemSheetState extends State<_AddItemSheet> {
  final Set<String> _selectedIds = <String>{};
  final TextEditingController _notesCtrl = TextEditingController();
  int _quantity = 1;
  String? _validationError;

  @override
  void dispose() {
    _notesCtrl.dispose();
    super.dispose();
  }

  Map<String, List<FoodCustomization>> get _groupedCustomizations {
    final Map<String, List<FoodCustomization>> groups = <String, List<FoodCustomization>>{};
    for (final FoodCustomization c in widget.item.customizations) {
      groups.putIfAbsent(c.groupName, () => <FoodCustomization>[]).add(c);
    }
    return groups;
  }

  double get _unitTotal {
    double extra = 0;
    for (final FoodCustomization c in widget.item.customizations) {
      if (_selectedIds.contains(c.id)) {
        extra += c.priceDelta;
      }
    }
    return widget.item.price + extra;
  }

  bool _validateRequiredGroups() {
    for (final MapEntry<String, List<FoodCustomization>> entry in _groupedCustomizations.entries) {
      final bool isRequired = entry.value.any((FoodCustomization c) => c.isRequired);
      if (isRequired && !entry.value.any((FoodCustomization c) => _selectedIds.contains(c.id))) {
        setState(() => _validationError = 'Please select an option for "${entry.key}".');
        return false;
      }
    }
    setState(() => _validationError = null);
    return true;
  }

  @override
  Widget build(BuildContext context) {
    final FoodItemModel item = widget.item;
    final Map<String, List<FoodCustomization>> groups = _groupedCustomizations;

    return Padding(
      padding: EdgeInsets.fromLTRB(20, 8, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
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
                Text(formatCurrency(item.price, widget.currency), style: const TextStyle(fontWeight: FontWeight.w700)),
              ],
            ),
            if (item.halalStatus == 'verified') ...<Widget>[
              const SizedBox(height: 6),
              const Align(alignment: Alignment.centerLeft, child: HalalStatusBadge(status: 'verified')),
            ],
            if (item.description.isNotEmpty) ...<Widget>[
              const SizedBox(height: 8),
              Text(item.description, style: const TextStyle(color: ZabeatColors.textMuted)),
            ],
            for (final MapEntry<String, List<FoodCustomization>> entry in groups.entries) ...<Widget>[
              const SizedBox(height: 14),
              Row(
                children: <Widget>[
                  Text(entry.key, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14)),
                  if (entry.value.any((FoodCustomization c) => c.isRequired))
                    const Text(' · Required', style: TextStyle(color: ZabeatColors.orangeDark, fontSize: 12, fontWeight: FontWeight.w700)),
                ],
              ),
              ...entry.value.map((FoodCustomization c) {
                final bool isMulti = c.isMultiSelect;
                final bool selected = _selectedIds.contains(c.id);
                if (isMulti) {
                  return CheckboxListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    value: selected,
                    title: Text(c.optionName),
                    secondary: Text('+${formatCurrency(c.priceDelta, widget.currency)}'),
                    onChanged: (bool? v) {
                      setState(() {
                        _validationError = null;
                        if (v == true) {
                          _selectedIds.add(c.id);
                        } else {
                          _selectedIds.remove(c.id);
                        }
                      });
                    },
                  );
                }
                return ListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(
                    selected ? Icons.radio_button_checked : Icons.radio_button_off,
                    color: selected ? ZabeatColors.orange : ZabeatColors.textMuted,
                  ),
                  title: Text(c.optionName),
                  trailing: Text('+${formatCurrency(c.priceDelta, widget.currency)}'),
                  onTap: () {
                    setState(() {
                      _validationError = null;
                      for (final FoodCustomization sibling in entry.value) {
                        _selectedIds.remove(sibling.id);
                      }
                      _selectedIds.add(c.id);
                    });
                  },
                );
              }),
            ],
            const SizedBox(height: 12),
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: <Widget>[
                const Text('Quantity', style: TextStyle(fontWeight: FontWeight.w700)),
                Row(
                  children: <Widget>[
                    IconButton(
                      onPressed: _quantity > 1 ? () => setState(() => _quantity -= 1) : null,
                      icon: const Icon(Icons.remove_circle_outline),
                    ),
                    Text('$_quantity', style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
                    IconButton(
                      onPressed: () => setState(() => _quantity += 1),
                      icon: const Icon(Icons.add_circle_outline),
                    ),
                  ],
                ),
              ],
            ),
            TextField(
              controller: _notesCtrl,
              decoration: const InputDecoration(labelText: 'Special cooking instructions (optional)'),
            ),
            if (_validationError != null) ...<Widget>[
              const SizedBox(height: 8),
              Text(_validationError!, style: const TextStyle(color: ZabeatColors.danger, fontSize: 12)),
            ],
            const SizedBox(height: 16),
            FilledButton(
              onPressed: () {
                if (!_validateRequiredGroups()) return;
                final List<String> ids = _selectedIds.toList();
                final int qty = _quantity;
                final String notes = _notesCtrl.text.trim();
                Navigator.of(context).pop();
                widget.onAdd(ids, qty, notes);
              },
              child: Text('Add $_quantity to Cart · ${formatCurrency(_unitTotal * _quantity, widget.currency)}'),
            ),
          ],
        ),
      ),
    );
  }
}
