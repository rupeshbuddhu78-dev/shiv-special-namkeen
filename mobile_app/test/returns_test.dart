import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shiv_special_namkeen/main.dart';

void main() {
  testWidgets('a return replaces delivered with a single current badge', (
    tester,
  ) async {
    for (final stage in {
      'none': 'DELIVERED',
      'requested': 'RETURN REQUESTED',
      'accepted': 'PICKUP ASSIGNED',
      'picked_up': 'RETURN PICKED UP',
      'received': 'RETURN RECEIVED',
      'rejected': 'RETURN REJECTED',
      'refund_pending': 'REFUND PENDING',
      'refunded': 'REFUNDED',
      'paid': 'CASH REFUNDED',
    }.entries) {
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: Center(
              child: SizedBox(
                width: 90,
                child: CurrentOrderBadge('delivered', {
                  'status': stage.key,
                  'pickupAgent': 'agent',
                }),
              ),
            ),
          ),
        ),
      );
      expect(find.text(stage.value), findsOneWidget);
      expect(find.byType(Text), findsOneWidget);
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('return tile opens directly on the Returns tab', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: ReturnOrdersTile(
              count: 1,
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const Scaffold(
                    body: OrdersPage(deliveryMode: true, initialReturns: true),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
    expect(find.text('1'), findsOneWidget);
    await tester.tap(find.text('Return Orders'));
    await tester.pumpAndSettle();
    final chips = tester
        .widgetList<ChoiceChip>(find.byType(ChoiceChip))
        .toList();
    expect(chips.last.selected, isTrue);
    expect(chips.first.selected, isFalse);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'unverified COD requires separate collection confirmation then paid confirmation',
    (tester) async {
      final requests = <String>[];
      final client = MockClient((request) async {
        requests.add(request.url.pathSegments.last);
        if (requests.length == 1) {
          return http.Response(
            '{"code":"COD_COLLECTION_UNVERIFIED","totalPaise":10000}',
            409,
          );
        }
        if (requests.length == 2) {
          expect(jsonDecode(request.body)['collectedPaise'], 10000);
          return http.Response('{"ok":true}', 200);
        }
        return http.Response('{"returnRequest":{"status":"paid"}}', 200);
      });
      bool? done;
      await tester.pumpWidget(
        MaterialApp(
          home: Builder(
            builder: (context) => Scaffold(
              body: TextButton(
                onPressed: () => http.runWithClient(() async {
                  done = await markCashPaid(
                    context,
                    'id',
                    'SHIV-1',
                    'Customer',
                    '₹100',
                  );
                }, () => client),
                child: const Text('Pay'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Pay'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Confirm Cash Refund'));
      await tester.pumpAndSettle();
      expect(requests, ['cash-confirm']);
      await tester.tap(find.text('Cash was collected'));
      await tester.pumpAndSettle();
      expect(requests, ['cash-confirm', 'cod-collection']);
      await tester.tap(find.text('Confirm Cash Refund'));
      await tester.pumpAndSettle();
      expect(done, true);
      expect(requests, ['cash-confirm', 'cod-collection', 'cash-confirm']);
    },
  );
}
