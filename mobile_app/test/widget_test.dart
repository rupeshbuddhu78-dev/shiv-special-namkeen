import 'package:flutter_test/flutter_test.dart';
import 'package:shiv_special_namkeen/main.dart';

void main() {
  testWidgets('Shiv Special Namkeen app starts', (tester) async {
    await tester.pumpWidget(const ShivApp());
    expect(find.text('Shiv Special Namkeen'), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
  });
}
