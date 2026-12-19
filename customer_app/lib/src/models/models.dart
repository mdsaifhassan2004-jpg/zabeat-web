double _toDouble(dynamic v, [double fallback = 0]) {
  if (v is num) return v.toDouble();
  if (v is String) return double.tryParse(v) ?? fallback;
  return fallback;
}

int _toInt(dynamic v, [int fallback = 0]) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  if (v is String) return int.tryParse(v) ?? fallback;
  return fallback;
}

bool _toBool(dynamic v) => v == true || v == 1 || v == '1' || v == 'true';

class ZabeatUser {
  const ZabeatUser({
    required this.id,
    required this.fullName,
    required this.role,
    this.email,
    this.phone,
    this.avatarUrl,
    this.createdAt,
    this.lastLoginAt,
    this.emailVerified = false,
    this.phoneVerified = false,
  });

  final String id;
  final String fullName;
  final String role;
  final String? email;
  final String? phone;
  final String? avatarUrl;
  final String? createdAt;
  final String? lastLoginAt;
  final bool emailVerified;
  final bool phoneVerified;

  factory ZabeatUser.fromJson(Map<String, dynamic> j) => ZabeatUser(
        id: j['id'] as String? ?? '',
        fullName: j['fullName'] as String? ?? j['full_name'] as String? ?? '',
        role: j['role'] as String? ?? 'customer',
        email: j['email'] as String?,
        phone: j['phone'] as String?,
        avatarUrl: j['avatarUrl'] as String? ?? j['avatar_url'] as String?,
        createdAt: j['createdAt'] as String? ?? j['created_at'] as String?,
        lastLoginAt: j['lastLoginAt'] as String? ?? j['last_login_at'] as String?,
        emailVerified: _toBool(j['emailVerified']),
        phoneVerified: _toBool(j['phoneVerified']),
      );
}

class AuthTokens {
  const AuthTokens({required this.accessToken, required this.refreshToken});
  final String accessToken;
  final String refreshToken;

  factory AuthTokens.fromJson(Map<String, dynamic> j) => AuthTokens(
        accessToken: j['accessToken'] as String? ?? '',
        refreshToken: j['refreshToken'] as String? ?? '',
      );
}

class HalalVerificationInfo {
  const HalalVerificationInfo({
    required this.status,
    this.authority,
    this.certificateNumber,
    this.verifiedAt,
    this.expiresAt,
  });

  final String status;
  final String? authority;
  final String? certificateNumber;
  final String? verifiedAt;
  final String? expiresAt;

  bool get isVerified => status == 'verified';

  factory HalalVerificationInfo.fromJson(Map<String, dynamic>? j) {
    if (j == null) return const HalalVerificationInfo(status: 'unverified');
    return HalalVerificationInfo(
      status: j['status'] as String? ?? 'unverified',
      authority: j['authority'] as String?,
      certificateNumber: j['certificateNumber'] as String?,
      verifiedAt: j['verifiedAt'] as String?,
      expiresAt: j['expiresAt'] as String?,
    );
  }
}

class RestaurantModel {
  const RestaurantModel({
    required this.id,
    required this.name,
    required this.slug,
    required this.description,
    required this.cuisineTypes,
    required this.city,
    required this.addressLine1,
    required this.priceTier,
    required this.avgPrepTimeMin,
    required this.baseDeliveryFee,
    required this.estimatedDeliveryMin,
    required this.isAcceptingOrders,
    required this.isFeatured,
    required this.halal,
    required this.ratingAvg,
    required this.ratingCount,
    this.logoUrl,
    this.coverImageUrl,
    this.openingHours = const <String, dynamic>{},
    this.distanceKm,
  });

