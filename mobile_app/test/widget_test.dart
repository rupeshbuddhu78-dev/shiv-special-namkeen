import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shiv_special_namkeen/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

// The store loads over the network, so pump a fixed time instead of settling.
Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 12; i++) {
    await tester.pump(const Duration(milliseconds: 200));
  }
}

void main() {
  testWidgets('Startup opens the store without asking for a login', (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const ShivApp());
    await settle(tester);
    expect(find.byType(GuestShell), findsOneWidget);
    expect(find.text('Phone number'), findsNothing);
    await tester.tap(find.text('Login').first);
    await settle(tester);
    expect(find.text('Phone number'), findsOneWidget);
    expect(find.text('Continue shopping without login'), findsOneWidget);
  });

  test('120 with 20 off shows 16% off; no discount shows none', () {
    final pack = {'name': '1 bag', 'pricePaise': 10000, 'mrpPaise': 12000};
    final product = {'packaging': [pack, {'name': '1 packet', 'pricePaise': 5000}]};
    expect(packMrpPaise(product, pack), 12000);
    expect(percentOff(12000, 10000), 16);
    expect(packMrpPaise(product, (product['packaging'] as List)[1] as Map), 0);
  });

  test('cart keeps only what the signed-in account can buy, at its own price', () {
    SharedPreferences.setMockInitialValues({});
    CartStore.lines.value = const [
      CartLine(productId: 'a', name: 'A', packaging: '1 bag', piecesPerPack: 1, quantity: 2, unitPricePaise: 1, imageUrl: ''),
      CartLine(productId: 'b', name: 'B', packaging: '1 bag', piecesPerPack: 1, quantity: 1, unitPricePaise: 1, imageUrl: ''),
    ];
    final removed = CartStore.sync([
      {'_id': 'a', 'name': 'A', 'packaging': [{'name': '1 bag', 'units': 1, 'pricePaise': 10000, 'mrpPaise': 12000}]},
    ]);
    expect(removed, 1);
    expect(CartStore.totalPaise, 20000);
    expect(CartStore.fullPaise, 24000);
  });
}
