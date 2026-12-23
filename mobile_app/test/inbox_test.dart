import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shiv_special_namkeen/main.dart';

void main() {
  test('account inbox fetches unread metadata and older notifications',
      () async {
    final client = MockClient((r) async {
      expect(r.url.path, '/api/notifications');
      expect(r.headers['Authorization'], 'Bearer demo');
      final older = r.url.queryParameters['cursor'] == 'page2';
      return http.Response(
          jsonEncode({
            'items': [
              {'title': older ? 'Order dispatched' : 'Cash payment received'}
            ],
            'nextCursor': older ? null : 'page2',
            'hasMore': !older,
            'unreadCount': 2
          }),
          200);
    });
    Api.token = 'demo';
    addTearDown(() => Api.token = null);
    await http.runWithClient(() async {
      final latest = await Api.notifications();
      expect(latest.metadata['unreadCount'], 2);
      expect(latest.items.single['title'], 'Cash payment received');
      final prior = await Api.notifications(latest.nextCursor);
      expect(prior.items.single['title'], 'Order dispatched');
      expect(prior.hasMore, false);
    }, () => client);
  });

  testWidgets('inbox shows saved messages and updates unread count',
      (tester) async {
    final client = MockClient((_) async => http.Response(
        jsonEncode({
          'items': [
            {'title': 'Return picked up', 'body': 'Order TEST', '_id': 'abc'}
          ],
          'unreadCount': 1,
        }),
        200));
    await http.runWithClient(() async {
      await tester.pumpWidget(const MaterialApp(home: NotificationsPage()));
      await tester.pumpAndSettle();
      expect(find.text('Return picked up'), findsOneWidget);
      expect(unreadUpdates.value, 1);
      await tester.pumpWidget(const SizedBox());
    }, () => client);
  });
}