  final String id;
  final String name;
  final String slug;
  final String description;
  final List<String> cuisineTypes;
  final String city;
  final String addressLine1;
  final int priceTier;
  final int avgPrepTimeMin;
  final double baseDeliveryFee;
  final int estimatedDeliveryMin;
  final bool isAcceptingOrders;
  final bool isFeatured;
  final HalalVerificationInfo halal;
  final double ratingAvg;
  final int ratingCount;
  final String? logoUrl;
  final String? coverImageUrl;
  final Map<String, dynamic> openingHours;
  final double? distanceKm;

  factory RestaurantModel.fromJson(Map<String, dynamic> j) => RestaurantModel(
        id: j['id'] as String? ?? '',
        name: j['name'] as String? ?? '',
        slug: j['slug'] as String? ?? '',
        description: j['description'] as String? ?? '',
        cuisineTypes: (j['cuisineTypes'] as List<dynamic>? ?? const <dynamic>[])
            .map((dynamic e) => e.toString())
            .toList(),
        city: j['city'] as String? ?? '',
        addressLine1: j['addressLine1'] as String? ?? '',
        priceTier: _toInt(j['priceTier'], 2),
        avgPrepTimeMin: _toInt(j['avgPrepTimeMin'], 25),
        baseDeliveryFee: _toDouble(j['estimatedDeliveryFee'] ?? j['baseDeliveryFee'], 25),
        estimatedDeliveryMin: _toInt(j['estimatedDeliveryMin'], 40),
        isAcceptingOrders: _toBool(j['isAcceptingOrders']),
        isFeatured: _toBool(j['isFeatured']),
        halal: HalalVerificationInfo.fromJson(j['halalVerification'] as Map<String, dynamic>?),
        ratingAvg: _toDouble(j['ratingAvg']),
        ratingCount: _toInt(j['ratingCount']),
        logoUrl: j['logoUrl'] as String?,
        coverImageUrl: j['coverImageUrl'] as String?,
        openingHours: (j['openingHours'] as Map<String, dynamic>?) ?? const <String, dynamic>{},
        distanceKm: j['distanceKm'] == null ? null : _toDouble(j['distanceKm']),
      );
}

class FoodCustomization {
  const FoodCustomization({
    required this.id,
    required this.groupName,
    required this.optionName,
    required this.priceDelta,
    required this.isRequired,
    required this.isMultiSelect,
  });

  final String id;
  final String groupName;
  final String optionName;
  final double priceDelta;
  final bool isRequired;
  final bool isMultiSelect;

  factory FoodCustomization.fromJson(Map<String, dynamic> j) => FoodCustomization(
        id: j['id'] as String? ?? '',
        groupName: j['groupName'] as String? ?? '',
        optionName: j['optionName'] as String? ?? '',
        priceDelta: _toDouble(j['priceDelta']),
        isRequired: _toBool(j['isRequired']),
        isMultiSelect: _toBool(j['isMultiSelect']),
      );
}

class FoodItemModel {
  const FoodItemModel({
    required this.id,
    required this.name,
    required this.description,
    required this.price,
    required this.isVeg,
    required this.halalStatus,
    required this.isAvailable,
    this.imageUrl,
    this.restaurantId,
    this.restaurantName,
    this.customizations = const <FoodCustomization>[],
  });

  final String id;
  final String name;
  final String description;
  final double price;
  final bool isVeg;
  final String halalStatus;
  final bool isAvailable;
  final String? imageUrl;
  final String? restaurantId;
  final String? restaurantName;
  final List<FoodCustomization> customizations;

  factory FoodItemModel.fromJson(Map<String, dynamic> j) => FoodItemModel(
        id: j['id'] as String? ?? j['food_item_id'] as String? ?? '',
        name: j['name'] as String? ?? j['item_name'] as String? ?? '',
        description: j['description'] as String? ?? '',
        price: _toDouble(j['price'] ?? j['unit_price']),
        isVeg: _toBool(j['isVeg'] ?? j['is_veg']),
        halalStatus: j['halalStatus'] as String? ?? j['halal_status'] as String? ?? 'unverified',
        isAvailable: j.containsKey('isAvailable') ? _toBool(j['isAvailable']) : _toBool(j['is_available'] ?? true),
        imageUrl: j['imageUrl'] as String? ?? j['image_url'] as String?,
        restaurantId: j['restaurant_id'] as String?,
        restaurantName: j['restaurant_name'] as String?,
        customizations: (j['customizations'] as List<dynamic>? ?? const <dynamic>[])
            .whereType<Map<String, dynamic>>()
            .map(FoodCustomization.fromJson)
            .toList(),
      );
}

