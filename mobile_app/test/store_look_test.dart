import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shiv_special_namkeen/main.dart';

Map<String, dynamic> product({int price = 15000, int min = 10000}) => {
      '_id': 'a',
      'name': 'Special Milk Cake Mithai with Dry Fruits',
      'category': 'Sweets',
      'description': 'Soft and fresh milk cake made every morning. ' * 6,
      'deals': {
        'customer': {'minPaise': min, 'offPaise': 1000}
      },
      'packaging': [
        {'name': '500 g', 'units': 1, 'pricePaise': price},
        {'name': '1 kg', 'units': 1, 'pricePaise': price * 2},
      ],
    };

Map<String, dynamic> order(String status) => {
      '_id': 'o1',
      'orderNo': 'SHIV-1',
      'status': status,
      'paymentMethod': 'cod',
      'totalPaise': 28000,
      'productDiscountPaise': 1000,
      'discountPaise': 2000,
      'createdAt': '2026-12-28T10:00:00Z',
      'retailer': {'name': 'Sunita', 'phone': '9876500001', 'address': 'Tajpur'},
      'items': [
        {'name': 'Milk Cake', 'packaging': '500 g', 'quantity': 2, 'unitPricePaise': 15000}
      ],
      'statusHistory': [
        {'status': 'confirmed', 'at': '2026-12-28T10:00:00Z'},
        {'status': 'packed', 'at': '2026-12-28T12:00:00Z'},
        if (status == 'delivered') {'status': 'delivered', 'at': '2026-12-29T09:00:00Z'},
      ],
    };

void phone(WidgetTester tester, Size size) {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('150 with a 10 rupee offer costs 140, but not below the minimum spend', () {
    final p = product();
    final now = buyerPrice(p, (p['packaging'] as List).first as Map);
    expect([now.price, now.mrp, now.offer], [14000, 15000, true]);
    final q = product(min: 50000);
    final later = buyerPrice(q, (q['packaging'] as List).first as Map);
    expect([later.price, later.mrp, later.offer], [15000, 0, false]);
  });

  for (final scale in [1.0, 1.3, 1.6]) {
    testWidgets('product card fits at text size $scale', (tester) async {
      phone(tester, const Size(320, 700));
      await tester.pumpWidget(MaterialApp(
          home: MediaQuery(
              data: MediaQueryData(
                  size: const Size(320, 700), textScaler: TextScaler.linear(scale)),
              child: Scaffold(
                  body: CustomScrollView(slivers: [
                ProductGridSliver(products: [product(), product(min: 50000)])
              ])))));
      expect(tester.takeException(), isNull);
      expect(find.text('₹140'), findsOneWidget);
      expect(find.text('₹10 off'), findsOneWidget);
      expect(find.textContaining('Soft and fresh'), findsOneWidget);
      expect(find.text('₹10 off on ₹500+'), findsOneWidget);
      // Little empty space between the price and the button.
      final gap = tester.getTopLeft(find.byType(CartAction).first).dy -
          tester.getBottomLeft(find.text('₹140')).dy;
      expect(gap, lessThan(32));
      await tester.tap(find.textContaining('Soft and fresh'));
      await tester.pumpAndSettle();
      expect(find.byType(ProductDetailPage), findsOneWidget);
      await tester.scrollUntilVisible(find.textContaining('Soft and fresh'), 200,
          scrollable: find.byType(Scrollable).first);
      expect(
          tester.widget<Text>(find.textContaining('Soft and fresh')).maxLines, isNull);
      expect(tester.takeException(), isNull);
    });
  }

  for (final size in const [Size(320, 640), Size(412, 900)]) {
    testWidgets('store, login and admin home fit on ${size.width}', (tester) async {
      phone(tester, size);
      void none() {}
      final pages = <Widget>[
        const StorefrontView(),
        const LoginPage(),
        Scaffold(
            body: DashboardHome(
                user: const {'name': 'Rupesh Kumar', 'role': 'admin'},
                admin: true,
                delivery: false,
                onProducts: none,
                onOrders: none,
                onFinance: none,
                onReports: none,
                onCoupons: none,
                onSettings: none,
                onNotifications: none,
                onLogout: none)),
      ];
      for (final page in pages) {
        StoreCatalogue.data.value = StoreSnapshot([product()], const [
          {'name': 'Sweets'}
        ]);
        await tester.pumpWidget(MaterialApp(
            key: UniqueKey(), home: page is Scaffold ? page : Material(child: page)));
        for (var i = 0; i < 6; i++) {
          await tester.pump(const Duration(milliseconds: 100));
        }
        expect(tester.takeException(), isNull);
      }
      expect(find.text('Bills & profit'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });
  }

  test('a failed test alert says what to fix', () {
    expect(testAlertMessage({'sent': 1}), contains('Test sent'));
    expect(testAlertMessage({'sent': 0, 'reason': 'firebase-admin-credentials-not-configured'}),
        contains('FIREBASE_SERVICE_ACCOUNT_JSON'));
    expect(
        testAlertMessage({
          'sent': 0,
          'reason': 'firebase-send-failed',
          'codes': ['messaging/mismatched-credential']
        }),
        contains('mismatched-credential'));
  });

  test('bill follows the order stage', () async {
    final packed = order('packed'), delivered = order('delivered');
    expect(InvoiceService.stageOf(packed), 'Packed');
    expect(InvoiceService.stageOf(delivered), 'Delivered');
    expect(InvoiceService.trackingOf(packed).map((e) => e.key),
        ['Order placed', 'Confirmed', 'Packed']);
    expect(InvoiceService.trackingOf(delivered).last.key, 'Delivered');
    delivered['cashCollection'] = {'confirmed': true};
    expect(InvoiceService.paymentOf(delivered), 'Paid in cash');
    for (final o in [packed, delivered]) {
      expect((await InvoiceService.build(o)).length, greaterThan(1000));
    }
  });
}
