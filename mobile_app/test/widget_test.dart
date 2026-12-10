import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shiv_special_namkeen/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('Full-screen welcome splash opens the existing phone login',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const ShivApp());
    expect(find.byKey(const ValueKey('welcome-splash-art')), findsOneWidget);
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();
    expect(find.text('Welcome back'), findsOneWidget);
    expect(find.text('Phone number'), findsOneWidget);
    expect(find.text('Continue'), findsOneWidget);
  });
}