class MenuCategorySection {
  const MenuCategorySection({required this.id, required this.name, required this.items});
  final String id;
  final String name;
  final List<FoodItemModel> items;

  factory MenuCategorySection.fromJson(Map<String, dynamic> j) => MenuCategorySection(
        id: j['id'] as String? ?? '',
        name: j['name'] as String? ?? '',
        items: (j['items'] as List<dynamic>? ?? const <dynamic>[])
            .whereType<Map<String, dynamic>>()
            .map(FoodItemModel.fromJson)
            .toList(),
      );
}

class CategoryModel {
  const CategoryModel({
    required this.id,
    required this.name,
    required this.slug,
    this.imageUrl,
  });
  final String id;
  final String name;
  final String slug;
  final String? imageUrl;

  factory CategoryModel.fromJson(Map<String, dynamic> j) => CategoryModel(
        id: j['id'] as String? ?? '',
        name: j['name'] as String? ?? '',
        slug: j['slug'] as String? ?? '',
        imageUrl: j['imageUrl'] as String? ?? j['image_url'] as String?,
      );
}

class AddressModel {
  const AddressModel({
    required this.id,
    required this.label,
    required this.recipientName,
    required this.line1,
    this.line2,
    this.landmark,
    required this.city,
    required this.state,
    required this.postalCode,
    this.latitude,
    this.longitude,
    this.isDefault = false,
  });

  final String id;
  final String label;
  final String recipientName;
  final String line1;
  final String? line2;
  final String? landmark;
  final String city;
  final String state;
  final String postalCode;
  final double? latitude;
  final double? longitude;
  final bool isDefault;

  String get shortText => '$label · $line1, $city';

  factory AddressModel.fromJson(Map<String, dynamic> j) => AddressModel(
        id: j['id'] as String? ?? '',
        label: j['label'] as String? ?? 'Home',
        recipientName: j['recipient_name'] as String? ?? '',
        line1: j['line1'] as String? ?? '',
        line2: j['line2'] as String?,
        landmark: j['landmark'] as String?,
        city: j['city'] as String? ?? '',
        state: j['state'] as String? ?? '',
        postalCode: j['postal_code'] as String? ?? '',
        latitude: j['latitude'] == null ? null : _toDouble(j['latitude']),
        longitude: j['longitude'] == null ? null : _toDouble(j['longitude']),
        isDefault: _toBool(j['is_default']),
      );
}

class CartItemModel {
  const CartItemModel({
    required this.id,
    required this.foodItemId,
    required this.name,
    required this.unitPrice,
    required this.lineTotal,
    required this.quantity,
    required this.isVeg,
    required this.halalStatus,
    this.imageUrl,
    this.customizationTotal = 0,
    this.isAvailable = true,
    this.customizations = const <FoodCustomization>[],
    this.specialInstructions = '',
  });

  final String id;
  final String foodItemId;
  final String name;
  final double unitPrice;
  final double lineTotal;
  final int quantity;
  final bool isVeg;
  final String halalStatus;
  final String? imageUrl;
  final double customizationTotal;
  final bool isAvailable;
  final List<FoodCustomization> customizations;
  final String specialInstructions;

