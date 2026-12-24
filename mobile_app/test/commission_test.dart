import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shiv_special_namkeen/main.dart';

void main() {
  test('IST day and Monday week boundaries', () {
    final instant = DateTime.utc(2026, 12, 31, 18, 30);
    expect(commissionPeriod(instant, 'Today').start, DateTime.utc(2027));
    expect(
      commissionPeriod(instant, 'This week').start,
      DateTime.utc(2026, 12, 28),
    );
    expect(commissionPeriod(instant, 'This month').start, DateTime.utc(2027));
  });
  testWidgets('rates calculate separately and invalid rates hide total', (
    tester,
  ) async {
    final d = TextEditingController(), p = TextEditingController();
    addTearDown(d.dispose);
    addTearDown(p.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: CommissionCard(const {'deliveries': 3, 'pickups': 2}, d, p),
        ),
      ),
    );
    await tester.enterText(find.byType(TextField).first, '10.05');
    await tester.enterText(find.byType(TextField).last, '7.5');
    await tester.pump();
    expect(find.text('Total ₹45.15'), findsOneWidget);
    await tester.enterText(find.byType(TextField).last, '-1');
    await tester.pump();
    expect(find.textContaining('Total'), findsNothing);
    expect(commissionPaise('0.001'), isNull);
  });
}
