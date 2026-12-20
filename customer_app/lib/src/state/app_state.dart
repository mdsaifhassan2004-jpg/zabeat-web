import 'package:flutter/foundation.dart';

import '../models/models.dart';
import '../screens/services/api_client.dart';
import '../screens/services/zabeat_api.dart';

class ZabeatAppState extends ChangeNotifier {
  ZabeatAppState({ZabeatApi? api}) : api = api ?? ZabeatApi(ApiClient()) {
    this.api.client.onAuthExpired = _handleAuthExpired;
  }

  final ZabeatApi api;

  ZabeatUser? user;
  bool initializing = false;
  bool loading = false;
  bool homeLoading = false;
  String? errorMessage;
  String? homeError;

  String currency = 'INR';
  List<String> enabledPaymentMethods = <String>['cod', 'upi', 'online', 'card'];
  bool onlinePaymentsConfigured = false;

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

  Future<void> signInWithOtp(String destination, String code) async {
    loading = true;
    errorMessage = null;
    notifyListeners();
    try {
      final (ZabeatUser u, _) = await api.loginWithOtp(destination: destination, code: code);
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
    required String phone,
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

  Future<void> restoreSession() async {
    initializing = true;
    notifyListeners();
    try {
      final AuthTokens? stored = await api.client.restoreTokens();
      if (stored == null || stored.refreshToken.isEmpty) {
        return;
      }
      user = await api.getMe();
      await refreshAll();
    } catch (_) {
      api.client.setTokens(null);
      user = null;
    } finally {
      initializing = false;
      notifyListeners();
    }
  }

  Future<void> signOut() async {
    try {
      await api.logout();
    } catch (_) {}
    api.client.setTokens(null);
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
    homeLoading = true;
    homeError = null;
    notifyListeners();
    try {
      final AddressModel? addr = activeAddress;
      final Map<String, dynamic> data = await api.getHome(
        lat: addr?.latitude,
        lng: addr?.longitude,
      );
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
    } catch (e) {
      homeError = e.toString();
    } finally {
      homeLoading = false;
      notifyListeners();
    }
  }

  void _handleAuthExpired() {
    user = null;
    addresses = <AddressModel>[];
    selectedAddressId = null;
    cart = const CartSummary();
    orders = <OrderModel>[];
    notifications = <NotificationModel>[];
    unreadNotifications = 0;
    errorMessage = 'Your session expired. Please sign in again.';
    notifyListeners();
  }

  Future<void> refreshPublicConfig() async {
    try {
      final Map<String, dynamic> cfg = await api.getPublicConfig();
      currency = cfg['currency'] as String? ?? 'INR';
      final List<dynamic>? methods = cfg['enabledPaymentMethods'] as List<dynamic>?;
      if (methods != null && methods.isNotEmpty) {
        enabledPaymentMethods = methods.map((dynamic m) => m.toString()).toList();
      }
      onlinePaymentsConfigured = cfg['onlinePaymentsConfigured'] == true;
      notifyListeners();
    } catch (_) {}
  }

  Future<void> refreshAll() async {
    await Future.wait<void>(<Future<void>>[
      refreshPublicConfig(),
      refreshHome(),
    ]);
    if (!isAuthenticated) return;
    await Future.wait<void>(<Future<void>>[
      refreshAddresses(),
      refreshCart(),
      refreshOrders(),
      refreshNotifications(),
      refreshRecentlyOrdered(),
    ]);
  }

  Future<void> updateUserProfile({String? fullName, String? email, String? phone, String? avatarUrl}) async {
    user = await api.updateProfile(
      fullName: fullName,
      email: email,
      phone: phone,
      avatarUrl: avatarUrl,
    );
    notifyListeners();
  }

  Future<void> changeUserPassword({
    required String currentPassword,
    required String newPassword,
    required String destination,
    required String otpCode,
  }) async {
    user = await api.changePassword(
      currentPassword: currentPassword,
      newPassword: newPassword,
      destination: destination,
      otpCode: otpCode,
    );
    notifyListeners();
  }

  Future<void> refreshAddresses() async {
    addresses = await api.getAddresses();
    selectedAddressId ??= activeAddress?.id;
    notifyListeners();
  }

  Future<void> selectAddress(String addressId) async {
    selectedAddressId = addressId;
    await Future.wait<void>(<Future<void>>[
      refreshCart(),
      refreshHome(),
    ]);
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
    if (api.client.tokens == null) {
      await api.client.restoreTokens();
    }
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

  Future<void> clearCart() async {
    cart = await api.clearCart();
    notifyListeners();
  }

  static List<RestaurantModel> _parseRestaurants(dynamic raw) {
    return (raw as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(RestaurantModel.fromJson)
        .toList();
  }
}