  factory CartItemModel.fromJson(Map<String, dynamic> j) => CartItemModel(
        id: j['id'] as String? ?? '',
        foodItemId: j['foodItemId'] as String? ?? '',
        name: j['name'] as String? ?? '',
        unitPrice: _toDouble(j['unitPrice']),
        lineTotal: _toDouble(j['lineTotal']),
        quantity: _toInt(j['quantity'], 1),
        isVeg: _toBool(j['isVeg']),
        halalStatus: j['halalStatus'] as String? ?? 'unverified',
        imageUrl: j['imageUrl'] as String? ?? j['image_url'] as String?,
        customizationTotal: _toDouble(j['customizationTotal']),
        isAvailable: j.containsKey('isAvailable') ? _toBool(j['isAvailable']) : true,
        customizations: (j['customizations'] as List<dynamic>? ?? const <dynamic>[])
            .whereType<Map<String, dynamic>>()
            .map(FoodCustomization.fromJson)
            .toList(),
        specialInstructions: j['specialInstructions'] as String? ?? '',
      );
}

class CartSummary {
  const CartSummary({
    this.restaurantId,
    this.restaurantName,
    this.items = const <CartItemModel>[],
    this.couponCode,
    this.couponError,
    this.currency = 'INR',
    this.subtotal = 0,
    this.discountAmount = 0,
    this.taxAmount = 0,
    this.deliveryFee = 0,
    this.totalAmount = 0,
    this.estimatedDeliveryMin,
  });

  final String? restaurantId;
  final String? restaurantName;
  final List<CartItemModel> items;
  final String? couponCode;
  final String? couponError;
  final String currency;
  final double subtotal;
  final double discountAmount;
  final double taxAmount;
  final double deliveryFee;
  final double totalAmount;
  final int? estimatedDeliveryMin;

  int get itemCount => items.fold<int>(0, (int s, CartItemModel i) => s + i.quantity);

  factory CartSummary.fromJson(Map<String, dynamic> j) {
    final Map<String, dynamic>? rest = j['restaurant'] as Map<String, dynamic>?;
    final Map<String, dynamic> p = (j['pricing'] as Map<String, dynamic>?) ?? const <String, dynamic>{};
    return CartSummary(
      restaurantId: rest?['id'] as String?,
      restaurantName: rest?['name'] as String?,
      items: (j['items'] as List<dynamic>? ?? const <dynamic>[])
          .whereType<Map<String, dynamic>>()
          .map(CartItemModel.fromJson)
          .toList(),
      couponCode: j['couponCode'] as String?,
      couponError: j['couponError'] as String?,
      currency: p['currency'] as String? ?? 'INR',
      subtotal: _toDouble(p['subtotal']),
      discountAmount: _toDouble(p['discountAmount']),
      taxAmount: _toDouble(p['taxAmount']),
      deliveryFee: _toDouble(p['deliveryFee']),
      totalAmount: _toDouble(p['totalAmount']),
      estimatedDeliveryMin: p['estimatedDeliveryMin'] == null ? null : _toInt(p['estimatedDeliveryMin']),
    );
  }
}

class OrderModel {
  const OrderModel({
    required this.id,
    required this.orderNumber,
    required this.status,
    required this.paymentMethod,
    required this.paymentStatus,
    required this.currency,
    required this.totalAmount,
    required this.createdAt,
    this.subtotalAmount = 0,
    this.taxAmount = 0,
    this.deliveryFee = 0,
    this.discountAmount = 0,
    this.restaurantName,
    this.restaurantPhone,
    this.restaurantAddress,
    this.deliveryOtp,
    this.estimatedDeliveryMin,
    this.partnerName,
    this.partnerPhone,
    this.addressSnapshot = const <String, dynamic>{},
    this.statusHistory = const <Map<String, dynamic>>[],
    this.items = const <Map<String, dynamic>>[],
    this.latestLocations = const <Map<String, dynamic>>[],
    this.refunds = const <Map<String, dynamic>>[],
    this.hasReview = false,
  });

