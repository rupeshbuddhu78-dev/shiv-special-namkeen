import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shiv_special_namkeen/main.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('Startup opens the existing phone login when no session is saved',
      (tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const ShivApp());
    await tester.pumpAndSettle();
    expect(find.text('Welcome back'), findsOneWidget);
    expect(find.text('Sign in'), findsOneWidget);
    expect(find.text('Phone number'), findsOneWidget);
    expect(find.text('Continue'), findsOneWidget);
  });
}
