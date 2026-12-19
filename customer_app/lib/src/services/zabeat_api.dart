import '../models/models.dart';
import 'api_client.dart';

class ZabeatApi {
  ZabeatApi(this.client);
  final ApiClient client;

  Future<Map<String, dynamic>> getPublicConfig() => client.request('GET', '/api/config/public');

  Future<(ZabeatUser, AuthTokens)> register({
    required String fullName,
    String? email,
    String? phone,
    required String password,
  }) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/auth/register', body: <String, dynamic>{
      'fullName': fullName,
      if (email != null && email.isNotEmpty) 'email': email,
      if (phone != null && phone.isNotEmpty) 'phone': phone,
      'password': password,
      'role': 'customer',
    });
    final AuthTokens tokens = AuthTokens.fromJson(res['tokens'] as Map<String, dynamic>);
    client.setTokens(tokens);
    return (ZabeatUser.fromJson(res['user'] as Map<String, dynamic>), tokens);
  }

  Future<(ZabeatUser, AuthTokens)> login({required String identifier, required String password}) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/auth/login', body: <String, dynamic>{
      'identifier': identifier,
      'password': password,
    });
    final AuthTokens tokens = AuthTokens.fromJson(res['tokens'] as Map<String, dynamic>);
    client.setTokens(tokens);
    return (ZabeatUser.fromJson(res['user'] as Map<String, dynamic>), tokens);
  }

  Future<void> requestOtp({required String destination, required String purpose}) async {
    await client.request('POST', '/api/auth/otp/request', body: <String, dynamic>{
      'destination': destination,
      'purpose': purpose,
    });
  }

  Future<void> verifyOtp({required String destination, required String purpose, required String code}) async {
    await client.request('POST', '/api/auth/otp/verify', body: <String, dynamic>{
      'destination': destination,
      'purpose': purpose,
      'code': code,
    });
  }

  Future<void> forgotPassword(String destination) async {
    await client.request('POST', '/api/auth/password/forgot', body: <String, dynamic>{'destination': destination});
  }

  Future<void> resetPassword({required String destination, required String code, required String newPassword}) async {
    await client.request('POST', '/api/auth/password/reset', body: <String, dynamic>{
      'destination': destination,
      'code': code,
      'newPassword': newPassword,
    });
  }

  Future<void> logout() async {
    await client.request('POST', '/api/auth/logout', body: <String, dynamic>{
      'refreshToken': client.tokens?.refreshToken,
    });
    client.setTokens(null);
  }

  Future<ZabeatUser> updateProfile({String? fullName, String? phone, String? email}) async {
    final Map<String, dynamic> res = await client.request('PATCH', '/api/auth/me', body: <String, dynamic>{
      if (fullName != null) 'fullName': fullName,
      if (phone != null) 'phone': phone,
      if (email != null) 'email': email,
    });
    return ZabeatUser.fromJson(res['user'] as Map<String, dynamic>);
  }

  Future<Map<String, dynamic>> getHome() => client.request('GET', '/api/home');

  Future<List<RestaurantModel>> searchRestaurants({
    String? query,
    String? cuisine,
    int? priceTier,
    double? minRating,
    bool halalVerifiedOnly = false,
  }) async {
    final Map<String, String> qs = <String, String>{};
    if (query != null && query.isNotEmpty) qs['q'] = query;
    if (cuisine != null && cuisine.isNotEmpty) qs['cuisine'] = cuisine;
    if (priceTier != null) qs['priceTier'] = '$priceTier';
    if (minRating != null) qs['minRating'] = '$minRating';
    if (halalVerifiedOnly) qs['halalVerified'] = 'true';
    final String suffix = qs.isEmpty ? '' : '?${Uri(queryParameters: qs).query}';
    final Map<String, dynamic> res = await client.request('GET', '/api/restaurants$suffix');
    return (res['restaurants'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(RestaurantModel.fromJson)
        .toList();
  }

  Future<Map<String, dynamic>> getRestaurantDetail(String id) => client.request('GET', '/api/restaurants/$id');

  Future<List<FoodItemModel>> getRecentlyOrdered() async {
    final Map<String, dynamic> res = await client.request('GET', '/api/customers/recently-ordered');
    return (res['items'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(FoodItemModel.fromJson)
        .toList();
  }

  Future<List<AddressModel>> getAddresses() async {
    final Map<String, dynamic> res = await client.request('GET', '/api/addresses');
    return (res['addresses'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(AddressModel.fromJson)
        .toList();
  }

  Future<AddressModel> addAddress({
    required String label,
    required String recipientName,
    required String line1,
    required String city,
    required String state,
    required String postalCode,
  }) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/addresses', body: <String, dynamic>{
      'label': label,
      'recipientName': recipientName,
      'line1': line1,
      'city': city,
      'state': state,
      'postalCode': postalCode,
    });
    return AddressModel.fromJson(res['address'] as Map<String, dynamic>);
  }

  Future<CartSummary> getCart({String? addressId}) async {
    final String q = addressId != null ? '?addressId=$addressId' : '';
    final Map<String, dynamic> res = await client.request('GET', '/api/cart$q');
    return CartSummary.fromJson(res['cart'] as Map<String, dynamic>);
  }

  Future<CartSummary> addToCart({
    required String foodItemId,
    int quantity = 1,
    List<String> customizationIds = const <String>[],
    String specialInstructions = '',
    bool replaceCart = false,
  }) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/cart/items', body: <String, dynamic>{
      'foodItemId': foodItemId,
      'quantity': quantity,
      'customizationIds': customizationIds,
      'specialInstructions': specialInstructions,
      'replaceCart': replaceCart,
    });
    return CartSummary.fromJson(res['cart'] as Map<String, dynamic>);
  }

  Future<CartSummary> updateCartItem(String itemId, int quantity) async {
    final Map<String, dynamic> res = await client.request('PATCH', '/api/cart/items/$itemId', body: <String, dynamic>{
      'quantity': quantity,
    });
    return CartSummary.fromJson(res['cart'] as Map<String, dynamic>);
  }

  Future<CartSummary> applyCoupon(String? code) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/cart/coupon', body: <String, dynamic>{
      'code': code,
    });
    return CartSummary.fromJson(res['cart'] as Map<String, dynamic>);
  }

  Future<OrderModel> placeOrder({
    required String addressId,
    required String paymentMethod,
    String specialInstructions = '',
    String? idempotencyKey,
  }) async {
    final Map<String, dynamic> res = await client.request(
      'POST',
      '/api/orders',
      headers: idempotencyKey != null ? <String, String>{'Idempotency-Key': idempotencyKey} : null,
      body: <String, dynamic>{
        'addressId': addressId,
        'paymentMethod': paymentMethod,
        'specialInstructions': specialInstructions,
      },
    );
    return OrderModel.fromJson(res['order'] as Map<String, dynamic>);
  }

  Future<List<OrderModel>> getOrders() async {
    final Map<String, dynamic> res = await client.request('GET', '/api/orders');
    return (res['orders'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(OrderModel.fromJson)
        .toList();
  }

  Future<OrderModel> getOrderDetail(String orderId) async {
    final Map<String, dynamic> res = await client.request('GET', '/api/orders/$orderId');
    return OrderModel.fromJson(res['order'] as Map<String, dynamic>);
  }

  Future<OrderModel> cancelOrder(String orderId, String reason) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/orders/$orderId/cancel', body: <String, dynamic>{
      'reason': reason,
    });
    return OrderModel.fromJson(res['order'] as Map<String, dynamic>);
  }

  Future<CartSummary> reorder(String orderId) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/orders/$orderId/reorder');
    return CartSummary.fromJson(res['cart'] as Map<String, dynamic>);
  }

  Future<void> submitReview({
    required String orderId,
    required int restaurantRating,
    int? deliveryRating,
    String comment = '',
  }) async {
    await client.request('POST', '/api/orders/$orderId/review', body: <String, dynamic>{
      'restaurantRating': restaurantRating,
      if (deliveryRating != null) 'deliveryRating': deliveryRating,
      'comment': comment,
    });
  }

  Future<(List<NotificationModel>, int)> getNotifications() async {
    final Map<String, dynamic> res = await client.request('GET', '/api/notifications');
    final List<NotificationModel> list = (res['notifications'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(NotificationModel.fromJson)
        .toList();
    return (list, (res['unreadCount'] as num?)?.toInt() ?? 0);
  }

  Future<void> markAllNotificationsRead() => client.request('POST', '/api/notifications/read-all');

  Future<void> createSupportTicket({required String subject, required String message, String? orderId}) async {
    await client.request('POST', '/api/support/tickets', body: <String, dynamic>{
      'subject': subject,
      'message': message,
      if (orderId != null && orderId.isNotEmpty) 'orderId': orderId,
    });
  }
}
