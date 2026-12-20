import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:zabeat_customer/main.dart';
import 'package:zabeat_customer/src/core/formatters.dart';
import 'package:zabeat_customer/src/core/indian_states.dart';
import 'package:zabeat_customer/src/models/models.dart';
import 'package:zabeat_customer/src/screens/cart_checkout_screen.dart';
import 'package:zabeat_customer/src/screens/discover_screen.dart';
import 'package:zabeat_customer/src/screens/home_screen.dart';
import 'package:zabeat_customer/src/screens/main_shell.dart';
import 'package:zabeat_customer/src/screens/order_tracking_screen.dart';
import 'package:zabeat_customer/src/screens/orders_screen.dart';
import 'package:zabeat_customer/src/screens/payment_screen.dart';
import 'package:zabeat_customer/src/screens/profile_screen.dart';
import 'package:zabeat_customer/src/screens/restaurant_detail_screen.dart';
import 'package:zabeat_customer/src/screens/services/api_client.dart';
import 'package:zabeat_customer/src/screens/services/token_storage.dart';
import 'package:zabeat_customer/src/screens/services/zabeat_api.dart';
import 'package:zabeat_customer/src/state/app_state.dart';
import 'package:zabeat_customer/src/widgets/common_widgets.dart';

void main() {
  test('kIndianStatesAndUTs contains all 28 states and 8 union territories', () {
    expect(kIndianStatesAndUTs.length, 36);
    expect(kIndianStatesAndUTs, containsAll(<String>['Bihar', 'Delhi', 'Maharashtra', 'Tamil Nadu', 'West Bengal']));
  });

  test('RestaurantModel never defaults halal status to verified', () {
    final RestaurantModel model = RestaurantModel.fromJson(<String, dynamic>{
      'id': 'r1',
      'name': 'Test Kitchen',
      'slug': 'test-kitchen',
    });
    expect(model.halal.status, 'unverified');
    expect(model.halal.isVerified, isFalse);
  });

  test('formatCurrency and humanizeStatus format values cleanly', () {
    expect(formatCurrency(249.5), '₹249.50');
    expect(humanizeStatus('assigned_to_delivery_partner'), 'Assigned To Delivery Partner');
    expect(kOrderLifecycle.length, 8);
  });

  testWidgets('HalalStatusBadge renders distinct unverified vs verified labels', (WidgetTester tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Column(
            children: <Widget>[
              HalalStatusBadge(status: 'unverified'),
              HalalStatusBadge(status: 'pending_review'),
              HalalStatusBadge(status: 'verified'),
            ],
          ),
        ),
      ),
    );
    expect(find.text('Halal Unverified'), findsOneWidget);
    expect(find.text('Verification Pending'), findsOneWidget);
    expect(find.text('Halal Verified'), findsOneWidget);
  });

  testWidgets('Unauthenticated app opens Customer Login Page with Password and OTP options', (WidgetTester tester) async {
    final ZabeatAppState state = ZabeatAppState();
    await tester.pumpWidget(ZabeatApp(appState: state));

    expect(find.text('ZABEAT'), findsOneWidget);
    expect(find.text('Welcome back'), findsOneWidget);
    expect(find.text('Email or Phone Number'), findsOneWidget);
    expect(find.text('6-Digit OTP'), findsOneWidget);
    expect(find.text('Sign In'), findsWidgets);
    expect(find.text('Register'), findsOneWidget);

    // Switch to OTP login mode
    await tester.tap(find.text('6-Digit OTP'));
    await tester.pumpAndSettle();
    expect(find.text('Send Login OTP'), findsOneWidget);
    expect(find.text('Verify & Sign In'), findsOneWidget);

    // Switch to Register mode
    await tester.tap(find.text('Register'));
    await tester.pumpAndSettle();
    expect(find.text('Create your customer account'), findsOneWidget);
    expect(find.text('Full Name'), findsOneWidget);
  });

  testWidgets('MainShell renders 4 bottom navigation tabs: Home, Explore, Orders, Profile', (WidgetTester tester) async {
    final ZabeatAppState state = ZabeatAppState();
    await tester.pumpWidget(
      MaterialApp(
        home: MainShell(appState: state),
      ),
    );

    expect(find.text('Home'), findsOneWidget);
    expect(find.text('Explore'), findsOneWidget);
    expect(find.text('Orders'), findsOneWidget);
    expect(find.text('Profile'), findsOneWidget);
    expect(find.text('Cart'), findsNothing);
  });

  testWidgets('HomeScreen renders loading, error, empty, and populated sections', (WidgetTester tester) async {
    final ZabeatAppState state = ZabeatAppState()..homeLoading = true;
    await tester.pumpWidget(
      MaterialApp(
        home: HomeScreen(appState: state, onOpenDiscover: (_) {}),
      ),
    );
    expect(find.byType(CircularProgressIndicator), findsOneWidget);

    state
      ..homeLoading = false
      ..homeError = 'Network timeout';
    await tester.pumpWidget(
      MaterialApp(
        home: HomeScreen(appState: state, onOpenDiscover: (_) {}),
      ),
    );
    expect(find.text('Could not load home feed'), findsOneWidget);
    expect(find.text('Try Again'), findsOneWidget);

    state.homeError = null;
    await tester.pumpWidget(
      MaterialApp(
        home: HomeScreen(appState: state, onOpenDiscover: (_) {}),
      ),
    );
    expect(find.text('No approved restaurants yet'), findsOneWidget);

    state
      ..categories = <CategoryModel>[
        const CategoryModel(id: 'c1', name: 'Biryani', slug: 'biryani'),
      ]
      ..banners = <Map<String, dynamic>>[
        <String, dynamic>{'title': 'Eid Feast', 'subtitle': 'Zero delivery fee today'},
        <String, dynamic>{'title': 'Weekend Grill', 'subtitle': 'Flat 20% off kebabs'},
      ]
      ..offers = <Map<String, dynamic>>[
        <String, dynamic>{'code': 'ZABEAT20', 'title': '20% off first order'},
      ]
      ..featured = <RestaurantModel>[
        const RestaurantModel(
          id: 'r1',
          name: 'Nizam Kitchen',
          slug: 'nizam-kitchen',
          description: 'Authentic Mughlai',
          cuisineTypes: <String>['Biryani', 'Kebabs'],
          city: 'Delhi',
          addressLine1: '12 Market Rd',
          priceTier: 2,
          avgPrepTimeMin: 25,
          baseDeliveryFee: 25,
          estimatedDeliveryMin: 35,
          isAcceptingOrders: true,
          isFeatured: true,
          halal: HalalVerificationInfo(status: 'verified'),
          ratingAvg: 4.7,
          ratingCount: 120,
        ),
        const RestaurantModel(
          id: 'r2',
          name: 'Spice Route',
          slug: 'spice-route',
          description: 'North Indian',
          cuisineTypes: <String>['Indian'],
          city: 'Delhi',
          addressLine1: '44 Ring Rd',
          priceTier: 2,
          avgPrepTimeMin: 20,
          baseDeliveryFee: 20,
          estimatedDeliveryMin: 30,
          isAcceptingOrders: true,
          isFeatured: true,
          halal: HalalVerificationInfo(status: 'unverified'),
          ratingAvg: 4.4,
          ratingCount: 40,
        ),
      ]
      ..popularDishes = <FoodItemModel>[
        const FoodItemModel(
          id: 'f1',
          name: 'Chicken Dum Biryani',
          description: 'Slow-cooked saffron rice',
          price: 299,
          isVeg: false,
          halalStatus: 'verified',
          isAvailable: true,
          restaurantId: 'r1',
          restaurantName: 'Nizam Kitchen',
        ),
      ];

    await tester.pumpWidget(
      MaterialApp(
        home: HomeScreen(appState: state, onOpenDiscover: (_) {}),
      ),
    );
    expect(find.text('Zabeat'), findsOneWidget);
    expect(find.text('Eid Feast'), findsOneWidget);
    expect(find.text('Food Categories'), findsOneWidget);
    expect(find.text('Biryani'), findsOneWidget);
    final Finder verticalList = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(find.text('Featured Restaurants'), 200, scrollable: verticalList);
    expect(find.text('Featured Restaurants'), findsOneWidget);
    expect(find.text('Nizam Kitchen'), findsWidgets);
    expect(find.text('Halal Verified'), findsOneWidget);
    expect(find.text('Halal Unverified'), findsNothing);
    await tester.scrollUntilVisible(find.text('Popular Food'), 300, scrollable: verticalList);
    expect(find.text('Popular Food'), findsOneWidget);
    expect(find.text('Chicken Dum Biryani'), findsOneWidget);
    expect(find.text('+ Add'), findsOneWidget);

    // Verify search & clear search functionality
    await tester.scrollUntilVisible(find.byType(TextField), -300, scrollable: verticalList);
    await tester.ensureVisible(find.byType(TextField));
    await tester.enterText(find.byType(TextField), 'Biryani');
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.text('Results for "Biryani"'), findsOneWidget);
    expect(find.text('Matching Cuisines'), findsOneWidget);
    await tester.ensureVisible(find.byTooltip('Clear search'));
    await tester.tap(find.byTooltip('Clear search'));
    await tester.pumpAndSettle();
    expect(find.text('Results for "Biryani"'), findsNothing);
  });

  test('AddressModel parses latitude and longitude coordinates', () {
    final AddressModel addr = AddressModel.fromJson(<String, dynamic>{
      'id': 'a1',
      'label': 'Home',
      'recipient_name': 'Aahan',
      'line1': '12 MG Road',
      'city': 'Delhi',
      'state': 'Delhi',
      'postal_code': '110001',
      'latitude': 28.6139,
      'longitude': 77.2090,
      'is_default': 1,
    });
    expect(addr.latitude, 28.6139);
    expect(addr.longitude, 77.2090);
    expect(addr.isDefault, isTrue);
  });

  testWidgets('CartCheckoutScreen renders empty cart, customizations, coupon, address, and order confirmation', (WidgetTester tester) async {
    final MockClient mockHttp = MockClient((http.Request req) async {
      if (req.url.path == '/api/cart/coupon') {
        return http.Response(
          jsonEncode(<String, dynamic>{
            'error': <String, String>{'message': 'Coupon EXPIRED is invalid or expired'},
          }),
          400,
        );
      }
      if (req.url.path == '/api/orders' && req.method == 'POST') {
        return http.Response(
          jsonEncode(<String, dynamic>{
            'order': <String, dynamic>{
              'id': 'ord_1',
              'order_number': 'ZBT-2026-0001',
              'status': 'pending',
              'payment_method': 'cod',
              'payment_status': 'cod_pending',
              'currency': 'INR',
              'total_amount': 366.45,
              'created_at': '2026-12-20T00:00:00Z',
              'restaurant_name': 'Nizam Kitchen',
            },
          }),
          201,
        );
      }
      return http.Response(jsonEncode(<String, dynamic>{}), 200);
    });

    final ZabeatAppState state = ZabeatAppState(
      api: ZabeatApi(ApiClient(httpClient: mockHttp, tokenStorage: TokenStorage(memoryOnly: true))),
    );
    await tester.pumpWidget(MaterialApp(home: CartCheckoutScreen(appState: state)));
    expect(find.text('Your cart is empty'), findsOneWidget);

    state
      ..addresses = <AddressModel>[
        const AddressModel(
          id: 'addr_1',
          label: 'Home',
          recipientName: 'Aahan',
          line1: '12 MG Road',
          city: 'Delhi',
          state: 'Delhi',
          postalCode: '110001',
          isDefault: true,
        ),
      ]
      ..cart = const CartSummary(
        restaurantId: 'r1',
        restaurantName: 'Nizam Kitchen',
        items: <CartItemModel>[
          CartItemModel(
            id: 'ci1',
            foodItemId: 'f1',
            name: 'Chicken Dum Biryani',
            unitPrice: 299,
            customizationTotal: 80,
            lineTotal: 379,
            quantity: 1,
            isVeg: false,
            halalStatus: 'verified',
            isAvailable: true,
            customizations: <FoodCustomization>[
              FoodCustomization(
                id: 'cu1',
                groupName: 'Portion',
                optionName: 'Full',
                priceDelta: 80,
                isRequired: true,
                isMultiSelect: false,
              ),
            ],
          ),
        ],
        couponCode: 'ZABEAT20',
        subtotal: 379,
        discountAmount: 50,
        taxAmount: 12.45,
        deliveryFee: 25,
        totalAmount: 366.45,
        estimatedDeliveryMin: 35,
      );

    await tester.pumpWidget(MaterialApp(home: CartCheckoutScreen(appState: state)));
    expect(find.text('Nizam Kitchen'), findsOneWidget);
    expect(find.text('Chicken Dum Biryani'), findsOneWidget);
    expect(find.text('Portion: Full'), findsOneWidget);
    expect(find.text('Deliver to Home'), findsOneWidget);
    expect(find.text('Applied: ZABEAT20'), findsOneWidget);

    final Finder verticalList = find.byType(Scrollable).first;
    await tester.scrollUntilVisible(
      find.text('Customizations & Add-ons'),
      200,
      scrollable: verticalList,
    );
    expect(find.text('Customizations & Add-ons'), findsOneWidget);
    expect(find.text('COD'), findsOneWidget);
    expect(find.text('UPI'), findsOneWidget);
    await tester.tap(find.text('UPI'));
    await tester.pump();
    final ChoiceChip upiChip = tester.widget<ChoiceChip>(find.widgetWithText(ChoiceChip, 'UPI'));
    expect(upiChip.selected, isTrue);
    await tester.tap(find.text('COD'));
    await tester.pump();
    expect(find.text('Place Order · ₹366.45'), findsOneWidget);

    await tester.tap(find.text('Place Order · ₹366.45'));
    await tester.pump(const Duration(milliseconds: 300));
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Order Placed!'), findsOneWidget);
    expect(find.text('Order ID: ZBT-2026-0001'), findsOneWidget);
    expect(find.text('Track Order'), findsOneWidget);
  });

  testWidgets('OrdersScreen renders empty state and populated order history', (WidgetTester tester) async {
    final ZabeatAppState state = ZabeatAppState();
    await tester.pumpWidget(MaterialApp(home: OrdersScreen(appState: state)));
    expect(find.text('No orders yet'), findsOneWidget);

    state.orders = <OrderModel>[
      const OrderModel(
        id: 'o1',
        orderNumber: 'ZBT-1001',
        status: 'out_for_delivery',
        paymentMethod: 'cod',
        paymentStatus: 'cod_pending',
        currency: 'INR',
        totalAmount: 349,
        createdAt: '2026-12-19T18:00:00Z',
        restaurantName: 'Nizam Kitchen',
      ),
      const OrderModel(
        id: 'o2',
        orderNumber: 'ZBT-1002',
        status: 'delivered',
        paymentMethod: 'cod',
        paymentStatus: 'paid',
        currency: 'INR',
        totalAmount: 180,
        createdAt: '2026-12-18T18:00:00Z',
        restaurantName: 'Spice Tandoor',
      ),
      const OrderModel(
        id: 'o3',
        orderNumber: 'ZBT-1003',
        status: 'cancelled',
        paymentMethod: 'cod',
        paymentStatus: 'pending',
        currency: 'INR',
        totalAmount: 100,
        createdAt: '2026-12-17T18:00:00Z',
        restaurantName: 'Nizam Kitchen',
      ),
    ];

    await tester.pumpWidget(MaterialApp(home: OrdersScreen(appState: state)));
    expect(find.text('Nizam Kitchen · ZBT-1001'), findsOneWidget);
    expect(find.text('₹349.00'), findsOneWidget);

    await tester.tap(find.text('Completed'));
    await tester.pump();
    expect(find.text('Spice Tandoor · ZBT-1002'), findsOneWidget);
    expect(find.text('Nizam Kitchen · ZBT-1001'), findsNothing);

    await tester.tap(find.text('Cancelled'));
    await tester.pump();
    expect(find.text('Nizam Kitchen · ZBT-1003'), findsOneWidget);
  });

  testWidgets('OrderTrackingScreen displays details, timeline, and cancellation reason dialog', (WidgetTester tester) async {
    final MockClient mockHttp = MockClient((http.Request req) async {
      if (req.url.path == '/api/orders/o1' && req.method == 'GET') {
        return http.Response(
          jsonEncode(<String, dynamic>{
            'order': <String, dynamic>{
              'id': 'o1',
              'order_number': 'ZBT-2026-0042',
              'status': 'confirmed',
              'payment_method': 'cod',
              'payment_status': 'cod_pending',
              'currency': 'INR',
              'subtotal_amount': 180,
              'tax_amount': 9,
              'delivery_fee': 25,
              'discount_amount': 0,
              'total_amount': 214,
              'created_at': '2026-12-20T00:00:00Z',
              'restaurant': <String, dynamic>{'name': 'Nizam Halal Kitchen', 'address_line1': '12 Station Rd', 'city': 'Bhagalpur', 'phone': '+919900000011'},
              'addressSnapshot': <String, dynamic>{'recipientName': 'Aahan', 'line1': '12 MG Rd', 'city': 'Bhagalpur', 'postalCode': '812001'},
              'items': <Map<String, dynamic>>[
                <String, dynamic>{'item_name': 'Chicken Dum Biryani', 'quantity': 1, 'line_total': 180},
              ],
              'statusHistory': <Map<String, dynamic>>[
                <String, dynamic>{'to_status': 'confirmed', 'created_at': '2026-12-20T00:01:00Z', 'note': 'Accepted by kitchen'},
              ],
              'refunds': <dynamic>[],
            },
          }),
          200,
        );
      }
      if (req.url.path == '/api/orders/o1/cancel' && req.method == 'POST') {
        return http.Response(
          jsonEncode(<String, dynamic>{
            'order': <String, dynamic>{
              'id': 'o1',
              'order_number': 'ZBT-2026-0042',
              'status': 'cancelled',
              'payment_method': 'cod',
              'payment_status': 'pending',
              'currency': 'INR',
              'total_amount': 214,
              'created_at': '2026-12-20T00:00:00Z',
              'restaurant_name': 'Nizam Halal Kitchen',
            },
          }),
          200,
        );
      }
      return http.Response(jsonEncode(<String, dynamic>{}), 200);
    });

    final ZabeatAppState state = ZabeatAppState(
      api: ZabeatApi(ApiClient(httpClient: mockHttp, tokenStorage: TokenStorage(memoryOnly: true))),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: OrderTrackingScreen(appState: state, orderId: 'o1', enableLiveStream: false),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('ZBT-2026-0042'), findsOneWidget);
    expect(find.text('Nizam Halal Kitchen'), findsOneWidget);
    expect(find.text('1× Chicken Dum Biryani'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Cancel Order'), 200, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Cancel Order'));
    await tester.pumpAndSettle();
    expect(find.text('Select a reason for cancellation:'), findsOneWidget);
    await tester.tap(find.text('Confirm Cancel'));
    await tester.pumpAndSettle();
    expect(find.text('Cancel Order'), findsNothing);
    await tester.scrollUntilVisible(find.text('Cancelled'), -300, scrollable: find.byType(Scrollable).first);
    expect(find.text('Cancelled'), findsOneWidget);
  });

  testWidgets('AuthScreen Register validates Confirm Password and Terms acceptance', (WidgetTester tester) async {
    final ZabeatAppState state = ZabeatAppState(
      api: ZabeatApi(ApiClient(tokenStorage: TokenStorage(memoryOnly: true))),
    );
    await tester.pumpWidget(ZabeatApp(appState: state));

    await tester.tap(find.text('Register'));
    await tester.pumpAndSettle();

    expect(find.text('Confirm Password'), findsOneWidget);
    expect(find.text('I accept the Zabeat Terms & Conditions and Privacy Policy'), findsOneWidget);

    await tester.tap(find.text('Sign In').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Forgot password?'));
    await tester.pumpAndSettle();
    expect(find.text('Reset your password'), findsOneWidget);
    expect(find.text('Send Reset OTP'), findsOneWidget);
  });

  testWidgets('ProfileScreen renders user info, Change Password, and Edit Profile', (WidgetTester tester) async {
    final ZabeatAppState state = ZabeatAppState(
      api: ZabeatApi(ApiClient(tokenStorage: TokenStorage(memoryOnly: true))),
    )..user = const ZabeatUser(
        id: 'u1',
        fullName: 'Aahan Khan',
        role: 'customer',
        email: 'aahan@example.com',
        phone: '+919876543210',
        phoneVerified: true,
        createdAt: '2026-12-01T10:00:00Z',
      );

    await tester.pumpWidget(MaterialApp(home: ProfileScreen(appState: state)));
    expect(find.text('Aahan Khan'), findsOneWidget);
    expect(find.text('Verified'), findsOneWidget);
    expect(find.text('Change Password'), findsOneWidget);

    await tester.tap(find.text('Change Password'));
    await tester.pumpAndSettle();
    expect(find.text('Phone OTP'), findsOneWidget);
    expect(find.text('Email OTP'), findsOneWidget);
    expect(find.text('Send Verification OTP'), findsOneWidget);
    expect(find.text('6-Digit OTP'), findsOneWidget);
    expect(find.text('Current Password'), findsOneWidget);
    expect(find.text('New Password'), findsOneWidget);
    expect(find.text('Confirm New Password'), findsOneWidget);
  });

  test('TokenStorage persists and clears session tokens', () async {
    final TokenStorage storage = TokenStorage();
    const AuthTokens tokens = AuthTokens(accessToken: 'acc_123', refreshToken: 'ref_456');
    await storage.write(tokens);

    final TokenStorage freshReader = TokenStorage();
    final AuthTokens? loaded = await freshReader.read();
    expect(loaded?.accessToken, 'acc_123');
    expect(loaded?.refreshToken, 'ref_456');

    await storage.write(null);
    final TokenStorage afterClear = TokenStorage();
    expect(await afterClear.read(), isNull);
  });

  testWidgets('DiscoverScreen renders listing, suggestions, filters, and handles API error retry', (WidgetTester tester) async {
    int calls = 0;
    final MockClient mockHttp = MockClient((http.Request req) async {
      calls += 1;
      if (calls == 1) {
        return http.Response(
          jsonEncode(<String, dynamic>{'error': <String, String>{'message': 'Temporary error'}}),
          500,
        );
      }
      return http.Response(
        jsonEncode(<String, dynamic>{
          'restaurants': <Map<String, dynamic>>[
            <String, dynamic>{
              'id': 'r1',
              'name': 'Royal Biryani House',
              'slug': 'royal-biryani-house',
              'cuisineTypes': <String>['Biryani'],
              'city': 'Delhi',
              'addressLine1': '10 Connaught Place',
              'priceTier': 2,
              'estimatedDeliveryMin': 30,
              'estimatedDeliveryFee': 20,
              'isAcceptingOrders': true,
              'isFeatured': true,
              'halalVerification': <String, String>{'status': 'verified'},
              'ratingAvg': 4.8,
              'ratingCount': 95,
            },
          ],
          'pagination': <String, int>{'page': 1, 'limit': 12, 'total': 1},
        }),
        200,
      );
    });

    final ZabeatAppState state = ZabeatAppState(
      api: ZabeatApi(ApiClient(httpClient: mockHttp, tokenStorage: TokenStorage(memoryOnly: true))),
    )..categories = <CategoryModel>[const CategoryModel(id: 'c1', name: 'Biryani', slug: 'biryani')];

    await tester.pumpWidget(MaterialApp(home: DiscoverScreen(appState: state)));
    await tester.pumpAndSettle();
    expect(find.text('Could not load restaurants'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);

    await tester.tap(find.text('Retry'));
    await tester.pumpAndSettle();
    expect(find.text('Royal Biryani House'), findsOneWidget);
    expect(find.text('Halal Verified'), findsNWidgets(2));
  });

  testWidgets('RestaurantDetailScreen loads menu, availability, and customization sheet', (WidgetTester tester) async {
    final MockClient mockHttp = MockClient((http.Request req) async {
      return http.Response(
        jsonEncode(<String, dynamic>{
          'restaurant': <String, dynamic>{
            'id': 'r1',
            'name': 'Royal Biryani House',
            'slug': 'royal-biryani-house',
            'description': 'Authentic dum biryani',
            'cuisineTypes': <String>['Biryani'],
            'city': 'Delhi',
            'addressLine1': '10 Connaught Place',
            'priceTier': 2,
            'estimatedDeliveryMin': 30,
            'estimatedDeliveryFee': 20,
            'isAcceptingOrders': true,
            'halalVerification': <String, String>{'status': 'verified', 'authority': 'Jamiat', 'certificateNumber': 'J-101'},
            'ratingAvg': 4.8,
            'ratingCount': 95,
          },
          'menu': <Map<String, dynamic>>[
            <String, dynamic>{
              'id': 'cat1',
              'name': 'Biryani',
              'items': <Map<String, dynamic>>[
                <String, dynamic>{
                  'id': 'f1',
                  'name': 'Chicken Dum Biryani',
                  'description': 'Slow cooked',
                  'price': 250,
                  'isVeg': false,
                  'halalStatus': 'verified',
                  'isAvailable': true,
                  'customizations': <Map<String, dynamic>>[
                    <String, dynamic>{
                      'id': 'cu1',
                      'groupName': 'Portion',
                      'optionName': 'Full',
                      'priceDelta': 80,
                      'isRequired': true,
                      'isMultiSelect': false,
                    },
                  ],
                },
                <String, dynamic>{
                  'id': 'f2',
                  'name': 'Mutton Haleem',
                  'description': 'Weekend special',
                  'price': 320,
                  'isVeg': false,
                  'halalStatus': 'unverified',
                  'isAvailable': false,
                },
              ],
            },
          ],
          'reviews': <dynamic>[],
        }),
        200,
      );
    });

    final ZabeatAppState state = ZabeatAppState(
      api: ZabeatApi(ApiClient(httpClient: mockHttp, tokenStorage: TokenStorage(memoryOnly: true))),
    );

    await tester.pumpWidget(MaterialApp(home: RestaurantDetailScreen(appState: state, restaurantId: 'r1')));
    await tester.pumpAndSettle();

    expect(find.text('Royal Biryani House'), findsNWidgets(2));
    expect(find.text('Open Now'), findsOneWidget);
    expect(find.text('Certified by Jamiat (Cert #J-101)'), findsOneWidget);
    expect(find.text('Chicken Dum Biryani'), findsOneWidget);
    expect(find.text('Sold Out'), findsOneWidget);

    await tester.tap(find.text('Add').first);
    await tester.pumpAndSettle();
    expect(find.text('Portion'), findsOneWidget);
    expect(find.text('Full'), findsOneWidget);
    await tester.tap(find.text('Full'));
    await tester.pumpAndSettle();
    expect(find.text('Add 1 to Cart · ₹330.00'), findsOneWidget);
  });

  testWidgets('PaymentScreen handles pending, cancel, retry, and verified success states', (WidgetTester tester) async {
    final MockClient mockHttp = MockClient((http.Request req) async {
      if (req.url.path == '/api/payments/cancel') {
        return http.Response(jsonEncode(<String, dynamic>{'cancelled': true, 'status': 'failed'}), 200);
      }
      if (req.url.path == '/api/payments/retry') {
        return http.Response(
          jsonEncode(<String, dynamic>{
            'payment': <String, dynamic>{
              'id': 'pay_2',
              'provider': 'razorpay',
              'providerOrderId': 'order_rp_2',
              'status': 'pending',
            },
          }),
          201,
        );
      }
      if (req.url.path == '/api/payments/verify') {
        return http.Response(
          jsonEncode(<String, dynamic>{
            'verified': true,
            'status': 'succeeded',
            'payment': <String, dynamic>{'provider_payment_id': 'pay_rp_123'},
          }),
          200,
        );
      }
      return http.Response(jsonEncode(<String, dynamic>{}), 200);
    });

    final ZabeatAppState state = ZabeatAppState(
      api: ZabeatApi(ApiClient(httpClient: mockHttp, tokenStorage: TokenStorage(memoryOnly: true))),
    );
    const OrderModel order = OrderModel(
      id: 'ord_1',
      orderNumber: 'ZBT-2026-0009',
      status: 'pending',
      paymentMethod: 'upi',
      paymentStatus: 'pending',
      currency: 'INR',
      totalAmount: 180,
      createdAt: '2026-12-20T00:00:00Z',
      restaurantName: 'Nizam Halal Kitchen',
    );

    await tester.pumpWidget(
      MaterialApp(
        home: PaymentScreen(
          appState: state,
          order: order,
          paymentIntent: const <String, dynamic>{'provider': 'razorpay', 'providerOrderId': 'order_rp_1'},
        ),
      ),
    );

    expect(find.text('Payment Pending Verification'), findsOneWidget);
    expect(find.text('ZBT-2026-0009'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Cancel Payment'), 200);
    await tester.tap(find.text('Cancel Payment'));
    await tester.pumpAndSettle();
    expect(find.text('Payment Failed or Cancelled'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Retry Payment'), 200);
    await tester.tap(find.text('Retry Payment'));
    await tester.pumpAndSettle();
    expect(find.text('Payment Pending Verification'), findsOneWidget);

    await tester.scrollUntilVisible(find.text('Verify Payment Status'), 200);
    await tester.tap(find.text('Verify Payment Status'));
    await tester.pumpAndSettle();
    expect(find.text('Payment Successful'), findsOneWidget);
    expect(find.text('pay_rp_123'), findsOneWidget);
    expect(find.text('Track Your Order'), findsOneWidget);
  });

  test('BUG-004: ApiClient shares a single refresh call across concurrent 401 responses', () async {
    int refreshCalls = 0;
    int expiredCalls = 0;
    final MockClient mockHttp = MockClient((http.Request req) async {
      if (req.url.path == '/api/auth/refresh') {
        refreshCalls++;
        final Map<String, dynamic> body = jsonDecode(req.body) as Map<String, dynamic>;
        // Simulate server rotation: only the original refresh token succeeds
        if (body['refreshToken'] != 'rt_old') {
          return http.Response(jsonEncode(<String, dynamic>{'error': <String, dynamic>{'code': 'REFRESH_INVALID', 'message': 'Rotated'}}), 401);
        }
        await Future<void>.delayed(const Duration(milliseconds: 40));
        return http.Response(
          jsonEncode(<String, dynamic>{
            'tokens': <String, dynamic>{'accessToken': 'at_new', 'refreshToken': 'rt_new'},
          }),
          200,
        );
      }
      final String? auth = req.headers['Authorization'];
      if (auth == 'Bearer at_new') {
        return http.Response(jsonEncode(<String, dynamic>{'ok': true, 'path': req.url.path}), 200);
      }
      return http.Response(
        jsonEncode(<String, dynamic>{'error': <String, dynamic>{'code': 'TOKEN_INVALID', 'message': 'Expired'}}),
        401,
      );
    });

    final ApiClient client = ApiClient(
      httpClient: mockHttp,
      tokenStorage: TokenStorage(memoryOnly: true),
      onAuthExpired: () => expiredCalls++,
    );
    client.setTokens(const AuthTokens(accessToken: 'at_old', refreshToken: 'rt_old'));

    final List<Map<String, dynamic>> results = await Future.wait<Map<String, dynamic>>(<Future<Map<String, dynamic>>>[
      client.request('GET', '/api/orders'),
      client.request('GET', '/api/addresses'),
    ]);

    expect(refreshCalls, 1);
    expect(expiredCalls, 0);
    expect(results[0]['ok'], true);
    expect(results[1]['ok'], true);
    expect(client.tokens?.accessToken, 'at_new');
    expect(client.tokens?.refreshToken, 'rt_new');
  });
}
