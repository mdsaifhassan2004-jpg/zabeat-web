import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:zabeat_customer/main.dart';
import 'package:zabeat_customer/src/core/formatters.dart';
import 'package:zabeat_customer/src/models/models.dart';
import 'package:zabeat_customer/src/state/app_state.dart';
import 'package:zabeat_customer/src/widgets/common_widgets.dart';

void main() {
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

  testWidgets('Unauthenticated app opens Sign In screen', (WidgetTester tester) async {
    final ZabeatAppState state = ZabeatAppState();
    await tester.pumpWidget(ZabeatApp(appState: state));
    expect(find.text('ZABEAT'), findsOneWidget);
    expect(find.text('Sign In'), findsWidgets);
    expect(find.text('Register'), findsOneWidget);
  });
}
