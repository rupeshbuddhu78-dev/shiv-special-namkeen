import 'package:flutter_test/flutter_test.dart';
import 'package:shiv_special_namkeen/main.dart';

void main() {
  testWidgets('Shiv Special Namkeen app starts at phone login', (tester) async {
    await tester.pumpWidget(const ShivApp());
    expect(find.text('Welcome back'), findsOneWidget);
    expect(find.text('Phone number'), findsOneWidget);
    expect(find.text('Continue'), findsOneWidget);
  });
}
