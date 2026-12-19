import 'package:flutter/foundation.dart';

import '../models/models.dart';
import '../services/api_client.dart';
import '../services/zabeat_api.dart';

class ZabeatAppState extends ChangeNotifier {
  ZabeatAppState({ZabeatApi? api}) : api = api ?? ZabeatApi(ApiClient());

  final ZabeatApi api;

  ZabeatUser? user;
  bool loading = false;
  String? errorMessage;

  List<RestaurantModel> featured = <RestaurantModel>[];
  List<RestaurantModel> nearby = <RestaurantModel>[];
  List<RestaurantModel> recommended = <RestaurantModel>[];
  List<FoodItemModel> popularDishes = <FoodItemModel>[];
  List<FoodItemModel> recentlyOrdered = <FoodItemModel>[];
  List<CategoryModel> categories = <CategoryModel>[];
  List<Map<String, dynamic>> banners = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> offers = <Map<String, dynamic>>[];

  List<AddressModel> addresses = <AddressModel>[];
  String? selectedAddressId;
  CartSummary cart = const CartSummary();
  List<OrderModel> orders = <OrderModel>[];
  List<NotificationModel> notifications = <NotificationModel>[];
  int unreadNotifications = 0;

  bool get isAuthenticated => user != null;

  AddressModel? get activeAddress {
    if (addresses.isEmpty) return null;
    if (selectedAddressId != null) {
      for (final AddressModel a in addresses) {
        if (a.id == selectedAddressId) return a;
      }
    }
    return addresses.firstWhere((AddressModel a) => a.isDefault, orElse: () => addresses.first);
  }

  Future<void> signIn(String identifier, String password) async {
    loading = true;
    errorMessage = null;
    notifyListeners();
    try {
      final (ZabeatUser u, _) = await api.login(identifier: identifier, password: password);
      user = u;
      await refreshAll();
    } catch (e) {
      errorMessage = e.toString();
      rethrow;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> registerCustomer({
    required String fullName,
    String? email,
    String? phone,
    required String password,
  }) async {
    loading = true;
    errorMessage = null;
    notifyListeners();
    try {
      final (ZabeatUser u, _) = await api.register(
        fullName: fullName,
        email: email,
        phone: phone,
        password: password,
      );
      user = u;
      await refreshAll();
    } catch (e) {
      errorMessage = e.toString();
      rethrow;
    } finally {
      loading = false;
      notifyListeners();
    }
  }

  Future<void> signOut() async {
    try {
      await api.logout();
    } catch (_) {}
    user = null;
    addresses = <AddressModel>[];
    selectedAddressId = null;
    cart = const CartSummary();
    orders = <OrderModel>[];
    notifications = <NotificationModel>[];
    unreadNotifications = 0;
    notifyListeners();
  }

  Future<void> refreshHome() async {
    final Map<String, dynamic> data = await api.getHome();
    featured = _parseRestaurants(data['featuredRestaurants']);
    nearby = _parseRestaurants(data['nearbyRestaurants']);
    recommended = _parseRestaurants(data['recommendedRestaurants']);
    popularDishes = (data['popularDishes'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(FoodItemModel.fromJson)
        .toList();
    categories = (data['categories'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(CategoryModel.fromJson)
        .toList();
    banners = (data['banners'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .toList();
    offers = (data['specialOffers'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .toList();
    notifyListeners();
  }

  Future<void> refreshAll() async {
    await refreshHome();
    if (!isAuthenticated) return;
    await Future.wait<void>(<Future<void>>[
      refreshAddresses(),
      refreshCart(),
      refreshOrders(),
      refreshNotifications(),
      refreshRecentlyOrdered(),
    ]);
  }

  Future<void> refreshAddresses() async {
    addresses = await api.getAddresses();
    selectedAddressId ??= activeAddress?.id;
    notifyListeners();
  }

  Future<void> selectAddress(String addressId) async {
    selectedAddressId = addressId;
    await refreshCart();
  }

  Future<void> refreshCart() async {
    if (!isAuthenticated) return;
    cart = await api.getCart(addressId: selectedAddressId);
    notifyListeners();
  }

  Future<void> refreshOrders() async {
    if (!isAuthenticated) return;
    orders = await api.getOrders();
    notifyListeners();
  }

  Future<void> refreshNotifications() async {
    if (!isAuthenticated) return;
    final (List<NotificationModel> list, int unread) = await api.getNotifications();
    notifications = list;
    unreadNotifications = unread;
    notifyListeners();
  }

  Future<void> refreshRecentlyOrdered() async {
    if (!isAuthenticated) return;
    recentlyOrdered = await api.getRecentlyOrdered();
    notifyListeners();
  }

  Future<void> addItemToCart({
    required String foodItemId,
    int quantity = 1,
    List<String> customizationIds = const <String>[],
    String specialInstructions = '',
    bool replaceCart = false,
  }) async {
    cart = await api.addToCart(
      foodItemId: foodItemId,
      quantity: quantity,
      customizationIds: customizationIds,
      specialInstructions: specialInstructions,
      replaceCart: replaceCart,
    );
    notifyListeners();
  }

  Future<void> updateCartItemQuantity(String itemId, int qty) async {
    cart = await api.updateCartItem(itemId, qty);
    notifyListeners();
  }

  Future<void> applyCouponCode(String? code) async {
    cart = await api.applyCoupon(code);
    notifyListeners();
  }

  static List<RestaurantModel> _parseRestaurants(dynamic raw) {
    return (raw as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(RestaurantModel.fromJson)
        .toList();
  }
}
