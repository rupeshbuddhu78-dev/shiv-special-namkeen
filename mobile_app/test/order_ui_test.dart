import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shiv_special_namkeen/main.dart';

void main() {
  testWidgets('long scratch code stays above the note on small screens', (tester) async {
    tester.view.physicalSize = const Size(320, 560);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    const code = 'SCRATCH-SHIV-2026-30168553-C293AB72';
    await tester.pumpWidget(MaterialApp(home: MediaQuery(
        data: const MediaQueryData(size: Size(320,560),textScaler: TextScaler.linear(1.4)),
        child: const Scaffold(body: ScratchRewardDialog(code: code,rewardPaise: 400)))));
    await tester.tap(find.text('Rub here to reveal'));
    await tester.pumpAndSettle();
    expect(tester.getBottomLeft(find.text(code)).dy,
        lessThan(tester.getTopLeft(find.textContaining('Reward saved')).dy));
    await tester.ensureVisible(find.text('Done'));
    expect(tester.takeException(), isNull);
  });
  testWidgets('buyers show their actual account type', (tester) async {
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: Column(children: [
      BuyerRoleLabel({'role':'customer'}), BuyerRoleLabel({'role':'retailer'}), BuyerRoleLabel(null)
    ]))));
    expect(find.text('Seller'), findsOneWidget);
    expect(find.text('Customer'), findsOneWidget);
  });
  for (final status in ['assigned','dispatched','delivered']) {
    testWidgets('admin controls and tracking for $status', (tester) async {
      await tester.pumpWidget(MaterialApp(home: OrderDetailPage(adminMode: true, order: {
        '_id':'abc','orderNo':'SHIV-123','status':status,'paymentMethod':'cod','totalPaise':10000,
        'retailer':{'name':'User','role':'retailer'},'deliveryAgent':{'name':'Rider','_id':'r1'},
        'items':[],'createdAt':'2026-12-23T10:00:00Z',
        if(status=='delivered') 'returnRequest':{'status':'accepted','refundMethod':'cash','pickupAgent':'r2',
          'events':[{'status':'pickup_assigned','at':'2026-12-23T11:00:00Z','note':'Assigned to Rider B'}]}
      })));
      await tester.pumpAndSettle();
      final list = find.byType(ListView).first;
      await tester.drag(list, const Offset(0,-2200));
      await tester.pumpAndSettle();
      expect(find.text('Dispatch & assign delivery partner'),findsNothing);
      if(status=='delivered') {
        expect(find.text('Return tracking'), findsOneWidget);
        expect(find.text('Assigned to Rider B'), findsOneWidget);
        expect(find.text('Edit pickup partner'), findsOneWidget);
        expect(find.text('Edit dispatch'), findsNothing);
      } else {
        expect(find.text('Edit dispatch'),findsOneWidget);
      }
      expect(tester.takeException(),isNull);
    });
  }
}