  final String id;
  final String orderNumber;
  final String status;
  final String paymentMethod;
  final String paymentStatus;
  final String currency;
  final double totalAmount;
  final double subtotalAmount;
  final double taxAmount;
  final double deliveryFee;
  final double discountAmount;
  final String createdAt;
  final String? restaurantName;
  final String? restaurantPhone;
  final String? restaurantAddress;
  final String? deliveryOtp;
  final int? estimatedDeliveryMin;
  final String? partnerName;
  final String? partnerPhone;
  final Map<String, dynamic> addressSnapshot;
  final List<Map<String, dynamic>> statusHistory;
  final List<Map<String, dynamic>> items;
  final List<Map<String, dynamic>> latestLocations;
  final List<Map<String, dynamic>> refunds;
  final bool hasReview;

  bool get isActive => !const <String>['delivered', 'cancelled', 'refunded'].contains(status);
  bool get isCancellable => status == 'pending' || status == 'confirmed';

  factory OrderModel.fromJson(Map<String, dynamic> j) {
    final Map<String, dynamic>? rest = j['restaurant'] as Map<String, dynamic>?;
    final Map<String, dynamic>? dp = j['deliveryPartner'] as Map<String, dynamic>?;
    final String? restAddr = rest == null
        ? null
        : <String>[
            if ((rest['address_line1'] as String? ?? '').isNotEmpty) rest['address_line1'] as String,
            if ((rest['city'] as String? ?? '').isNotEmpty) rest['city'] as String,
          ].join(', ');
    return OrderModel(
      id: j['id'] as String? ?? '',
      orderNumber: j['order_number'] as String? ?? '',
      status: j['status'] as String? ?? 'pending',
      paymentMethod: j['payment_method'] as String? ?? 'cod',
      paymentStatus: j['payment_status'] as String? ?? 'pending',
      currency: j['currency'] as String? ?? 'INR',
      totalAmount: _toDouble(j['total_amount']),
      subtotalAmount: _toDouble(j['subtotal_amount']),
      taxAmount: _toDouble(j['tax_amount']),
      deliveryFee: _toDouble(j['delivery_fee']),
      discountAmount: _toDouble(j['discount_amount']),
      createdAt: j['created_at'] as String? ?? '',
      restaurantName: j['restaurant_name'] as String? ?? rest?['name'] as String?,
      restaurantPhone: rest?['phone'] as String?,
      restaurantAddress: restAddr?.isEmpty == true ? null : restAddr,
      deliveryOtp: j['deliveryOtp'] as String?,
      estimatedDeliveryMin: j['estimated_delivery_min'] == null ? null : _toInt(j['estimated_delivery_min']),
      partnerName: dp?['full_name'] as String?,
      partnerPhone: dp?['phone'] as String?,
      addressSnapshot: (j['addressSnapshot'] as Map<String, dynamic>?) ?? const <String, dynamic>{},
      statusHistory: (j['statusHistory'] as List<dynamic>? ?? const <dynamic>[])
          .whereType<Map<String, dynamic>>()
          .toList(),
      items: (j['items'] as List<dynamic>? ?? const <dynamic>[])
          .whereType<Map<String, dynamic>>()
          .toList(),
      latestLocations: (j['latestLocations'] as List<dynamic>? ?? const <dynamic>[])
          .whereType<Map<String, dynamic>>()
          .toList(),
      refunds: (j['refunds'] as List<dynamic>? ?? const <dynamic>[])
          .whereType<Map<String, dynamic>>()
          .toList(),
      hasReview: j['review'] != null,
    );
  }
}

class NotificationModel {
  const NotificationModel({
    required this.id,
    required this.title,
    required this.body,
    required this.eventType,
    required this.isRead,
    required this.createdAt,
  });

  final String id;
  final String title;
  final String body;
  final String eventType;
  final bool isRead;
  final String createdAt;

  factory NotificationModel.fromJson(Map<String, dynamic> j) => NotificationModel(
        id: j['id'] as String? ?? '',
        title: j['title'] as String? ?? '',
        body: j['body'] as String? ?? '',
        eventType: j['event_type'] as String? ?? '',
        isRead: _toBool(j['is_read']),
        createdAt: j['created_at'] as String? ?? '',
      );
}
