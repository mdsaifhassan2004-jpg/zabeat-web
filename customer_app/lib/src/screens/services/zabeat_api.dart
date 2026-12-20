import '../../models/models.dart';
import 'api_client.dart';

class ZabeatApi {
  ZabeatApi(this.client);
  final ApiClient client;

  Future<Map<String, dynamic>> getPublicConfig() => client.request('GET', '/api/config/public');

  Future<(ZabeatUser, AuthTokens)> register({
    required String fullName,
    String? email,
    required String phone,
    required String password,
  }) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/auth/register', body: <String, dynamic>{
      'fullName': fullName,
      if (email != null && email.isNotEmpty) 'email': email,
      'phone': phone,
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

  Future<Map<String, dynamic>> requestOtp({required String destination, required String purpose}) {
    return client.request('POST', '/api/auth/otp/request', body: <String, dynamic>{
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

  Future<(ZabeatUser, AuthTokens)> loginWithOtp({
    required String destination,
    required String code,
  }) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/auth/otp/verify', body: <String, dynamic>{
      'destination': destination,
      'purpose': 'login',
      'code': code,
    });
    final AuthTokens tokens = AuthTokens.fromJson(res['tokens'] as Map<String, dynamic>);
    client.setTokens(tokens);
    return (ZabeatUser.fromJson(res['user'] as Map<String, dynamic>), tokens);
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

  Future<ZabeatUser> getMe() async {
    final Map<String, dynamic> res = await client.request('GET', '/api/auth/me');
    return ZabeatUser.fromJson(res['user'] as Map<String, dynamic>);
  }

  Future<ZabeatUser> updateProfile({String? fullName, String? phone, String? email, String? avatarUrl}) async {
    final Map<String, dynamic> res = await client.request('PATCH', '/api/auth/me', body: <String, dynamic>{
      if (fullName != null) 'fullName': fullName,
      if (phone != null) 'phone': phone,
      if (email != null) 'email': email,
      if (avatarUrl != null) 'avatarUrl': avatarUrl,
    });
    return ZabeatUser.fromJson(res['user'] as Map<String, dynamic>);
  }

  Future<String> uploadAvatar({
    required String fileName,
    required String mimeType,
    required String base64Data,
  }) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/uploads', body: <String, dynamic>{
      'purpose': 'avatar',
      'fileName': fileName,
      'mimeType': mimeType,
      'dataBase64': base64Data,
    });
    final Map<String, dynamic> file = res['file'] as Map<String, dynamic>;
    return file['url'] as String? ?? '';
  }

  Future<ZabeatUser> changePassword({
    required String currentPassword,
    required String newPassword,
    required String destination,
    required String otpCode,
  }) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/auth/password/change', body: <String, dynamic>{
      'currentPassword': currentPassword,
      'newPassword': newPassword,
      'destination': destination,
      'otpCode': otpCode,
    });
    if (res['tokens'] is Map<String, dynamic>) {
      client.setTokens(AuthTokens.fromJson(res['tokens'] as Map<String, dynamic>));
    }
    return ZabeatUser.fromJson(res['user'] as Map<String, dynamic>);
  }

  Future<Map<String, dynamic>> getHome({double? lat, double? lng}) {
    final Map<String, String> qs = <String, String>{};
    if (lat != null && lng != null) {
      qs['lat'] = '$lat';
      qs['lng'] = '$lng';
    }
    final String suffix = qs.isEmpty ? '' : '?${Uri(queryParameters: qs).query}';
    return client.request('GET', '/api/home$suffix');
  }

  Future<({List<RestaurantModel> restaurants, List<FoodItemModel> foodItems, int total, int page, int limit})> searchRestaurantsPaged({
    String? query,
    String? cuisine,
    int? priceTier,
    double? minRating,
    bool halalVerifiedOnly = false,
    bool openNowOnly = false,
    String sort = 'recommended',
    int page = 1,
    int limit = 20,
    double? lat,
    double? lng,
  }) async {
    final Map<String, String> qs = <String, String>{
      'page': '$page',
      'limit': '$limit',
      'sort': sort,
    };
    if (query != null && query.isNotEmpty) qs['q'] = query;
    if (cuisine != null && cuisine.isNotEmpty) qs['cuisine'] = cuisine;
    if (priceTier != null) qs['priceTier'] = '$priceTier';
    if (minRating != null) qs['minRating'] = '$minRating';
    if (halalVerifiedOnly) qs['halalVerified'] = 'true';
    if (openNowOnly) qs['openNow'] = 'true';
    if (lat != null && lng != null) {
      qs['lat'] = '$lat';
      qs['lng'] = '$lng';
    }
    final String suffix = '?${Uri(queryParameters: qs).query}';
    final Map<String, dynamic> res = await client.request('GET', '/api/restaurants$suffix');
    final Map<String, dynamic> pag = (res['pagination'] as Map<String, dynamic>?) ?? const <String, dynamic>{};
    final List<RestaurantModel> list = (res['restaurants'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(RestaurantModel.fromJson)
        .toList();
    final List<FoodItemModel> foodItems = (res['foodItems'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(FoodItemModel.fromJson)
        .toList();
    return (
      restaurants: list,
      foodItems: foodItems,
      total: (pag['total'] as num?)?.toInt() ?? list.length,
      page: (pag['page'] as num?)?.toInt() ?? page,
      limit: (pag['limit'] as num?)?.toInt() ?? limit,
    );
  }

  Future<List<RestaurantModel>> searchRestaurants({
    String? query,
    String? cuisine,
    int? priceTier,
    double? minRating,
    bool halalVerifiedOnly = false,
    bool openNowOnly = false,
    String sort = 'recommended',
  }) async {
    final ({List<RestaurantModel> restaurants, List<FoodItemModel> foodItems, int total, int page, int limit}) paged =
        await searchRestaurantsPaged(
      query: query,
      cuisine: cuisine,
      priceTier: priceTier,
      minRating: minRating,
      halalVerifiedOnly: halalVerifiedOnly,
      openNowOnly: openNowOnly,
      sort: sort,
    );
    return paged.restaurants;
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
    String? line2,
    String? landmark,
    required String city,
    required String state,
    required String postalCode,
    bool isDefault = false,
  }) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/addresses', body: <String, dynamic>{
      'label': label,
      'recipientName': recipientName,
      'line1': line1,
      if (line2 != null && line2.isNotEmpty) 'line2': line2,
      if (landmark != null && landmark.isNotEmpty) 'landmark': landmark,
      'city': city,
      'state': state,
      'postalCode': postalCode,
      'isDefault': isDefault,
    });
    return AddressModel.fromJson(res['address'] as Map<String, dynamic>);
  }

  Future<AddressModel> updateAddress(
    String id, {
    String? label,
    String? recipientName,
    String? line1,
    String? line2,
    String? landmark,
    String? city,
    String? state,
    String? postalCode,
    bool? isDefault,
  }) async {
    final Map<String, dynamic> res = await client.request('PATCH', '/api/addresses/$id', body: <String, dynamic>{
      if (label != null) 'label': label,
      if (recipientName != null) 'recipientName': recipientName,
      if (line1 != null) 'line1': line1,
      if (line2 != null) 'line2': line2,
      if (landmark != null) 'landmark': landmark,
      if (city != null) 'city': city,
      if (state != null) 'state': state,
      if (postalCode != null) 'postalCode': postalCode,
      if (isDefault != null) 'isDefault': isDefault,
    });
    return AddressModel.fromJson(res['address'] as Map<String, dynamic>);
  }

  Future<void> deleteAddress(String id) async {
    await client.request('DELETE', '/api/addresses/$id');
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

  Future<CartSummary> clearCart() async {
    final Map<String, dynamic> res = await client.request('DELETE', '/api/cart');
    return CartSummary.fromJson(res['cart'] as Map<String, dynamic>);
  }

  Future<({OrderModel order, Map<String, dynamic>? payment})> placeOrderWithPayment({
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
    return (
      order: OrderModel.fromJson(res['order'] as Map<String, dynamic>),
      payment: res['payment'] as Map<String, dynamic>?,
    );
  }

  Future<OrderModel> placeOrder({
    required String addressId,
    required String paymentMethod,
    String specialInstructions = '',
    String? idempotencyKey,
  }) async {
    final ({OrderModel order, Map<String, dynamic>? payment}) out = await placeOrderWithPayment(
      addressId: addressId,
      paymentMethod: paymentMethod,
      specialInstructions: specialInstructions,
      idempotencyKey: idempotencyKey,
    );
    return out.order;
  }

  Future<Map<String, dynamic>> getOrderPayments(String orderId) {
    return client.request('GET', '/api/payments/order/$orderId');
  }

  Future<Map<String, dynamic>> verifyPayment({
    required String orderId,
    String? providerOrderId,
    String? providerPaymentId,
    String? signature,
  }) {
    return client.request('POST', '/api/payments/verify', body: <String, dynamic>{
      'orderId': orderId,
      if (providerOrderId != null) 'providerOrderId': providerOrderId,
      if (providerPaymentId != null) 'providerPaymentId': providerPaymentId,
      if (signature != null) 'signature': signature,
    });
  }

  Future<Map<String, dynamic>> retryPayment({
    required String orderId,
    String? paymentMethod,
  }) {
    return client.request('POST', '/api/payments/retry', body: <String, dynamic>{
      'orderId': orderId,
      if (paymentMethod != null) 'paymentMethod': paymentMethod,
    });
  }

  Future<Map<String, dynamic>> cancelPayment({
    required String orderId,
    String? reason,
  }) {
    return client.request('POST', '/api/payments/cancel', body: <String, dynamic>{
      'orderId': orderId,
      if (reason != null) 'reason': reason,
    });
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

  Future<({CartSummary cart, List<String> added, List<String> skipped})> reorderWithSummary(String orderId) async {
    final Map<String, dynamic> res = await client.request('POST', '/api/orders/$orderId/reorder');
    return (
      cart: CartSummary.fromJson(res['cart'] as Map<String, dynamic>),
      added: (res['added'] as List<dynamic>? ?? const <dynamic>[]).map((dynamic e) => e.toString()).toList(),
      skipped: (res['skipped'] as List<dynamic>? ?? const <dynamic>[]).map((dynamic e) => e.toString()).toList(),
    );
  }

  Future<CartSummary> reorder(String orderId) async {
    final ({CartSummary cart, List<String> added, List<String> skipped}) out = await reorderWithSummary(orderId);
    return out.cart;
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

  Future<List<Map<String, dynamic>>> getServiceAreas({String? state, String? city}) async {
    final Map<String, String> qp = <String, String>{};
    if (state != null && state.isNotEmpty) qp['state'] = state;
    if (city != null && city.isNotEmpty) qp['city'] = city;
    final String query = qp.isEmpty ? '' : '?${Uri(queryParameters: qp).query}';
    final Map<String, dynamic> res = await client.request('GET', '/api/service-areas$query');
    return (res['serviceAreas'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  Future<Map<String, dynamic>> getFavorites() {
    return client.request('GET', '/api/favorites');
  }

  Future<void> addFavorite({required String targetType, required String targetId}) async {
    await client.request('POST', '/api/favorites', body: <String, dynamic>{
      'targetType': targetType,
      'targetId': targetId,
    });
  }

  Future<void> removeFavorite({required String targetType, required String targetId}) async {
    await client.request('DELETE', '/api/favorites/$targetType/$targetId');
  }

  Future<List<Map<String, dynamic>>> getConsents() async {
    final Map<String, dynamic> res = await client.request('GET', '/api/me/consents');
    return (res['consents'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  Future<void> recordConsent({required String consentType, required bool granted, String policyVersion = '1.0'}) async {
    await client.request('POST', '/api/me/consents', body: <String, dynamic>{
      'consentType': consentType,
      'granted': granted,
      'policyVersion': policyVersion,
    });
  }

  Future<Map<String, dynamic>> exportMyData() {
    return client.request('GET', '/api/me/export');
  }

  Future<Map<String, dynamic>> requestAccountDeletion({String reason = ''}) {
    return client.request('POST', '/api/me/delete-request', body: <String, dynamic>{
      if (reason.isNotEmpty) 'reason': reason,
    });
  }
}
