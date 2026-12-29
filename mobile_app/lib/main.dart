import 'package:flutter/foundation.dart' show listEquals;
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:geolocator/geolocator.dart';
import 'package:geocoding/geocoding.dart';
import 'package:http/http.dart' as http;
import 'package:http_parser/http_parser.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:flutter_cashfree_pg_sdk/api/cfpaymentgateway/cfpaymentgatewayservice.dart';
import 'package:flutter_cashfree_pg_sdk/api/cfsession/cfsession.dart';
import 'package:flutter_cashfree_pg_sdk/api/cferrorresponse/cferrorresponse.dart';
import 'package:flutter_cashfree_pg_sdk/utils/cfenums.dart';
import 'package:flutter_cashfree_pg_sdk/api/cftheme/cftheme.dart';
import 'package:flutter_cashfree_pg_sdk/api/cfpayment/cfwebcheckoutpayment.dart';
import 'package:pdf/pdf.dart' as pdf;
import 'package:pdf/widgets.dart' as pw;
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

part 'buyer_report.dart';
part 'sales.dart';
part 'supplier_and_manage.dart';
part 'storefront.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (Platform.isAndroid) {
    await Firebase.initializeApp();
    FirebaseMessaging.onBackgroundMessage(firebaseMessagingBackgroundHandler);
  }
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  await CartStore.restore();
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    statusBarIconBrightness: Brightness.light,
    systemNavigationBarColor: Color(0xFFF4F6FF),
    systemNavigationBarIconBrightness: Brightness.dark,
  ));
  runApp(const ShivApp());
}

const navy = Color(0xFF092F66);
const blue = Color(0xFF1769AA);
const gold = Color(0xFFFFC857);
const apiRoot = 'https://api.shivspecial.in/api';
const defaultSupportPhone = '9973094964';

Future<void> _openExternal(BuildContext context, String url) async {
  final uri = Uri.tryParse(url);
  if (uri == null) return;
  try {
    final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!launched && context.mounted) {
      _snack(context, 'No app found to open this.');
    }
  } catch (e) {
    if (context.mounted) _snack(context, 'Could not open: $e');
  }
}

Future<void> _callPhone(BuildContext context, String rawPhone) async {
  final phone = rawPhone.replaceAll(RegExp(r'[^0-9+]'), '');
  if (phone.isEmpty) return;
  await _openExternal(context, 'tel:$phone');
}

Future<void> _sendEmail(BuildContext context, String email) async {
  final value = email.trim();
  if (value.isEmpty) return;
  await _openExternal(context, 'mailto:$value');
}
const serviceAreas = <String>[
  'Samastipur',
  'Kalyanpur',
  'Warisnagar',
  'Khanpur',
  'Pusa',
  'Tajpur',
  'Morwa',
  'Patori',
  'Mohiuddinagar',
  'Vidyapatinagar',
  'Dalsinghsarai',
  'Ujiarpur',
  'Bibhutipur',
  'Rosera',
  'Singhia',
  'Shivajinagar',
  'Hasanpur',
  'Bithan',
  'Sarairanjan',
  'Musri Gharari',
];
final appScaffoldMessengerKey = GlobalKey<ScaffoldMessengerState>();

class ApiException implements Exception {
  ApiException(this.message);
  final String message;
  @override
  String toString() => message;
}

class PagedResponse {
  const PagedResponse(
      {required this.items,
      required this.nextCursor,
      required this.hasMore,
      this.metadata = const {}});
  final List<dynamic> items;
  final String? nextCursor;
  final bool hasMore;
  final Map<String, dynamic> metadata;

  factory PagedResponse.from(dynamic raw, {String itemsKey = 'items'}) {
    if (raw is List)
      return PagedResponse(items: raw, nextCursor: null, hasMore: false);
    if (raw is! Map)
      return const PagedResponse(items: [], nextCursor: null, hasMore: false);
    final rows = raw[itemsKey] ?? raw['items'] ?? raw['data'];
    final metadata = Map<String, dynamic>.from(raw)
      ..remove(itemsKey)
      ..remove('items')
      ..remove('data')
      ..remove('nextCursor')
      ..remove('hasMore');
    return PagedResponse(
      items: rows is List ? rows : const [],
      nextCursor:
          raw['nextCursor'] is String ? raw['nextCursor'] as String : null,
      hasMore: raw['hasMore'] == true,
      metadata: metadata,
    );
  }
}

typedef PagedLoader = Future<PagedResponse> Function(String? cursor);

class PagedFeed extends ChangeNotifier {
  PagedFeed(this.loader);
  final PagedLoader loader;
  final List<dynamic> items = [];
  String? nextCursor;
  Map<String, dynamic> metadata = {};
  bool hasMore = true, loading = false, initial = true;
  Object? error;
  int _generation = 0;

  @override
  void dispose() {
    _generation++;
    super.dispose();
  }

  Future<void> refresh() async {
    final generation = ++_generation;
    nextCursor = null;
    hasMore = true;
    error = null;
    loading = true;
    initial = items.isEmpty;
    notifyListeners();
    try {
      final page = await loader(null);
      if (generation != _generation) return;
      items
        ..clear()
        ..addAll(page.items);
      nextCursor = page.nextCursor;
      hasMore = page.hasMore && page.nextCursor != null;
      metadata = page.metadata;
      error = null;
    } catch (e) {
      if (generation != _generation) return;
      error = e;
    } finally {
      if (generation == _generation) {
        loading = false;
        initial = false;
        notifyListeners();
      }
    }
  }

  Future<void> loadMore() async {
    if (loading || !hasMore || nextCursor == null) return;
    final generation = _generation;
    loading = true;
    error = null;
    notifyListeners();
    try {
      final page = await loader(nextCursor);
      if (generation != _generation) return;
      final seen = items.map(_itemKey).where((key) => key.isNotEmpty).toSet();
      for (final item in page.items) {
        if (seen.add(_itemKey(item))) items.add(item);
      }
      nextCursor = page.nextCursor;
      hasMore = page.hasMore && page.nextCursor != null;
      metadata = page.metadata.isEmpty ? metadata : page.metadata;
      error = null;
    } catch (e) {
      if (generation != _generation) return;
      error = e;
    } finally {
      if (generation == _generation) {
        loading = false;
        initial = false;
        notifyListeners();
      }
    }
  }

  Future<void> retry() =>
      items.isEmpty || nextCursor == null ? refresh() : loadMore();
  static String _itemKey(dynamic item) {
    if (item is! Map) return item.toString();
    return '${item['id'] ?? item['_id'] ?? item['orderNo'] ?? item['phone'] ?? item.hashCode}';
  }
}

class PagedListView extends StatelessWidget {
  const PagedListView(
      {super.key,
      required this.feed,
      required this.itemBuilder,
      this.headers = const [],
      this.headerBuilder,
      this.padding = const EdgeInsets.all(16),
      this.emptyMessage = 'No records found.'});
  final PagedFeed feed;
  final Widget Function(BuildContext, int) itemBuilder;
  final List<Widget> headers;
  final List<Widget> Function(BuildContext, PagedFeed)? headerBuilder;
  final EdgeInsetsGeometry padding;
  final String emptyMessage;

  @override
  Widget build(BuildContext context) => AnimatedBuilder(
        animation: feed,
        builder: (context, _) {
          final leading = [...headers, ...?headerBuilder?.call(context, feed)];
          if (feed.initial && feed.items.isEmpty)
            return const Center(child: CircularProgressIndicator());
          if (feed.items.isEmpty && feed.error != null)
            return _state('Could not load list', feed.error.toString(),
                onRetry: feed.retry);
          if (feed.items.isEmpty && leading.isEmpty)
            return _state('Nothing here yet', emptyMessage,
                icon: Icons.inbox_outlined);
          final showEmpty = feed.items.isEmpty;
          final footer = feed.loading
              ? const Padding(
                  padding: EdgeInsets.all(18),
                  child:
                      Center(child: CircularProgressIndicator(strokeWidth: 2)))
              : feed.error != null
                  ? TextButton.icon(
                      onPressed: feed.retry,
                      icon: const Icon(Icons.refresh),
                      label: const Text('Could not load more. Tap to retry.'))
                  : feed.hasMore
                      ? TextButton(
                          onPressed: feed.loadMore,
                          child: const Text('Load more'))
                      : const SizedBox(height: 8);
          return RefreshIndicator(
            onRefresh: feed.refresh,
            child: ListView.builder(
              padding: padding,
              itemCount:
                  leading.length + feed.items.length + (showEmpty ? 1 : 0) + 1,
              itemBuilder: (context, index) {
                if (index < leading.length) return leading[index];
                final rowIndex = index - leading.length;
                if (showEmpty && rowIndex == 0) {
                  return Padding(
                    padding: const EdgeInsets.symmetric(vertical: 28),
                    child: Center(
                      child: Text(emptyMessage,
                          textAlign: TextAlign.center,
                          style: const TextStyle(color: Colors.black54)),
                    ),
                  );
                }
                final itemIndex = rowIndex - (showEmpty ? 1 : 0);
                if (itemIndex < feed.items.length) {
                  if (feed.hasMore &&
                      !feed.loading &&
                      itemIndex >= feed.items.length - 2)
                    unawaited(feed.loadMore());
                  return itemBuilder(context, itemIndex);
                }
                return footer;
              },
            ),
          );
        },
      );
}

class Api {
  static String? token;
  static dynamic _decode(http.Response response) {
    dynamic data;
    try {
      data = jsonDecode(response.body);
    } catch (_) {
      data = {};
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 409 && data is Map &&
          data['code'] == 'COD_COLLECTION_UNVERIFIED' && data['totalPaise'] is int) {
        throw MissingCollection(data['totalPaise'] as int);
      }
      final msg = data is Map ? (data['message'] ?? data['error']) : null;
      throw ApiException(
          msg?.toString() ?? 'Request failed (${response.statusCode}).');
    }
    return data;
  }

  static Map<String, String> get headers => {
        'Content-Type': 'application/json',
        if (token != null) 'Authorization': 'Bearer $token'
      };
  static Future<Map<String, dynamic>> login(
          String phone, String password) async =>
      _decode(await http.post(Uri.parse('$apiRoot/auth/login'),
          headers: headers,
          body: jsonEncode({'phone': phone, 'password': password})));
  static Future<Map<String, dynamic>> sendPhoneOtp(String phone) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/auth/otp/send'),
          headers: headers,
          body: jsonEncode({'destination': phone}))));

  static Future<Map<String, dynamic>> verifyPhoneOtp(
          String phone, String otp, String requestId) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/auth/otp/verify'),
          headers: headers,
          body: jsonEncode(
              {'destination': phone, 'otp': otp, 'requestId': requestId}))));

  static Future<Map<String, dynamic>> forgotPasswordOtp(String phone) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/auth/password/forgot'),
          headers: headers,
          body: jsonEncode({'phone': phone}))));
  static Future<Map<String, dynamic>> resetPassword(String phone, String otp,
          String requestId, String newPassword) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/auth/password/reset'),
          headers: headers,
          body: jsonEncode({
            'phone': phone,
            'otp': otp,
            'requestId': requestId,
            'newPassword': newPassword
          }))));

  static Future<Map<String, dynamic>> register(
          Map<String, dynamic> body) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/auth/register'),
          headers: headers,
          body: jsonEncode(body))));

  static Future<void> logout() async {
    await http.post(Uri.parse('$apiRoot/auth/logout'), headers: headers);
  }

  static Future<void> registerPushToken(String deviceToken) async =>
      _decode(await http.put(Uri.parse('$apiRoot/notifications/token'),
          headers: headers, body: jsonEncode({'token': deviceToken})));
  static Future<void> removePushToken(String deviceToken) async =>
      _decode(await http.delete(Uri.parse('$apiRoot/notifications/token'),
          headers: headers, body: jsonEncode({'token': deviceToken})));

  static Future<Map<String, dynamic>> me() async =>
      _decode(await http.get(Uri.parse('$apiRoot/users/me'), headers: headers));
  static Future<Map<String, dynamic>> updateMe(
          Map<String, dynamic> body) async =>
      _decode(await http.patch(Uri.parse('$apiRoot/users/me'),
          headers: headers, body: jsonEncode(body)));
  static Future<Map<String, dynamic>> requestAccountDeletion() async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/users/deletion-request'), headers: headers)));

  static Future<Map<String, dynamic>> supportContact() async =>
      Map<String, dynamic>.from(_decode(await http
          .get(Uri.parse('$apiRoot/support-contact'), headers: headers)));
  static Future<Map<String, dynamic>> saveSupportContact(
          Map<String, dynamic> body) async =>
      Map<String, dynamic>.from(_decode(await http.put(
          Uri.parse('$apiRoot/admin/support-contact'),
          headers: headers,
          body: jsonEncode(body))));
  static Future<List<dynamic>> adminDeletionRequests() async {
    final data = _decode(await http.get(
        Uri.parse('$apiRoot/admin/deletion-requests'), headers: headers));
    final v = data is Map ? data['requests'] : data;
    return v is List ? v : <dynamic>[];
  }

  static Future<void> resolveDeletionRequest(String id,
          {required bool accept}) async =>
      _decode(await http.patch(
          Uri.parse(
              '$apiRoot/admin/deletion-requests/$id/${accept ? 'accept' : 'reject'}'),
          headers: headers,
          body: jsonEncode(const <String, dynamic>{})));
  static Future<List<dynamic>> pendingAccounts() async {
    final d = _decode(await http
        .get(Uri.parse('$apiRoot/admin/accounts/pending'), headers: headers));
    return d is List ? d : <dynamic>[];
  }

  static Future<void> decideAccount(String id, bool approve) async =>
      _decode(await http.patch(
          Uri.parse(
              '$apiRoot/admin/accounts/$id/${approve ? 'approve' : 'reject'}'),
          headers: headers,
          body: jsonEncode(const <String, dynamic>{})));
  static Future<Map<String, dynamic>> locations() async =>
      Map<String, dynamic>.from(_decode(
          await http.get(Uri.parse('$apiRoot/locations'), headers: headers)));
  static Future<void> saveAdminLocations(List<dynamic> locations) async =>
      _decode(await http.put(Uri.parse('$apiRoot/admin/locations'),
          headers: headers, body: jsonEncode({'locations': locations})));
  static Future<List<dynamic>> adminDeliveryAccounts() async {
    final data = _decode(await http
        .get(Uri.parse('$apiRoot/admin/delivery-accounts'), headers: headers));
    return data is List ? data : <dynamic>[];
  }

  static Future<void> setDeliveryApproval(String id, bool approved) async =>
      _decode(await http.patch(
          Uri.parse(
              '$apiRoot/admin/delivery-accounts/$id/${approved ? 'approve' : 'reject'}'),
          headers: headers,
          body: jsonEncode(const <String, dynamic>{})));
  static Future<Map<String, dynamic>> adminRetailers() async =>
      Map<String, dynamic>.from(_decode(await http
          .get(Uri.parse('$apiRoot/admin/retailers/list'), headers: headers)));
  static Future<Map<String, dynamic>> adminRetailerOrders(String id) async =>
      Map<String, dynamic>.from(_decode(await http.get(
          Uri.parse('$apiRoot/admin/retailers/$id/orders'),
          headers: headers)));
  static Future<void> setRetailerApproval(String id, bool approved) async =>
      _decode(await http.patch(
          Uri.parse(
              '$apiRoot/admin/retailers/$id/${approved ? 'approve' : 'reject'}'),
          headers: headers,
          body: jsonEncode(const <String, dynamic>{})));
  static Future<Map<String, dynamic>> updateRetailer(
          String id, Map<String, dynamic> body) async =>
      Map<String, dynamic>.from(_decode(await http.patch(
          Uri.parse('$apiRoot/admin/retailers/$id'),
          headers: headers,
          body: jsonEncode(body))));
  static Future<Map<String, dynamic>> adminDeliveryDetails(String id) async =>
      Map<String, dynamic>.from(_decode(await http.get(
          Uri.parse('$apiRoot/admin/delivery-accounts/$id/details'),
          headers: headers)));
  static Future<Map<String, dynamic>> updateDeliveryProfile(
          String id, Map<String, dynamic> body) async =>
      Map<String, dynamic>.from(_decode(await http.patch(
          Uri.parse('$apiRoot/admin/delivery-accounts/$id/profile'),
          headers: headers,
          body: jsonEncode(body))));
  static Future<Map<String, dynamic>> setAdminAccountStatus(
          String rolePath, String id, String accountStatus) async =>
      Map<String, dynamic>.from(_decode(await http.patch(
          Uri.parse('$apiRoot/admin/$rolePath/$id/status'),
          headers: headers,
          body: jsonEncode({'accountStatus': accountStatus}))));
  static Future<void> deleteAdminAccount(String rolePath, String id) async =>
      _decode(await http.delete(Uri.parse('$apiRoot/admin/$rolePath/$id'),
          headers: headers));
  static Future<List<dynamic>> products() async {
    final d = _decode(
        await http.get(Uri.parse('$apiRoot/products'), headers: headers));
    final v = d is Map ? (d['products'] ?? d['data']) : d;
    return v is List ? v : <dynamic>[];
  }

  static Future<List<dynamic>> orders() async {
    final d =
        _decode(await http.get(Uri.parse('$apiRoot/orders'), headers: headers));
    final v = d is Map ? (d['orders'] ?? d['data']) : d;
    return v is List ? v : <dynamic>[];
  }

  static Future<PagedResponse> _fetchPage(String path, String? cursor,
      {String itemsKey = 'items', Map<String, String> query = const {}}) async {
    final uri = Uri.parse(path).replace(queryParameters: {
      'paged': '1',
      'limit': '10',
      ...query,
      if (cursor != null) 'cursor': cursor,
    });
    return PagedResponse.from(_decode(await http.get(uri, headers: headers)),
        itemsKey: itemsKey);
  }

  static Future<PagedResponse> productsPage(String? cursor,
      {String? audience, String? category, String? search, int? minPricePaise, int? maxPricePaise}) =>
      _fetchPage('$apiRoot/products', cursor, query: {
        if (audience != null && audience.isNotEmpty) 'audience': audience,
        if (category != null && category.trim().isNotEmpty) 'category': category.trim(),
        if (search != null && search.trim().isNotEmpty) 'search': search.trim(),
        if (minPricePaise != null) 'minPricePaise': '$minPricePaise',
        if (maxPricePaise != null) 'maxPricePaise': '$maxPricePaise',
      });
  static Future<List<Map<String, dynamic>>> allProducts() async {
    final d = _decode(await http.get(Uri.parse('$apiRoot/products'), headers: headers));
    final list = d is List ? d : (d is Map ? d['items'] : null);
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }
  /// Customer catalogue for people who are not signed in.
  static Future<List<Map<String, dynamic>>> publicProducts() async {
    final list = _decode(await http.get(Uri.parse('$apiRoot/products/public')));
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }
  static Future<Map<String, dynamic>> supplierReport(
      {required bool admin, Map<String, String> range = const {}}) async {
    final path = admin ? 'admin/supplier-report' : 'supplier/report';
    final uri = Uri.parse('$apiRoot/$path')
        .replace(queryParameters: range.isEmpty ? null : range);
    return Map<String, dynamic>.from(
        _decode(await http.get(uri, headers: headers)));
  }
  static Future<int> fillSupplierRates() async {
    final d = _decode(await http.post(
        Uri.parse('$apiRoot/admin/supplier-report/fill-missing'),
        headers: headers));
    return d is Map && d['filled'] is int ? d['filled'] as int : 0;
  }
  static Future<PagedResponse> ordersPage(String? cursor, {String? search, String? scope, String? date, Map<String,String> filters=const {}}) =>
      _fetchPage('$apiRoot/orders', cursor, query: {
        ...filters,
        if (search != null && search.trim().isNotEmpty) 'search': search.trim(),
        if (scope != null && scope.trim().isNotEmpty) 'scope': scope.trim(),
        if (date != null && date.trim().isNotEmpty) 'date': date.trim(),
      });
  static Future<PagedResponse> pendingAccountsPage(String? cursor) =>
      _fetchPage('$apiRoot/admin/accounts/pending', cursor);
  static Future<PagedResponse> deliveryAccountsPage(String? cursor) =>
      _fetchPage('$apiRoot/admin/delivery-accounts', cursor);
  static Future<PagedResponse> retailersPage(String? cursor) =>
      _fetchPage('$apiRoot/admin/retailers/list', cursor,
          itemsKey: 'retailers');
  static Future<PagedResponse> retailerOrdersPage(String id, String? cursor) =>
      _fetchPage('$apiRoot/admin/retailers/$id/orders', cursor,
          itemsKey: 'orders');
  static Future<PagedResponse> deliveryOrdersPage(String id, String? cursor) =>
      _fetchPage('$apiRoot/admin/delivery-accounts/$id/details', cursor,
          itemsKey: 'orders');
  static Future<Map<String, dynamic>> adminDashboardSummary() async =>
      Map<String, dynamic>.from(_decode(await http.get(
          Uri.parse('$apiRoot/admin/dashboard-summary'),
          headers: headers)));
  static Future<Map<String, dynamic>> adminFinanceSummary() async =>
      Map<String, dynamic>.from(_decode(await http
          .get(Uri.parse('$apiRoot/admin/finance-summary'), headers: headers)));
  static Future<Map<String, dynamic>> ordersSummary({String? date, Map<String,String> filters=const {}}) async =>
      Map<String, dynamic>.from(_decode(await http.get(
          Uri.parse('$apiRoot/orders/summary').replace(queryParameters: {
            ...filters,
            if (date != null && date.trim().isNotEmpty) 'date': date.trim(),
          }),
          headers: headers)));

  static Future<Map<String, dynamic>> createOrder(List<CartLine> lines,
          {String paymentMethod = 'cod', String? couponCode,bool quote=false,int? expectedTotalPaise}) async =>
      Map<String, dynamic>.from(
          _decode(await http.post(Uri.parse(quote?'$apiRoot/orders/quote':'$apiRoot/orders'),
              headers: headers,
              body: jsonEncode({
                'paymentMethod': paymentMethod,
                if(expectedTotalPaise!=null)'expectedTotalPaise':expectedTotalPaise,
                if (couponCode != null && couponCode.isNotEmpty)
                  'couponCode': couponCode,
                'items': [
                  for (final line in lines)
                    {
                      'productId': line.productId,
                      'packaging': line.packaging,
                      'quantity': line.quantity
                    }
                ]
              }))));

  static Future<Map<String, dynamic>> cashfreeSession(String orderId) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/payments/cashfree/session'),
          headers: headers,
          body: jsonEncode({'orderId': orderId}))));
  static Future<Map<String, dynamic>> verifyCashfreePayment(
          String orderId) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/payments/cashfree/verify'),
          headers: headers,
          body: jsonEncode({'orderId': orderId}))));
  static Future<Map<String, dynamic>> cancelCashfreePayment(
          String orderId) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/payments/cashfree/cancel'),
          headers: headers,
          body: jsonEncode({'orderId': orderId}))));

  static Future<void> updateOrderStatus(String id, String status,
          {String note = '', bool cashCollected = false}) async =>
      _decode(await http.patch(Uri.parse('$apiRoot/orders/$id/status'),
          headers: headers,
          body: jsonEncode({'status': status, 'note': note,
            if (status == 'delivered' && cashCollected) 'cashCollected': true})));

  static Future<void> recordCollection(String id, int amount) async {
    _decode(await http.patch(Uri.parse('$apiRoot/orders/$id/cod-collection'),
        headers: headers, body: jsonEncode({'collectedPaise': amount})));
  }
  static Future<Map<String, dynamic>> requestReturn(String id, String reason,
          {String method = '', String upiId = ''}) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/orders/$id/return'),
          headers: headers,
          // Refund method is derived by the backend from the verified
          // payment; legacy method/upiId parameters are accepted but ignored.
          body: jsonEncode({'reason': reason}))));
  static Future<Map<String, dynamic>> confirmCashRefund(String id,
          {String note = ''}) async =>
      Map<String, dynamic>.from(_decode(await http.post(
          Uri.parse('$apiRoot/orders/$id/return/cash-confirm'),
          headers: headers,
          body: jsonEncode({'confirmed': true, if (note.isNotEmpty) 'note': note}))));
  static Future<Map<String, dynamic>> adminRefundsSummary() async =>
      Map<String, dynamic>.from(
          _decode(await http.get(Uri.parse('$apiRoot/admin/refunds/summary'), headers: headers)));
  static Future<List<dynamic>> adminRefundRecords(
      {String tab = 'all', String range = '', String search = ''}) async {
    final params = {
      'tab': tab,
      if (range.isNotEmpty) 'range': range,
      if (search.isNotEmpty) 'search': search,
      'limit': '25'
    };
    final uri = Uri.parse('$apiRoot/admin/refunds/records')
        .replace(queryParameters: params);
    final d = _decode(await http.get(uri, headers: headers));
    final v = d is Map ? d['items'] : d;
    return v is List ? v : <dynamic>[];
  }
  static Future<PagedResponse> notifications([String? cursor]) =>
      _fetchPage('$apiRoot/notifications', cursor, query: {'limit': '30'});
  static Future<int> unreadNotificationCount() async {
    final d = _decode(await http
        .get(Uri.parse('$apiRoot/notifications/unread-count'), headers: headers));
    return d is Map ? (d['unreadCount'] as int? ?? 0) : 0;
  }
  static Future<void> markNotificationRead(String id) async => _decode(
      await http.patch(Uri.parse('$apiRoot/notifications/$id/read'),
          headers: headers, body: jsonEncode({})));
  static Future<void> markAllNotificationsRead() async => _decode(
      await http.post(Uri.parse('$apiRoot/notifications/read-all'),
          headers: headers, body: jsonEncode({})));
  static Future<Map<String, dynamic>> reviewReturn(
          String id, String status) async =>
      Map<String, dynamic>.from(_decode(await http.patch(
          Uri.parse('$apiRoot/orders/$id/return/review'),
          headers: headers,
          body: jsonEncode({'status': status}))));
  static Future<Map<String, dynamic>> assignReturn(
          String id, String agentId) async =>
      Map<String, dynamic>.from(_decode(await http.patch(
          Uri.parse('$apiRoot/orders/$id/return/assign'),
          headers: headers,
          body: jsonEncode({'deliveryAgentId': agentId}))));
  static Future<Map<String, dynamic>> updateReturn(
          String id, String status) async =>
      Map<String, dynamic>.from(_decode(await http.patch(
          Uri.parse('$apiRoot/orders/$id/return/status'),
          headers: headers,
          body: jsonEncode({'status': status}))));
  static Future<Map<String, dynamic>> dispatchOrder(
          String id, String deliveryAgentId, {String note = '', String? previousAgentId}) async =>
      Map<String, dynamic>.from(_decode(await http.patch(
          Uri.parse('$apiRoot/orders/$id/dispatch'),
          headers: headers,
          body:
              jsonEncode({'deliveryAgentId': deliveryAgentId, 'previousAgentId': previousAgentId, 'note': note}))));

  static Future<List<dynamic>> routeReports() async {
    final d = _decode(await http.get(Uri.parse('$apiRoot/admin/reports/routes'),
        headers: headers));
    final v = d is Map ? d['routes'] : d;
    return v is List ? v : <dynamic>[];
  }

  static Future<List<dynamic>> availableCoupons() async {
    final d = _decode(await http.get(Uri.parse('$apiRoot/coupons/available'),
        headers: headers));
    final v = d is Map ? d['coupons'] : d;
    return v is List ? v : <dynamic>[];
  }

  static Future<List<dynamic>> adminCoupons() async {
    final d = _decode(
        await http.get(Uri.parse('$apiRoot/admin/coupons'), headers: headers));
    final v = d is Map ? d['coupons'] : d;
    return v is List ? v : <dynamic>[];
  }

  static Future<List<dynamic>> adminScratchCoupons() async {
    final d = _decode(await http
        .get(Uri.parse('$apiRoot/admin/scratch-coupons'), headers: headers));
    final v = d is Map ? d['coupons'] : d;
    return v is List ? v : <dynamic>[];
  }

  static Future<Map<String, dynamic>> saveScratchCoupon(
          String id, Map<String, dynamic> body) async =>
      Map<String, dynamic>.from(_decode(await http.patch(
          Uri.parse('$apiRoot/admin/scratch-coupons/$id'),
          headers: headers,
          body: jsonEncode(body))));
  static Future<void> deleteScratchCoupon(String id) async =>
      _decode(await http.delete(Uri.parse('$apiRoot/admin/scratch-coupons/$id'),
          headers: headers));

  static Future<Map<String, dynamic>> saveCoupon(Map<String, dynamic> body,
          [String? id]) async =>
      Map<String, dynamic>.from(_decode(await (id == null
          ? http.post(Uri.parse('$apiRoot/admin/coupons'),
              headers: headers, body: jsonEncode(body))
          : http.patch(Uri.parse('$apiRoot/admin/coupons/$id'),
              headers: headers, body: jsonEncode(body)))));
  static Future<void> deleteCoupon(String id) async => _decode(await http
      .delete(Uri.parse('$apiRoot/admin/coupons/$id'), headers: headers));
  static Future<Map<String, dynamic>> scratchRule() async =>
      Map<String, dynamic>.from(_decode(await http.get(
          Uri.parse('$apiRoot/admin/scratch-coupon-rule'),
          headers: headers)));
  static Future<Map<String, dynamic>> saveScratchRule(
      Map<String, dynamic> body) async {
    final result = Map<String, dynamic>.from(_decode(await http.put(
        Uri.parse('$apiRoot/admin/scratch-coupon-rule'),
        headers: headers,
        body: jsonEncode(body))));
    if (result['persisted'] != true) {
      // Older deployed API versions do not return the persisted flag. Read the
      // rule back from the server and accept only an exact value match.
      final saved = await scratchRule();
      final same = saved['enabled'] == body['enabled'] &&
          (int.tryParse('${saved['minOrderPaise'] ?? -1}') ?? -1) ==
              (int.tryParse('${body['minOrderPaise'] ?? -2}') ?? -2) &&
          (int.tryParse('${saved['discountPaise'] ?? -1}') ?? -1) ==
              (int.tryParse('${body['discountPaise'] ?? -2}') ?? -2);
      if (!same) {
        throw ApiException('Server ne MongoDB save confirm nahi kiya.');
      }
      return {...result, 'persisted': true};
    }
    return result;
  }

  static Future<Map<String, dynamic>> sellerDashboardSummary() async =>
      Map<String, dynamic>.from(_decode(await http
          .get(Uri.parse('$apiRoot/dashboard-summary'), headers: headers)));

  static Future<void> saveProduct(Map<String, dynamic> body,
          [String? id]) async =>
      _decode(await (id == null
          ? http.post(Uri.parse('$apiRoot/products'),
              headers: headers, body: jsonEncode(body))
          : http.patch(Uri.parse('$apiRoot/products/$id'),
              headers: headers, body: jsonEncode(body))));
  static Future<void> deleteProduct(String id) async => _decode(
      await http.delete(Uri.parse('$apiRoot/products/$id'), headers: headers));
  static Future<void> setProductStock(String id, bool inStock) async =>
      _decode(await http.patch(Uri.parse('$apiRoot/products/$id'),
          headers: headers, body: jsonEncode({'inStock': inStock})));
  static Future<List<Map<String, dynamic>>> categories({String? audience}) async {
    final uri = Uri.parse('$apiRoot/categories').replace(queryParameters: {
      if (audience != null && audience.trim().isNotEmpty) 'audience': audience.trim(),
    });
    final d = _decode(await http.get(uri, headers: headers));
    final list = d is Map ? d['categories'] : d;
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }
  static Future<List<Map<String, dynamic>>> adminCategories() async {
    final d = _decode(await http.get(Uri.parse('$apiRoot/admin/categories'), headers: headers));
    final list = d is Map ? d['categories'] : d;
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }
  static Future<Map<String, dynamic>> saveAdminCategory(Map<String, dynamic> body, [String? id]) async =>
      Map<String, dynamic>.from(_decode(await (id == null
          ? http.post(Uri.parse('$apiRoot/admin/categories'), headers: headers, body: jsonEncode(body))
          : http.patch(Uri.parse('$apiRoot/admin/categories/$id'), headers: headers, body: jsonEncode(body)))));
  static Future<void> deleteAdminCategory(String id) async =>
      _decode(await http.delete(Uri.parse('$apiRoot/admin/categories/$id'), headers: headers));
  static Future<List<Map<String, dynamic>>> adminSuppliers() async {
    final d = _decode(await http.get(Uri.parse('$apiRoot/admin/suppliers'), headers: headers));
    final list = d is Map ? d['suppliers'] : d;
    return list is List
        ? list.whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList()
        : <Map<String, dynamic>>[];
  }
  static Future<Map<String, dynamic>> saveAdminSupplier(Map<String, dynamic> body, [String? id]) async =>
      Map<String, dynamic>.from(_decode(await (id == null
          ? http.post(Uri.parse('$apiRoot/admin/suppliers'), headers: headers, body: jsonEncode(body))
          : http.patch(Uri.parse('$apiRoot/admin/suppliers/$id'), headers: headers, body: jsonEncode(body)))));
  static Future<void> setAdminSupplierStatus(String id, String accountStatus) async =>
      _decode(await http.patch(Uri.parse('$apiRoot/admin/suppliers/$id/status'),
          headers: headers, body: jsonEncode({'accountStatus': accountStatus})));
  static Future<void> deleteAdminSupplier(String id) async =>
      _decode(await http.delete(Uri.parse('$apiRoot/admin/suppliers/$id'), headers: headers));
  static Future<Map<String, dynamic>> assignOrderSupplier(String id, String supplierId, {String note = ''}) async =>
      Map<String, dynamic>.from(_decode(await http.patch(Uri.parse('$apiRoot/orders/$id/assign-supplier'),
          headers: headers, body: jsonEncode({'supplierId': supplierId, 'note': note}))));
  static Future<Map<String, dynamic>> markOrderSupplierPacked(String id, {String note = ''}) async =>
      Map<String, dynamic>.from(_decode(await http.patch(Uri.parse('$apiRoot/orders/$id/supplier-packed'),
          headers: headers, body: jsonEncode({'note': note}))));
  static Future<Map<String, dynamic>> adminSeo() async =>
      Map<String, dynamic>.from(_decode(await http.get(Uri.parse('$apiRoot/admin/seo'), headers: headers)));
  static Future<Map<String, dynamic>> saveAdminSeo(Map<String, dynamic> body) async =>
      Map<String, dynamic>.from(_decode(await http.put(Uri.parse('$apiRoot/admin/seo'),
          headers: headers, body: jsonEncode(body))));
  static Future<String> upload(XFile file,
      {String folder = 'products',
      void Function(double progress)? onProgress}) async {
    onProgress?.call(.08);
    final request =
        http.MultipartRequest('POST', Uri.parse('$apiRoot/uploads/image'));
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    request.fields['folder'] = folder;
    final filename = file.name.toLowerCase();
    final contentType = filename.endsWith('.jpg') || filename.endsWith('.jpeg')
        ? MediaType('image', 'jpeg')
        : filename.endsWith('.png')
            ? MediaType('image', 'png')
            : filename.endsWith('.webp')
                ? MediaType('image', 'webp')
                : null;
    request.files.add(await http.MultipartFile.fromPath('image', file.path,
        contentType: contentType));
    onProgress?.call(.35);
    final response = await http.Response.fromStream(await request.send());
    onProgress?.call(.92);
    final data = _decode(response);
    final url = data['url']?.toString();
    if (url == null || url.isEmpty)
      throw ApiException('The server did not return an image URL.');
    onProgress?.call(1);
    return url;
  }
}

@pragma('vm:entry-point')
Future<void> firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp();
}

final deliveryChanges = ValueNotifier<int>(0);
final inboxChanges = ValueNotifier<int>(0);
final unreadUpdates = ValueNotifier<int>(0);

class AppPushNotifications {
  static VoidCallback? openInbox;
  static bool registered = false;

  static Future<void> _register(String token) async {
    if (Api.token == null || openInbox == null) return;
    _deviceToken = token;
    registered = false;
    try {
      await Api.registerPushToken(token).timeout(const Duration(seconds: 12));
      if (_deviceToken == token) registered = true;
    } catch (_) { debugPrint('Device registration failed. Will retry.'); }
  }
  static bool _initialized = false;
  static String? _deviceToken;

  static Future<void> initialize() async {
    if (!Platform.isAndroid || registered || openInbox == null) return;
    try {
      if (!_initialized) {
        FirebaseMessaging.onMessage.listen((message) {
          if (Api.token == null || openInbox == null) return;
          inboxChanges.value++;
          if (['delivery_assigned', 'return_assigned'].contains(message.data['type'])) {
            deliveryChanges.value++;
          }
          final notification = message.notification;
          if (notification == null) return;
          appScaffoldMessengerKey.currentState?.showSnackBar(SnackBar(
            content: Text(
              '${notification.title ?? 'Order update'}\n${notification.body ?? ''}',
            ),
            action: SnackBarAction(label: 'View', onPressed: () => openInbox?.call()),
            duration: const Duration(seconds: 6),
            backgroundColor: navy,
          ));
        });
        FirebaseMessaging.instance.onTokenRefresh.listen((freshToken) {
          unawaited(_register(freshToken));
        });
        FirebaseMessaging.onMessageOpenedApp.listen((_) => openInbox?.call());
        _initialized = true;
        if (await FirebaseMessaging.instance.getInitialMessage() != null) openInbox?.call();
      }
      await FirebaseMessaging.instance.requestPermission(
        alert: true,
        badge: true,
        sound: true,
      );
      final deviceToken = await FirebaseMessaging.instance.getToken();
      if (deviceToken != null) {
        await _register(deviceToken);
      }
    } catch (error) {
      debugPrint('Push notification setup failed: $error');
    }
  }

  static Future<void> unregister() async {
    openInbox = null;
    final token = _deviceToken;
    _deviceToken = null;
    registered = false;
    unreadUpdates.value = 0;
    appScaffoldMessengerKey.currentState?.clearSnackBars();
    if (!Platform.isAndroid) return;
    try {
      if (token != null) await Api.removePushToken(token).timeout(const Duration(seconds: 5));
    } catch (_) {}
    try {
      await FirebaseMessaging.instance.deleteToken().timeout(const Duration(seconds: 5));
    } catch (_) {}
  }
}

class ShivApp extends StatelessWidget {
  const ShivApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
      title: 'Shiv Special',
      debugShowCheckedModeBanner: false,
      scaffoldMessengerKey: appScaffoldMessengerKey,
      theme: ThemeData(
          useMaterial3: true,
          colorScheme: ColorScheme.fromSeed(seedColor: blue),
          scaffoldBackgroundColor: const Color(0xFFF3F6FA),
          inputDecorationTheme: InputDecorationTheme(
              filled: true,
              fillColor: Colors.white,
              border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                  borderSide: BorderSide.none))),
      home: const SplashPage());
}

class SplashPage extends StatefulWidget {
  const SplashPage({super.key});
  @override
  State<SplashPage> createState() => _SplashPageState();
}

class _SplashPageState extends State<SplashPage> {
  @override
  void initState() {
    super.initState();
    _continue();
  }

  Future<void> _continue() async {
    final prefs = await SharedPreferences.getInstance();
    final savedToken = prefs.getString('auth_token');
    final savedUser = prefs.getString('auth_user');
    Widget destination = const GuestShell();
    if (savedToken != null && savedUser != null) {
      try {
        Api.token = savedToken;
        final user = Map<String, dynamic>.from(jsonDecode(savedUser));
        final current = await Api.me();
        user.addAll(Map<String, dynamic>.from(current['user'] ?? current));
        destination = accountDestination(user);
      } catch (_) {
        Api.token = null;
        await prefs.remove('auth_token');
        await prefs.remove('auth_user');
      }
    }
    if (!mounted) return;
    Navigator.of(context)
        .pushReplacement(MaterialPageRoute<void>(builder: (_) => destination));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: const Color(0xFF0B46C1),
        body: Stack(children: [
          Positioned(top: -120, right: -80, child: _splashOrb(290)),
          Positioned(bottom: -150, left: -100, child: _splashOrb(330)),
          Center(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Container(
                width: 104,
                height: 104,
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(30),
                  boxShadow: const [
                    BoxShadow(
                        color: Color(0x44213C96),
                        blurRadius: 26,
                        offset: Offset(0, 12))
                  ],
                ),
                child: const Icon(Icons.local_dining_rounded,
                    color: Color(0xFF0B46C1), size: 54),
              ),
              const SizedBox(height: 24),
              const Text('SHIV SPECIAL',
                  style: TextStyle(
                      color: Colors.white,
                      fontSize: 22,
                      fontWeight: FontWeight.w900,
                      letterSpacing: 1.6)),
              const Text('NAMKEEN',
                  style: TextStyle(
                      color: gold,
                      fontSize: 16,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 3)),
              const SizedBox(height: 34),
              const SizedBox(
                  width: 28,
                  height: 28,
                  child: CircularProgressIndicator(
                      strokeWidth: 2.5, color: Colors.white)),
            ]),
          ),
        ]),
      );

  Widget _splashOrb(double size) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
            shape: BoxShape.circle, color: Colors.white.withOpacity(.07)),
      );
}

Widget accountDestination(Map<String, dynamic> user, {bool openCart = false}) {
  final role = '${user['role'] ?? ''}'.toLowerCase();
  final approval = '${user['approvalStatus'] ?? 'approved'}'.toLowerCase();
  if ((role == 'delivery' || role == 'retailer') && approval != 'approved') {
    return PendingApprovalPage(user: user);
  }
  return DashboardPage(user: user, openCart: openCart);
}

class PendingApprovalPage extends StatefulWidget {
  const PendingApprovalPage({super.key, required this.user});
  final Map<String, dynamic> user;
  @override
  State<PendingApprovalPage> createState() => _PendingApprovalPageState();
}

class _PendingApprovalPageState extends State<PendingApprovalPage> {
  late Map<String, dynamic> currentUser;
  Timer? refreshTimer;
  bool checking = false;
  String? error;

  @override
  void initState() {
    super.initState();
    currentUser = Map<String, dynamic>.from(widget.user);
    refreshTimer = Timer.periodic(
        const Duration(seconds: 15), (_) => checkStatus(silent: true));
  }

  @override
  void dispose() {
    refreshTimer?.cancel();
    super.dispose();
  }

  Future<void> checkStatus({bool silent = false}) async {
    if (checking) return;
    setState(() {
      checking = true;
      if (!silent) error = null;
    });
    try {
      final response = await Api.me();
      currentUser
          .addAll(Map<String, dynamic>.from(response['user'] ?? response));
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('auth_user', jsonEncode(currentUser));
      final approval =
          '${currentUser['approvalStatus'] ?? 'pending'}'.toLowerCase();
      if (approval == 'approved' && mounted) {
        Navigator.of(context).pushAndRemoveUntil(
            MaterialPageRoute(builder: (_) => DashboardPage(user: currentUser)),
            (_) => false);
      } else if (mounted && !silent) {
        setState(() => error = approval == 'rejected'
            ? 'Your account was not approved. Please contact the administrator.'
            : 'Your account is still waiting for admin approval.');
      }
    } catch (e) {
      if (mounted && !silent) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => checking = false);
    }
  }

  Future<void> signOut(BuildContext context) async {
    try {
      await Api.logout();
    } catch (_) {
      // Local cleanup still completes if the server is unavailable.
    }
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('auth_token');
    await prefs.remove('auth_user');
    Api.token = null;
    StoreCatalogue.clear();
    CartStore.clear();
    if (context.mounted) {
      Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (_) => const GuestShell()), (_) => false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Application status'), actions: [
          IconButton(
              onPressed: () => signOut(context), icon: const Icon(Icons.logout))
        ]),
        body: Center(
            child: Padding(
                padding: const EdgeInsets.all(28),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.hourglass_top_rounded,
                      size: 72, color: blue),
                  const SizedBox(height: 20),
                  const Text('Waiting for admin approval',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                          fontSize: 25,
                          fontWeight: FontWeight.w900,
                          color: navy)),
                  const SizedBox(height: 10),
                  Text(
                      'Thanks, ${currentUser['name'] ?? 'there'}. Your ${currentUser['role'] == 'retailer' ? 'seller' : 'delivery'} account is awaiting admin approval. This page will open after the administrator approves it.',
                      textAlign: TextAlign.center,
                      style: const TextStyle(height: 1.45)),
                  if (error != null) ...[
                    const SizedBox(height: 14),
                    Text(error!,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                            color: error!.contains('not approved')
                                ? Colors.red
                                : Colors.black54)),
                  ],
                  const SizedBox(height: 24),
                  OutlinedButton.icon(
                      onPressed: checking ? null : () => checkStatus(),
                      icon: checking
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2))
                          : const Icon(Icons.refresh),
                      label: const Text('Check approval status')),
                  const SizedBox(height: 8),
                  OutlinedButton.icon(
                      onPressed: () => signOut(context),
                      icon: const Icon(Icons.logout),
                      label: const Text('Sign out')),
                ]))),
      );
}

class LoginPage extends StatefulWidget {
  const LoginPage({super.key, this.openCart = false});

  /// Opened from the cart: return to the same cart after signing in.
  final bool openCart;
  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final phone = TextEditingController(), password = TextEditingController();
  bool busy = false, obscure = true;
  String? error;
  @override
  void dispose() {
    phone.dispose();
    password.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (phone.text.trim().isEmpty || password.text.isEmpty) {
      setState(() => error = 'Enter your phone number and password.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final result = await Api.login(phone.text.trim(), password.text);
      final user = Map<String, dynamic>.from(result['user'] ?? {});
      final token = result['token']?.toString();
      if (token == null || user['role'] == null)
        throw ApiException('The server response is missing account details.');
      Api.token = token;
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('auth_token', token);
      await prefs.setString('auth_user', jsonEncode(user));
      StoreCatalogue.clear();
      if (!mounted) return;
      Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(
              builder: (_) =>
                  accountDestination(user, openCart: widget.openCart)),
          (_) => false);
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        body: Stack(children: [
          const Positioned.fill(
              child: DecoratedBox(
                  decoration: BoxDecoration(
                      gradient: LinearGradient(
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                          colors: [
                Color(0xFF0C2F78),
                storeBlue,
                Color(0xFF2F6FE4)
              ])))),
          Positioned(right: -90, top: -75, child: _orb(260)),
          Positioned(left: -105, bottom: -110, child: _orb(270)),
          SafeArea(
              child: Center(
                  child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 460),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Center(
                        child: Container(
                            padding: const EdgeInsets.all(7),
                            decoration: BoxDecoration(
                                color: Colors.white,
                                borderRadius: BorderRadius.circular(25),
                                boxShadow: const [
                                  BoxShadow(
                                      color: Colors.black26,
                                      blurRadius: 25,
                                      offset: Offset(0, 12))
                                ]),
                            child: ClipRRect(
                                borderRadius: BorderRadius.circular(19),
                                child: Image.asset(
                                    'assets/images/shiv-special-namkeen-appicon.webp',
                                    width: 112,
                                    height: 112,
                                    fit: BoxFit.cover)))),
                    const SizedBox(height: 25),
                    Text(widget.openCart ? 'Login to place your order' : 'Welcome back',
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                            color: Colors.white,
                            fontSize: 30,
                            fontWeight: FontWeight.w800)),
                    const SizedBox(height: 5),
                    Text('Customers, retailers and partners use the same login',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                            color: Colors.white.withOpacity(.78),
                            fontSize: 15)),
                    const SizedBox(height: 30),
                    Container(
                        padding: const EdgeInsets.all(22),
                        decoration: BoxDecoration(
                            color: const Color(0xF7FFFFFF),
                            borderRadius: BorderRadius.circular(24),
                            boxShadow: const [
                              BoxShadow(
                                  color: Colors.black26,
                                  blurRadius: 26,
                                  offset: Offset(0, 12))
                            ]),
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              const Text('Sign in',
                                  style: TextStyle(
                                      fontSize: 22,
                                      fontWeight: FontWeight.bold,
                                      color: navy)),
                              const SizedBox(height: 18),
                              TextField(
                                  controller: phone,
                                  keyboardType: TextInputType.phone,
                                  decoration: const InputDecoration(
                                      labelText: 'Phone number',
                                      prefixIcon: Icon(Icons.phone_rounded))),
                              const SizedBox(height: 13),
                              TextField(
                                  controller: password,
                                  obscureText: obscure,
                                  onSubmitted: (_) => submit(),
                                  decoration: InputDecoration(
                                      labelText: 'Password',
                                      prefixIcon:
                                          const Icon(Icons.lock_rounded),
                                      suffixIcon: IconButton(
                                          onPressed: () => setState(
                                              () => obscure = !obscure),
                                          icon: Icon(obscure
                                              ? Icons.visibility
                                              : Icons.visibility_off)))),
                              if (error != null)
                                Padding(
                                    padding: const EdgeInsets.only(top: 12),
                                    child: Text(error!,
                                        style: const TextStyle(
                                            color: Colors.red, fontSize: 13))),
                              Align(
                                alignment: Alignment.centerRight,
                                child: TextButton(
                                  onPressed: busy
                                      ? null
                                      : () => Navigator.of(context).push(
                                          MaterialPageRoute(
                                              builder: (_) =>
                                                  const ForgotPasswordPage())),
                                  child: const Text('Forgot password?'),
                                ),
                              ),
                              const SizedBox(height: 4),
                              SizedBox(
                                  height: 52,
                                  child: FilledButton(
                                      style: FilledButton.styleFrom(
                                          backgroundColor: navy,
                                          foregroundColor: Colors.white,
                                          shape: RoundedRectangleBorder(
                                              borderRadius:
                                                  BorderRadius.circular(14))),
                                      onPressed: busy ? null : submit,
                                      child: busy
                                          ? const SizedBox(
                                              width: 22,
                                              height: 22,
                                              child: CircularProgressIndicator(
                                                  strokeWidth: 2,
                                                  color: Colors.white))
                                          : const Text('Continue',
                                              style: TextStyle(
                                                  fontSize: 16,
                                                  fontWeight:
                                                      FontWeight.bold)))),
                              TextButton(
                                  onPressed: busy
                                      ? null
                                      : () => Navigator.of(context).push(
                                          MaterialPageRoute(
                                              builder: (_) =>
                                                  const ForgotPasswordPage())),
                                  child: const Text(
                                      'Forgot password? Reset with SMS OTP')),
                              const SizedBox(height: 4),
                              TextButton(
                                onPressed: busy
                                    ? null
                                    : () => Navigator.of(context).push(
                                        MaterialPageRoute(
                                            builder: (_) => RegistrationPage(
                                                openCart: widget.openCart))),
                                child: const Text('Create Account'),
                              ),
                            ])),
                    const SizedBox(height: 18),
                    if (Navigator.of(context).canPop())
                      TextButton(
                        onPressed:
                            busy ? null : () => Navigator.of(context).pop(),
                        child: const Text('Continue shopping without login',
                            style: TextStyle(color: Colors.white)),
                      ),
                  ],
                )),
          ))),
        ]),
      );
  Widget _orb(double size) => Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
          shape: BoxShape.circle, color: Colors.white.withOpacity(.045)));
}

class ForgotPasswordPage extends StatefulWidget {
  const ForgotPasswordPage({super.key});
  @override
  State<ForgotPasswordPage> createState() => _ForgotPasswordPageState();
}

class _ForgotPasswordPageState extends State<ForgotPasswordPage> {
  final phone = TextEditingController();
  final otp = TextEditingController();
  final newPassword = TextEditingController();
  String? requestId, error;
  bool sent = false, busy = false, obscure = true;

  @override
  void dispose() {
    phone.dispose();
    otp.dispose();
    newPassword.dispose();
    super.dispose();
  }

  Future<void> submit() async {
    if (phone.text.trim().isEmpty) {
      setState(() => error = 'Enter your phone number.');
      return;
    }
    if (sent && (otp.text.trim().isEmpty || newPassword.text.length < 6)) {
      setState(() =>
          error = 'Enter the SMS OTP and a password of at least 6 characters.');
      return;
    }
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (!sent) {
        final result = await Api.forgotPasswordOtp(phone.text.trim());
        requestId = '${result['requestId'] ?? ''}';
        if (requestId == null || requestId!.isEmpty)
          throw ApiException('The OTP service did not return a request id.');
        setState(() => sent = true);
      } else {
        await Api.resetPassword(
            phone.text.trim(), otp.text.trim(), requestId!, newPassword.text);
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
            content: Text('Password reset successfully. Please sign in.')));
        Navigator.of(context).pop();
      }
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Forgot password')),
        body: ListView(padding: const EdgeInsets.all(22), children: [
          const Icon(Icons.lock_reset_rounded, size: 68, color: blue),
          const SizedBox(height: 12),
          const Text('Reset your password',
              textAlign: TextAlign.center,
              style: TextStyle(
                  fontSize: 24, fontWeight: FontWeight.w900, color: navy)),
          const SizedBox(height: 8),
          Text(
              sent
                  ? 'Enter the SMS OTP and choose a new password.'
                  : 'We will send a verification OTP to your registered phone number.',
              textAlign: TextAlign.center),
          const SizedBox(height: 24),
          TextField(
              controller: phone,
              keyboardType: TextInputType.phone,
              readOnly: sent,
              decoration: const InputDecoration(
                  labelText: 'Phone number', prefixIcon: Icon(Icons.phone))),
          if (sent) ...[
            const SizedBox(height: 14),
            TextField(
                controller: otp,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(
                    labelText: 'SMS OTP',
                    prefixIcon: Icon(Icons.verified_user))),
            const SizedBox(height: 14),
            TextField(
                controller: newPassword,
                obscureText: obscure,
                decoration: InputDecoration(
                    labelText: 'New password (minimum 6 characters)',
                    prefixIcon: const Icon(Icons.lock),
                    suffixIcon: IconButton(
                        onPressed: () => setState(() => obscure = !obscure),
                        icon: Icon(obscure
                            ? Icons.visibility
                            : Icons.visibility_off)))),
          ],
          if (error != null)
            Padding(
                padding: const EdgeInsets.only(top: 14),
                child: Text(error!, style: const TextStyle(color: Colors.red))),
          const SizedBox(height: 22),
          FilledButton(
              onPressed: busy ? null : submit,
              child: busy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(
                          color: Colors.white, strokeWidth: 2))
                  : Text(sent ? 'Reset password' : 'Send SMS OTP')),
          if (sent)
            TextButton(
                onPressed: busy
                    ? null
                    : () => setState(() {
                          sent = false;
                          requestId = null;
                          otp.clear();
                          error = null;
                        }),
                child: const Text('Use a different phone number')),
        ]),
      );
}

class RegistrationPage extends StatefulWidget {
  const RegistrationPage({super.key, this.openCart = false});
  final bool openCart;
  @override
  State<RegistrationPage> createState() => _RegistrationPageState();
}

class _RegistrationPageState extends State<RegistrationPage> {
  final formKey = GlobalKey<FormState>();
  final name = TextEditingController(), phone = TextEditingController();
  final address = TextEditingController();
  final password = TextEditingController(), otp = TextEditingController();
  String partnerCity = '';
  String role = 'customer', area = '', stateName = '', districtName = '';
  List<dynamic> locationOptions = const [];
  @override
  void initState() {
    super.initState();
    _loadLocationOptions();
  }

  Future<void> _loadLocationOptions() async {
    try {
      final d = await Api.locations();
      final rows = (d['locations'] as List? ?? [])
          .whereType<Map>()
          .where((x) => x['enabled'] == true)
          .toList();
      if (!mounted) return;
      Map? selectedState;
      for (final row in rows) {
        selectedState = row;
        break;
      }
      final ds = (selectedState?['districts'] as List? ?? [])
          .whereType<Map>()
          .where((x) => x['enabled'] == true)
          .toList();
      Map? selectedDistrict;
      for (final row in ds) {
        selectedDistrict = row;
        break;
      }
      final bs = (selectedDistrict?['blocks'] as List? ?? [])
          .whereType<Map>()
          .where((x) => x['enabled'] == true)
          .toList();
      setState(() {
        locationOptions = rows;
        if (selectedState != null) stateName = '${selectedState['state']}';
        if (selectedDistrict != null)
          districtName = '${selectedDistrict['name']}';
        if (bs.isNotEmpty) area = '${bs.first['name']}';
        locationError = rows.isEmpty
            ? 'No enabled locations. Ask admin to enable a state, district and block.'
            : null;
      });
    } catch (e) {
      if (mounted)
        setState(() => locationError = 'Location list could not load: $e');
    }
  }

  List<dynamic> get _districtOptions {
    for (final row in locationOptions.whereType<Map>()) {
      if ('${row['state']}' == stateName)
        return (row['districts'] as List? ?? [])
            .whereType<Map>()
            .where((x) => x['enabled'] == true)
            .toList();
    }
    return [];
  }

  List<dynamic> get _blockOptions {
    for (final row in _districtOptions.whereType<Map>()) {
      if ('${row['name']}' == districtName)
        return (row['blocks'] as List? ?? [])
            .whereType<Map>()
            .where((x) => x['enabled'] == true)
            .toList();
    }
    return [];
  }

  XFile? avatar;
  double? latitude, longitude;
  bool busy = false, obscure = true, otpSent = false;
  String? requestId, registrationToken, error, locationError;

  @override
  void dispose() {
    name.dispose();
    phone.dispose();
    address.dispose();
    password.dispose();
    otp.dispose();
    super.dispose();
  }

  Future<void> choosePhoto() async {
    final file = await ImagePicker()
        .pickImage(source: ImageSource.gallery, imageQuality: 82);
    if (file != null && mounted) setState(() => avatar = file);
  }

  Future<void> useLocation() async {
    try {
      if (!await Geolocator.isLocationServiceEnabled())
        throw ApiException(
            'Turn on location services to use your current location.');
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied)
        permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever)
        throw ApiException('Location permission was not granted.');
      final position = await Geolocator.getCurrentPosition();
      var readableAddress =
          'Current location (${position.latitude.toStringAsFixed(5)}, ${position.longitude.toStringAsFixed(5)})';
      try {
        final marks = await Geocoding()
            .placemarkFromCoordinates(position.latitude, position.longitude);
        if (marks.isNotEmpty) {
          final mark = marks.first;
          final parts = <String?>[
            mark.name,
            mark.subLocality,
            mark.locality,
            mark.subAdministrativeArea,
            mark.administrativeArea,
            mark.postalCode
          ]
              .whereType<String>()
              .map((part) => part.trim())
              .where((part) => part.isNotEmpty)
              .toList();
          if (parts.isNotEmpty) readableAddress = parts.toSet().join(', ');
        }
      } catch (_) {}
      if (mounted)
        setState(() {
          latitude = position.latitude;
          longitude = position.longitude;
          address.text = readableAddress;
        });
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    }
  }

  Future<bool> verifyOtpInDialog() async {
    var verifying = false;
    String? dialogError;
    return await showDialog<bool>(
            context: context,
            barrierDismissible: false,
            builder: (dialogContext) => StatefulBuilder(
                builder: (dialogContext, setDialogState) => AlertDialog(
                      title: const Text('Enter SMS OTP'),
                      content:
                          Column(mainAxisSize: MainAxisSize.min, children: [
                        const Text(
                            'The OTP was sent to your phone. It is valid for 15 minutes.'),
                        const SizedBox(height: 14),
                        TextField(
                            controller: otp,
                            keyboardType: TextInputType.number,
                            autofocus: true,
                            decoration: const InputDecoration(
                                labelText: 'SMS OTP',
                                prefixIcon: Icon(Icons.verified_user))),
                        if (dialogError != null)
                          Padding(
                              padding: const EdgeInsets.only(top: 10),
                              child: Text(dialogError!,
                                  style: const TextStyle(color: Colors.red))),
                      ]),
                      actions: [
                        TextButton(
                            onPressed: verifying
                                ? null
                                : () => Navigator.pop(dialogContext, false),
                            child: const Text('Cancel')),
                        FilledButton(
                          onPressed: verifying
                              ? null
                              : () async {
                                  if (otp.text.trim().isEmpty) {
                                    setDialogState(() =>
                                        dialogError = 'Enter the SMS OTP.');
                                    return;
                                  }
                                  setDialogState(() {
                                    verifying = true;
                                    dialogError = null;
                                  });
                                  try {
                                    final verified = await Api.verifyPhoneOtp(
                                        phone.text.trim(),
                                        otp.text.trim(),
                                        requestId!);
                                    if (verified['verified'] != true)
                                      throw ApiException(
                                          'The SMS OTP could not be verified.');
                                    registrationToken =
                                        (verified['phoneVerificationToken'] ??
                                                verified['registrationToken'])
                                            ?.toString();
                                    if (dialogContext.mounted)
                                      Navigator.pop(dialogContext, true);
                                  } catch (e) {
                                    setDialogState(() {
                                      verifying = false;
                                      dialogError = e.toString();
                                    });
                                  }
                                },
                          child: verifying
                              ? const SizedBox(
                                  width: 18,
                                  height: 18,
                                  child: CircularProgressIndicator(
                                      strokeWidth: 2, color: Colors.white))
                              : const Text('Verify OTP'),
                        ),
                      ],
                    ))) ??
        false;
  }

  Future<void> submit() async {
    if (!(formKey.currentState?.validate() ?? false)) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (role != 'customer' &&
          (locationOptions.isEmpty || stateName.isEmpty || districtName.isEmpty || area.isEmpty))
        throw ApiException(locationError ?? 'Select an enabled state, district and block.');
      if (!otpSent) {
        final sent = await Api.sendPhoneOtp(phone.text.trim());
        requestId = '${sent['requestId'] ?? sent['id'] ?? ''}';
        if (requestId == null || requestId!.isEmpty)
          throw ApiException('The OTP service did not return a request id.');
        setState(() => otpSent = true);
        final verified = await verifyOtpInDialog();
        if (!verified) {
          if (mounted) setState(() => otpSent = false);
          return;
        }
      }
      final result = await Api.register({
        'name': name.text.trim(),
        'phone': phone.text.trim(),
        'address': address.text.trim(),
        if (registrationToken != null && registrationToken!.isNotEmpty)
          'phoneVerificationToken': registrationToken,
        'password': password.text,
        'role': role,
        // Customers are not asked for a service area.
        if (role != 'customer') ...{
          'area': area,
          'state': stateName,
          'district': districtName,
          'block': area,
        },
        if (partnerCity.isNotEmpty) 'city': partnerCity,
        if (latitude != null && longitude != null) 'latitude': latitude,
        if (longitude != null) 'longitude': longitude,
      });
      final user = Map<String, dynamic>.from(result['user'] ?? {});
      final token = result['token']?.toString();
      if (token == null || user.isEmpty)
        throw ApiException('The server response is missing account details.');
      Api.token = token;
      if (avatar != null) {
        try {
          final url = await Api.upload(avatar!, folder: 'profiles');
          final updated = await Api.updateMe({'avatarUrl': url});
          user.addAll(Map<String, dynamic>.from(updated['user'] ?? updated));
        } catch (_) {}
      }
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString('auth_token', token);
      await prefs.setString('auth_user', jsonEncode(user));
      StoreCatalogue.clear();
      if (mounted)
        Navigator.of(context).pushAndRemoveUntil(
            MaterialPageRoute(
                builder: (_) =>
                    accountDestination(user, openCart: widget.openCart)),
            (_) => false);
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> resendOtp() async {
    setState(() {
      busy = true;
      error = null;
      requestId = null;
      otp.clear();
    });
    try {
      final sent = await Api.sendPhoneOtp(phone.text.trim());
      final nextRequestId = '${sent['requestId'] ?? sent['id'] ?? ''}';
      if (nextRequestId.isEmpty)
        throw ApiException('The OTP service did not return a request id.');
      if (mounted)
        setState(() {
          requestId = nextRequestId;
          otpSent = true;
        });
    } catch (e) {
      if (mounted)
        setState(() {
          otpSent = false;
          error = e.toString();
        });
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void changeOtpPhone() {
    setState(() {
      otpSent = false;
      requestId = null;
      registrationToken = null;
      otp.clear();
      error = null;
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Create account')),
        body: Form(
            key: formKey,
            child: ListView(padding: const EdgeInsets.all(20), children: [
              Center(
                  child: Column(children: [
                CircleAvatar(
                    radius: 42,
                    backgroundImage:
                        avatar == null ? null : FileImage(File(avatar!.path)),
                    child: avatar == null
                        ? const Icon(Icons.person, size: 42)
                        : null),
                TextButton.icon(
                    onPressed: busy ? null : choosePhoto,
                    icon: const Icon(Icons.photo_camera_outlined),
                    label: const Text('Add photo'))
              ])),
              _field(name, 'Full name', Icons.person, required: true),
              const SizedBox(height: 12),
              _field(phone, 'Phone number', Icons.phone,
                  required: true, type: TextInputType.phone, readOnly: otpSent),
              const SizedBox(height: 12),
              _field(password, 'Password (minimum 6 characters)', Icons.lock,
                  required: true,
                  obscure: obscure,
                  suffix: IconButton(
                      onPressed: () => setState(() => obscure = !obscure),
                      icon: Icon(
                          obscure ? Icons.visibility : Icons.visibility_off))),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                  value: role,
                  decoration: const InputDecoration(
                      labelText: 'Account type',
                      prefixIcon: Icon(Icons.badge_outlined)),
                  items: const [
                    DropdownMenuItem(
                        value: 'customer', child: Text('Customer account')),
                    DropdownMenuItem(
                        value: 'retailer', child: Text('Seller / Retailer')),
                    DropdownMenuItem(
                        value: 'delivery', child: Text('Delivery partner'))
                  ],
                  onChanged: busy
                      ? null
                      : (v) => setState(() => role = v ?? 'customer')),
              const SizedBox(height: 12),
              if (role != 'customer') ...[
              DropdownButtonFormField<String>(
                  value: locationOptions.any((e) => e['state'] == stateName)
                      ? stateName
                      : null,
                  decoration: const InputDecoration(
                      labelText: 'State', prefixIcon: Icon(Icons.map_outlined)),
                  items: [
                    for (final row in locationOptions.whereType<Map>())
                      if (row['enabled'] == true)
                        DropdownMenuItem(
                            value: '${row['state']}',
                            child: Text('${row['state']}'))
                  ],
                  onChanged: busy
                      ? null
                      : (v) => setState(() {
                            stateName = v ?? stateName;
                            districtName = '';
                            area = '';
                          })),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                  value: _districtOptions.any((e) => e['name'] == districtName)
                      ? districtName
                      : null,
                  decoration: const InputDecoration(
                      labelText: 'District',
                      prefixIcon: Icon(Icons.location_city_outlined)),
                  items: [
                    for (final row in _districtOptions)
                      DropdownMenuItem(
                          value: '${row['name']}',
                          child: Text('${row['name']}'))
                  ],
                  onChanged: busy
                      ? null
                      : (v) => setState(() {
                            districtName = v ?? '';
                            area = '';
                          })),
              const SizedBox(height: 12),
              TextFormField(maxLength: 100, onChanged: (v) => partnerCity = v.trim(),
                    decoration: const InputDecoration(labelText: 'City / town (optional)')),
              DropdownButtonFormField<String>(
                  value:
                      _blockOptions.any((e) => e['name'] == area) ? area : null,
                  decoration: const InputDecoration(
                      labelText: 'Block',
                      prefixIcon: Icon(Icons.pin_drop_outlined)),
                  items: [
                    for (final row in _blockOptions)
                      DropdownMenuItem(
                          value: '${row['name']}',
                          child: Text('${row['name']}'))
                  ],
                  onChanged:
                      busy ? null : (v) => setState(() => area = v ?? '')),
              const SizedBox(height: 12),
              ],
              _field(address, 'Address', Icons.location_on,
                  required: true,
                  lines: 3,
                  suffix: IconButton(
                      onPressed: busy ? null : useLocation,
                      icon: const Icon(Icons.my_location))),
              if (error != null)
                Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(error!,
                        style: const TextStyle(color: Colors.red))),
              const SizedBox(height: 20),
              SizedBox(
                  height: 52,
                  child: FilledButton(
                      onPressed: busy ? null : submit,
                      child: busy
                          ? const SizedBox(
                              width: 22,
                              height: 22,
                              child: CircularProgressIndicator(
                                  color: Colors.white, strokeWidth: 2))
                          : const Text('Send SMS OTP'))),
            ])),
      );

  Widget _field(TextEditingController controller, String label, IconData icon,
          {bool required = false,
          bool readOnly = false,
          TextInputType? type,
          bool obscure = false,
          Widget? suffix,
          int lines = 1}) =>
      TextFormField(
          controller: controller,
          readOnly: readOnly,
          keyboardType: type,
          obscureText: obscure,
          maxLines: obscure ? 1 : lines,
          validator: required
              ? (v) => v == null || v.trim().isEmpty ? 'Required' : null
              : null,
          decoration: InputDecoration(
              labelText: label, prefixIcon: Icon(icon), suffixIcon: suffix));
}

class DashboardPage extends StatefulWidget {
  const DashboardPage({super.key, required this.user, this.openCart = false});
  final Map<String, dynamic> user;
  final bool openCart;
  @override
  State<DashboardPage> createState() => _DashboardPageState();
}

class _DashboardPageState extends State<DashboardPage> with WidgetsBindingObserver {
  Timer? _inboxTimer;
  bool _inboxOpen = false;
  int _request = 0;

  Future<void> _showInbox() async {
    if (!mounted || _inboxOpen || busy) return;
    _inboxOpen = true;
    await Navigator.of(context).push<void>(MaterialPageRoute(builder: (_) => const NotificationsPage()));
    _inboxOpen = false;
    if (mounted) _syncInbox();
  }

  void _syncInbox({bool login = false}) async {
    if (!mounted || busy || Api.token == null) return;
    final request = ++_request;
    try {
      final count = await Api.unreadNotificationCount();
      if (!mounted || busy || request != _request) return;
      unreadUpdates.value = count;
      if (login && count > 0 && !_inboxOpen) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text('$count unread updates'),
          action: SnackBarAction(label: 'View', onPressed: _showInbox),
        ));
      }
    } catch (_) {}
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && !busy) {
      _syncInbox();
      unawaited(AppPushNotifications.initialize());
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _inboxTimer?.cancel();
    inboxChanges.removeListener(_syncInbox);
    if (AppPushNotifications.openInbox == _showInbox) AppPushNotifications.openInbox = null;
    super.dispose();
  }
  late Map<String, dynamic> user = Map<String, dynamic>.from(widget.user);
  int tab = 0;
  int dashboardVersion = 0;
  int deliveryQueueVersion = 0;
  bool startWithReturns = false;

  void _openDeliveryQueue({bool returns = false}) {
    setState(() {
      startWithReturns = returns;
      deliveryQueueVersion++;
      tab = 1;
    });
  }
  int orderHistoryVersion = 0;
  int supplierQueueVersion = 0;
  String supplierStage = 'packing_assigned';
  bool busy = false;

  int newCouponCount = 0;
  String get role => (user['role'] ?? '').toString().toLowerCase();
  bool get admin => role == 'admin';
  bool get delivery => role == 'delivery';
  bool get supplier => role == 'supplier';
  bool get buyer => role == 'customer' || role == 'retailer';

  // The catalogue load also refreshes cart prices for this account.
  Future<void> _continueWithCart() async {
    try {
      await StoreCatalogue.load(retailer: role == 'retailer');
    } catch (_) {
      return;
    }
    if (!mounted || CartStore.lines.value.isEmpty) return;
    await Navigator.of(context).push<void>(MaterialPageRoute(
        builder: (_) => CartPage(onOrderCompleted: _showOrderHistory)));
  }
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    AppPushNotifications.openInbox = _showInbox;
    inboxChanges.addListener(_syncInbox);
    if (widget.openCart && buyer) {
      WidgetsBinding.instance
          .addPostFrameCallback((_) => unawaited(_continueWithCart()));
    }
    _inboxTimer = Timer.periodic(const Duration(seconds: 45), (_) {
      if (WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed && !busy) {
        _syncInbox();
        unawaited(AppPushNotifications.initialize());
      }
    });
    _syncInbox(login: true);
    unawaited(AppPushNotifications.initialize());
    SharedPreferences.getInstance().then((prefs) {
      if (mounted) setState(() => newCouponCount = prefs.getInt('new_coupon_count') ?? 0);
    });
  }

  Future<void> _openCoupons() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('new_coupon_count');
    if (mounted) setState(() => newCouponCount = 0);
  }

  void _showOrderHistory() {
    setState(() {
      tab = 2;
      orderHistoryVersion++;
    });
  }

  Future<void> logout() async {
    setState(() => busy = true);
    try {
      await AppPushNotifications.unregister();
      await Api.logout();
    } catch (_) {/* local logout still works when server is unavailable */}
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('auth_token');
    await prefs.remove('auth_user');
    Api.token = null;
    // Retailer rates must not stay visible to the next person on this phone.
    StoreCatalogue.clear();
    CartStore.clear();
    if (mounted)
      Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (_) => const GuestShell()), (_) => false);
  }

  @override
  Widget build(BuildContext context) {
    final destinations = admin
        ? const ['Home', 'Products', 'Orders', 'Manage', 'Settings']
        : delivery
            ? const ['Home', 'Deliveries', 'Account']
            : supplier
                ? const ['Home', 'Packing', 'My bill', 'Account']
                : const ['Home', 'Categories', 'Orders', 'Coupons', 'Account'];
    void openPage(Widget page) => Navigator.of(context)
        .push<void>(MaterialPageRoute(builder: (_) => page));
    final views = admin
        ? <Widget>[
            DashboardHome(
                user: user,
                key: ValueKey('dashboard-$dashboardVersion'),
                admin: true,
                delivery: false,
                onProducts: () => setState(() => tab = 1),
                onOrders: () => setState(() => tab = 2),
                onNotifications: _showInbox,
                onFinance: () => openPage(const FinancePage()),
                onRefunds: () => openPage(const RefundsManagementPage()),
                onReports: () => openPage(const ReportsPage()),
                onSettings: () => setState(() => tab = 4),
                onCoupons: () => openPage(const CouponPage()),
                onSuppliers: () => openPage(const AdminSuppliersPage()),
                onCategories: () => openPage(const AdminCategoriesPage()),
                onSeo: () => openPage(const AdminSeoPage()),
                onLogout: logout),
            const ProductListPage(),
            OrdersPage(adminMode: true),
            const AdminManagementPage(),
            const SettingsPage(),
          ]
        : supplier
            ? <Widget>[
                SupplierHomeView(
                    user: user,
                    key: ValueKey('supplier-home-$dashboardVersion'),
                    onOpenQueue: (stage) => setState(() {
                          supplierStage = stage;
                          supplierQueueVersion++;
                          tab = 1;
                        }),
                    onNotifications: _showInbox,
                    onBill: () => setState(() => tab = 2),
                    onAccount: () => setState(() => tab = 3),
                    onLogout: logout),
                SupplierPackingQueuePage(
                    key: ValueKey('supplier-queue-$supplierQueueVersion'),
                    initialStage: supplierStage),
                SupplierBillView(key: ValueKey('supplier-bill-$dashboardVersion')),
                ProfilePage(user: user, onSaved: (v) => setState(() => user = v)),
              ]
        : <Widget>[
            if (buyer)
              StorefrontView(
                  user: user,
                  onNotifications: _showInbox,
                  onOrderCompleted: _showOrderHistory)
            else
              DashboardHome(
                user: user,
                key: ValueKey('dashboard-$dashboardVersion'),
                admin: false,
                delivery: delivery,
                onProducts: () => setState(() => tab = 1),
                onOrders: () => _openDeliveryQueue(),
                onReturns: () => _openDeliveryQueue(returns: true),
                onNotifications: _showInbox,
                onFinance: () => setState(() => tab = 0),
                onReports: () => setState(() => tab = 0),
                onSettings: () => setState(() => tab = delivery ? 2 : 4),
                onCoupons: () { unawaited(_openCoupons()); setState(() => tab = delivery ? 0 : 3); },
                onLogout: logout),
            if (delivery)
              OrdersPage(
                  key: ValueKey('delivery-queue-$deliveryQueueVersion'),
                  deliveryMode: true,
                  initialReturns: startWithReturns)
            else
              StoreCategoriesView(onOrderCompleted: _showOrderHistory),
            if (!delivery)
              OrdersPage(
                  key: ValueKey('retailer-order-history-$orderHistoryVersion'),
                  adminMode: false),
            if (!delivery) const SellerCouponsPage(),
            ProfilePage(user: user, onSaved: (v) => setState(() => user = v))
          ];
    return Scaffold(
      appBar: tab == 0
          ? null
          : AppBar(
              backgroundColor: storeBlue,
              foregroundColor: Colors.white,
              title: Text(destinations[tab]),
              actions: [
                  if (!admin && !delivery && !supplier && tab == 1)
                    CartIconButton(onOrderCompleted: _showOrderHistory),
                  IconButton(
                      tooltip: 'Sign out',
                      onPressed: busy ? null : logout,
                      icon: const Icon(Icons.logout_rounded))
                ]),
      body: IndexedStack(index: tab, children: views),
      bottomNavigationBar: NavigationBarTheme(
        data: NavigationBarThemeData(
          height: 76,
          labelTextStyle: MaterialStatePropertyAll(
              TextStyle(fontSize: 10, fontWeight: FontWeight.w700)),
        ),
        child: NavigationBar(
            selectedIndex: tab,
            onDestinationSelected: (v) => setState(() {
                  tab = v;
                  if (v == 3 && !admin && !delivery && !supplier) unawaited(_openCoupons());
                          if (v == 0) dashboardVersion++;
                          if (v == 1 && supplier) supplierQueueVersion++;
                          if (v == 2 && supplier) dashboardVersion++;
                          if (v == 2 && !admin && !delivery && !supplier) orderHistoryVersion++;
                }),
            destinations: admin
                ? const [
                    NavigationDestination(
                        icon: Icon(Icons.space_dashboard_outlined),
                        selectedIcon: Icon(Icons.space_dashboard),
                        label: 'Home'),
                    NavigationDestination(
                        icon: Icon(Icons.inventory_2_outlined),
                        label: 'Products'),
                    NavigationDestination(
                        icon: Icon(Icons.receipt_long_outlined),
                        label: 'Orders'),
                    NavigationDestination(
                        icon: Icon(Icons.manage_accounts_outlined),
                        label: 'Manage'),
                    NavigationDestination(
                        icon: Icon(Icons.settings_outlined), label: 'Settings'),
                  ]
                : supplier
                    ? const [
                        NavigationDestination(
                            icon: Icon(Icons.space_dashboard_outlined),
                            selectedIcon: Icon(Icons.space_dashboard),
                            label: 'Home'),
                        NavigationDestination(
                            icon: Icon(Icons.inventory_2_outlined),
                            selectedIcon: Icon(Icons.inventory_2),
                            label: 'Packing'),
                        NavigationDestination(
                            icon: Icon(Icons.receipt_long_outlined),
                            selectedIcon: Icon(Icons.receipt_long),
                            label: 'My bill'),
                        NavigationDestination(
                            icon: Icon(Icons.person_outline), label: 'Account'),
                      ]
                : [
                    const NavigationDestination(
                        icon: Icon(Icons.space_dashboard_outlined),
                        selectedIcon: Icon(Icons.space_dashboard),
                        label: 'Home'),
                    NavigationDestination(
                        icon: Icon(delivery
                            ? Icons.local_shipping_outlined
                            : Icons.grid_view_outlined),
                        label: delivery ? 'Deliveries' : 'Categories'),
                    if (!delivery)
                      const NavigationDestination(
                          icon: Icon(Icons.receipt_long_outlined),
                          label: 'Orders'),
                    if (!delivery)
                      NavigationDestination(
                          icon: Stack(clipBehavior: Clip.none, children: [const Icon(Icons.redeem_outlined), if (newCouponCount > 0) Positioned(right: -7, top: -7, child: CircleAvatar(radius: 9, backgroundColor: gold, child: Text('$newCouponCount', style: const TextStyle(color: navy, fontSize: 10, fontWeight: FontWeight.w900))))]), label: 'Coupons'),
                    const NavigationDestination(
                        icon: Icon(Icons.person_outline), label: 'Account'),
                  ]),
      ),
    );
  }
}

class DashboardHome extends StatefulWidget {
  const DashboardHome(
      {super.key,
      required this.user,
      required this.admin,
      required this.delivery,
      required this.onProducts,
      required this.onOrders,
      required this.onFinance,
      required this.onReports,
      required this.onCoupons,
      required this.onSettings,
      required this.onNotifications,
      this.onRefunds,
      this.onReturns,
      this.onSuppliers,
      this.onCategories,
      this.onSeo,
      this.onOpenCategory,
      required this.onLogout});
  final Map<String, dynamic> user;
  final bool admin, delivery;
  final VoidCallback onProducts,
      onOrders,
      onFinance,
      onReports,
      onCoupons,
      onSettings,
      onNotifications,
      onLogout;
  final VoidCallback? onRefunds;
  final VoidCallback? onReturns;
  final VoidCallback? onSuppliers;
  final VoidCallback? onCategories;
  final VoidCallback? onSeo;
  final ValueChanged<String>? onOpenCategory;
  @override
  State<DashboardHome> createState() => _DashboardHomeState();
}

class _DashboardHomeState extends State<DashboardHome> with WidgetsBindingObserver {
  late Future<List<dynamic>> products =
      (!widget.admin && !widget.delivery)
          ? Api.allProducts()
          : Api.productsPage(null).then((page) => page.items);
  late Future<List<Map<String, dynamic>>> homeCategories =
      (!widget.admin && !widget.delivery)
          ? Api.categories(
              audience: widget.user['role'] == 'customer'
                  ? 'customer'
                  : 'retailer')
          : Future.value(const <Map<String, dynamic>>[]);
  String selectedHomeCategory = '';
  late Future<Map<String, dynamic>> summary =
      widget.admin ? Api.adminDashboardSummary() : Api.sellerDashboardSummary();
  late Future<Map<String, dynamic>> roleOrdersSummary =
      widget.admin ? Future.value(<String, dynamic>{}) : Api.ordersSummary();
  Timer? _refreshTimer;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    deliveryChanges.addListener(_refreshDelivery);
    _refreshTimer = Timer.periodic(const Duration(seconds: 20), (_) {
      if (mounted && (widget.admin || widget.delivery)) unawaited(refresh());
    });
  }

  void _refreshDelivery() {
    if (mounted && widget.delivery) unawaited(refresh());
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refreshDelivery();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    deliveryChanges.removeListener(_refreshDelivery);
    _refreshTimer?.cancel();
    super.dispose();
  }

  Future<void> refresh() async {
    try {
      if (!widget.admin) {
        final roleSummaryFuture = Api.ordersSummary();
        final result = await Future.wait<dynamic>([
          roleSummaryFuture,
          if (!widget.delivery) Api.allProducts(),
          if (!widget.delivery)
            Api.categories(
                audience: widget.user['role'] == 'customer'
                    ? 'customer'
                    : 'retailer'),
        ]);
        if (mounted) {
          setState(() {
            roleOrdersSummary = Future.value(result[0] as Map<String, dynamic>);
            if (!widget.delivery) {
              summary = Api.sellerDashboardSummary();
              products = Future.value(result[1] as List<Map<String, dynamic>>);
              homeCategories =
                  Future.value(result[2] as List<Map<String, dynamic>>);
            }
          });
        }
        return;
      }
      final result = await Future.wait<dynamic>([
        Api.productsPage(null),
        Api.adminDashboardSummary(),
      ]);
      if (!mounted) return;
      setState(() {
        products = Future.value((result[0] as PagedResponse).items);
        summary = Future.value(result[1] as Map<String, dynamic>);
      });
    } catch (_) {
      // Keep the last successful dashboard data during a brief network gap.
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = (widget.user['name'] ?? 'there').toString().split(' ').first;
    if (widget.delivery) return _deliveryHome(name);
    if (!widget.admin) return _roleHome(name);
    return RefreshIndicator(
      color: blue,
      onRefresh: refresh,
      child: ListView(padding: EdgeInsets.zero, children: [
        _adminHeader(),
        Padding(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 26),
            child: Column(children: [
              _hero(name),
              const SizedBox(height: 18),
              _metrics(),
              const SizedBox(height: 24),
              _sectionTitle('Your Products', 'Manage all', widget.onProducts),
              const SizedBox(height: 10),
              _productsPreview(),
              const SizedBox(height: 24),
              _sectionTitle('Quick Access', null, null),
              const SizedBox(height: 10),
              _quickAccess(),
              if (widget.admin) const _BuyerLinks(),
              const SizedBox(height: 22),
              _growthBanner(),
              const SizedBox(height: 8),
            ])),
      ]),
    );
  }

  Widget _adminHeader() => Container(
        padding: const EdgeInsets.fromLTRB(18, 12, 18, 18),
        decoration: const BoxDecoration(
          gradient: LinearGradient(
              colors: [Color(0xFF0A3DA8), Color(0xFF175BE0)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight),
          borderRadius: BorderRadius.vertical(bottom: Radius.circular(30)),
        ),
        child: SafeArea(
          bottom: false,
          child: Row(children: [
            InkWell(onTap:refresh,child:Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(14)),
                child: ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: Image.asset(
                        'assets/images/shiv-special-namkeen-appicon.webp',
                        fit: BoxFit.cover)))),
            const SizedBox(width: 12),
            Expanded(child:InkWell(onTap:refresh,
                child: const Text('Overview',
                    style: TextStyle(
                        color: Colors.white,
                        fontSize: 20,
                        fontWeight: FontWeight.w900)))),
            InkWell(onTap:widget.onSettings,child:_userAvatar('${widget.user['name'] ?? ''}')),
            const SizedBox(width: 8),
            _inboxBell(),
            const SizedBox(width: 4),
            _headerIcon(Icons.logout_rounded, onPressed: widget.onLogout),
          ]),
        ),
      );

  Widget _inboxBell() => ValueListenableBuilder<int>(
    valueListenable: unreadUpdates,
    builder: (_, count, __) => _headerIcon(Icons.notifications_none_rounded,
        badge: count > 0 ? (count > 99 ? '99+' : '$count') : null,
        onPressed: widget.onNotifications),
  );

  Widget _headerIcon(IconData icon, {String? badge, VoidCallback? onPressed}) =>
      Stack(clipBehavior: Clip.none, children: [
        IconButton(
            onPressed: onPressed ?? () {},
            icon: Icon(icon, color: Colors.white, size: 28),
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints(minWidth: 38, minHeight: 38)),
        if (badge != null)
          Positioned(
              right: -1,
              top: -4,
              child: Container(
                  width: 19,
                  height: 19,
                  alignment: Alignment.center,
                  decoration: const BoxDecoration(
                      color: Color(0xFFE83D45), shape: BoxShape.circle),
                  child: Text(badge,
                      style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                          fontWeight: FontWeight.bold)))),
      ]);

  Widget _hero(String name) => Container(
        height: 184,
        padding: const EdgeInsets.fromLTRB(22, 20, 14, 14),
        decoration: BoxDecoration(
          gradient: const LinearGradient(
              colors: [Color(0xFF102B82), Color(0xFF0A68E8)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight),
          borderRadius: BorderRadius.circular(25),
          boxShadow: const [
            BoxShadow(
                color: Color(0x24113270), blurRadius: 14, offset: Offset(0, 7))
          ],
        ),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
              child: Row(children: [
            Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                  Text('Namaste, $name',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          color: Colors.white,
                          fontSize: 25,
                          fontWeight: FontWeight.w900)),
                  const SizedBox(height: 6),
                  const Text('Your business, orders\nand products at a glance.',
                      maxLines: 2,
                      style: TextStyle(
                          color: Color(0xD9FFFFFF),
                          fontSize: 14,
                          height: 1.25)),
                ])),
            const SizedBox(width: 8),
            SizedBox(width: 132, child: _heroArtwork()),
          ])),
          const SizedBox(height: 9),
          Row(children: [
            const Icon(Icons.verified_user_outlined, color: gold, size: 21),
            const SizedBox(width: 8),
            const Flexible(
                child: Text('SHIV SPECIAL  •  ADMIN',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                        color: Colors.white,
                        fontSize: 11,
                        fontWeight: FontWeight.w800))),
            const SizedBox(width: 16),
            const Icon(Icons.circle, size: 8, color: Colors.white),
            SizedBox(width: 10),
            Icon(Icons.circle_outlined, size: 13, color: Color(0xBBFFFFFF)),
            SizedBox(width: 10),
            Icon(Icons.circle_outlined, size: 13, color: Color(0xBBFFFFFF))
          ]),
        ]),
      );

  Widget _heroArtwork() => Stack(alignment: Alignment.center, children: [
        Container(
            width: 116,
            height: 116,
            decoration: BoxDecoration(
                shape: BoxShape.circle, color: Colors.white.withOpacity(.10))),
        Positioned(
            top: 8,
            right: 13,
            child: Container(
                width: 18,
                height: 18,
                decoration:
                    const BoxDecoration(color: gold, shape: BoxShape.circle))),
        Positioned(
            top: 20,
            left: 14,
            child: Container(
                width: 10,
                height: 10,
                decoration: const BoxDecoration(
                    color: Color(0xFF9BE7FF), shape: BoxShape.circle))),
        Container(
            width: 82,
            height: 52,
            decoration: BoxDecoration(
                color: const Color(0xFFB86E38),
                borderRadius: BorderRadius.circular(42),
                border: Border.all(color: const Color(0xFFFFD28E), width: 4)),
            child: const Icon(Icons.fastfood_rounded, color: gold, size: 42)),
        Positioned(
            bottom: 8,
            child: Row(children: [
              for (int i = 0; i < 4; i++)
                Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 3),
                    child: Container(
                        width: 10,
                        height: 10,
                        decoration: const BoxDecoration(
                            color: Color(0xFFFFB62D), shape: BoxShape.circle)))
            ])),
      ]);

  Widget _metrics() => FutureBuilder<Map<String, dynamic>>(
      future: summary,
      builder: (context, snapshot) {
        final values = snapshot.data ?? {};
        return Row(children: [
          Expanded(
              child: _metric(
                  'Products',
                  '${values['productCount'] ?? 0}',
                  Icons.inventory_2_rounded,
                  const Color(0xFFE7F0FF),
                  widget.onProducts)),
          const SizedBox(width: 10),
          Expanded(
              child: _metric(
                  'Orders',
                  '${values['orderCount'] ?? 0}',
                  Icons.shopping_bag_rounded,
                  const Color(0xFFDFF8E9),
                  widget.onOrders)),
          const SizedBox(width: 10),
          Expanded(
              child: _metric(
                  'Suppliers',
                  '${values['supplierCount'] ?? 0}',
                  Icons.factory_rounded,
                  const Color(0xFFFFEFD6),
                  widget.onSuppliers ?? widget.onProducts)),
        ]);
      });

  Widget _metric(String label, String value, IconData icon, Color background,
          VoidCallback onTap) =>
      InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(20),
          child: Container(
              padding: const EdgeInsets.fromLTRB(12, 15, 8, 13),
              decoration: BoxDecoration(
                  color: background,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: Colors.white, width: 1.2)),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Icon(icon, color: blue, size: 29),
                    const SizedBox(height: 8),
                    Text(value,
                        style: const TextStyle(
                            color: navy,
                            fontSize: 25,
                            fontWeight: FontWeight.w900)),
                    Text(label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                            color: navy,
                            fontSize: 11,
                            fontWeight: FontWeight.w700)),
                    const SizedBox(height: 7),
                    const Row(children: [
                      Text('View',
                          style: TextStyle(
                              color: blue, fontWeight: FontWeight.w800)),
                      SizedBox(width: 5),
                      Icon(Icons.arrow_forward_rounded, color: blue, size: 17)
                    ])
                  ])));

  Widget _sectionTitle(String title, String? action, VoidCallback? onTap) =>
      Row(children: [
        Container(
            width: 8,
            height: 35,
            decoration: BoxDecoration(
                color: blue, borderRadius: BorderRadius.circular(8))),
        const SizedBox(width: 10),
        Expanded(
            child: Text(title,
                style: const TextStyle(
                    color: navy, fontSize: 23, fontWeight: FontWeight.w900))),
        if (action != null)
          TextButton.icon(
              onPressed: onTap,
              icon: const Icon(Icons.arrow_forward_rounded, size: 18),
              label: Text(action),
              style: TextButton.styleFrom(
                  foregroundColor: blue,
                  textStyle: const TextStyle(fontWeight: FontWeight.w800)))
      ]);

  Widget _productsPreview() => FutureBuilder<List<dynamic>>(
        future: products,
        builder: (context, snapshot) {
          final list = snapshot.data ?? [];
          if (list.isEmpty) {
            return Container(
              constraints: const BoxConstraints(minHeight: 126),
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
              decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(24),
                  border: Border.all(color: const Color(0xFFD6E3F5)),
                  boxShadow: const [
                    BoxShadow(
                        color: Color(0x120A3D90),
                        blurRadius: 10,
                        offset: Offset(0, 5))
                  ]),
              child: Row(children: [
                Container(
                    width: 74,
                    height: 74,
                    decoration: BoxDecoration(
                        color: const Color(0xFFE8F1FF), shape: BoxShape.circle),
                    child:
                        const Icon(Icons.add_rounded, color: blue, size: 45)),
                const SizedBox(width: 12),
                const Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                      Text('Add your first namkeen product',
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                              color: navy,
                              fontSize: 16,
                              fontWeight: FontWeight.w900,
                              height: 1.12)),
                      SizedBox(height: 5),
                      Text('Grow your business',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style:
                              TextStyle(color: Colors.black54, fontSize: 12)),
                    ])),
                const SizedBox(width: 8),
                FilledButton(
                    onPressed: widget.onProducts,
                    style: ButtonStyle(
                        backgroundColor: MaterialStatePropertyAll(blue),
                        padding: MaterialStatePropertyAll(
                            EdgeInsets.symmetric(horizontal: 12, vertical: 13)),
                        shape: MaterialStatePropertyAll(RoundedRectangleBorder(
                            borderRadius:
                                BorderRadius.all(Radius.circular(24))))),
                    child: const Text('Add',
                        style: TextStyle(fontWeight: FontWeight.w800))),
              ]),
            );
          }
          return SizedBox(
              height: 170,
              child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: list.length.clamp(0, 6),
                  separatorBuilder: (_, __) => const SizedBox(width: 12),
                  itemBuilder: (_, i) => _homeProduct(list[i])));
        },
      );

  Widget _homeProduct(dynamic data) {
    final p = data is Map ? data : <String, dynamic>{};
    return SizedBox(
        width: 156,
        child: InkWell(
            onTap: widget.admin ? widget.onProducts : null,
            borderRadius: BorderRadius.circular(12),
            child: Card(
                clipBehavior: Clip.antiAlias,
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                          child: ProductPhoto(
                              product: p,
                              fit: BoxFit.contain,
                              showArrows: false)),
                      Padding(
                          padding: const EdgeInsets.fromLTRB(10, 2, 10, 10),
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text('${p['name'] ?? 'Namkeen'}',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w700)),
                                Text(_startingPrice(p),
                                    style: const TextStyle(
                                        color: navy,
                                        fontWeight: FontWeight.w800))
                              ]))
                    ]))));
  }

  Widget _quickAccess() => SizedBox(
      height: 152,
      child: ListView.separated(
          scrollDirection: Axis.horizontal,
          itemCount: widget.admin ? 9 : 2,
          separatorBuilder: (_, __) => const SizedBox(width: 8),
          itemBuilder: (_, index) {
            final items = widget.admin
                ? [
                    (
                      'New Orders',
                      'Review & Confirm',
                      Icons.receipt_long_rounded,
                      const Color(0xFFE5EEFF),
                      widget.onOrders
                    ),
                    (
                      'Suppliers',
                      'Farmhouse Pack',
                      Icons.factory_rounded,
                      const Color(0xFFFFEFE0),
                      widget.onSuppliers ?? () {}
                    ),
                    (
                      'Categories',
                      'Shop Sections',
                      Icons.category_rounded,
                      const Color(0xFFE8F4FF),
                      widget.onCategories ?? () {}
                    ),
                    (
                      'Refunds',
                      'Returns & refunds',
                      Icons.currency_rupee_rounded,
                      const Color(0xFFE8F8F1),
                      widget.onRefunds ?? () {}
                    ),
                    (
                      'Finance',
                      'Check Earnings',
                      Icons.bar_chart_rounded,
                      const Color(0xFFDFF8E9),
                      widget.onFinance
                    ),
                    (
                      'Reports',
                      'View Reports',
                      Icons.folder_copy_rounded,
                      const Color(0xFFF0E1FF),
                      widget.onReports
                    ),
                    (
                      'Delivery Man',
                      'Commission',
                      Icons.local_shipping_rounded,
                      const Color(0xFFD6EDFF),
                      () => openDeliveryReport(context)
                    ),
                    (
                      'Coupons',
                      'Manage Discounts',
                      Icons.local_offer_rounded,
                      const Color(0xFFFFF0C7),
                      widget.onCoupons
                    ),
                    (
                      'Settings',
                      'Manage App',
                      Icons.settings_rounded,
                      const Color(0xFFFFE8D9),
                      widget.onSettings
                    ),
                  ]
                : [
                    (
                      'Orders',
                      'View History',
                      Icons.receipt_long_rounded,
                      const Color(0xFFE5EEFF),
                      widget.onOrders
                    ),
                    (
                      'Account',
                      'Your Profile',
                      Icons.person_rounded,
                      const Color(0xFFFFE8D9),
                      widget.onSettings
                    ),
                  ];
            final item = items[index];
            return SizedBox(
                width: 126,
                child: _quick(item.$1, item.$2, item.$3, item.$4, item.$5));
          }));

  Widget _quick(String title, String subtitle, IconData icon, Color color,
          VoidCallback onTap) =>
      InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(18),
        child: Container(
          height: 152,
          padding: const EdgeInsets.fromLTRB(5, 12, 5, 10),
          decoration: BoxDecoration(
              color: color,
              borderRadius: BorderRadius.circular(18),
              border: Border.all(color: Colors.white, width: 1.2)),
          child: Column(mainAxisAlignment: MainAxisAlignment.start, children: [
            Icon(icon, color: blue, size: 29),
            const SizedBox(height: 7),
            Text(title,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    color: navy,
                    fontSize: 11.5,
                    height: 1.15,
                    fontWeight: FontWeight.w900)),
            const SizedBox(height: 5),
            Text(subtitle,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    color: Colors.black54, fontSize: 9.5, height: 1.15)),
          ]),
        ),
      );

  Widget _growthBanner() => Container(
        constraints: const BoxConstraints(minHeight: 104),
        padding: const EdgeInsets.fromLTRB(16, 13, 14, 13),
        decoration: BoxDecoration(
            gradient: const LinearGradient(
                colors: [Color(0xFF10358D), Color(0xFF0D63DE)]),
            borderRadius: BorderRadius.circular(24)),
        child: Row(children: [
          Container(
              width: 62,
              height: 62,
              decoration: BoxDecoration(
                  color: Colors.white.withOpacity(.12), shape: BoxShape.circle),
              child:
                  const Icon(Icons.trending_up_rounded, color: gold, size: 39)),
          const SizedBox(width: 12),
          const Expanded(
              child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text('Grow Your Business',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                        color: Colors.white,
                        fontSize: 17,
                        fontWeight: FontWeight.w900)),
                SizedBox(height: 4),
                Text('Sell more with Shiv Special',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: Colors.white70, fontSize: 11)),
                SizedBox(height: 9),
                Text('Start Selling  →',
                    style: TextStyle(
                        color: navy,
                        fontSize: 12,
                        fontWeight: FontWeight.w900,
                        backgroundColor: gold)),
              ])),
        ]),
      );

  Widget _userAvatar(String name) {
    final avatar = widget.user['avatarUrl']?.toString() ?? '';
    return CircleAvatar(
      radius: 18,
      backgroundColor: Colors.white24,
      backgroundImage: avatar.isEmpty ? null : NetworkImage(avatar),
      child: avatar.isEmpty
          ? Text(name.isEmpty ? 'U' : name[0].toUpperCase(),
              style: const TextStyle(
                  color: Colors.white, fontWeight: FontWeight.w900))
          : null,
    );
  }

  Widget _roleHome(String name) => RefreshIndicator(
      color: blue,
      onRefresh: refresh,
      child: ListView(padding: EdgeInsets.zero, children: [
        Container(
          padding: const EdgeInsets.fromLTRB(20, 14, 20, 25),
          decoration: const BoxDecoration(
            gradient: LinearGradient(
              colors: [Color(0xFF0B45C3), Color(0xFF2285F3)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.vertical(bottom: Radius.circular(32)),
          ),
          child: SafeArea(
              bottom: false,
              child: Column(children: [
                Row(children: [
                  Container(
                      width: 45,
                      height: 45,
                      decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(14)),
                      child: ClipRRect(
                          borderRadius: BorderRadius.circular(14),
                          child: Image.asset(
                              'assets/images/shiv-special-namkeen-appicon.webp',
                              fit: BoxFit.cover))),
                  const SizedBox(width: 12),
                  Expanded(
                      child: Text(widget.user['role'] == 'customer' ? 'Customer Hub' : 'Seller Hub',
                          style: TextStyle(
                              color: Colors.white,
                              fontSize: 23,
                              fontWeight: FontWeight.w900))),
                  ValueListenableBuilder<List<CartLine>>(
                    valueListenable: CartStore.lines,
                    builder: (_, lines, __) => _headerIcon(
                      Icons.shopping_cart_outlined,
                      badge: lines.isNotEmpty ? '${CartStore.count}' : null,
                      onPressed: () {
                        if (lines.isEmpty) {
                          widget.onProducts();
                          return;
                        }
                        Navigator.push<void>(
                          context,
                          MaterialPageRoute(
                            builder: (_) => CartPage(
                              onOrderCompleted: widget.onOrders,
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                  const SizedBox(width: 2),
                  _inboxBell(),
                  const SizedBox(width: 3),
                  _userAvatar(name),
                ]),
                const SizedBox(height: 20),
                Container(
                    padding: const EdgeInsets.fromLTRB(18, 17, 10, 12),
                    decoration: BoxDecoration(
                        color: Colors.white.withOpacity(.13),
                        borderRadius: BorderRadius.circular(23),
                        border: Border.all(color: Colors.white24)),
                    child: Row(children: [
                      Expanded(
                          child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                            Text('Welcome back, $name!',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 21,
                                    fontWeight: FontWeight.w900)),
                            const SizedBox(height: 7),
                            Row(children: [
                              const Icon(Icons.verified_rounded,
                                  color: Color(0xFFFFD45A), size: 17),
                              const SizedBox(width: 5),
                              Text(widget.user['role'] == 'customer' ? 'Active customer' : 'Active seller',
                                  style: TextStyle(
                                      color: Colors.white70,
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700))
                            ]),
                            const SizedBox(height: 13),
                            Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 11, vertical: 7),
                                decoration: BoxDecoration(
                                    color: Colors.white,
                                    borderRadius: BorderRadius.circular(18)),
                                child: const Text('Shiv Special',
                                    style: TextStyle(
                                        color: navy,
                                        fontSize: 11,
                                        fontWeight: FontWeight.w800))),
                          ])),
                      SizedBox(
                          width: 105,
                          height: 108,
                          child: Stack(alignment: Alignment.center, children: [
                            Container(
                                width: 92,
                                height: 92,
                                decoration: const BoxDecoration(
                                    color: Color(0x3322B4FF),
                                    shape: BoxShape.circle)),
                            const Icon(Icons.storefront_rounded,
                                color: Color(0xFFFFD45A), size: 60),
                            Positioned(
                                bottom: 8,
                                child: Container(
                                    width: 67,
                                    height: 10,
                                    decoration: BoxDecoration(
                                        color: Colors.black26,
                                        borderRadius:
                                            BorderRadius.circular(10))))
                          ]))
                    ])),
                const SizedBox(height: 17),
              ])),
        ),
        Padding(
            padding: const EdgeInsets.fromLTRB(20, 22, 20, 30),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              _homeCategoriesAndProducts(),
              const SizedBox(height: 25),
              _sectionTitle('Quick Actions', null, null),
              const SizedBox(height: 12),
              Row(children: [
                Expanded(
                    child: _quick(
                        'Place Order',
                        'Browse products',
                        Icons.add_box_rounded,
                        const Color(0xFFE6F0FF),
                        widget.onProducts)),
                const SizedBox(width: 10),
                Expanded(
                    child: _quick(
                        'Track Orders',
                        'View status',
                        Icons.local_shipping_rounded,
                        const Color(0xFFE5F8EF),
                        widget.onOrders))
              ]),
              const SizedBox(height: 10),
              Row(children: [
                Expanded(
                    child: _quick(
                        'Order History',
                        'View past orders',
                        Icons.bar_chart_rounded,
                        const Color(0xFFFFF1DA),
                        widget.onOrders)),
                const SizedBox(width: 10),
                Expanded(
                    child: _quick(
                        'Manage Shop',
                        'Edit profile',
                        Icons.store_rounded,
                        const Color(0xFFF0E7FF),
                        widget.onSettings))
              ]),
              const SizedBox(height: 25),
              _ourBusinessesCard(),
              const SizedBox(height: 25),
            ]))
      ]));

  Widget _ourBusinessesCard() => Container(
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: const Color(0xFFE2E8F0))),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Our Two Businesses',
              style: TextStyle(
                  color: navy, fontSize: 16, fontWeight: FontWeight.w900)),
          const SizedBox(height: 4),
          const Text('Two FSSAI-registered food businesses in Samastipur, Bihar.',
              style: TextStyle(color: Colors.black54, fontSize: 12)),
          const SizedBox(height: 14),
          _businessRow(
              Icons.factory_rounded,
              'S.S Food and Company',
              'At-Chak Madhoul, P.O.-Motipur, Via-Tajpur, Samastipur-848130 (Bihar)',
              'FSSAI Reg. No. 20419331000278'),
          const SizedBox(height: 14),
          _businessRow(
              Icons.storefront_rounded,
              'Shiv Bhujia Bhandar',
              'Ahar Road, At-Chak Madhoul, P.O.-Motipur, Via-Tajpur, Samastipur-848130 (Bihar)',
              'FSSAI Reg. No. 10416330000067'),
        ]),
      );

  Widget _businessRow(IconData icon, String name, String address, String fssai) =>
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
                color: const Color(0xFFE8F5F0),
                borderRadius: BorderRadius.circular(12)),
            child: Icon(icon, color: const Color(0xFF047663), size: 22)),
        const SizedBox(width: 12),
        Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(name,
              style: const TextStyle(
                  color: navy, fontSize: 14, fontWeight: FontWeight.w900)),
          const SizedBox(height: 2),
          Text(address,
              style: const TextStyle(color: Colors.black54, fontSize: 12, height: 1.35)),
          const SizedBox(height: 4),
          Text(fssai,
              style: const TextStyle(
                  color: Color(0xFF047663),
                  fontSize: 12,
                  fontWeight: FontWeight.w800)),
        ])),
      ]);

  Widget _deliveryHome(String name) => RefreshIndicator(
        color: blue,
        onRefresh: refresh,
        child: ListView(padding: EdgeInsets.zero, children: [
          Container(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 24),
            decoration: const BoxDecoration(
                gradient: LinearGradient(
                    colors: [Color(0xFF063B4C), Color(0xFF0A8793)]),
                borderRadius:
                    BorderRadius.vertical(bottom: Radius.circular(30))),
            child: SafeArea(
                bottom: false,
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(children: [
                        _userAvatar(name),
                        const SizedBox(width: 12),
                        Expanded(
                            child: Text('Delivery Desk',
                                style: const TextStyle(
                                    color: Colors.white,
                                    fontSize: 24,
                                    fontWeight: FontWeight.w900))),
                        _inboxBell(),
                        _headerIcon(Icons.logout_rounded,
                            onPressed: widget.onLogout),
                      ]),
                      const SizedBox(height: 18),
                      Text('Namaste, $name',
                          style: const TextStyle(
                              color: Colors.white,
                              fontSize: 23,
                              fontWeight: FontWeight.w900)),
                      const SizedBox(height: 5),
                      const Text(
                          'Track, collect and complete deliveries safely.',
                          style: TextStyle(color: Colors.white70)),
                      const SizedBox(height: 18),
                      FutureBuilder<Map<String, dynamic>>(
                          future: roleOrdersSummary,
                          builder: (_, snap) {
                            if (!snap.hasData) {
                              return snap.hasError
                                  ? OutlinedButton(onPressed: refresh, child: const Text('Retry counts', style: TextStyle(color: Colors.white)))
                                  : const LinearProgressIndicator();
                            }
                            final active = snap.data?['activeCount'] ?? 0;
                            final done = snap.data?['deliveredCount'] ?? 0;
                            return Column(children: [
                              Row(children: [
                              Expanded(
                                  child: _retailerMetric('Active deliveries',
                                      '$active', Icons.local_shipping_rounded)),
                              const SizedBox(width: 10),
                              Expanded(
                                  child: _retailerMetric('Delivered', '$done',
                                      Icons.task_alt_rounded)),
                              ]),
                              const SizedBox(height: 10),
                              ReturnOrdersTile(
                                count: snap.data?['returnsCount'] ?? 0,
                                onTap: widget.onReturns ?? widget.onOrders,
                              ),
                            ]);
                          }),
                    ])),
          ),
          Padding(
              padding: const EdgeInsets.all(20),
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text('Today’s route',
                        style: TextStyle(
                            color: navy,
                            fontSize: 23,
                            fontWeight: FontWeight.w900)),
                    const SizedBox(height: 10),
                    Card(
                        child: ListTile(
                            onTap: widget.onOrders,
                            leading: const CircleAvatar(
                                backgroundColor: Color(0xFFE3F7F4),
                                child: Icon(Icons.route_rounded,
                                    color: Color(0xFF087F80))),
                            title: const Text('Open delivery queue',
                                style: TextStyle(fontWeight: FontWeight.w900)),
                            subtitle: const Text(
                                'Mark Out for delivery and Delivered with notes'),
                            trailing: const Icon(
                                Icons.arrow_forward_ios_rounded,
                                size: 17))),
                    const SizedBox(height: 14),
                    const Text(
                        'Status updates are recorded with exact date and time.',
                        style: TextStyle(color: Colors.black54)),
                  ])),
        ]),
      );

  Widget _retailerMetric(String label, String value, IconData icon) =>
      Container(
          padding: const EdgeInsets.fromLTRB(10, 12, 7, 11),
          decoration: BoxDecoration(
              color: Colors.white, borderRadius: BorderRadius.circular(16)),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(icon, color: blue, size: 22),
            const SizedBox(height: 7),
            Text(value,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    color: navy, fontSize: 17, fontWeight: FontWeight.w900)),
            Text(label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    color: Colors.black54,
                    fontSize: 9.5,
                    fontWeight: FontWeight.w700))
          ]));

  void _openShopForCategory(String cat) {
    if (widget.onOpenCategory != null) {
      widget.onOpenCategory!(cat);
    } else {
      widget.onProducts();
    }
  }

  Future<void> _openHomeProduct(Map<String, dynamic> p) async {
    final packs = p['packaging'] is List
        ? (p['packaging'] as List)
            .whereType<Map>()
            .where((x) => x['enabled'] != false)
            .toList()
        : <Map>[];
    final inStock = p['inStock'] != false;
    final pid = '${p['id'] ?? p['_id'] ?? ''}';
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheet) => Padding(
        padding: EdgeInsets.fromLTRB(
            18, 4, 18, MediaQuery.of(sheet).viewInsets.bottom + 20),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SizedBox(
                height: 180,
                width: double.infinity,
                child: Container(
                  decoration: BoxDecoration(
                    color: const Color(0xFFF1F6FF),
                    borderRadius: BorderRadius.circular(18),
                  ),
                  child: ProductPhoto(product: p, fit: BoxFit.contain),
                ),
              ),
              const SizedBox(height: 12),
              Row(children: [
                Expanded(
                  child: Text(
                    '${p['name'] ?? 'Product'}',
                    style: const TextStyle(
                        color: navy, fontSize: 20, fontWeight: FontWeight.w900),
                  ),
                ),
                if ('${p['category'] ?? ''}'.trim().isNotEmpty)
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: const Color(0xFFE5EEFF),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      '${p['category']}',
                      style: const TextStyle(
                          color: navy,
                          fontSize: 11,
                          fontWeight: FontWeight.w800),
                    ),
                  ),
              ]),
              if ('${p['description'] ?? ''}'.trim().isNotEmpty) ...[
                const SizedBox(height: 6),
                Text('${p['description']}',
                    style: const TextStyle(color: Colors.black54, fontSize: 13)),
              ],
              const SizedBox(height: 14),
              const Text('Select Pack to Add to Cart',
                  style: TextStyle(
                      color: navy, fontWeight: FontWeight.w800, fontSize: 14)),
              const SizedBox(height: 8),
              if (!inStock)
                const Text('Currently unavailable',
                    style: TextStyle(
                        color: Colors.red, fontWeight: FontWeight.w700))
              else if (packs.isEmpty)
                FilledButton(
                  onPressed: () {
                    Navigator.pop(sheet);
                    _openShopForCategory('${p['category'] ?? ''}');
                  },
                  child: const Text('View in Shop'),
                )
              else
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final pack in packs)
                      ActionChip(
                        avatar: const Icon(Icons.add_shopping_cart,
                            size: 17, color: navy),
                        label: Text(
                            '${pack['name']} • ${_money(pack['pricePaise'])}'),
                        onPressed: pid.isEmpty
                            ? null
                            : () {
                                CartStore.add(CartLine(
                                  deal: _deal(p),
                                  productId: pid,
                                  name: '${p['name'] ?? 'Product'}',
                                  packaging: '${pack['name']}',
                                  piecesPerPack:
                                      int.tryParse('${pack['units']}') ?? 1,
                                  quantity: 1,
                                  unitPricePaise:
                                      int.tryParse('${pack['pricePaise']}') ??
                                          0,
                                  imageUrl: '${p['imageUrl'] ?? ''}',
                                ));
                                Navigator.pop(sheet);
                                _snack(context,
                                    'Added ${p['name']} (${pack['name']}) to cart');
                              },
                      ),
                  ],
                ),
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                child: OutlinedButton(
                  onPressed: () {
                    Navigator.pop(sheet);
                    _openShopForCategory('${p['category'] ?? ''}');
                  },
                  child: const Text('Open Full Shop'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _homeProductCard(Map<String, dynamic> p) {
    final catLabel = '${p['category'] ?? ''}'.trim();
    return InkWell(
      onTap: () => unawaited(_openHomeProduct(p)),
      borderRadius: BorderRadius.circular(19),
      child: Container(
        padding: const EdgeInsets.all(10),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(19),
          boxShadow: const [
            BoxShadow(
                color: Color(0x160A3D90), blurRadius: 12, offset: Offset(0, 5))
          ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Stack(
                children: [
                  Container(
                    width: double.infinity,
                    decoration: BoxDecoration(
                      color: const Color(0xFFF1F6FF),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: ProductPhoto(
                        product: p, fit: BoxFit.contain, showArrows: false),
                  ),
                  if (catLabel.isNotEmpty)
                    Positioned(
                      left: 6,
                      top: 6,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 7, vertical: 3),
                        decoration: BoxDecoration(
                          color: Colors.white.withOpacity(.92),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: Text(
                          catLabel,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                              color: navy,
                              fontSize: 9.5,
                              fontWeight: FontWeight.w800),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Text(
              '${p['name'] ?? 'Product'}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(color: navy, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 3),
            Row(children: [
              Expanded(
                child: Text(
                  _startingPrice(p),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      color: blue, fontWeight: FontWeight.w900, fontSize: 12.5),
                ),
              ),
              Container(
                width: 26,
                height: 26,
                decoration: BoxDecoration(
                  color: const Color(0xFFE5EEFF),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: const Icon(Icons.add_shopping_cart_rounded,
                    color: navy, size: 15),
              ),
            ]),
          ],
        ),
      ),
    );
  }

  Widget _homeCategoryShelf(String title, List<Map<String, dynamic>> items,
          {String? categoryFilter}) =>
      Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(
              child: Text(
                title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    color: navy, fontSize: 18, fontWeight: FontWeight.w900),
              ),
            ),
            TextButton(
              onPressed: () => _openShopForCategory(categoryFilter ?? ''),
              child: Text(
                'View all (${items.length})',
                style: const TextStyle(fontWeight: FontWeight.w800),
              ),
            ),
          ]),
          const SizedBox(height: 8),
          SizedBox(
            height: 196,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: items.length,
              separatorBuilder: (_, __) => const SizedBox(width: 12),
              itemBuilder: (_, i) =>
                  SizedBox(width: 158, child: _homeProductCard(items[i])),
            ),
          ),
        ],
      );

  Widget _homeCategoriesAndProducts() => FutureBuilder<List<dynamic>>(
        future: Future.wait<dynamic>([homeCategories, products]),
        builder: (context, snap) {
          final cats = snap.hasData
              ? (snap.data![0] as List<Map<String, dynamic>>)
              : const <Map<String, dynamic>>[];
          final rawProducts = snap.hasData
              ? (snap.data![1] as List<dynamic>)
              : const <dynamic>[];
          final allItems = rawProducts
              .whereType<Map>()
              .map((e) => Map<String, dynamic>.from(e))
              .toList();

          if (!snap.hasData && snap.connectionState == ConnectionState.waiting) {
            return const Padding(
              padding: EdgeInsets.symmetric(vertical: 24),
              child: Center(child: CircularProgressIndicator()),
            );
          }

          if (selectedHomeCategory.isNotEmpty &&
              !cats.any((c) =>
                  '${c['name'] ?? ''}'.trim().toLowerCase() ==
                  selectedHomeCategory.toLowerCase())) {
            selectedHomeCategory = '';
          }

          final widgets = <Widget>[];

          if (cats.isNotEmpty) {
            widgets.add(Row(children: [
              Expanded(child: _sectionTitle('Categories', null, null)),
              TextButton(
                onPressed: () => _openShopForCategory(selectedHomeCategory),
                child: const Text('Open Shop'),
              ),
            ]));
            widgets.add(const SizedBox(height: 8));
            widgets.add(SizedBox(
              height: 44,
              child: ListView(
                scrollDirection: Axis.horizontal,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: Text('All (${allItems.length})'),
                      selected: selectedHomeCategory.isEmpty,
                      selectedColor: navy,
                      labelStyle: TextStyle(
                        color:
                            selectedHomeCategory.isEmpty ? Colors.white : navy,
                        fontWeight: FontWeight.w800,
                      ),
                      onSelected: (_) =>
                          setState(() => selectedHomeCategory = ''),
                    ),
                  ),
                  for (final c in cats)
                    if ('${c['name'] ?? ''}'.trim().isNotEmpty)
                      Builder(builder: (_) {
                        final cname = '${c['name']}'.trim();
                        final cnt = allItems
                            .where((p) =>
                                '${p['category'] ?? ''}'
                                    .trim()
                                    .toLowerCase() ==
                                cname.toLowerCase())
                            .length;
                        final isSelected = selectedHomeCategory.toLowerCase() ==
                            cname.toLowerCase();
                        return Padding(
                          padding: const EdgeInsets.only(right: 8),
                          child: ChoiceChip(
                            label: Text(cnt > 0 ? '$cname ($cnt)' : cname),
                            selected: isSelected,
                            selectedColor: navy,
                            labelStyle: TextStyle(
                              color: isSelected ? Colors.white : navy,
                              fontWeight: FontWeight.w800,
                            ),
                            onSelected: (_) => setState(() {
                              selectedHomeCategory = isSelected ? '' : cname;
                            }),
                          ),
                        );
                      }),
                ],
              ),
            ));
            widgets.add(const SizedBox(height: 16));
          }

          if (allItems.isEmpty) {
            widgets.add(_homeAction(
                'Browse products',
                'Choose products and add them to your cart',
                Icons.storefront_rounded,
                widget.onProducts));
            return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: widgets);
          }

          if (selectedHomeCategory.isNotEmpty) {
            final filtered = allItems
                .where((p) =>
                    '${p['category'] ?? ''}'.trim().toLowerCase() ==
                    selectedHomeCategory.toLowerCase())
                .toList();
            widgets.add(Row(children: [
              Expanded(
                child: Text(
                  selectedHomeCategory,
                  style: const TextStyle(
                      color: navy, fontSize: 19, fontWeight: FontWeight.w900),
                ),
              ),
              TextButton(
                onPressed: () => _openShopForCategory(selectedHomeCategory),
                child: const Text('Shop all →'),
              ),
            ]));
            widgets.add(const SizedBox(height: 8));
            if (filtered.isEmpty) {
              widgets.add(Container(
                width: double.infinity,
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(18),
                ),
                child: Text(
                  '"$selectedHomeCategory" category me abhi koi product nahi hai.',
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.black54),
                ),
              ));
            } else {
              widgets.add(GridView.builder(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                itemCount: filtered.length,
                gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                  crossAxisCount: 2,
                  crossAxisSpacing: 12,
                  mainAxisSpacing: 12,
                  childAspectRatio: 0.78,
                ),
                itemBuilder: (_, i) => _homeProductCard(filtered[i]),
              ));
            }
            return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: widgets);
          }

          // "All" view: show a dedicated shelf for every Admin category with products,
          // followed by any remaining products so 100% of items appear on Home!
          final matchedIds = <String>{};
          var shelvesAdded = 0;
          for (final c in cats) {
            final cname = '${c['name'] ?? ''}'.trim();
            if (cname.isEmpty) continue;
            final group = allItems
                .where((p) =>
                    '${p['category'] ?? ''}'.trim().toLowerCase() ==
                    cname.toLowerCase())
                .toList();
            if (group.isEmpty) continue;
            for (final p in group) {
              final pid = '${p['id'] ?? p['_id'] ?? p['name']}';
              matchedIds.add(pid);
            }
            if (shelvesAdded > 0) widgets.add(const SizedBox(height: 18));
            widgets.add(
                _homeCategoryShelf(cname, group, categoryFilter: cname));
            shelvesAdded++;
          }

          final remaining = allItems
              .where((p) => !matchedIds.contains('${p['id'] ?? p['_id'] ?? p['name']}'))
              .toList();
          if (remaining.isNotEmpty) {
            if (shelvesAdded > 0) widgets.add(const SizedBox(height: 18));
            widgets.add(_homeCategoryShelf(
                shelvesAdded > 0 ? 'More Products' : 'Shop Products',
                remaining));
          }

          return Column(
              crossAxisAlignment: CrossAxisAlignment.start, children: widgets);
        },
      );

  Widget _retailerStat(
          String label, Future<List<dynamic>> source, IconData icon) =>
      FutureBuilder<List<dynamic>>(
          future: source,
          builder: (_, snapshot) => Container(
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                  color: Colors.white.withOpacity(.14),
                  borderRadius: BorderRadius.circular(17)),
              child: Row(children: [
                Icon(icon, color: gold, size: 25),
                const SizedBox(width: 9),
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('${snapshot.data?.length ?? 0}',
                      style: const TextStyle(
                          color: Colors.white,
                          fontSize: 21,
                          fontWeight: FontWeight.w900)),
                  Text(label,
                      style:
                          const TextStyle(color: Colors.white70, fontSize: 11))
                ])
              ])));

  Widget _benefit(IconData icon, String label) => Container(
      padding: const EdgeInsets.symmetric(vertical: 15, horizontal: 8),
      decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(17),
          boxShadow: const [
            BoxShadow(
                color: Color(0x120A3D90), blurRadius: 10, offset: Offset(0, 4))
          ]),
      child: Column(children: [
        Icon(icon, color: blue, size: 25),
        const SizedBox(height: 7),
        Text(label,
            textAlign: TextAlign.center,
            style: const TextStyle(
                color: navy, fontSize: 11, fontWeight: FontWeight.w800))
      ]));

  Widget _homeAction(
          String title, String detail, IconData icon, VoidCallback action) =>
      Card(
          child: ListTile(
              onTap: action,
              contentPadding:
                  const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              leading: CircleAvatar(
                  backgroundColor: const Color(0xFFEAF2FF),
                  child: Icon(icon, color: navy)),
              title: Text(title,
                  style: const TextStyle(fontWeight: FontWeight.w800)),
              subtitle: Text(detail),
              trailing: const Icon(Icons.chevron_right)));
}

String _money(dynamic paise) =>
    '₹${((num.tryParse('$paise') ?? 0) / 100).toStringAsFixed(0)}';
String _moneyFmt(dynamic paise) =>
    '₹${((num.tryParse('$paise') ?? 0) / 100).toStringAsFixed(2)}';
String _dateTimeLabel(dynamic value) {
  final date = DateTime.tryParse('$value')?.toLocal();
  if (date == null) return '';
  final day = '${date.day}'.padLeft(2, '0');
  final month = '${date.month}'.padLeft(2, '0');
  final hour = date.hour % 12 == 0 ? 12 : date.hour % 12;
  final minute = '${date.minute}'.padLeft(2, '0');
  return '$day/$month/${date.year}  $hour:$minute ${date.hour >= 12 ? 'PM' : 'AM'}';
}

Color _orderStatusColor(String status) {
  switch (status.toLowerCase()) {
    case 'confirmed':
    case 'delivered':
      return Colors.green.shade700;
    case 'packing_assigned':
      return Colors.deepPurple.shade600;
    case 'packed':
    case 'dispatched':
      return blue;
    case 'payment_pending':
      return Colors.orange.shade800;
    case 'cancelled':
      return Colors.red.shade700;
    default:
      return Colors.amber.shade800;
  }
}

String _startingPrice(dynamic product) {
  final p = product is Map ? product : <String, dynamic>{};
  final packs = p['packaging'];
  if (packs is List && packs.isNotEmpty && packs.first is Map)
    return 'From ${_money(packs.first['pricePaise'])}';
  return _money(p['mrpPaise']);
}

class ProfilePage extends StatefulWidget {
  const ProfilePage({super.key, required this.user, required this.onSaved});
  final Map<String, dynamic> user;
  final ValueChanged<Map<String, dynamic>> onSaved;
  @override
  State<ProfilePage> createState() => _ProfilePageState();
}

class _ProfilePageState extends State<ProfilePage> {
  late final name = TextEditingController(text: '${widget.user['name'] ?? ''}');
  late final phone =
      TextEditingController(text: '${widget.user['phone'] ?? ''}');
  late final city = TextEditingController(text: '${widget.user['city'] ?? ''}');
  late final address =
      TextEditingController(text: '${widget.user['address'] ?? ''}');
  late String? avatar = widget.user['avatarUrl']?.toString();
  bool saving = false;
  bool requestingDeletion = false;
  Map<String, dynamic>? deletionRequest;
  Map<String, dynamic> support = {'phone': defaultSupportPhone, 'email': ''};
  String? error;
  @override
  void initState() {
    super.initState();
    final existing = widget.user['deletionRequest'];
    if (existing is Map) deletionRequest = Map<String, dynamic>.from(existing);
    _loadSupport();
  }

  Future<void> _loadSupport() async {
    try {
      final data = await Api.supportContact();
      if (mounted) setState(() => support = data);
    } catch (_) {
      // Keep the built-in default support number when the server is unreachable.
    }
  }
  @override
  void dispose() {
    name.dispose();
    phone.dispose();
    city.dispose();
    address.dispose();
    super.dispose();
  }

  Future<void> save() async {
    setState(() {
      saving = true;
      error = null;
    });
    try {
      final payload = <String, dynamic>{
        'name': name.text.trim(),
        'phone': phone.text.trim(),
        'city':city.text.trim(),
        'address': address.text.trim()
      };
      if (avatar != null) payload['avatarUrl'] = avatar;
      final d = await Api.updateMe(payload);
      final updated = Map<String, dynamic>.from(d['user'] ?? d);
      widget.onSaved({...widget.user, ...updated});
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Profile updated')));
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  Future<void> pickAvatar() async {
    try {
      final file = await ImagePicker()
          .pickImage(source: ImageSource.gallery, imageQuality: 82);
      if (file == null) return;
      setState(() => saving = true);
      avatar = await Api.upload(file, folder: 'profiles');
      if (mounted) setState(() {});
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  Future<void> requestAccountDeletion() async {
    final role = switch ('${widget.user['role'] ?? ''}') {
      'delivery' => 'Delivery Partner',
      'customer' => 'Customer',
      'supplier' => 'Supplier / Farmhouse',
      _ => 'Seller',
    };
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Request account deletion?'),
        content: Text(
          'This sends a deletion request for your $role account using your registered mobile number. Your account will not be deleted immediately. After verification, we aim to process the request within 30 days. Order, payment, transaction, and business records may be retained where required by law or for accounting purposes.',
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel')),
          FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Send request')),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() {
      requestingDeletion = true;
      error = null;
    });
    try {
      final result = await Api.requestAccountDeletion();
      if (!mounted) return;
      setState(() {
        deletionRequest = Map<String, dynamic>.from(result['deletionRequest'] as Map);
      });
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Account deletion request submitted')));
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => requestingDeletion = false);
    }
  }

  @override
  Widget build(BuildContext context) =>
      ListView(padding: const EdgeInsets.all(20), children: [
        Center(
            child: Column(children: [
          CircleAvatar(
              radius: 48,
              backgroundColor: const Color(0xFFDDEAF6),
              backgroundImage: avatar != null && avatar!.isNotEmpty
                  ? NetworkImage(avatar!)
                  : null,
              child: avatar == null || avatar!.isEmpty
                  ? const Icon(Icons.person, size: 50, color: navy)
                  : null),
          TextButton.icon(
              onPressed: saving ? null : pickAvatar,
              icon: const Icon(Icons.photo_camera_outlined),
              label: const Text('Change photo'))
        ])),
        _field(name, 'Full name', Icons.person_outline),
        const SizedBox(height: 12),
        _field(phone, 'Phone number', Icons.phone_outlined,
            type: TextInputType.phone),
        const SizedBox(height: 12),
        _field(city, 'City / town', Icons.location_city),
        const SizedBox(height: 12),
        _field(address, 'Delivery address', Icons.location_on_outlined,
            lines: 3),
        if (error != null)
          Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(error!, style: const TextStyle(color: Colors.red))),
        const SizedBox(height: 20),
        FilledButton.icon(
            onPressed: saving ? null : save,
            icon: saving
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2))
                : const Icon(Icons.save_outlined),
            label: const Text('Save profile')),
        const SizedBox(height: 28),
        const Divider(),
        const SizedBox(height: 12),
        Text('Customer support',
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
                  color: navy,
                  fontWeight: FontWeight.w700,
                )),
        const SizedBox(height: 6),
        Card(
            child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                  Row(children: [
                    const CircleAvatar(
                        backgroundColor: Color(0xFFEAF2FF),
                        child: Icon(Icons.support_agent_outlined, color: blue)),
                    const SizedBox(width: 12),
                    Expanded(
                        child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                          const Text('Need help with an order?',
                              style: TextStyle(fontWeight: FontWeight.w800)),
                          const SizedBox(height: 3),
                          Text(
                              'Call us directly or send an email. Support hours: 9 AM - 7 PM.',
                              style: TextStyle(
                                  color: Colors.black54, fontSize: 12)),
                        ])),
                  ]),
                  const SizedBox(height: 12),
                  SizedBox(
                      width: double.infinity,
                      child: FilledButton.icon(
                          style: FilledButton.styleFrom(backgroundColor: navy),
                          onPressed: () =>
                              _callPhone(context, '${support['phone'] ?? defaultSupportPhone}'),
                          icon: const Icon(Icons.call),
                          label:
                              Text('Call ${support['phone'] ?? defaultSupportPhone}'))),
                  if ('${support['email'] ?? ''}'.trim().isNotEmpty) ...[
                    const SizedBox(height: 8),
                    SizedBox(
                        width: double.infinity,
                        child: OutlinedButton.icon(
                            onPressed: () =>
                                _sendEmail(context, '${support['email']}'),
                            icon: const Icon(Icons.email_outlined),
                            label: Text('${support['email']}'))),
                  ],
                ]))),
        if (['retailer', 'customer', 'delivery'].contains(widget.user['role'])) ...[
          const SizedBox(height: 28),
          const Divider(),
          const SizedBox(height: 12),
          Text('Account deletion',
              style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    color: navy,
                    fontWeight: FontWeight.w700,
                  )),
          const SizedBox(height: 6),
          if (deletionRequest != null &&
              ['pending', 'processing'].contains(deletionRequest!['status']))
            Card(
              child: ListTile(
                leading: const Icon(Icons.hourglass_top, color: navy),
                title: Text(deletionRequest!['status'] == 'processing'
                    ? 'Deletion request processing'
                    : 'Deletion request submitted'),
                subtitle: const Text(
                    'We aim to process verified requests within 30 days. Some order or legal records may need to be retained.'),
              ),
            )
          else ...[
            const Text(
                'You can request deletion of your account and eligible personal data. Order, payment, transaction, and business records may be retained where legally required.'),
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: saving || requestingDeletion
                  ? null
                  : requestAccountDeletion,
              icon: requestingDeletion
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.delete_outline, color: Colors.red),
              label: Text(requestingDeletion
                  ? 'Submitting request…'
                  : 'Request account deletion'),
              style: OutlinedButton.styleFrom(foregroundColor: Colors.red),
            ),
          ],
        ],
      ]);
  Widget _field(TextEditingController c, String label, IconData icon,
          {TextInputType? type, int lines = 1}) =>
      TextField(
          controller: c,
          keyboardType: type,
          maxLines: lines,
          decoration:
              InputDecoration(labelText: label, prefixIcon: Icon(icon)));
}

class FinancePage extends StatefulWidget {
  const FinancePage({super.key});
  @override
  State<FinancePage> createState() => _FinancePageState();
}

class _FinancePageState extends State<FinancePage> {
  late Future<Map<String, dynamic>> future = Api.adminFinanceSummary();

  Future<void> refresh() async {
    setState(() => future = Api.adminFinanceSummary());
    await future;
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: const Text('Finance'),
          backgroundColor: navy,
          foregroundColor: Colors.white),
      body: FutureBuilder<Map<String, dynamic>>(
        future: future,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting) {
            return const Center(child: CircularProgressIndicator());
          }
          if (snapshot.hasError) {
            return _state('Finance unavailable', snapshot.error.toString(),
                onRetry: refresh);
          }
          final summary = snapshot.data ?? {};
          return RefreshIndicator(
            onRefresh: refresh,
            child: ListView(padding: const EdgeInsets.all(18), children: [
              Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(
                    gradient: const LinearGradient(
                        colors: [Color(0xFF082D65), Color(0xFF1769AA)]),
                    borderRadius: BorderRadius.circular(22)),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Delivered revenue',
                          style: TextStyle(color: Colors.white70)),
                      const SizedBox(height: 6),
                      Text(_money(summary['deliveredPaise'] ?? 0),
                          style: const TextStyle(
                              color: Colors.white,
                              fontWeight: FontWeight.w900,
                              fontSize: 32)),
                      const SizedBox(height: 4),
                      Text(
                          'Recognized from ${summary['deliveredCount'] ?? 0} delivered orders',
                          style: const TextStyle(color: Colors.white70))
                    ]),
              ),
              const SizedBox(height: 18),
              Container(
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                    color: const Color(0xFFE8F8F1),
                    borderRadius: BorderRadius.circular(18)),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Net collected revenue',
                          style: TextStyle(
                              color: navy, fontWeight: FontWeight.w800)),
                      const SizedBox(height: 4),
                      Text(_moneyFmt(summary['netCollectedPaise'] ?? 0),
                          style: const TextStyle(
                              color: Color(0xFF2F8F64),
                              fontSize: 28,
                              fontWeight: FontWeight.w900)),
                      const SizedBox(height: 4),
                      const Text(
                          'Online collections + collected COD − completed refunds (online + cash). Net collection is not business profit.',
                          style: TextStyle(color: Colors.black54, fontSize: 11, height: 1.4)),
                    ]),
              ),
              const SizedBox(height: 18),
              const Text('Collections and refunds',
                  style: TextStyle(
                      fontSize: 19, fontWeight: FontWeight.w800, color: navy)),
              const SizedBox(height: 10),
              Wrap(spacing: 10, runSpacing: 10, children: [
                _financeMetric(
                    'Online collected',
                    _money(summary['onlineCollectedPaise'] ?? 0),
                    Icons.account_balance_wallet_outlined,
                    const Color(0xFFEAF2FF)),
                _financeMetric(
                    'COD collected (cash)',
                    _money(summary['cashCollectedPaise'] ?? 0),
                    Icons.payments_outlined,
                    const Color(0xFFE8F8F1)),
                _financeMetric(
                    'COD outstanding',
                    _money(summary['codOutstandingPaise'] ?? 0),
                    Icons.pending_actions_outlined,
                    const Color(0xFFFFF4D5)),
                _financeMetric(
                    'Pending refunds',
                    _money(summary['pendingRefundPaise'] ?? 0),
                    Icons.hourglass_top_rounded,
                    const Color(0xFFF0E1FF)),
                _financeMetric(
                    'Online refunds',
                    _money(summary['successfulOnlineRefundPaise'] ?? 0),
                    Icons.replay_rounded,
                    const Color(0xFFFFEEEE)),
                _financeMetric(
                    'Cash refunds',
                    _money(summary['completedCashRefundPaise'] ?? 0),
                    Icons.currency_rupee_rounded,
                    const Color(0xFFFFE8D9)),
              ]),
              const SizedBox(height: 16),
              const Text('Sales and orders',
                  style: TextStyle(
                      fontSize: 19, fontWeight: FontWeight.w800, color: navy)),
              const SizedBox(height: 10),
              Wrap(spacing: 10, runSpacing: 10, children: [
                _financeMetric(
                    'Pieces delivered',
                    '${summary['deliveredPieces'] ?? 0}',
                    Icons.inventory_2_outlined,
                    const Color(0xFFEAF2FF)),
                _financeMetric(
                    'Cancelled value',
                    _money(summary['cancelledPaise'] ?? 0),
                    Icons.cancel_outlined,
                    const Color(0xFFFFEEEE)),
                _financeMetric(
                    'Cancelled orders',
                    '${summary['cancelledCount'] ?? 0}',
                    Icons.receipt_long_outlined,
                    const Color(0xFFFFF4D5)),
                _financeMetric(
                    'Pending value',
                    _money(summary['pendingPaise'] ?? 0),
                    Icons.pending_actions_outlined,
                    const Color(0xFFE8F8F1)),
                _financeMetric(
                    'Pending orders',
                    '${summary['pendingCount'] ?? 0}',
                    Icons.hourglass_top_rounded,
                    const Color(0xFFEAF2FF)),
              ]),
              const SizedBox(height: 16),
              const Text(
                  'Only verified online collections and actually-collected COD payments count as collected revenue. Pending and failed payments are never counted; pending refunds are a separate liability.',
                  style: TextStyle(color: Colors.black54, height: 1.4))
            ]),
          );
        },
      ));

  Widget _financeMetric(
          String label, String value, IconData icon, Color color) =>
      SizedBox(
        width: (MediaQuery.sizeOf(context).width - 46) / 2,
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
              color: color, borderRadius: BorderRadius.circular(18)),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(icon, color: navy),
            const SizedBox(height: 8),
            Text(value,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    color: navy, fontSize: 18, fontWeight: FontWeight.w800)),
            Text(label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12, color: Colors.black54))
          ]),
        ),
      );
}

class RefundsManagementPage extends StatefulWidget {
  const RefundsManagementPage({super.key});
  @override
  State<RefundsManagementPage> createState() => _RefundsManagementPageState();
}

class _RefundsManagementPageState extends State<RefundsManagementPage> {
  static const tabs = [
    ('all', 'All'),
    ('pending', 'Pending'),
    ('online', 'Online'),
    ('cash', 'Cash'),
    ('successful', 'Successful'),
    ('failed', 'Rejected'),
    ('awaiting_receipt', 'Awaiting Receipt'),
    ('awaiting_cash', 'Awaiting Cash'),
    ('manual_review', 'Under Review'),
    ('history', 'History'),
  ];
  String tab = 'all';
  String range = '';
  Map<String, dynamic>? summary;
  List<dynamic> records = [];
  bool loading = false;
  String? error;

  @override
  void initState() {
    super.initState();
    unawaited(refresh());
  }

  Future<void> refresh() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        Api.adminRefundsSummary(),
        Api.adminRefundRecords(tab: tab, range: range),
      ]);
      if (!mounted) return;
      setState(() {
        summary = results[0] as Map<String, dynamic>;
        records = results[1] as List<dynamic>;
        loading = false;
      });
    } catch (e) {
      if (mounted) setState(() { error = '$e'; loading = false; });
    }
  }

  String _money(dynamic paise) => _moneyFmt(paise);

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: const Text('Refund Management'),
          backgroundColor: navy,
          foregroundColor: Colors.white),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final (key, label) in tabs)
              ChoiceChip(
                  label: Text(label),
                  selected: tab == key,
                  onSelected: (_) {
                    setState(() => tab = key);
                    unawaited(refresh());
                  }),
          ]),
          const SizedBox(height: 14),
          if (summary != null) ..._summaryCards(summary!),
          const SizedBox(height: 14),
          if (loading) const Center(child: Padding(padding: EdgeInsets.all(30), child: CircularProgressIndicator())),
          if (error != null)
              Padding(
                  padding: const EdgeInsets.all(14),
                  child: Text(error!,
                      style: const TextStyle(color: Colors.redAccent))),
          if (!loading && error == null)
            ...(records.isEmpty
                ? [
                    const Padding(
                        padding: EdgeInsets.all(30),
                        child: Center(
                            child: Text('No refunds match the selected filters.',
                                style: TextStyle(color: Colors.black54))))
                  ]
                : records
                    .whereType<Map>()
                    .map(_refundTile)
                    .cast<Widget>()
                    .toList()),
        ]),
      ),
    );

  List<Widget> _summaryCards(Map<String, dynamic> s) {
    final cards = [
      ('Total refunds', _money(s['totalRefundPaise'])),
      ('Today', _money(s['todayRefundPaise'])),
      ('This month', _money(s['monthRefundPaise'])),
      ('Pending', _money(s['pendingRefundPaise'])),
      ('Successful', _money(s['successfulRefundPaise'])),
      ('Failed', _money(s['failedRefundPaise'])),
      ('Online refunds', _money(s['onlineRefundPaise'])),
      ('Cash refunds', _money(s['cashRefundPaise'])),
      ('Return requests', '${s['totalReturnRequests'] ?? 0}'),
      ('Awaiting receipt', '${s['awaitingProductReceipt'] ?? 0}'),
      ('Awaiting cash refund', '${s['awaitingCashRefund'] ?? 0}'),
      ('Under review', '${s['refundsUnderReview'] ?? 0}'),
    ];
    return [
      SizedBox(
          height: 120,
          child: ListView.separated(
              scrollDirection: Axis.horizontal,
              itemCount: cards.length,
              separatorBuilder: (_, __) => const SizedBox(width: 10),
              itemBuilder: (_, i) => Container(
                  width: 150,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                      color: const Color(0xFFEAF2FF),
                      borderRadius: BorderRadius.circular(16)),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(cards[i].$2,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                color: navy,
                                fontSize: 17,
                                fontWeight: FontWeight.w900)),
                        const Spacer(),
                        Text(cards[i].$1,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                fontSize: 11, color: Colors.black54)),
                      ]))))
    ];
  }

  Widget _refundTile(dynamic r) {
    final m = r is Map ? r : <dynamic, dynamic>{};
    final status = '${m['status'] ?? ''}'.replaceAll('_', ' ');
    final online = '${m['refundMethod'] ?? ''}' == 'online';
    final awaitingCash = ['received','refund_pending'].contains(m['status']) && m['refundMethod'] == 'cash';
    return Card(
        margin: const EdgeInsets.only(bottom: 10),
        child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    Expanded(
                        child: Text(
                            '${m['refundReference'] ?? m['orderNumber'] ?? 'Refund'}',
                            style: const TextStyle(
                                fontWeight: FontWeight.w900, color: navy))),
                    Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                            color: ['refunded', 'paid'].contains(status)
                                ? const Color(0xFFE8F8F1)
                                : status == 'rejected'
                                    ? const Color(0xFFFFEEEE)
                                    : const Color(0xFFFFF7DF),
                            borderRadius: BorderRadius.circular(20)),
                        child: Text(status,
                            style: const TextStyle(
                                fontSize: 11, fontWeight: FontWeight.w800))),
                  ]),
                  const SizedBox(height: 6),
                  Text(
                      'Order ${m['orderNumber'] ?? ''} · ${m['customerName'] ?? ''} · ${m['customerPhoneMasked'] ?? ''}',
                      style: const TextStyle(
                          fontWeight: FontWeight.w700, fontSize: 13)),
                  const SizedBox(height: 4),
                  Text(
                      '${online ? 'Original payment source (Cashfree)' : 'Cash refund'} · ${m['originalPaymentMethod'] ?? ''}',
                      style:
                          const TextStyle(fontSize: 12, color: Colors.black54)),
                  if ('${m['returnReason'] ?? ''}'.isNotEmpty)
                    Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text('Reason: ${m['returnReason']}',
                            style: const TextStyle(
                                fontSize: 12, color: Colors.black54))),
                  if ('${m['processedByAdmin'] is Map ? m['processedByAdmin']['name'] : ''}'
                          .isNotEmpty)
                    Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                            'Processed by ${m['processedByAdmin']['name']}',
                            style: const TextStyle(
                                fontSize: 12, color: Colors.black54))),
                  const SizedBox(height: 8),
                  Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                    Text(_money(m['refundAmountPaise']),
                        style: const TextStyle(
                            fontWeight: FontWeight.w900,
                            color: navy,
                            fontSize: 16)),
                    if (awaitingCash)
                      FilledButton.icon(
                          style: FilledButton.styleFrom(
                              backgroundColor: Colors.green.shade700),
                          onPressed: () => _confirmCash(m),
                          icon: const Icon(Icons.payments_outlined, size: 18),
                          label: const Text('Mark Cash Refund as Paid',
                              style: TextStyle(fontSize: 12))),
                  ]),
                ])));
  }

  bool _confirming = false;
  Future<void> _confirmCash(Map r) async {
    if (_confirming) return;
    _confirming = true;
    try {
      if (await markCashPaid(context, '${r['orderId']}', '${r['orderNumber']}',
          '${r['customerName'] ?? 'Customer'}', _money(r['refundAmountPaise'])) && mounted) {
        await refresh();
      }
    } finally {
      _confirming = false;
    }
  }
}

class MissingCollection implements Exception {
  const MissingCollection(this.amount);
  final int amount;
}

Future<bool> confirmCollection(BuildContext context, String number, dynamic amount,
    {bool delivery = false}) async {
  return await showDialog<bool>(
    context: context,
    builder: (c) => AlertDialog(
      title: const Text('Confirm COD collection'),
      content: SingleChildScrollView(child: Text(
        'Order $number\n\nWas the full ${_moneyFmt(amount)} collected in cash at delivery? '
        'Confirm only after checking the payment. '
        '${delivery ? 'This will mark the order delivered.' : 'This records the original payment. Refund confirmation is separate.'}')),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Cash was collected')),
      ],
    ),
  ) == true;
}

Future<bool> markCashPaid(BuildContext context, String id, String number,
    String name, String amount) async {
  var note = '';
  try {
    for (var attempt = 0; attempt < 2; attempt++) {
      if (!context.mounted) return false;
      final paid = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
          title: const Text('Mark Cash Refund as Paid'),
          content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Order $number\n$name • Cash on delivery'),
              const SizedBox(height: 12),
              Text('Confirm only if you already handed $amount back to the customer. This records your admin ID and time. It cannot be undone.'),
              TextFormField(initialValue: note, maxLength: 300,
                  onChanged: (value) => note = value,
                  decoration: const InputDecoration(labelText: 'Admin note (optional)')),
            ])),
          actions: [
            TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(c, true), child: const Text('Confirm Cash Refund')),
          ],
        ),
      );
      if (paid != true || !context.mounted) return false;
      try {
        final updated = await Api.confirmCashRefund(id, note: note.trim());
        if (updated['returnRequest']?['status'] != 'paid') {
          throw ApiException('Refund status not confirmed. Refresh the order.');
        }
        if (context.mounted) _snack(context, 'Cash refund marked as paid');
        return true;
      } on MissingCollection catch (e) {
        if (attempt != 0) throw ApiException('Cash collection still unverified. Refresh the order.');
        if (!context.mounted || !await confirmCollection(context, number, e.amount)) return false;
        await Api.recordCollection(id, e.amount);
      }
    }
  } catch (e) {
    if (context.mounted) _snack(context, '$e');
  }
  return false;
}

class OrdersPage extends StatefulWidget {
  const OrdersPage(
      {super.key, this.deliveryMode = false, this.adminMode = false,
       this.initialReturns = false});
  final bool initialReturns;
  final bool deliveryMode;
  final bool adminMode;
  @override
  State<OrdersPage> createState() => _OrdersPageState();
}

class InvoiceService {
  static Future<void> download(Map order) async {
    final invoiceNo =
        '${order['orderNo'] ?? order['orderNumber'] ?? order['id'] ?? order['_id'] ?? 'ORDER'}';
    final items = order['items'] is List ? order['items'] as List : const [];
    final retailer =
        order['retailer'] is Map ? order['retailer'] as Map : const {};
    final created = _dateTimeLabel(order['createdAt']);
    final totalPaise = num.tryParse('${order['totalPaise'] ?? 0}') ?? 0;
    final document = pw.Document();
    final navyPdf = pdf.PdfColor.fromInt(0xFF092F66);
    final bluePdf = pdf.PdfColor.fromInt(0xFF1769AA);
    // The PDF package's default font does not contain the ₹ glyph and renders
    // it as a square. Use an ASCII-safe currency label in generated invoices.
    String money(dynamic paise) =>
        'Rs. ${((num.tryParse('$paise') ?? 0) / 100).toStringAsFixed(2)}';
    document.addPage(pw.MultiPage(
      pageFormat: pdf.PdfPageFormat.a4,
      margin: const pw.EdgeInsets.all(34),
      build: (context) => [
        pw.Container(
          padding: const pw.EdgeInsets.all(18),
          decoration: pw.BoxDecoration(
              color: navyPdf, borderRadius: pw.BorderRadius.circular(8)),
          child: pw.Row(
              mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
              children: [
                pw.Column(
                    crossAxisAlignment: pw.CrossAxisAlignment.start,
                    children: [
                      pw.Text('SHIV SPECIAL',
                          style: pw.TextStyle(
                              color: pdf.PdfColors.white,
                              fontSize: 19,
                              fontWeight: pw.FontWeight.bold)),
                      pw.SizedBox(height: 5),
                      pw.Text('Wholesale Namkeen & Snacks',
                          style: pw.TextStyle(
                              color: pdf.PdfColors.white, fontSize: 9)),
                    ]),
                pw.Text('INVOICE',
                    style: pw.TextStyle(
                        color: pdf.PdfColors.white,
                        fontSize: 24,
                        fontWeight: pw.FontWeight.bold)),
              ]),
        ),
        pw.SizedBox(height: 20),
        pw.Row(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
            children: [
              pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.start,
                  children: [
                    pw.Text('BILL TO',
                        style: pw.TextStyle(
                            color: bluePdf,
                            fontSize: 9,
                            fontWeight: pw.FontWeight.bold)),
                    pw.SizedBox(height: 5),
                    pw.Text('${retailer['name'] ?? 'Seller'}',
                        style: pw.TextStyle(
                            fontSize: 13, fontWeight: pw.FontWeight.bold)),
                    if ('${retailer['phone'] ?? ''}'.trim().isNotEmpty)
                      pw.Text('${retailer['phone']}'),
                    if ('${retailer['address'] ?? ''}'.trim().isNotEmpty)
                      pw.SizedBox(
                          width: 230, child: pw.Text('${retailer['address']}')),
                  ]),
              pw.Column(
                  crossAxisAlignment: pw.CrossAxisAlignment.end,
                  children: [
                    pw.Text('Invoice No: $invoiceNo',
                        style: pw.TextStyle(fontWeight: pw.FontWeight.bold)),
                    pw.SizedBox(height: 4),
                    pw.Text('Date & Time: ${created.isEmpty ? '—' : created}'),
                    pw.Text(
                        'Payment: ${order['paymentMethod'] == 'upi' ? 'Online payment' : 'Cash on delivery'}'),
                    pw.Text(
                        'Status: ${'${order['status'] ?? 'pending'}'.toUpperCase()}'),
                  ]),
            ]),
        pw.SizedBox(height: 22),
        pw.Table.fromTextArray(
          headers: const [
            '#',
            'Item description',
            'Packaging',
            'Qty',
            'Unit price',
            'Amount'
          ],
          data: [
            for (var i = 0; i < items.length; i++)
              (() {
                final item = items[i] is Map ? items[i] as Map : const {};
                final qty = num.tryParse('${item['quantity'] ?? 1}') ?? 1;
                final unit =
                    num.tryParse('${item['unitPricePaise'] ?? 0}') ?? 0;
                return [
                  '${i + 1}',
                  '${item['name'] ?? 'Namkeen'}',
                  '${item['packaging'] ?? '—'}',
                  '$qty',
                  money(unit),
                  money(unit * qty)
                ];
              })(),
          ],
          headerStyle: pw.TextStyle(
              color: pdf.PdfColors.white,
              fontWeight: pw.FontWeight.bold,
              fontSize: 9),
          headerDecoration: pw.BoxDecoration(color: bluePdf),
          cellStyle: const pw.TextStyle(fontSize: 9),
          cellPadding:
              const pw.EdgeInsets.symmetric(horizontal: 7, vertical: 8),
          border: pw.TableBorder.all(color: pdf.PdfColors.grey300, width: .5),
        ),
        pw.SizedBox(height: 18),
        pw.Align(
            alignment: pw.Alignment.centerRight,
            child: pw.Container(
                width: 230,
                padding: const pw.EdgeInsets.all(12),
                decoration: pw.BoxDecoration(
                    color: pdf.PdfColors.grey100,
                    borderRadius: pw.BorderRadius.circular(6)),
                child: pw.Column(children: [
                  pw.Row(
                      mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                      children: [
                        pw.Text('Subtotal'),
                        pw.Text(money(totalPaise))
                      ]),
                  pw.Divider(),
                  pw.Row(
                      mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                      children: [
                        pw.Text('TOTAL',
                            style: pw.TextStyle(
                                fontWeight: pw.FontWeight.bold,
                                color: navyPdf)),
                        pw.Text(money(totalPaise),
                            style: pw.TextStyle(
                                fontWeight: pw.FontWeight.bold,
                                color: navyPdf,
                                fontSize: 15))
                      ]),
                ]))),
        pw.SizedBox(height: 30),
        pw.Divider(color: pdf.PdfColors.grey400),
        pw.Center(
            child: pw.Text(
                'Thank you for your business • This is a computer-generated invoice.',
                style:
                    pw.TextStyle(color: pdf.PdfColors.grey700, fontSize: 8))),
      ],
    ));
    final directory = await getApplicationDocumentsDirectory();
    final file = File('${directory.path}/Invoice-$invoiceNo.pdf');
    await file.writeAsBytes(await document.save());
    await Share.shareXFiles([XFile(file.path)],
        text: 'Shiv Special invoice $invoiceNo');
  }
}

class _OrdersPageState extends State<OrdersPage> {
  String orderSearch = '';
  late final TextEditingController _orderSearchController;
  Timer? _orderSearchTimer;
  late PagedFeed _feed = PagedFeed(_loadOrdersPage);
  Timer? _refreshTimer;
  int _summaryVersion = 0;
  final Set<String> _expandedOrders = <String>{};
  late int _tab = widget.initialReturns ? 1 : 0;
  Map<String,String> _routeFilters={};
  String _stage='';
  String? _dateFilter; // admin day view (yyyy-MM-dd); null = active work list
  Map<String, dynamic>? _daySummary;
  String? _checkingPaymentFor; // manual payment status check in progress

  @override
  void initState() {
    super.initState();
    if(widget.adminMode) _dateFilter=_dateOnly(DateTime.now().toUtc().add(const Duration(minutes:330)));
    _orderSearchController = TextEditingController();
    _refreshTimer = Timer.periodic(const Duration(seconds: 12), (_) {
      if (!mounted) return;
      if (!_feed.loading && _feed.items.length <= 10) {
        unawaited(refresh());
      } else {
        unawaited(_refreshDaySummary());
      }
    });
    unawaited(_feed.refresh());
    unawaited(_refreshDaySummary());
    if (!widget.adminMode && !widget.deliveryMode) WidgetsBinding.instance.addPostFrameCallback((_) => _showPendingScratch());
  }

  Future<void> _showPendingScratch() async {
    final prefs = await SharedPreferences.getInstance();
    final code = prefs.getString('pending_scratch_code');
    if (!mounted || code == null || code.isEmpty) return;
    final reward = prefs.getInt('pending_scratch_reward') ?? 0;
    await showDialog<void>(context: context, barrierDismissible: false, builder: (c) => ScratchRewardDialog(code: code, rewardPaise: reward));
    await prefs.remove('pending_scratch_code');
    await prefs.remove('pending_scratch_reward');
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    _orderSearchTimer?.cancel();
    _orderSearchController.dispose();
    _feed.dispose();
    super.dispose();
  }

  Future<void> refresh() async {
    unawaited(_refreshDaySummary());
    try {
      await _feed.refresh();
    } catch (_) {
      // Keep showing the last successful list during a brief network gap.
    }
  }

  void _orderSearchChanged(String value) {
    _orderSearchTimer?.cancel();
    _orderSearchTimer = Timer(const Duration(milliseconds: 350), () { if (!mounted) return; orderSearch = value.trim(); unawaited(refresh()); });
  }

  String _dateOnly(DateTime d) =>
      '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';

  void _applyFilters() {
    _feed.dispose();
    _feed = PagedFeed(_loadOrdersPage);
    setState(() {});
    unawaited(refresh());
  }

  Future<void> _refreshDaySummary() async {
    if (!widget.adminMode && !widget.deliveryMode) return;
    final version = ++_summaryVersion;
    final date = _dateFilter;
    try {
      final summary = await Api.ordersSummary(date: date,filters:_routeFilters);
      if (mounted && version == _summaryVersion) setState(() => _daySummary = summary);
    } catch (_) {
      // Summary is informational; ignore transient failures.
    }
  }

  void _selectTab(int index) {
    if (_tab == index) return;
    _tab = index;
    _applyFilters();
  }

  void _setToday() {
    final today = _dateOnly(DateTime.now().toUtc().add(const Duration(minutes:330)));
    if (_dateFilter == today) return;
    _dateFilter = today;
    _applyFilters();
  }

  void _clearDate() {
    if (_dateFilter == null) return;
    _stage='all';_dateFilter = null;
    _applyFilters();
  }

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
        context: context,
        initialDate: now,
        firstDate: DateTime(now.year - 3),
        lastDate: now);
    if (picked == null) return;
    final value = _dateOnly(picked);
    if (_dateFilter == value) return;
    _dateFilter = value;
    _applyFilters();
  }

  Future<PagedResponse> _loadOrdersPage(String? cursor) async {
    final scope = _tab == 1
        ? 'returns'
        : (widget.adminMode && _dateFilter != null ? 'all' : null);
    final date = widget.adminMode && _tab == 0 ? _dateFilter : null;
    var latest = await Api.ordersPage(cursor,
        search: widget.adminMode && _tab == 0 ? orderSearch : null,
        scope: widget.adminMode && _tab==0 && _stage!=''?'all':scope,
        filters:{..._routeFilters,if(_tab==0 && _stage!='' && _stage!='all') (_stage=='active'?'work':'stage'):_stage},
        date: date);
    if (cursor == null && !widget.adminMode && !widget.deliveryMode) {
      final pending = latest.items
          .where((o) => o is Map && '${o['status']}' == 'payment_pending')
          .toList();
      for (final order in pending) {
        final id = '${order['_id'] ?? order['id'] ?? ''}';
        if (id.isEmpty) continue;
        try {
          await Api.verifyCashfreePayment(id);
        } catch (_) {
          // Cashfree may still be processing; keep the safe pending order visible.
        }
      }
      if (pending.isNotEmpty) latest = await Api.ordersPage(null);
    }
    return latest;
  }

  @override
  Widget build(BuildContext context) => Column(children: [
    if (widget.adminMode || widget.deliveryMode)
      Padding(padding: const EdgeInsets.fromLTRB(16, 8, 16, 4), child: Row(children: [
        Expanded(child: ChoiceChip(label: Text(widget.deliveryMode ? 'Deliveries' : 'Orders'), selected: _tab == 0, onSelected: (_) => _selectTab(0))),
        const SizedBox(width: 8),
        Expanded(child: ChoiceChip(label: Text('Returns (${_daySummary?['openReturnsCount'] ?? _daySummary?['returnsCount'] ?? '…'})'), selected: _tab == 1, onSelected: (_) => _selectTab(1))),
      ])),
    if(widget.adminMode) SingleChildScrollView(scrollDirection:Axis.horizontal,padding:const EdgeInsets.symmetric(horizontal:12),child:Row(children:[
      ActionChip(avatar:const Icon(Icons.filter_alt_outlined,size:18),label:Text(_routeFilters.isEmpty?'State / City / Block':_routeFilters.values.join(' · ')),onPressed:() async{
        final chosen=await _chooseRoute(context,_routeFilters);
        if(mounted && chosen!=null){_routeFilters=chosen;_applyFilters();}
      }),
      if(_routeFilters.isNotEmpty)IconButton(icon:const Icon(Icons.clear),onPressed:(){_routeFilters={};_applyFilters();}),
      if(_tab==0)_adminDateRow(),
    ])),
    if (widget.adminMode && _tab == 0) ...[
      if (_daySummary != null) _daySummaryRow(),
      Padding(padding: const EdgeInsets.fromLTRB(16, 4, 16, 6), child: TextField(controller: _orderSearchController, onChanged: _orderSearchChanged, decoration: const InputDecoration(labelText: 'Search orders', hintText: 'Order number or product name', prefixIcon: Icon(Icons.search)))),
    ],
    Expanded(child: PagedListView(feed: _feed, emptyMessage: _tab == 1 ? 'Return pickup orders will appear here when assigned.' : 'When orders are available, they will appear here.', itemBuilder: (context, index) => _orderCard(_feed.items[index])))
  ]);

  Widget _adminDateRow() => Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 4),
      child: Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
        FilterChip(label: Text('Today · ${_dateOnly(DateTime.now().toUtc().add(const Duration(minutes:330)))}'), selected: _dateFilter == _dateOnly(DateTime.now().toUtc().add(const Duration(minutes:330))), onSelected: (_) => _setToday()),
        ActionChip(avatar: const Icon(Icons.calendar_month_outlined, size: 18, color: blue), label: const Text('Date chunein'), onPressed: _pickDate),
        if (_dateFilter != null && _dateFilter != _dateOnly(DateTime.now().toUtc().add(const Duration(minutes:330))))
          InputChip(label: Text(_dateFilter!), onDeleted: _clearDate),
        FilterChip(label:const Text('All dates'),selected:_dateFilter==null,onSelected:(_){_dateFilter=null;_stage='all';_applyFilters();}),
      ]));

  Widget _daySummaryRow() {
    final s = _daySummary ?? const <String, dynamic>{};
    Widget statChip(String label, dynamic value, Color color) => ActionChip(
        onPressed:(){if(label=='All returns'){_selectTab(1);return;}
          _stage=label=='Total'?'all':label.toLowerCase();_applyFilters();},
        avatar:(_stage==label.toLowerCase()||label=='Total' && (_stage=='all'||_stage.isEmpty))?const Icon(Icons.check,color:Colors.white,size:14):null,
        backgroundColor: color,
        label: Text('$label: ${value ?? 0}'),
        labelStyle: const TextStyle(color: Colors.white, fontSize: 10, fontWeight: FontWeight.w800),
        visualDensity: VisualDensity.compact);
    return Padding(
        padding: const EdgeInsets.fromLTRB(16, 2, 16, 4),
        child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              statChip('Total', s['totalCount'], navy),
              const SizedBox(width: 6),
              statChip('Active', s['activeCount'], Colors.orange.shade800),
              const SizedBox(width: 6),
              statChip('Dispatched', s['dispatchedCount'], Colors.indigo),
              const SizedBox(width: 6),
              statChip('Delivered', s['deliveredCount'], Colors.green.shade700),
              const SizedBox(width: 6),
              statChip('Cancelled', s['cancelledCount'], Colors.redAccent),
              const SizedBox(width: 6),
              statChip('All returns', s['returnsCount'], Colors.deepPurple),
            ])));
  }
  Widget _orderCard(dynamic data) {
    final o =
        data is Map ? Map<String, dynamic>.from(data) : <String, dynamic>{};
    final orderId = '${o['id'] ?? o['_id'] ?? ''}';
    final number = '${o['orderNo'] ?? o['orderNumber'] ?? orderId}';
    final status = '${o['status'] ?? 'pending'}';
    final total = _money(o['totalPaise'] ?? 0);
    final customer = o['retailer'] is Map
        ? '${o['retailer']['name'] ?? 'Seller'}'
        : 'Your order';
    final items = o['items'] is List ? o['items'] as List : const [];
    final first =
        items.isNotEmpty && items.first is Map ? items.first as Map : const {};
    final itemCount = items.fold<int>(0,
        (sum, item) => sum + (int.tryParse('${item['quantity'] ?? 1}') ?? 1));
    final returnRequest = o['returnRequest'] is Map
        ? Map<String, dynamic>.from(o['returnRequest'])
        : const <String, dynamic>{};
    final product = <String, dynamic>{
      'imageUrl': first['imageUrl'] ??
          (first['product'] is Map ? first['product']['imageUrl'] : null),
      'imageUrls': first['imageUrls'] ??
          (first['product'] is Map ? first['product']['imageUrls'] : null),
      'name': first['name']
    };
    final outerImage = items.length == 1
        ? SizedBox(
            width: 104,
            height: 104,
            child: ClipRRect(
                borderRadius: BorderRadius.circular(14),
                child: ProductPhoto(
                    product: product, fit: BoxFit.contain, showArrows: false)))
        : SizedBox(
            width: 78,
            height: 82,
            child: items.isEmpty
                ? ProductPhoto(
                    product: product, fit: BoxFit.contain, showArrows: false)
                : ListView.separated(
                    scrollDirection: Axis.horizontal,
                    itemCount: items.length > 4 ? 4 : items.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 4),
                    itemBuilder: (_, imageIndex) {
                      final raw = items[imageIndex] is Map
                          ? items[imageIndex] as Map
                          : const {};
                      final thumb = {
                        'imageUrl': raw['imageUrl'] ??
                            (raw['product'] is Map
                                ? raw['product']['imageUrl']
                                : null),
                        'imageUrls': raw['imageUrls'] ??
                            (raw['product'] is Map
                                ? raw['product']['imageUrls']
                                : null),
                        'name': raw['name']
                      };
                      return SizedBox(
                          width: 36,
                          height: 72,
                          child: ClipRRect(
                              borderRadius: BorderRadius.circular(9),
                              child: ProductPhoto(
                                  product: thumb,
                                  fit: BoxFit.contain,
                                  showArrows: false)));
                    }));
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () async {
          final changed = await Navigator.push<bool>(
              context,
              MaterialPageRoute(
                  builder: (_) => OrderDetailPage(
                      order: o,
                      adminMode: widget.adminMode,
                      deliveryMode: widget.deliveryMode)));
          if (changed == true) await refresh();
        },
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
            outerImage,
            const SizedBox(width: 12),
            Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                  Text(number,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          color: navy,
                          fontWeight: FontWeight.w900,
                          fontSize: 15)),
                  const SizedBox(height: 3),
                  if (widget.adminMode || widget.deliveryMode)
                    BuyerRoleLabel(o['retailer']),
                  if(widget.adminMode||widget.deliveryMode) Padding(padding:const EdgeInsets.symmetric(vertical:5),child:Text(_routeText(o['retailer']),style:const TextStyle(fontSize:12,color:navy,fontWeight:FontWeight.w600))),
                  Text(customer,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style:
                          const TextStyle(color: Colors.black54, fontSize: 12)),
                  const SizedBox(height: 7),
                  Text('${first['name'] ?? 'Order items'} • Qty $itemCount',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 7),
                  Wrap(spacing: 6, runSpacing: 4, children: [
                    CurrentOrderBadge(status, returnRequest),
                    Text(_dateTimeLabel(o['createdAt']),
                        style: const TextStyle(
                            color: Colors.black54, fontSize: 11))
                  ]),
                  if (widget.adminMode && o['supplier'] is Map)
                    Padding(
                      padding: const EdgeInsets.only(top: 5),
                      child: Row(children: [
                        Icon(Icons.factory_outlined,
                            size: 13, color: Colors.deepPurple.shade600),
                        const SizedBox(width: 4),
                        Expanded(
                          child: Text(
                            'Packing: ${'${o['supplier']['factoryName'] ?? ''}'.trim().isNotEmpty ? o['supplier']['factoryName'] : o['supplier']['name'] ?? 'Supplier'}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                color: Colors.deepPurple.shade700,
                                fontSize: 11,
                                fontWeight: FontWeight.w700),
                          ),
                        ),
                      ]),
                    ),
                ])),
            const SizedBox(width: 8),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text(total,
                  style: const TextStyle(
                      color: navy, fontWeight: FontWeight.w900, fontSize: 16)),
              if ((widget.adminMode || widget.deliveryMode) &&
                  o['retailer'] is Map &&
                  RegExp(r'^\+?[0-9]{6,15}$')
                      .hasMatch('${o['retailer']['phone'] ?? ''}'.trim()))
                IconButton(
                    tooltip: 'Call ${o['retailer']['name'] ?? 'customer'}',
                    visualDensity: VisualDensity.compact,
                    onPressed: () =>
                        _callPhone(context, '${o['retailer']['phone']}'),
                    icon: Icon(Icons.call, color: Colors.green.shade700)),
              const SizedBox(height: 4),
              const Icon(Icons.chevron_right_rounded, color: blue)
            ])
          ]),
          // Manual payment status check for online orders still verifying.
          if (status == 'payment_pending' &&
              '${o['paymentMethod'] ?? ''}' == 'upi' &&
              !widget.adminMode &&
              !widget.deliveryMode)
            Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Align(
                    alignment: Alignment.centerLeft,
                    child: TextButton.icon(
                        onPressed: _checkingPaymentFor == orderId
                            ? null
                            : () => _checkPaymentNow(orderId),
                        icon: const Icon(Icons.refresh, size: 18),
                        label: Text(
                            _checkingPaymentFor == orderId
                                ? 'Verifying payment…'
                                : 'Check payment status',
                            style: const TextStyle(fontSize: 12))))),
        ]),
        ),
      ),
    );
  }

  Future<void> _checkPaymentNow(String orderId) async {
    setState(() => _checkingPaymentFor = orderId);
    try {
      final result = await Api.verifyCashfreePayment(orderId);
      if (result['paid'] == true) {
        if (mounted) _snack(context, 'Payment confirmed for ${result['orderNo'] ?? 'your order'}');
        await refresh();
      }
    } catch (e) {
      if (mounted) {
        final message = '$e';
        _snack(context, message.contains('not completed') || message.contains('pending') || message.contains('verified')
            ? 'Payment is still being verified. If money was deducted, please do not pay again.'
            : message);
      }
    } finally {
      if (mounted) setState(() => _checkingPaymentFor = null);
    }
  }

  Widget _statusTimeline(Map o) {
    final stored =
        o['statusHistory'] is List ? o['statusHistory'] as List : const [];
    final events = stored.isNotEmpty
        ? stored
        : <dynamic>[
            {'status': 'pending', 'note': 'Order placed', 'at': o['createdAt']},
            if ('${o['status'] ?? 'pending'}' != 'pending')
              {
                'status': o['status'],
                'note': 'Current order status',
                'at': o['updatedAt'] ?? o['createdAt']
              },
          ];
    if (events.isEmpty) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Text('Order tracking',
          style: TextStyle(
              color: navy, fontWeight: FontWeight.w900, fontSize: 16)),
      const SizedBox(height: 8),
      for (var i = 0; i < events.length; i++)
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Column(children: [
            Icon(
                i == events.length - 1
                    ? Icons.radio_button_checked
                    : Icons.check_circle,
                color: _orderStatusColor('${events[i]['status']}'),
                size: 20),
            if (i < events.length - 1)
              Container(width: 2, height: 28, color: Colors.black12),
          ]),
          const SizedBox(width: 9),
          Expanded(
              child: Padding(
                  padding: const EdgeInsets.only(top: 1),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                            '${events[i]['status'] ?? ''}'
                                .replaceAll('_', ' ')
                                .toUpperCase(),
                            style: const TextStyle(
                                fontWeight: FontWeight.w800, color: navy)),
                        Text(_dateTimeLabel(events[i]['at']),
                            style: const TextStyle(
                                fontSize: 12, color: Colors.black54)),
                        if ('${events[i]['note'] ?? ''}'.trim().isNotEmpty)
                          Text('${events[i]['note']}',
                              style: const TextStyle(fontSize: 12)),
                      ]))),
        ]),
    ]);
  }
}

class ReturnOrdersTile extends StatelessWidget {
  const ReturnOrdersTile({super.key, required this.count, required this.onTap});
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
    color: const Color(0xFFF1ECFF),
    borderRadius: BorderRadius.circular(16),
    clipBehavior: Clip.antiAlias,
    child: InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
        child: Row(children: [
          const Icon(Icons.assignment_return_outlined, color: Colors.deepPurple),
          const SizedBox(width: 10),
          const Expanded(child: Text('Return Orders',
              style: TextStyle(color: navy, fontWeight: FontWeight.w800, fontSize: 16))),
          Text('$count', style: const TextStyle(color: Colors.deepPurple,
              fontWeight: FontWeight.w900, fontSize: 22)),
          const Icon(Icons.chevron_right, color: Colors.deepPurple),
        ]),
      ),
    ),
  );
}

class CurrentOrderBadge extends StatelessWidget {
  const CurrentOrderBadge(this.status, this.request, {super.key});
  final String status;
  final Map request;

  @override
  Widget build(BuildContext context) {
    final stage = '${request['status'] ?? 'none'}'.trim();
    final returning = stage.isNotEmpty && stage != 'none';
    final label = switch (stage) {
      'none' || '' => status == 'payment_pending'
          ? 'PAYMENT VERIFYING' : _orderDisplayStatus(status),
      'accepted' => request['pickupAgent'] == null ? 'RETURN APPROVED' : 'PICKUP ASSIGNED',
      'paid' => 'CASH REFUNDED',
      'refunded' => 'REFUNDED',
      'refund_pending' => 'REFUND PENDING',
      _ => "RETURN ${stage.replaceAll('_', ' ').toUpperCase()}",
    };
    final color = switch (stage) {
      'rejected' => Colors.red.shade800,
      'paid' || 'refunded' => Colors.green.shade800,
      _ => returning ? Colors.deepPurple : _orderStatusColor(status),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
      decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(8)),
      child: Text(label, textAlign: TextAlign.center,
          style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w800)),
    );
  }
}

String _orderDisplayStatus(String raw) {
  switch (raw) {
    case 'packing_assigned':
      return 'PACKING ASSIGNED';
    case 'assigned':
      return 'DISPATCHED';
    case 'dispatched':
      return 'OUT FOR DELIVERY';
    default:
      return raw.replaceAll('_', ' ').toUpperCase();
  }
}

class BuyerRoleLabel extends StatelessWidget {
  const BuyerRoleLabel(this.buyer, {super.key});
  final dynamic buyer;
  @override
  Widget build(BuildContext context) {
    final role = buyer is Map ? buyer['role'] : null;
    if (role != 'retailer' && role != 'customer') return const SizedBox.shrink();
    final seller = role == 'retailer';
    return Container(
      margin: const EdgeInsets.symmetric(vertical: 3),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: seller ? const Color(0xffffefd2) : const Color(0xffdcecff),
          borderRadius: BorderRadius.circular(6)),
      child: Text(seller ? 'Seller' : 'Customer',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w800,
              color: seller ? const Color(0xff794600) : navy)));
  }
}

String? partnerId(dynamic value) =>
    (value is Map ? value['id'] ?? value['_id'] : value)?.toString();

class OrderDetailPage extends StatefulWidget {
  const OrderDetailPage(
      {super.key,
      required this.order,
      this.adminMode = false,
      this.deliveryMode = false,
      this.supplierMode = false});
  final Map<String, dynamic> order;
  final bool adminMode, deliveryMode, supplierMode;
  @override
  State<OrderDetailPage> createState() => _OrderDetailPageState();
}

class _OrderDetailPageState extends State<OrderDetailPage> {
  bool busy = false;
  Map<String, dynamic> get order => widget.order;
  String get orderId => '${order['id'] ?? order['_id'] ?? ''}';
  String get status => '${order['status'] ?? 'pending'}';
  DateTime? get deliveredAt => DateTime.tryParse(
      '${order['deliveredAt'] ?? order['updatedAt'] ?? ''}');
  bool get returnWindowOpen {
    final delivered = deliveredAt;
    if (delivered == null) return false;
    final age = DateTime.now().difference(delivered);
    return age >= Duration.zero && age <= const Duration(days: 7);
  }

  // The order stores a non-refundable snapshot of every item at purchase time,
  // so toggling the product later cannot unlock or block old orders.
  bool get hasNonRefundable =>
      items.whereType<Map>().any((item) => item['nonRefundable'] == true);
  int get returnDaysLeft {
    final delivered = deliveredAt;
    if (delivered == null) return 0;
    final age = DateTime.now().difference(delivered);
    if (age <= Duration.zero) return 7;
    return 7 - age.inDays;
  }
  String get returnWindowEndsLabel {
    final delivered = deliveredAt;
    if (delivered == null) return '';
    final ends = delivered.add(const Duration(days: 7));
    return '${ends.day}/${ends.month}/${ends.year}';
  }

  List<dynamic> get items =>
      order['items'] is List ? order['items'] as List : const [];

  Future<void> _update(String next) async {
    if (orderId.isEmpty) return;
    String? note;
    if (next == 'cancelled' || next == 'dispatched') {
      note = await _noteDialog(
          next == 'cancelled' ? 'Cancellation note' : 'Delivery note');
      if (note == null) return;
    }
    final cod = next == 'delivered' && order['paymentMethod'] == 'cod';
    if (cod && !await confirmCollection(context, order['orderNo'] ?? orderId, order['totalPaise'], delivery: true)) return;
    if (!mounted) return;
    setState(() => busy = true);
    try {
      await Api.updateOrderStatus(orderId, next, note: note ?? '', cashCollected: cod);
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _requestReturn() async {
    final reason = TextEditingController();
    final refundAmount = _money(order['totalPaise'] is int
        ? order['totalPaise'] as int
        : int.tryParse('${order['totalPaise'] ?? 0}') ?? 0);
    final form = await showDialog<Map<String, String>>(
        context: context,
        builder: (c) => AlertDialog(
                title: const Text('Request return'),
                content: SingleChildScrollView(
                    child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      Text('Eligible refund amount: $refundAmount',
                          style: const TextStyle(
                              fontWeight: FontWeight.w800, color: navy)),
                      const SizedBox(height: 8),
                      const Text(
                          'After verification, online refunds go to the original payment method. Cash refunds are confirmed by the admin.',
                          style:
                              TextStyle(color: Colors.black54, height: 1.4)),
                      const SizedBox(height: 12),
                      TextField(
                          controller: reason, maxLength: 500,
                          maxLines: 3,
                          decoration: const InputDecoration(
                              labelText: 'Reason (optional)',
                              hintText:
                                  'Why are you returning this order?')),
                    ])),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(
                          c, {'reason': reason.text.trim()}),
                      child: const Text('Submit'))
                ]));
    reason.dispose();
    if (form == null) return;
    setState(() => busy = true);
    try {
      await Api.requestReturn(orderId, form['reason'] ?? '');
      if (mounted) {
        _snack(context, 'Return request sent to admin');
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _assignReturn() async {
    final agents = await Api.adminDeliveryAccounts();
    final available = agents
        .whereType<Map>()
        .where((a) => partnerId(a) != partnerId(order['returnRequest']?['pickupAgent']))
        .where((a) =>
            '${a['approvalStatus'] ?? 'approved'}' == 'approved' &&
            '${a['accountStatus'] ?? 'active'}' == 'active')
        .toList();
    if (!mounted) return;
    if (available.isEmpty) {
      _snack(context, 'No approved delivery partner available');
      return;
    }
    final agent = await choosePartner(context, available);
    if (agent == null || !mounted) return;
    setState(() => busy = true);
    try {
      await Api.assignReturn(orderId, '${agent['id'] ?? agent['_id']}');
      if (mounted) {
        _snack(context, 'Return pickup assigned');
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _returnAction(String status) async {
    setState(() => busy = true);
    try {
      if (status == 'accepted' || status == 'rejected')
        await Api.reviewReturn(orderId, status);
      else
        await Api.updateReturn(orderId, status);
      if (mounted) {
        _snack(context, "Return updated: ${status.replaceAll('_', ' ')}");
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  bool _isOnlineRefundMethod(dynamic method) =>
      method == 'online' || method == 'upi';

  bool _isManualReviewRefundMethod(dynamic method) =>
      method == 'manual_review';

  String _refundMethodLabel(dynamic method) {
    if (_isOnlineRefundMethod(method)) {
      return 'original payment method (automatic)';
    }
    if (_isManualReviewRefundMethod(method)) return 'under manual review';
    return 'cash';
  }

  int _refundAmountPaise(dynamic rr, Map order) {
    final fromRequest = rr['refundAmountPaise'];
    if (fromRequest is int && fromRequest > 0) return fromRequest;
    final total = order['totalPaise'];
    return total is int ? total : int.tryParse('$total') ?? 0;
  }

  Widget _refundTimeline(dynamic rr, Map order) {
    final online = _isOnlineRefundMethod(rr['refundMethod']);
    final status = rr['status'];
    final rejected = status == 'rejected';
    final events = (rr['events'] as List? ?? const []).whereType<Map>().toList();
    final steps = <Map<String,dynamic>>[];
    void add(String key, String label, IconData icon, [dynamic fallback]) {
      final entries = events.where((e) => e['status'] == key);
      final event = entries.isEmpty ? null : entries.last;
      steps.add({'key': key, 'label': label, 'icon': icon,
        'at': event?['at'] ?? fallback, 'note': event?['note']});
    }
    add('requested', 'Return Requested', Icons.assignment_return_outlined, rr['requestedAt']);
    if (rejected) {
      add('rejected', 'Return Rejected', Icons.cancel);
    } else {
      add('accepted', 'Return Approved', Icons.check_circle_outline);
      add('pickup_assigned', 'Pickup Assigned', Icons.delivery_dining);
      add('picked_up', 'Product Picked Up', Icons.local_shipping_outlined, rr['pickupAt']);
      add('received', 'Product Received', Icons.inventory_2_outlined, rr['receivedAt']);
      if (online) {
        add('refund_pending', 'Refund Initiated', Icons.payments_outlined, rr['refundInitiatedAt']);
        add('refunded', 'Refund Successful', Icons.done_all_rounded, rr['refundedAt']);
      } else {
        add('paid', 'Cash Refund Completed', Icons.payments_outlined, rr['refundedAt']);
      }
    }
    final current = status == 'accepted' && rr['pickupAgent'] != null ? 'pickup_assigned' : status;
    return _trackingCard('Return tracking', steps, steps.indexWhere((s) => s['key'] == current));
  }

  Future<void> _confirmCashRefund() async {
    if (busy) return;
    setState(() => busy = true);
    try {
      final buyer = order['retailer'];
      final paid = await markCashPaid(context, orderId, '${order['orderNo'] ?? orderId}',
          buyer is Map ? '${buyer['name'] ?? 'Customer'}' : 'Customer',
          _moneyFmt(_refundAmountPaise(order['returnRequest'] ?? {}, order)));
      if (mounted && paid) Navigator.pop(context, true);
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<String?> _noteDialog(String title) async {
    final controller = TextEditingController();
    final value = await showDialog<String>(
        context: context,
        builder: (c) => AlertDialog(
                title: Text(title),
                content: TextField(
                    controller: controller,
                    maxLines: 3,
                    decoration:
                        const InputDecoration(hintText: 'Optional note')),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c, ''),
                      child: const Text('Skip')),
                  FilledButton(
                      onPressed: () => Navigator.pop(c, controller.text.trim()),
                      child: const Text('Continue'))
                ]));
    controller.dispose();
    return value;
  }

  Widget _contactRow(IconData icon, String label, String value) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(icon, size: 19, color: blue),
          const SizedBox(width: 8),
          SizedBox(
              width: 62,
              child: Text(label,
                  style: const TextStyle(
                      color: Colors.black54, fontWeight: FontWeight.w600))),
          Expanded(
              child: SelectableText(value,
                  style: const TextStyle(fontWeight: FontWeight.w700))),
        ]),
      );

  Widget _phoneRow(String value) {
    final phone = value.trim();
    final callable = RegExp(r'^\+?[0-9]{6,15}$').hasMatch(phone);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Icon(Icons.phone_outlined, size: 19, color: blue),
        const SizedBox(width: 8),
        const SizedBox(
            width: 62,
            child: Text('Phone',
                style: TextStyle(
                    color: Colors.black54, fontWeight: FontWeight.w600))),
        Expanded(
            child: Text(phone.isEmpty ? 'Phone not available' : phone,
                style: const TextStyle(fontWeight: FontWeight.w700))),
        if (callable)
          IconButton(
              tooltip: 'Call $phone',
              visualDensity: VisualDensity.compact,
              onPressed: () => _callPhone(context, phone),
              icon: Icon(Icons.call, color: Colors.green.shade700, size: 21)),
      ]),
    );
  }

  Future<void> _dispatch() async {
    final previous = partnerId(order['deliveryAgent']);
    final accounts = await Api.adminDeliveryAccounts();
    final available = accounts
        .whereType<Map>()
        .where((a) => partnerId(a) != previous)
        .where((a) =>
            '${a['approvalStatus'] ?? 'approved'}' == 'approved' &&
            !['suspended', 'deleted']
                .contains('${a['accountStatus'] ?? 'active'}'))
        .toList();
    if (!mounted) return;
    if (available.isEmpty) {
      _snack(context, 'No approved active delivery partner is available.');
      return;
    }
    final selected = await choosePartner(context, available);
    if (selected == null || !mounted) return;
    setState(() => busy = true);
    try {
      await Api.dispatchOrder(orderId, partnerId(selected)!, previousAgentId: previous);
      if (mounted) {
        _snack(context,
            'Order assigned to ${selected['name'] ?? 'delivery partner'}');
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _assignSupplier() async {
    setState(() => busy = true);
    List<Map<String, dynamic>> suppliers = const [];
    try {
      suppliers = await Api.adminSuppliers();
    } catch (e) {
      if (mounted) _snack(context, '$e');
      if (mounted) setState(() => busy = false);
      return;
    } finally {
      if (mounted) setState(() => busy = false);
    }
    final active = suppliers
        .where((s) => '${s['accountStatus'] ?? 'active'}' == 'active')
        .toList();
    if (!mounted) return;
    if (active.isEmpty) {
      _snack(context,
          'No active supplier / farmhouse found. Create one in Manage -> Suppliers first.');
      return;
    }
    final orderCats = <String>{};
    for (final item in items.whereType<Map>()) {
      final cat = '${item['category'] ?? (item['product'] is Map ? item['product']['category'] : '') ?? ''}'.trim();
      if (cat.isNotEmpty) orderCats.add(cat);
    }
    final picked = await chooseSupplierForPacking(context, active,
        orderCategories: orderCats);
    if (picked == null || !mounted) return;
    final supplier = picked['supplier'] as Map<String, dynamic>;
    final note = '${picked['note'] ?? ''}'.trim();
    final supplierId = '${supplier['id'] ?? supplier['_id'] ?? ''}';
    if (supplierId.isEmpty) return;
    setState(() => busy = true);
    try {
      await Api.assignOrderSupplier(orderId, supplierId, note: note);
      if (mounted) {
        _snack(context,
            'Sent for packing to ${supplier['factoryName']?.toString().trim().isNotEmpty == true ? supplier['factoryName'] : supplier['name'] ?? 'supplier'}');
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _supplierMarkPacked() async {
    final note = await _noteDialog('Packing note for Admin (optional)');
    if (note == null || !mounted) return;
    setState(() => busy = true);
    try {
      await Api.markOrderSupplierPacked(orderId, note: note);
      if (mounted) {
        _snack(context, 'Order marked packed! Admin has been notified.');
        Navigator.pop(context, true);
      }
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final retailer =
        order['retailer'] is Map ? order['retailer'] as Map : const {};
    final first =
        items.isNotEmpty && items.first is Map ? items.first as Map : const {};
    final gallery = <String, dynamic>{
      'imageUrl': first['imageUrl'] ??
          (first['product'] is Map ? first['product']['imageUrl'] : null),
      'imageUrls': first['imageUrls'] ??
          (first['product'] is Map ? first['product']['imageUrls'] : null),
      'name': first['name']
    };
    final rr = order['returnRequest'] is Map
        ? order['returnRequest'] as Map
        : const {};
    return Scaffold(
      appBar: AppBar(
          title: const Text('Order details'),
          backgroundColor: navy,
          foregroundColor: Colors.white),
      body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 30),
          children: [
            Card(
                clipBehavior: Clip.antiAlias,
                child: Column(children: [
                  SizedBox(
                      height: 220,
                      child: ProductPhoto(
                          product: gallery,
                          fit: BoxFit.contain,
                          showArrows: false)),
                  Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                                '${order['orderNo'] ?? order['orderNumber'] ?? orderId}',
                                style: const TextStyle(
                                    color: navy,
                                    fontSize: 20,
                                    fontWeight: FontWeight.w900)),
                            const SizedBox(height: 6),
                            Text(_dateTimeLabel(order['createdAt']),
                                style: const TextStyle(color: Colors.black54)),
                            const SizedBox(height: 10),
                            CurrentOrderBadge(status, rr),
                          ]))
                ])),
            const SizedBox(height: 12),
            Card(
                child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(retailer['role'] == 'retailer' ? 'Seller details' : 'Customer details',
                              style: TextStyle(
                                  color: navy,
                                  fontSize: 17,
                                  fontWeight: FontWeight.w900)),
                          const SizedBox(height: 10),
                          _contactRow(Icons.person_outline, 'Name',
                              '${retailer['name'] ?? 'Seller'}'),
                          if (!widget.supplierMode)
                            _phoneRow('${retailer['phone'] ?? ''}'),
                          _contactRow(Icons.map_outlined,'Delivery area',_routeText(retailer)),
                          if ('${retailer['address'] ?? ''}'.trim().isNotEmpty)
                            _contactRow(Icons.home_outlined, 'Address',
                                '${retailer['address']}'),
                          if ('${retailer['area'] ?? ''}'.trim().isNotEmpty)
                            _contactRow(Icons.location_on_outlined, 'Area',
                                '${retailer['area']}'),
                          const Divider(height: 24),
                          if (widget.adminMode || widget.supplierMode) ...[
                            const Text('Supplier / Farmhouse Packing',
                                style: TextStyle(
                                    color: navy,
                                    fontSize: 17,
                                    fontWeight: FontWeight.w900)),
                            const SizedBox(height: 8),
                            if (order['supplier'] is Map) ...[
                              if ('${order['supplier']['factoryName'] ?? ''}'
                                  .trim()
                                  .isNotEmpty)
                                _contactRow(Icons.factory_outlined, 'Factory',
                                    '${order['supplier']['factoryName']}'),
                              _contactRow(Icons.person_outline, 'Supplier',
                                  '${order['supplier']['name'] ?? 'Supplier'}'),
                              _phoneRow('${order['supplier']['phone'] ?? ''}'),
                              if ('${order['supplier']['address'] ?? ''}'
                                  .trim()
                                  .isNotEmpty)
                                _contactRow(Icons.location_on_outlined, 'Address',
                                    '${order['supplier']['address']}'),
                            ] else
                              const Text('Not assigned to a supplier yet',
                                  style: TextStyle(color: Colors.black54)),
                            if ('${order['packingNote'] ?? ''}'
                                .trim()
                                .isNotEmpty)
                              Container(
                                width: double.infinity,
                                margin: const EdgeInsets.only(top: 8),
                                padding: const EdgeInsets.all(10),
                                decoration: BoxDecoration(
                                  color: const Color(0xFFFFF6DB),
                                  borderRadius: BorderRadius.circular(12),
                                  border: Border.all(
                                      color: const Color(0xFFF3D27A)),
                                ),
                                child: Text(
                                  'Packing instruction: ${order['packingNote']}',
                                  style: const TextStyle(
                                      color: Color(0xFF6B4400),
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700),
                                ),
                              ),
                            const Divider(height: 24),
                          ],
                          if (!widget.supplierMode) ...[
                          const Text('Delivery partner',
                              style: TextStyle(
                                  color: navy,
                                  fontSize: 17,
                                  fontWeight: FontWeight.w900)),
                          const SizedBox(height: 8),
                          if (order['deliveryAgent'] is Map) ...[
                            _contactRow(
                                Icons.person_pin_circle_outlined,
                                'Name',
                                '${order['deliveryAgent']['name'] ?? 'Delivery partner'}'),
                            _phoneRow('${order['deliveryAgent']['phone'] ?? ''}'),
                            if ('${order['deliveryAgent']['area'] ?? ''}'
                                .trim()
                                .isNotEmpty)
                              _contactRow(Icons.location_on_outlined, 'Area',
                                  '${order['deliveryAgent']['area']}'),
                          ] else
                            const Text('Not assigned yet',
                                style: TextStyle(color: Colors.black54)),
                          const SizedBox(height: 8),
                          Text(
                              order['paymentMethod'] == 'upi'
                                  ? 'Payment: Online payment'
                                  : 'Payment: Cash on delivery',
                              style: const TextStyle(
                                  color: Colors.black54,
                                  fontWeight: FontWeight.w700)),
                          ],
                        ]))),
            const SizedBox(height: 12),
            Card(
                child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(widget.supplierMode ? 'Items & your amount' : 'Items & price',
                              style: const TextStyle(
                                  color: navy,
                                  fontSize: 17,
                                  fontWeight: FontWeight.w900)),
                          const SizedBox(height: 8),
                          for (final item in items.whereType<Map>())
                            Padding(
                                padding:
                                    const EdgeInsets.symmetric(vertical: 7),
                                child: Row(children: [
                                  SizedBox(
                                      width: 54,
                                      height: 54,
                                      child: ClipRRect(
                                          borderRadius:
                                              BorderRadius.circular(10),
                                          child: ProductPhoto(
                                              product: {
                                                'imageUrl': item['imageUrl'] ??
                                                    (item['product'] is Map
                                                        ? item['product']['imageUrl']
                                                        : null),
                                                'imageUrls': item['imageUrls'] ??
                                                    (item['product'] is Map
                                                        ? item['product']['imageUrls']
                                                        : null),
                                                'name': item['name']
                                              },
                                              fit: BoxFit.contain,
                                              showArrows: false))),
                                  const SizedBox(width: 10),
                                  Expanded(
                                      child: Text(
                                          '${item['name'] ?? 'Product'}\n${item['packaging'] ?? ''} • Qty ${item['quantity'] ?? 1}${item['nonRefundable'] == true ? '\nNon-refundable' : ''}${widget.adminMode ? '\nSupplier: ${supplierAmountLabel(paiseOf(item['unitCostPaise']) * paiseOf(item['quantity']))}' : ''}',
                                          style: const TextStyle(
                                              fontWeight: FontWeight.w600))),
                                  Text(
                                      widget.supplierMode ? supplierAmountLabel(item['supplierAmountPaise']) : _money((num.tryParse(
                                                  '${item['unitPricePaise'] ?? 0}') ??
                                              0) *
                                          (num.tryParse(
                                                  '${item['quantity'] ?? 1}') ??
                                              1)),
                                      style: const TextStyle(
                                          color: navy,
                                          fontWeight: FontWeight.w900))
                                ])),
                          const Divider(),
                          Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Text(widget.supplierMode ? 'Your total' : 'Total',
                                    style: const TextStyle(
                                        fontSize: 18,
                                        fontWeight: FontWeight.w900)),
                                Text(widget.supplierMode ? rupees(order['supplierTotalPaise']) : _money(order['totalPaise'] ?? 0),
                                    style: const TextStyle(
                                        color: navy,
                                        fontSize: 20,
                                        fontWeight: FontWeight.w900))
                              ])
                        ]))),
            const SizedBox(height: 12),
            _timeline(),
            const SizedBox(height: 14),
            if (!widget.supplierMode) OutlinedButton.icon(
                onPressed: busy
                    ? null
                    : () async {
                        try {
                          await InvoiceService.download(order);
                        } catch (e) {
                          if (mounted) _snack(context, '$e');
                        }
                      },
                icon: const Icon(Icons.download_rounded),
                label: const Text('Download bill')),
            if (!widget.adminMode &&
                !widget.deliveryMode &&
                !widget.supplierMode &&
                status == 'delivered' &&
                (rr['status'] == null || rr['status'] == 'none') &&
                hasNonRefundable)
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: Text(
                      'This order contains non-refundable items. Return and refund are not available for this order.',
                      style: TextStyle(
                          color: Colors.redAccent,
                          fontWeight: FontWeight.w700))),
            if (!widget.adminMode &&
                !widget.deliveryMode &&
                !widget.supplierMode &&
                status == 'delivered' &&
                returnWindowOpen &&
                !hasNonRefundable &&
                (rr['status'] == null || rr['status'] == 'none')) ...[
              Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                      'Return window: ${returnDaysLeft <= 0 ? 'last' : '$returnDaysLeft day${returnDaysLeft == 1 ? '' : 's'}'} left (until ${returnWindowEndsLabel.isEmpty ? '7 days after delivery' : returnWindowEndsLabel}).',
                      style: const TextStyle(
                          color: Colors.black54,
                          fontWeight: FontWeight.w700))),
              _action('Return item', Icons.assignment_return_outlined,
                  _requestReturn),
            ],
            if (!widget.adminMode &&
                !widget.deliveryMode &&
                !widget.supplierMode &&
                status == 'delivered' &&
                !returnWindowOpen &&
                !hasNonRefundable &&
                (rr['status'] == null || rr['status'] == 'none'))
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: Text(
                      'The seven-day return window has expired. Return and cancel options are no longer available for this order.',
                      style: TextStyle(color: Colors.black54))),
            if (rr['status'] != null && rr['status'] != 'none') ...[
              _refundTimeline(rr, order),
              const SizedBox(height: 8),
              Text('Refund method: ${_refundMethodLabel(rr['refundMethod'])}',
                  style: const TextStyle(color: navy, fontWeight: FontWeight.w700)),
              if (rr['refundReference'] != null &&
                  '${rr['refundReference']}'.isNotEmpty)
                Padding(
                    padding: const EdgeInsets.only(top: 4, bottom: 4),
                    child: Text('Refund reference: ${rr['refundReference']}',
                        style: const TextStyle(
                            color: Colors.black54,
                            fontWeight: FontWeight.w600))),
              Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: Text(
                      'Refund amount: ${_moneyFmt(_refundAmountPaise(rr, order))}',
                      style: const TextStyle(
                          color: Colors.black54,
                          fontWeight: FontWeight.w600))),
            ],
            if (widget.adminMode && rr['status'] == 'requested') ...[
              _action('Accept return', Icons.check_circle_outline,
                  () => _returnAction('accepted')),
              _action('Reject return', Icons.cancel_outlined,
                  () => _returnAction('rejected'),
                  danger: true),
            ],
            if (widget.adminMode && rr['status'] == 'accepted')
              _action(rr['pickupAgent'] == null ? 'Assign return pickup rider' : 'Edit pickup partner',
                  Icons.delivery_dining, _assignReturn, danger: rr['pickupAgent'] != null),
            if (widget.adminMode &&
                ['received','refund_pending'].contains(rr['status']) &&
                rr['refundMethod'] == 'cash')
              _action('Mark Cash Refund as Paid', Icons.payments_outlined,
                  _confirmCashRefund),
            if (widget.deliveryMode && rr['status'] == 'accepted')
              _action('Mark return picked up', Icons.local_shipping_outlined,
                  () => _returnAction('picked_up')),
            if (widget.adminMode && rr['status'] == 'picked_up')
              _action('Mark return received', Icons.inventory_2_outlined,
                  () => _returnAction('received')),
            if (widget.adminMode &&
                rr['status'] == 'received' &&
                _isOnlineRefundMethod(rr['refundMethod']))
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: Text(
                      'Product received. The refund to the original payment method is initiated automatically and is confirmed by the payment gateway.',
                      style:
                          TextStyle(color: Colors.black54, height: 1.4))),
            if (widget.adminMode &&
                rr['status'] == 'received' &&
                _isManualReviewRefundMethod(rr['refundMethod']))
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: Text(
                      'Product received, but the online payment could not be verified. The refund is held for manual financial review and cannot be confirmed as cash.',
                      style:
                          TextStyle(color: Colors.black54, height: 1.4))),
            if (widget.deliveryMode && rr['status'] == 'picked_up')
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: Text(
                      'Return picked up. Admin will mark it received and process the refund.',
                      style: TextStyle(
                          color: Colors.black54, fontWeight: FontWeight.w700))),
            if (widget.adminMode) ...[
              const SizedBox(height: 10),
              if (status == 'confirmed' || status == 'packing_assigned')
                _action(
                    order['supplier'] != null
                        ? 'Reassign Packing Supplier'
                        : 'Dispatch for Packing (Supplier)',
                    Icons.factory_outlined,
                    _assignSupplier),
              if (status == 'confirmed' || status == 'packing_assigned')
                _action('Mark packed', Icons.inventory_2_outlined,
                    () => _update('packed')),
              if (status == 'confirmed' ||
                  status == 'packing_assigned' ||
                  status == 'packed' ||
                  status == 'assigned' || status == 'dispatched')
                if (order['deliveryAgent'] != null)
                  _action('Edit dispatch', Icons.edit_outlined, _dispatch, danger: true)
                else
                  _action('Dispatch & assign delivery partner', Icons.delivery_dining, _dispatch),
              if (!['cancelled', 'delivered'].contains(status))
                _action('Cancel order', Icons.cancel_outlined,
                    () => _update('cancelled'),
                    danger: true),
            ],
            if (widget.supplierMode) ...[
              const SizedBox(height: 10),
              if (status == 'packing_assigned' || status == 'confirmed')
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      style: FilledButton.styleFrom(
                        backgroundColor: Colors.green.shade700,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                      ),
                      onPressed: busy ? null : _supplierMarkPacked,
                      icon: const Icon(Icons.check_circle_outline),
                      label: const Text('Mark Packed & Notify Admin'),
                    ),
                  ),
                ),
              if (status == 'packed')
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(top: 8),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: const Color(0xFFDFF8E9),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Text(
                    'Order packed! Admin has been notified and will dispatch it to the delivery partner.',
                    style: TextStyle(
                        color: Colors.green.shade900,
                        fontWeight: FontWeight.w700),
                  ),
                ),
            ],
            if (widget.deliveryMode) ...[
              const SizedBox(height: 10),
              if (status == 'assigned' ||
                  status == 'confirmed' ||
                  status == 'packed')
                _action('Out for delivery', Icons.local_shipping_outlined,
                    () => _update('dispatched')),
              if (status == 'dispatched')
                _action('Mark delivered', Icons.check_circle_outline,
                    () => _update('delivered')),
            ]
          ]),
    );
  }

  Widget _action(String title, IconData icon, VoidCallback onTap,
          {bool danger = false}) =>
      Padding(
          padding: const EdgeInsets.only(top: 8),
          child: SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                  style: FilledButton.styleFrom(
                      backgroundColor: danger ? Colors.red.shade700 : navy,
                      padding: const EdgeInsets.symmetric(vertical: 14)),
                  onPressed: busy ? null : onTap,
                  icon: Icon(icon),
                  label: Text(title))));

  Widget _timeline() {
    final history = order['statusHistory'] is List
        ? order['statusHistory'] as List
        : const [];
    Map? eventFor(String raw) {
      for (final event in history.reversed) {
        final value = '${event['status']}';
        if (raw == 'confirmed' && value == 'confirmed') return event;
        if (raw == 'packed' && (value == 'packed' || value == 'packing_assigned')) return event;
        if (raw == 'dispatched' && value == 'assigned') return event;
        if (raw == 'out_for_delivery' && value == 'dispatched') return event;
        if (raw == 'delivered' && value == 'delivered') return event;
      }
      return null;
    }

    final actual = status;
    final steps = <Map<String, dynamic>>[
      {
        'key': 'confirmed',
        'label': 'Confirmed',
        'icon': Icons.check_circle_outline
      },
      {
        'key': 'packed',
        'label': actual == 'packing_assigned' ? 'Packing Assigned' : 'Packed',
        'icon': Icons.inventory_2_outlined
      },
      {
        'key': 'dispatched',
        'label': 'Dispatched',
        'icon': Icons.delivery_dining_outlined
      },
      {
        'key': 'out_for_delivery',
        'label': 'Out for delivery',
        'icon': Icons.local_shipping_outlined
      },
      {
        'key': 'delivered',
        'label': 'Delivered',
        'icon': Icons.done_all_rounded
      },
    ];
    final progress = actual == 'delivered'
        ? 4
        : actual == 'dispatched'
            ? 3
            : actual == 'assigned'
                ? 2
                : (actual == 'packed' || actual == 'packing_assigned')
                    ? 1
                    : actual == 'confirmed'
                        ? 0
                        : -1;
    for (var i=0; i<=progress; i++) {
      final step = steps[i];
      final event = eventFor(step['key']);
      step['at'] = event?['at'] ?? (progress == i ? order['updatedAt'] : null);
      step['note'] = event?['note'];
    }
    return _trackingCard('Order tracking', steps, progress);
  }

  Widget _trackingCard(String title, List<Map<String, dynamic>> steps, int progress) {
    return Card(
        child: Padding(
            padding: const EdgeInsets.all(16),
            child:
                Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title,
                  style: TextStyle(
                      color: navy, fontSize: 17, fontWeight: FontWeight.w900)),
              const SizedBox(height: 14),
              for (var i = 0; i < steps.length; i++) ...[
                Builder(builder: (_) {
                  final step = steps[i];
                  final done = progress >= i;
                  final event = step;
                  final at = step['at'];
                  final rejected = step['key'] == 'rejected';
                  return Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Column(children: [
                          Icon(
                              rejected ? Icons.cancel : done
                                  ? Icons.check_circle
                                  : step['icon'] as IconData,
                              color:
                                  rejected ? Colors.red.shade700 : done ? Colors.green.shade600 : Colors.black26,
                              size: 24),
                          if (i < steps.length - 1)
                            Container(
                                width: 3,
                                height: 34,
                                color: progress > i
                                    ? Colors.green.shade400
                                    : Colors.black12)
                        ]),
                        const SizedBox(width: 10),
                        Expanded(
                            child: Padding(
                                padding: const EdgeInsets.only(top: 2),
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text('${step['label']}',
                                          style: TextStyle(
                                              color:
                                                  rejected ? Colors.red.shade700 : done ? navy : Colors.black38,
                                              fontWeight: FontWeight.w900,
                                              fontSize: 15)),
                                      if (at != null)
                                        Text(_dateTimeLabel(at),
                                            style: const TextStyle(
                                                fontSize: 12,
                                                color: Colors.black54)),
                                      if (event['note'] != null &&
                                          '${event['note']}'.trim().isNotEmpty)
                                        Text('${event['note']}',
                                            style:
                                                const TextStyle(fontSize: 12))
                                    ])))
                      ]);
                })
              ]
            ])));
  }
}

class NotificationsPage extends StatefulWidget {
  const NotificationsPage({super.key});
  @override
  State<NotificationsPage> createState() => _NotificationsPageState();
}

class _NotificationsPageState extends State<NotificationsPage> {
  List<dynamic> items = [];
  bool loading = true;
  String? error;
  String? next;
  int _version = 0;

  @override
  void initState() {
    super.initState();
    inboxChanges.addListener(refresh);
    unawaited(refresh());
  }

  @override
  void dispose() {
    inboxChanges.removeListener(refresh);
    super.dispose();
  }

  Future<void> refresh({bool more = false}) async {
    if (!mounted) return;
    final version = ++_version;
    setState(() { loading = true; error = null; });
    try {
      final page = await Api.notifications(more ? next : null);
      if (!mounted || version != _version) return;
      setState(() {
        items = more ? [...items, ...page.items] : page.items;
        next = page.hasMore ? page.nextCursor : null;
        loading = false;
      });
      unreadUpdates.value = page.metadata['unreadCount'] ?? 0;
    } catch (e) {
      if (mounted && version == _version) setState(() { error = '$e'; loading = false; });
    }
  }

  Future<void> _markAllRead() async {
    try {
      await Api.markAllNotificationsRead();
      unawaited(refresh());
    } catch (e) {
      if (mounted) _snack(context, '$e');
    }
  }

  Future<void> _open(dynamic n) async {
    final m = n is Map ? n : <dynamic, dynamic>{};
    if (m['readAt'] == null && m['_id'] != null) {
      await Api.markNotificationRead('${m['_id']}').catchError((_) {});
    }
    // Opens the order via the existing Orders flow: the retailer/customer
    // order list is filtered by the backend, so we simply refresh and let
    // the user open the referenced order from My Orders.
    unawaited(refresh());
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: const Text('Notifications'),
          backgroundColor: navy,
          foregroundColor: Colors.white,
          actions: [
            TextButton(
                onPressed: _markAllRead,
                child: const Text('Mark all read',
                    style: TextStyle(color: gold, fontWeight: FontWeight.w800)))
          ]),
      body: RefreshIndicator(
        onRefresh: refresh,
        child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const Text('Notifications',
                  style: TextStyle(
                      color: navy, fontSize: 24, fontWeight: FontWeight.w900)),
              const SizedBox(height: 4),
              const Text('Return, refund and order updates',
                  style: TextStyle(color: Colors.black54)),
              const SizedBox(height: 14),
              if (loading)
                const Center(child: Padding(padding: EdgeInsets.all(30), child: CircularProgressIndicator())),
              if (error != null)
                Padding(
                    padding: const EdgeInsets.all(14),
                    child: Text(error!,
                        style: const TextStyle(color: Colors.redAccent))),
              if (!loading && error == null && items.isEmpty)
                _state('All caught up',
                    'Order, payment, return and refund updates will appear here.',
                    icon: Icons.notifications_none_rounded),
              ...items.whereType<Map>().map(_notificationTile).cast<Widget>(),
              if (next != null && !loading)
                TextButton(onPressed: () => refresh(more: true), child: const Text('Load older updates')),
            ]),
      ));

  Widget _notificationTile(dynamic n) {
    final m = n is Map ? n : <dynamic, dynamic>{};
    final unread = m['readAt'] == null;
    final amount = m['amountPaise'];
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      color: unread ? const Color(0xFFFFFDF5) : null,
      shape: unread
          ? RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: const BorderSide(color: Color(0xFFFFC857)))
          : null,
      child: ListTile(
        contentPadding: const EdgeInsets.all(12),
        leading: Icon(
          '${m['type']}'.contains('refund')
              ? Icons.currency_exchange_rounded
              : '${m['type']}'.contains('return')
                  ? Icons.assignment_return_outlined
                  : Icons.notifications_active_outlined,
          color: navy,
        ),
        title: Text('${m['title'] ?? 'Update'}',
            style: const TextStyle(fontWeight: FontWeight.w800, color: navy)),
        subtitle: Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Text(
              '${m['body'] ?? ''}${amount != null && amount is int && amount > 0 ? '\n${_moneyFmt(amount)}' : ''}\n${_dateTimeLabel(m['createdAt'])}',
              style: const TextStyle(height: 1.35)),
        ),
        isThreeLine: true,
        trailing: unread ? const Icon(Icons.circle, size: 10, color: blue) : null,
        onTap: () => unawaited(_open(m)),
      ),
    );
  }
}

class ProductListPage extends StatefulWidget {
  const ProductListPage(
      {super.key,
      this.readOnly = false,
      this.initialCategory = '',
      this.onOrderCompleted});
  final bool readOnly;
  final String initialCategory;
  final VoidCallback? onOrderCompleted;
  @override
  State<ProductListPage> createState() => _ProductListPageState();
}

class _ProductListPageState extends State<ProductListPage> {
  String audience = '';
  late String selectedCategory = widget.initialCategory.trim();
  String search = '';
  int? minPricePaise, maxPricePaise;
  List<Map<String, dynamic>> categoryTabs = const [];
  late final TextEditingController _searchController;
  Timer? _searchTimer;
  late final PagedFeed _feed = PagedFeed((cursor) => Api.productsPage(cursor, audience: audience, category: selectedCategory, search: search, minPricePaise: minPricePaise, maxPricePaise: maxPricePaise));
  final Set<String> changingStock = {};
  Future<void> refresh() async {
    unawaited(_loadCategories());
    await _feed.refresh();
  }

  Future<void> _loadCategories() async {
    try {
      final list = await Api.categories(
          audience: widget.readOnly ? null : (audience.isEmpty ? null : audience));
      if (!mounted) return;
      setState(() => categoryTabs = list);
    } catch (_) {}
  }

  @override
  void initState() {
    super.initState();
    _searchController = TextEditingController();
    unawaited(_loadCategories());
    unawaited(_feed.refresh());
  }

  @override
  void dispose() {
    _searchTimer?.cancel();
    _searchController.dispose();
    _feed.dispose();
    super.dispose();
  }

  void _searchChanged(String value) {
    _searchTimer?.cancel();
    _searchTimer = Timer(const Duration(milliseconds: 350), () {
      if (!mounted) return;
      search = value.trim();
      unawaited(refresh());
    });
  }

  Future<void> deleteProduct(dynamic item) async {
    final p = item is Map ? item : {};
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
                title: const Text('Delete product permanently?'),
                content: Text(
                    '“${p['name'] ?? 'This product'}” will be permanently removed from the database and catalogue.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(c, true),
                      style: FilledButton.styleFrom(
                          backgroundColor: Colors.red.shade700),
                      child: const Text('Delete'))
                ]));
    if (confirmed != true) return;
    try {
      await Api.deleteProduct('${p['id'] ?? p['_id']}');
      await refresh();
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    }
  }

  Future<void> setStock(dynamic item, bool inStock) async {
    final p = item is Map ? item : {};
    final id = '${p['id'] ?? p['_id'] ?? ''}';
    if (id.isEmpty) return;
    setState(() => changingStock.add(id));
    try {
      await Api.setProductStock(id, inStock);
      await refresh();
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    } finally {
      if (mounted) setState(() => changingStock.remove(id));
    }
  }

  Future<void> _filters() async {
    final searchController = TextEditingController(text: search);
    final minController = TextEditingController(text: minPricePaise == null ? '' : '${minPricePaise! / 100}');
    final maxController = TextEditingController(text: maxPricePaise == null ? '' : '${maxPricePaise! / 100}');
    var nextAudience = audience;
    final applied = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, builder: (sheet) => StatefulBuilder(builder: (sheet, setSheet) => Padding(
      padding: EdgeInsets.fromLTRB(18, 18, 18, MediaQuery.of(sheet).viewInsets.bottom + 18),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Row(children: [const Expanded(child: Text('Filter products', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w900, color: navy))), IconButton(onPressed: () => Navigator.pop(sheet, false), icon: const Icon(Icons.close))]),
        if (!widget.readOnly) DropdownButtonFormField<String>(value: nextAudience, decoration: const InputDecoration(labelText: 'Catalogue'), items: const [DropdownMenuItem(value: '', child: Text('All products')), DropdownMenuItem(value: 'customer', child: Text('Customer products')), DropdownMenuItem(value: 'retailer', child: Text('Seller products'))], onChanged: (v) => setSheet(() => nextAudience = v ?? '')),
        const SizedBox(height: 10), TextField(controller: searchController, decoration: const InputDecoration(labelText: 'Search product or category', prefixIcon: Icon(Icons.search))),
        const SizedBox(height: 10), Row(children: [Expanded(child: TextField(controller: minController, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Min price ₹'))), const SizedBox(width: 10), Expanded(child: TextField(controller: maxController, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Max price ₹')))]),
        const SizedBox(height: 14), SizedBox(width: double.infinity, child: FilledButton.icon(onPressed: () { audience = nextAudience; search = searchController.text.trim(); _searchController.text = search; minPricePaise = _pricePaise(minController.text); maxPricePaise = _pricePaise(maxController.text); Navigator.pop(sheet, true); }, icon: const Icon(Icons.check), label: const Text('Apply filters')))
      ]))));
    if (applied == true) await refresh();
  }
  int? _pricePaise(String value) { final n = num.tryParse(value.trim()); return n == null ? null : (n * 100).round(); }

  @override
  Widget build(BuildContext context) => Scaffold(
      backgroundColor: Colors.transparent,
      floatingActionButton: widget.readOnly
          ? null
          : FloatingActionButton.extended(
              onPressed: () async {
                final saved = await Navigator.push<bool>(
                    context,
                    MaterialPageRoute(
                        builder: (_) => const ProductEditorPage()));
                if (saved == true) refresh();
              },
              icon: const Icon(Icons.add),
              label: const Text('Add product')),
      bottomNavigationBar: widget.readOnly
          ? ValueListenableBuilder<List<CartLine>>(
              valueListenable: CartStore.lines,
              builder: (context, lines, _) => lines.isEmpty
                  ? const SizedBox.shrink()
                  : SafeArea(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 5, 16, 8),
                        child: FilledButton.icon(
                          style: FilledButton.styleFrom(
                              backgroundColor: navy,
                              padding:
                                  const EdgeInsets.symmetric(vertical: 14)),
                          onPressed: () => Navigator.push<void>(
                              context,
                              MaterialPageRoute(
                                  builder: (_) => CartPage(
                                      onOrderCompleted:
                                          widget.onOrderCompleted))),
                          icon: const Icon(Icons.shopping_cart_outlined),
                          label: Text(
                              'Review cart  •  ${CartStore.count} packs  •  ${_moneyFmt(CartStore.netPaise)}'),
                        ),
                      ),
                    ),
            )
          : null,
      body: Column(children: [
        Padding(padding: const EdgeInsets.fromLTRB(16, 10, 16, 6), child: Row(children: [
          Expanded(child: TextField(controller: _searchController, onChanged: _searchChanged, textInputAction: TextInputAction.search, decoration: InputDecoration(labelText: widget.readOnly ? 'Search shop products' : 'Search products', hintText: 'Name or category', prefixIcon: const Icon(Icons.search), suffixIcon: search.isEmpty ? null : IconButton(onPressed: () { _searchController.clear(); _searchChanged(''); }, icon: const Icon(Icons.clear))))),
          const SizedBox(width: 8), OutlinedButton.icon(onPressed: _filters, icon: const Icon(Icons.tune), label: const Text('Filter'))
        ])),
        if (categoryTabs.isNotEmpty)
          SizedBox(
            height: 46,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(16, 2, 16, 6),
              children: [
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: const Text('All'),
                    selected: selectedCategory.isEmpty,
                    selectedColor: navy,
                    labelStyle: TextStyle(
                      color: selectedCategory.isEmpty ? Colors.white : navy,
                      fontWeight: FontWeight.w800,
                    ),
                    onSelected: (_) {
                      if (selectedCategory.isEmpty) return;
                      setState(() => selectedCategory = '');
                      unawaited(_feed.refresh());
                    },
                  ),
                ),
                for (final cat in categoryTabs)
                  if ('${cat['name'] ?? ''}'.trim().isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ChoiceChip(
                        label: Text('${cat['name']}'),
                        selected: selectedCategory.toLowerCase() ==
                            '${cat['name']}'.trim().toLowerCase(),
                        selectedColor: navy,
                        labelStyle: TextStyle(
                          color: selectedCategory.toLowerCase() ==
                                  '${cat['name']}'.trim().toLowerCase()
                              ? Colors.white
                              : navy,
                          fontWeight: FontWeight.w800,
                        ),
                        onSelected: (_) {
                          final name = '${cat['name']}'.trim();
                          final next = selectedCategory.toLowerCase() ==
                                  name.toLowerCase()
                              ? ''
                              : name;
                          setState(() => selectedCategory = next);
                          unawaited(_feed.refresh());
                        },
                      ),
                    ),
              ],
            ),
          ),
        Expanded(child: PagedListView(
          feed: _feed,
          padding: const EdgeInsets.fromLTRB(16, 6, 16, 90),
          headerBuilder: (context, feed) => [
            if (!widget.readOnly && feed.metadata['customerCount'] != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text('Customer products: ${feed.metadata['customerCount']}  •  Seller products: ${feed.metadata['retailerCount'] ?? 0}', style: const TextStyle(color: navy, fontWeight: FontWeight.w800))),
            if (selectedCategory.isNotEmpty || search.isNotEmpty || audience.isNotEmpty || minPricePaise != null || maxPricePaise != null) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text('Active filter: ${audience.isEmpty ? 'all catalogues' : audience == 'customer' ? 'customer' : 'seller'}${selectedCategory.isEmpty ? '' : ' • $selectedCategory'}${search.isEmpty ? '' : ' • $search'}', style: const TextStyle(color: blue, fontWeight: FontWeight.w700))),
          ],
          emptyMessage: widget.readOnly ? 'No products match your filters.' : 'Create a product to populate the catalogue.',
          itemBuilder: (context, index) => _productCard(_feed.items[index])))
      ]));
  Future<void> _editProduct(Map<String, dynamic> product) async {
    final saved = await Navigator.push<bool>(context,
        MaterialPageRoute(builder: (_) => ProductEditorPage(product: product)));
    if (saved == true) refresh();
  }

  Widget _productCard(dynamic item) {
    final p = item is Map ? item : {};
    final inStock = p['inStock'] != false;
    final id = '${p['id'] ?? p['_id'] ?? ''}';
    if (widget.readOnly) return _retailerProductCard(p, inStock);
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      clipBehavior: Clip.antiAlias,
      child: Column(children: [
        SizedBox(
            width: double.infinity,
            height: 190,
            child: ProductPhoto(product: Map.from(p), fit: BoxFit.contain)),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 8, 4),
          child: Row(children: [
            Expanded(
              child: InkWell(
                onTap: () => _editProduct(Map<String, dynamic>.from(p)),
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${p['name'] ?? 'Product'}',
                          style: const TextStyle(
                              fontWeight: FontWeight.bold, fontSize: 16)),
                      const SizedBox(height: 4),
                      Text(
                          '₹${_productPrice(p)}${'${p['category'] ?? ''}'.trim().isNotEmpty ? ' • ${p['category']}' : ''}',
                          style: const TextStyle(fontSize: 12)),
                      if (p['nonRefundable'] == true)
                        Padding(
                            padding: const EdgeInsets.only(top: 5),
                            child: Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 8, vertical: 3),
                                decoration: BoxDecoration(
                                    color: const Color(0xFFFFEEEE),
                                    borderRadius: BorderRadius.circular(20)),
                                child: const Text('NON-REFUNDABLE',
                                    style: TextStyle(
                                        color: Colors.red,
                                        fontSize: 10,
                                        fontWeight: FontWeight.w800)))),
                    ]),
              ),
            ),
            IconButton(
                tooltip: 'Edit product',
                onPressed: () => _editProduct(Map<String, dynamic>.from(p)),
                icon: const Icon(Icons.edit_outlined, color: navy)),
            IconButton(
                tooltip: 'Delete product from database',
                onPressed: () => deleteProduct(p),
                icon: const Icon(Icons.delete_outline, color: Colors.red)),
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 0, 12, 10),
          child: Row(children: [
            Icon(inStock ? Icons.check_circle : Icons.remove_circle_outline,
                size: 19, color: inStock ? Colors.green : Colors.red),
            const SizedBox(width: 8),
            Expanded(child: Text(inStock ? 'Available for order' : 'Currently unavailable')),
            Switch.adaptive(
                value: inStock,
                onChanged: changingStock.contains(id)
                    ? null
                    : (value) => setStock(p, value)),
          ]),
        )
      ]),
    );
  }

  Widget _retailerProductCard(Map p, bool inStock) => Card(
        margin: const EdgeInsets.only(bottom: 14),
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
        child: Column(children: [
          Container(
            width: double.infinity,
            height: 260,
            decoration: const BoxDecoration(color: Color(0xFFF1F5F9)),
            child: Stack(fit:StackFit.expand,children:[
              ProductPhoto(product:p,fit:BoxFit.contain),
              Positioned(top:10,right:10,child:_DealLabel(p,inStock?()=>_choosePackage(Map<String,dynamic>.from(p)):null,compact:true)),
            ]),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 12),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                    Text('${p['name'] ?? 'Namkeen'}',
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                            fontSize: 20,
                            color: navy,
                            fontWeight: FontWeight.w800)),
                    if ('${p['category'] ?? ''}'.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text('${p['category']}',
                          style: const TextStyle(color: Colors.black54))
                    ],
                    if ('${p['description'] ?? ''}'.trim().isNotEmpty) ...[
                      const SizedBox(height: 8),
                      Text('${p['description']}',
                          maxLines: 4,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                              color: Colors.black87, height: 1.3))
                    ],
                    if (p['nonRefundable'] == true) ...[
                      const SizedBox(height: 8),
                      Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 9, vertical: 4),
                          decoration: BoxDecoration(
                              color: const Color(0xFFFFEEEE),
                              borderRadius: BorderRadius.circular(20)),
                          child: const Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.block,
                                    size: 13, color: Colors.redAccent),
                                SizedBox(width: 4),
                                Text('NON-REFUNDABLE',
                                    style: TextStyle(
                                        color: Colors.red,
                                        fontSize: 10,
                                        fontWeight: FontWeight.w800))
                              ])),
                    ],
                  ])),
              const SizedBox(width:8),
              Flexible(child:Column(crossAxisAlignment:CrossAxisAlignment.end,children:[
                if (!inStock) ...[
                  const Text('Unavailable',style:TextStyle(color:Colors.red,fontWeight:FontWeight.bold)),
                  const SizedBox(height:8),
                ],
                _DealLabel(p,inStock?()=>_choosePackage(Map<String,dynamic>.from(p)):null),
              ])),
            ]),
          ),
          if (p['packaging'] is List && (p['packaging'] as List).whereType<Map>().any((x) => (x['onlineScratchOffer'] is Map && x['onlineScratchOffer']['enabled'] == true) || (x['codScratchOffer'] is Map && x['codScratchOffer']['enabled'] == true) || p['scratchOffer'] is Map && p['scratchOffer']['enabled'] == true))
            Padding(padding: const EdgeInsets.fromLTRB(14, 0, 14, 10), child: Container(width: double.infinity, padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: const Color(0xFFFFF6D9), borderRadius: BorderRadius.circular(12)), child: Text('Scratch rewards on selected packs: ${_offerAdText(p)}', style: const TextStyle(color: Color(0xFF755000), fontSize: 12, fontWeight: FontWeight.w700)))),
          const Divider(height: 1),
          Padding(
            padding: const EdgeInsets.all(12),
            child: Wrap(spacing: 8, runSpacing: 8, children: [
              if (p['packaging'] is List)
                for (final pack in (p['packaging'] as List).whereType<Map>())
                  ActionChip(
                    avatar: const Icon(Icons.add_shopping_cart, size: 17),
                    label: Text(
                        '${pack['name']} • ${_money(pack['pricePaise'])}'),
                    onPressed:
                        !inStock ? null : () => _addRetailerPackage(p, pack),
                  )
            ]),
          )
        ]),
      );

  String _offerAdText(Map product) { final rows = <String>[]; for (final raw in (product['packaging'] as List).whereType<Map>()) { final online = raw['onlineScratchOffer'] is Map ? raw['onlineScratchOffer'] as Map : product['scratchOffer'] is Map ? product['scratchOffer'] as Map : const {}; final cod = raw['codScratchOffer'] is Map ? raw['codScratchOffer'] as Map : product['scratchOffer'] is Map ? product['scratchOffer'] as Map : const {}; if (online['enabled'] == true) rows.add('${raw['name']}: Online ₹${((num.tryParse('${online['rewardPaise']}') ?? 0)/100).toStringAsFixed(0)} scratch'); if (cod['enabled'] == true) rows.add('${raw['name']}: COD ₹${((num.tryParse('${cod['rewardPaise']}') ?? 0)/100).toStringAsFixed(0)} scratch'); } return rows.join(' • '); }

  String _scratchOfferText(Map<String, dynamic> offer) {
    final quantity = int.tryParse('${offer['minQuantity'] ?? 0}') ?? 0;
    final spend = int.tryParse('${offer['minSpendPaise'] ?? 0}') ?? 0;
    final terms = <String>[];
    if (quantity > 0) terms.add('$quantity pack${quantity == 1 ? '' : 's'}');
    if (spend > 0) terms.add('${_money(spend)} spend on this product');
    if (terms.isEmpty) return 'Online or cash scratch offer';
    return 'Pay online or cash to get a ${_money(offer['rewardPaise'])} scratch coupon after ${terms.join(' OR ')}.';
  }

  void _addRetailerPackage(Map product, Map pack) {
    final id = '${product['id'] ?? product['_id'] ?? ''}';
    if (id.isEmpty) {
      _snack(
          context, 'Product is missing its server ID. Refresh the catalogue.');
      return;
    }
    CartStore.add(CartLine(
        deal:_deal(product),productId: id,
        name: '${product['name'] ?? 'Namkeen'}',
        packaging: '${pack['name']}',
        piecesPerPack: int.tryParse('${pack['units']}') ?? 1,
        quantity: 1,
        unitPricePaise: int.tryParse('${pack['pricePaise']}') ?? 0,
        imageUrl: '${product['imageUrl'] ?? ''}'));
  }

  Future<void> _choosePackage(Map<String, dynamic> product) async {
    final packs = product['packaging'] is List
        ? (product['packaging'] as List)
            .whereType<Map>()
            .where((p) => p['enabled'] != false)
            .toList()
        : <Map>[];
    if (packs.isEmpty) {
      _snack(context, 'This product has no order package options.');
      return;
    }
    final selected = await showModalBottomSheet<Map>(
        context: context,
        showDragHandle: true,
        builder: (context) => SafeArea(
                child: ListView(
                    shrinkWrap: true,
                    padding: const EdgeInsets.all(18),
                    children: [
                  Text('Choose ${product['name'] ?? 'namkeen'} pack',
                      style: const TextStyle(
                          fontSize: 19,
                          fontWeight: FontWeight.w800,
                          color: navy)),
                  const SizedBox(height: 10),
                  for (final pack in packs)
                    Card(
                        child: ListTile(
                      leading: const CircleAvatar(
                          backgroundColor: Color(0xFFEAF2FF),
                          child: Icon(Icons.inventory_2_outlined, color: navy)),
                      title: Text('${pack['name']}'),
                      subtitle: Text('Price ${_money(pack['pricePaise'])}'),
                      trailing: const Icon(Icons.add_circle, color: blue),
                      onTap: () => Navigator.pop(context, pack),
                    ))
                ])));
    if (selected == null || !mounted) return;
    final id = '${product['id'] ?? product['_id'] ?? ''}';
    if (id.isEmpty) {
      _snack(
          context, 'Product is missing its server ID. Refresh the catalogue.');
      return;
    }
    CartStore.add(CartLine(
        deal:_deal(product),productId: id,
        name: '${product['name'] ?? 'Namkeen'}',
        packaging: '${selected['name']}',
        piecesPerPack: int.tryParse('${selected['units']}') ?? 1,
        quantity: 1,
        unitPricePaise: int.tryParse('${selected['pricePaise']}') ?? 0,
        imageUrl: '${product['imageUrl'] ?? ''}'));
  }

  String _productPrice(dynamic p) {
    final packs = p is Map ? enabledPacksOf(p) : <Map>[];
    final paise = packs.isEmpty ? paiseOf(p['mrpPaise']) : paiseOf(packs.first['pricePaise']);
    return (paise / 100).toStringAsFixed(paise % 100 == 0 ? 0 : 2);
  }
}

class CartLine {
  const CartLine(
      {this.deal,required this.productId,
      required this.name,
      required this.packaging,
      required this.piecesPerPack,
      required this.quantity,
      required this.unitPricePaise,
      this.mrpPaise = 0,
      required this.imageUrl});
  final Map? deal;
  /// Price of one pack before discount, or 0 when there is no discount.
  final int mrpPaise;
  final String productId, name, packaging, imageUrl;
  final int piecesPerPack, quantity, unitPricePaise;
  CartLine copyWith({int? quantity}) => CartLine(
      deal:deal,productId: productId,
      name: name,
      packaging: packaging,
      piecesPerPack: piecesPerPack,
      quantity: quantity ?? this.quantity,
      unitPricePaise: unitPricePaise,
      mrpPaise: mrpPaise,
      imageUrl: imageUrl);
}

class CartStore {
  static final ValueNotifier<List<CartLine>> lines = ValueNotifier([]);
  static bool _restored = false;
  static Future<void> restore() async {
    if (_restored) return;
    _restored = true;
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString('saved_cart');
    if (raw == null || raw.isEmpty) return;
    try {
      final rows = jsonDecode(raw);
      if (rows is List) {
        lines.value = rows.whereType<Map>().map((row) => CartLine(
          deal:row['deal'] as Map?,productId: '${row['productId'] ?? ''}', name: '${row['name'] ?? 'Namkeen'}', packaging: '${row['packaging'] ?? ''}',
          piecesPerPack: int.tryParse('${row['piecesPerPack'] ?? 1}') ?? 1, quantity: int.tryParse('${row['quantity'] ?? 1}') ?? 1,
          unitPricePaise: int.tryParse('${row['unitPricePaise'] ?? 0}') ?? 0, mrpPaise: int.tryParse('${row['mrpPaise'] ?? 0}') ?? 0, imageUrl: '${row['imageUrl'] ?? ''}')).where((line) => line.productId.isNotEmpty && line.quantity > 0).toList();
      }
    } catch (_) {}
  }
  static void _save() {
    final rows = lines.value.map((line) => {'deal':line.deal,'productId': line.productId, 'name': line.name, 'packaging': line.packaging, 'piecesPerPack': line.piecesPerPack, 'quantity': line.quantity, 'unitPricePaise': line.unitPricePaise, 'mrpPaise': line.mrpPaise, 'imageUrl': line.imageUrl}).toList();
    SharedPreferences.getInstance().then((prefs) => prefs.setString('saved_cart', jsonEncode(rows)));
  }
  static int get count =>
      lines.value.fold(0, (sum, line) => sum + line.quantity);
  static int get totalPaise => lines.value
      .fold(0, (sum, line) => sum + line.quantity * line.unitPricePaise);
  static int get savings {
    final amounts=<String,int>{},rules=<String,Map>{};
    for(final line in lines.value){
      amounts[line.productId]=(amounts[line.productId]??0)+line.quantity*line.unitPricePaise;
      if(line.deal!=null)rules[line.productId]=line.deal!;
    }
    var off=0;
    rules.forEach((id,d){ if(amounts[id]! >= d['minPaise']) off+=d['offPaise'] as int; });
    return off;
  }
  static int get netPaise=>totalPaise-savings;
  static int get fullPaise => lines.value.fold(
      0,
      (sum, line) =>
          sum + line.quantity * math.max(line.mrpPaise, line.unitPricePaise));

  /// Refreshes prices from the loaded catalogue and drops anything this
  /// account cannot buy. Returns how many lines were removed.
  static int sync(List<Map<String, dynamic>> products) {
    if (lines.value.isEmpty) return 0;
    final byId = {for (final p in products) productIdOf(p): p};
    final next = <CartLine>[];
    for (final line in lines.value) {
      final product = byId[line.productId];
      if (product == null || product['inStock'] == false) continue;
      for (final pack in enabledPacksOf(product)) {
        if ('${pack['name']}' != line.packaging) continue;
        next.add(CartLine(
            deal: _deal(product),
            productId: line.productId,
            name: '${product['name'] ?? line.name}',
            packaging: line.packaging,
            piecesPerPack: int.tryParse('${pack['units']}') ?? 1,
            quantity: line.quantity,
            unitPricePaise: paiseOf(pack['pricePaise']),
            mrpPaise: packMrpPaise(product, pack),
            imageUrl: firstPhotoOf(product) ?? ''));
      }
    }
    final removed = lines.value.length - next.length;
    lines.value = next;
    _save();
    return removed;
  }
  static void add(CartLine item) {
    final next = [...lines.value];
    final i = next.indexWhere((line) =>
        line.productId == item.productId && line.packaging == item.packaging);
    if (i >= 0)
      next[i] = item.copyWith(quantity: next[i].quantity + item.quantity);
    else
      next.add(item);
    lines.value = next;
    _save();
  }

  static void setQuantity(int index, int quantity) {
    final next = [...lines.value];
    if (quantity <= 0)
      next.removeAt(index);
    else
      next[index] = next[index].copyWith(quantity: quantity);
    lines.value = next;
    _save();
  }

  static void clear() {
    lines.value = [];
    _save();
  }
}

class ProductPhoto extends StatefulWidget {
  const ProductPhoto(
      {super.key,
      required this.product,
      this.fit = BoxFit.cover,
      this.showArrows = true});
  final Map product;
  final bool showArrows;
  final BoxFit fit;
  @override
  State<ProductPhoto> createState() => _ProductPhotoState();
}

class _ProductPhotoState extends State<ProductPhoto> {
  int index = 0;
  late final PageController controller;

  @override
  void initState() {
    super.initState();
    controller = PageController();
  }

  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  void move(int delta, int length) {
    if (length < 2) return;
    final next = (index + delta + length) % length;
    controller.animateToPage(next,
        duration: const Duration(milliseconds: 220), curve: Curves.easeOut);
  }

  @override
  Widget build(BuildContext context) {
    final urls = <String>[];
    final many = widget.product['imageUrls'];
    if (many is List)
      urls.addAll(many.map((e) => '$e').where((e) => e.startsWith('http')));
    final one = widget.product['imageUrl']?.toString() ?? '';
    if (urls.isEmpty && one.startsWith('http')) urls.add(one);
    if (urls.isEmpty)
      return const Center(
          child: Icon(Icons.fastfood_outlined, size: 36, color: blue));
    return Stack(alignment: Alignment.bottomCenter, children: [
      PageView.builder(
          controller: controller,
          itemCount: urls.length,
          onPageChanged: (v) => setState(() => index = v),
          itemBuilder: (_, i) => Image.network(urls[i],
              fit: widget.fit,
              width: double.infinity,
              errorBuilder: (_, __, ___) =>
                  const Icon(Icons.broken_image_outlined))),
      if (urls.length > 1 && widget.showArrows) ...[
        Positioned(
            left: 4,
            top: 0,
            bottom: 0,
            child: Center(
                child: IconButton.filledTonal(
                    tooltip: 'Previous image',
                    onPressed: () => move(-1, urls.length),
                    icon: const Icon(Icons.chevron_left_rounded)))),
        Positioned(
            right: 4,
            top: 0,
            bottom: 0,
            child: Center(
                child: IconButton.filledTonal(
                    tooltip: 'Next image',
                    onPressed: () => move(1, urls.length),
                    icon: const Icon(Icons.chevron_right_rounded))))
      ],
      if (urls.length > 1)
        Padding(
            padding: const EdgeInsets.all(6),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              for (var i = 0; i < urls.length; i++)
                Container(
                    width: 7,
                    height: 7,
                    margin: const EdgeInsets.symmetric(horizontal: 2),
                    decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: i == index ? Colors.white : Colors.white54))
            ]))
    ]);
  }
}

class OrderSuccessDialog extends StatelessWidget {
  const OrderSuccessDialog({super.key, required this.title, required this.message});
  final String title, message;
  @override
  Widget build(BuildContext context) => Dialog(
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
    child: Padding(padding: const EdgeInsets.fromLTRB(24, 26, 24, 20), child: Column(mainAxisSize: MainAxisSize.min, children: [
      Container(width: 72, height: 72, decoration: BoxDecoration(color: const Color(0xFFE8F8F0), borderRadius: BorderRadius.circular(24)), child: const Icon(Icons.check_rounded, color: Colors.green, size: 44)),
      const SizedBox(height: 14),
      Text(title, textAlign: TextAlign.center, style: const TextStyle(color: navy, fontSize: 23, fontWeight: FontWeight.w900)),
      const SizedBox(height: 8),
      Text(message, textAlign: TextAlign.center, style: const TextStyle(color: Colors.black54, height: 1.35)),
      const SizedBox(height: 20),
      SizedBox(width: double.infinity, child: FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Continue')))
    ])));
}

class ScratchRewardDialog extends StatefulWidget {
  const ScratchRewardDialog({super.key, required this.code, required this.rewardPaise});
  final String code;
  final int rewardPaise;
  @override State<ScratchRewardDialog> createState() => _ScratchRewardDialogState();
}

class _ScratchRewardDialogState extends State<ScratchRewardDialog> {
  int scratches = 0;
  bool get revealed => scratches >= 6;
  @override
  Widget build(BuildContext context) => Dialog(
    insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(26)),
    child: SingleChildScrollView(padding: const EdgeInsets.all(20), child: Column(mainAxisSize: MainAxisSize.min, children: [
      const Icon(Icons.redeem_rounded, color: Color(0xFF9A6500), size: 38),
      const SizedBox(height: 8),
      Text(revealed ? 'Your reward' : 'Scratch your reward!', textAlign: TextAlign.center, style: TextStyle(color: navy, fontSize: 22, fontWeight: FontWeight.w900)),
      const SizedBox(height: 6),
      if (!revealed) const Text('Order confirmed. Tap or scratch below.', textAlign: TextAlign.center, style: TextStyle(color: Colors.black54, fontSize: 14)),
      const SizedBox(height: 18),
      GestureDetector(onPanUpdate: (_) { if (!revealed) setState(() => scratches++); }, onTap: () { if (!revealed) setState(() => scratches = 6); }, child: Container(width: double.infinity, constraints: const BoxConstraints(minHeight: 142), padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 16), decoration: BoxDecoration(color: revealed ? const Color(0xFFFFF3C4) : const Color(0xFFB8C2D1), borderRadius: BorderRadius.circular(18), border: Border.all(color: const Color(0xFFE6B93D), width: 2)), child: Center(child: revealed ? Column(mainAxisAlignment: MainAxisAlignment.center, children: [const Text('YOU WON', style: TextStyle(color: Color(0xFF795400), fontWeight: FontWeight.w900)), const SizedBox(height: 5), FittedBox(fit: BoxFit.scaleDown,child: Text('₹${(widget.rewardPaise / 100).toStringAsFixed(0)} OFF', style: const TextStyle(color: navy, fontSize: 30, fontWeight: FontWeight.w900))), const SizedBox(height: 8), Text(widget.code, textAlign: TextAlign.center, softWrap: true, style: const TextStyle(color: navy, fontSize: 13, height: 1.4, fontWeight: FontWeight.w800))]) : const Column(mainAxisAlignment: MainAxisAlignment.center, children: [Icon(Icons.touch_app_rounded, color: navy, size: 36), SizedBox(height: 7), Text('Rub here to reveal', textAlign: TextAlign.center, style: TextStyle(color: navy, fontWeight: FontWeight.w900))])))),
      const SizedBox(height: 10),
      Text(revealed ? 'Reward saved in Coupons for your next order.' : 'Scratch with your finger to reveal the discount.', textAlign: TextAlign.center, style: const TextStyle(color: Color(0xFF795400), fontSize: 12)),
      const SizedBox(height: 16),
      SizedBox(width: double.infinity, child: FilledButton(onPressed: revealed ? () => Navigator.pop(context) : null, child: const Text('Done'))),
    ])));
}

class CartPage extends StatefulWidget {
  const CartPage({super.key, this.onOrderCompleted});
  final VoidCallback? onOrderCompleted;
  @override
  State<CartPage> createState() => _CartPageState();
}

class _CartPageState extends State<CartPage> {
  bool busy = false;
  bool _orderFinished = false;
  bool _paymentLaunching = false;
  String? _activePaymentOrderId;
  String paymentMethod = 'cod';
  List<dynamic> coupons = [];
  Map<String, dynamic>? selectedCoupon;
  bool couponDismissed = false;
  Timer? _couponRefreshTimer;
  int get couponDiscountPaise {
    final discount =
        int.tryParse('${selectedCoupon?['discountPaise'] ?? 0}') ?? 0;
    final minimum =
        int.tryParse('${selectedCoupon?['minOrderPaise'] ?? 0}') ?? 0;
    return selectedCoupon != null && CartStore.netPaise >= minimum
        ? discount.clamp(0, CartStore.netPaise)
        : 0;
  }

  int get payablePaise => CartStore.netPaise - couponDiscountPaise;
  @override
  void initState() {
    super.initState();
    _cashfree.setCallback(_onCashfreeSuccess, _onCashfreeError);
    _loadCoupons();
    _couponRefreshTimer =
        Timer.periodic(const Duration(seconds: 15), (_) => _loadCoupons());
  }

  Future<void> _loadCoupons() async {
    if (Api.token == null) return;
    try {
      final latest = await Api.availableCoupons();
      if (!mounted) return;
      setState(() {
        coupons = latest;
        if (couponDismissed) {
          selectedCoupon = null;
          return;
        }
        final currentCode = selectedCoupon?['code']?.toString();
        final current = latest
            .whereType<Map>()
            .where((c) =>
                c['code']?.toString() == currentCode &&
                (int.tryParse('${c['minOrderPaise'] ?? 0}') ?? 0) <=
                    CartStore.netPaise)
            .toList();
        if (current.isNotEmpty) {
          selectedCoupon = Map<String, dynamic>.from(current.first);
        } else {
          final eligible = latest
              .whereType<Map>()
              .where((c) =>
                  (int.tryParse('${c['minOrderPaise'] ?? 0}') ?? 0) <=
                      CartStore.netPaise &&
                  c['active'] != false)
              .toList();
          eligible.sort((a, b) =>
              (int.tryParse('${b['discountPaise'] ?? 0}') ?? 0)
                  .compareTo(int.tryParse('${a['discountPaise'] ?? 0}') ?? 0));
          selectedCoupon = eligible.isEmpty
              ? null
              : Map<String, dynamic>.from(eligible.first);
        }
      });
    } catch (_) {}
  }

  @override
  void dispose() {
    _couponRefreshTimer?.cancel();
    super.dispose();
  }

  final CFPaymentGatewayService _cashfree = CFPaymentGatewayService();

  Future<void> _onCashfreeSuccess(String cashfreeOrderId) async {
    final orderId = _activePaymentOrderId;
    if (orderId == null || orderId.isEmpty || _orderFinished) return;
    try {
      final result = await Api.verifyCashfreePayment(orderId);
      if (result['paid'] != true) {
        throw ApiException('Payment is still being verified. Please do not pay again.');
      }
      if (mounted && !_orderFinished) {
        await _finishOrder('Payment successful',
            'Your online payment was verified and the order was sent to Shiv Special.',
            scratchCouponCode: result['scratchCoupon'] is Map ? result['scratchCoupon']['code']?.toString() : null,
            scratchRewardPaise: result['scratchCoupon'] is Map ? int.tryParse('${result['scratchCoupon']['discountPaise'] ?? 0}') : null);
      }
    } catch (_) {
      unawaited(_reconcilePayment(orderId));
      if (mounted) _snack(context, 'Payment is being verified. Please do not pay again.');
    }
  }

  void _onCashfreeError(CFErrorResponse error, String cashfreeOrderId) {
    final orderId = _activePaymentOrderId;
    if (orderId == null || orderId.isEmpty || _orderFinished) return;
    final detail = error.getMessage()?.trim();
    if (mounted) {
      _snack(context, detail == null || detail.isEmpty
          ? 'Cashfree checkout open nahi ho paaya. Please try again.'
          : 'Cashfree: $detail');
    }
    unawaited(_reconcilePayment(orderId));
  }

  Future<void> placeOrder() async {
    if (Api.token == null) {
      await Navigator.of(context).push<void>(MaterialPageRoute(
          builder: (_) => const LoginPage(openCart: true)));
      return;
    }
    setState(() => busy = true);
    try {
      final profile = await Api.me();
      final user = profile['user'] is Map ? profile['user'] as Map : profile;
      if ('${user['address'] ?? ''}'.trim().isEmpty) {
        if (!mounted) return;
        final saved = await askDeliveryAddress(context);
        if (!mounted) return;
        if (!saved) {
          setState(() => busy = false);
          return;
        }
      }
    } catch (e) {
      if (mounted) _snack(context, 'Address verify nahi ho paaya. Please try again.');
      if(mounted)setState(()=>busy=false);
      return;
    }
    Map<String, dynamic>? createdOrder;
    try {
      final lines=List<CartLine>.of(CartStore.lines.value);
      final method=paymentMethod,code=selectedCoupon?['code']?.toString();
      final quote=await Api.createOrder(lines,paymentMethod:method,couponCode:code,quote:true);
      if(!mounted)return;
      final int finalPrice=quote['totalPaise'];
      if(finalPrice!=payablePaise){
        final ok=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(
          title:const Text('Updated total'),
          content:Text('The current price or offer has changed. Product savings ${_moneyFmt(quote['productDiscountPaise'])}. Continue for ${_moneyFmt(finalPrice)}?'),
          actions:[TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Review cart')),FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Continue'))]));
        if(ok!=true||!mounted)return;
      }
      if(method!=paymentMethod||!listEquals(lines,CartStore.lines.value))throw ApiException('Cart changed. Please review it again.');
      createdOrder=await Api.createOrder(lines,paymentMethod:method,couponCode:code,expectedTotalPaise:finalPrice);
      if (paymentMethod == 'upi') {
        await _startCashfree(createdOrder);
      } else {
        await _finishOrder('Order placed',
            'Your COD order has been sent to Shiv Special. Track confirmation in My Orders.',
            scratchCouponCode: createdOrder['scratchCoupon'] is Map ? createdOrder['scratchCoupon']['code']?.toString() : null,
            scratchRewardPaise: createdOrder['scratchCoupon'] is Map ? int.tryParse('${createdOrder['scratchCoupon']['discountPaise'] ?? 0}') : null);
      }
    } catch (e) {
      final orderId = createdOrder?['_id']?.toString();
      var paymentPending = false;
      if (paymentMethod == 'upi' && orderId != null && orderId.isNotEmpty) {
        paymentPending = await _cancelOrKeepPending(orderId);
      }
      if (mounted) {
        _snack(context, paymentPending
            ? 'Payment is still being verified. Amount debited ho sakta hai—please dobara payment na karein.'
            : e.toString());
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _startCashfree(Map<String, dynamic> order) async {
    if (_paymentLaunching) return;
    _paymentLaunching = true;
    final mongoId = '${order['_id'] ?? order['id'] ?? ''}';
    try {
      if (mongoId.isEmpty) throw ApiException('Payment reference is missing.');
      _activePaymentOrderId = mongoId;
      if (mounted) _snack(context, 'Secure payment window opening…');
      final sessionData = await Api.cashfreeSession(mongoId);
      final environmentName = '${sessionData['environment']}'.trim().toLowerCase();
      if (environmentName != 'production' && environmentName != 'sandbox') {
        throw ApiException('Cashfree payment environment is unavailable. Please contact support.');
      }
      final cashfreeOrderId = '${sessionData['orderId'] ?? ''}'.trim();
      final paymentSessionId = '${sessionData['paymentSessionId'] ?? ''}'.trim();
      if (cashfreeOrderId.isEmpty || paymentSessionId.isEmpty) {
        throw ApiException('Cashfree could not prepare a secure payment session. Please try again.');
      }
      final environment = environmentName == 'production'
          ? CFEnvironment.PRODUCTION
          : CFEnvironment.SANDBOX;
      final session = CFSessionBuilder()
          .setEnvironment(environment)
          .setOrderId(cashfreeOrderId)
          .setPaymentSessionId(paymentSessionId)
          .build();
      final theme = CFThemeBuilder()
          .setNavigationBarBackgroundColorColor('#0B45C3')
          .setNavigationBarTextColor('#FFFFFF')
          .build();
      final payment = CFWebCheckoutPaymentBuilder()
          .setSession(session)
          .setTheme(theme)
          .build();
      _cashfree.setCallback(_onCashfreeSuccess, _onCashfreeError);
      _cashfree.doPayment(payment);
      if (mounted) _snack(context, 'Cashfree checkout launch requested.');
    } finally {
      _paymentLaunching = false;
    }
  }

  Future<void> _reconcilePayment(String orderId) async {
    for (var attempt = 0; attempt < 24 && !_orderFinished; attempt++) {
      try {
        final result = await Api.verifyCashfreePayment(orderId);
        if (result['paid'] != true) {
          await Future<void>.delayed(const Duration(seconds: 5));
          continue;
        }
        if (mounted && !_orderFinished) {
          await _finishOrder('Payment successful',
              'Your online payment was verified and the order was sent to Shiv Special.',
              scratchCouponCode: result['scratchCoupon'] is Map ? result['scratchCoupon']['code']?.toString() : null,
              scratchRewardPaise: result['scratchCoupon'] is Map ? int.tryParse('${result['scratchCoupon']['discountPaise'] ?? 0}') : null);
        }
        return;
      } on ApiException catch (error) {
        final message = error.toString().toLowerCase();
        if (message.contains('already processed') ||
            message.contains('not found')) return;
        if (!message.contains('not completed') &&
            !message.contains('pending') &&
            !message.contains('processing')) {
          if (attempt >= 3) return;
        }
      } catch (_) {
        if (attempt >= 3) return;
      }
      await Future<void>.delayed(const Duration(seconds: 5));
    }
  }

  Future<bool> _cancelOrKeepPending(String orderId) async {
    try {
      final result = await Api.cancelCashfreePayment(orderId);
      if (result['paymentPending'] == true || result['paid'] == true) {
        return result['paymentPending'] == true;
      }
    } catch (_) {}
    return false;
  }

  Future<void> _finishOrder(String title, String message, {String? scratchCouponCode, int? scratchRewardPaise}) async {
    if (_orderFinished) return;
    _orderFinished = true;
    CartStore.clear();
    if (scratchCouponCode != null && scratchCouponCode.trim().isNotEmpty) {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setInt('new_coupon_count', (prefs.getInt('new_coupon_count') ?? 0) + 1);
      await prefs.setString('pending_scratch_code', scratchCouponCode);
      await prefs.setInt('pending_scratch_reward', scratchRewardPaise ?? 0);
    }
    if (!mounted) return;
    await showDialog<void>(
        context: context,
        builder: (c) => OrderSuccessDialog(title: title, message: message));
    if (mounted) {
      widget.onOrderCompleted?.call();
      Navigator.of(context).popUntil((route) => route.isFirst);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
            title: const Text('My cart'),
            backgroundColor: storeBlue,
            foregroundColor: Colors.white),
        body: ValueListenableBuilder<List<CartLine>>(
          valueListenable: CartStore.lines,
          builder: (context, lines, _) => lines.isEmpty
              ? _state('Your cart is empty', 'Add a product to start your order.',
                  icon: Icons.shopping_cart_outlined)
              : ListView(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 150),
                  children: [
                      Container(
                          padding: const EdgeInsets.all(15),
                          decoration: BoxDecoration(
                              color: const Color(0xFFEAF2FF),
                              borderRadius: BorderRadius.circular(20)),
                          child: Row(children: [
                            const Icon(Icons.shopping_bag_rounded,
                                color: blue, size: 28),
                            const SizedBox(width: 10),
                            Text('${CartStore.count} packs in your cart',
                                style: const TextStyle(
                                    color: navy, fontWeight: FontWeight.w800))
                          ])),
                      const SizedBox(height: 12),
                      for (var i = 0; i < lines.length; i++)
                        _cartLine(lines[i], i),
                      const SizedBox(height: 8),
                      Card(
                          color: const Color(0xFFF3F7FF),
                          child: Padding(
                              padding: const EdgeInsets.all(16),
                              child: Column(children: [
                                Row(
                                    mainAxisAlignment:
                                        MainAxisAlignment.spaceBetween,
                                    children: [
                                      Text('Price (${CartStore.count} packs)',
                                          style: const TextStyle(
                                              color: Colors.black54)),
                                      Text(_moneyFmt(CartStore.fullPaise),
                                          style: const TextStyle(
                                              fontWeight: FontWeight.w800))
                                    ]),
                                if (CartStore.fullPaise > CartStore.totalPaise)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 9),
                                    child: Row(
                                        mainAxisAlignment:
                                            MainAxisAlignment.spaceBetween,
                                        children: [
                                          const Text('Discount',
                                              style: TextStyle(
                                                  color: storeGreen)),
                                          Text(
                                              '- ${_moneyFmt(CartStore.fullPaise - CartStore.totalPaise)}',
                                              style: const TextStyle(
                                                  color: storeGreen,
                                                  fontWeight: FontWeight.w800)),
                                        ]),
                                  ),
                                if(CartStore.savings>0) Text('Product offer  − ${_moneyFmt(CartStore.savings)}',style:const TextStyle(color:Colors.green,fontWeight:FontWeight.bold)),
                                if (couponDiscountPaise > 0) ...[
                                  const SizedBox(height: 9),
                                  Row(
                                      mainAxisAlignment:
                                          MainAxisAlignment.spaceBetween,
                                      children: [
                                        const Text('Coupon discount',
                                            style:
                                                TextStyle(color: Colors.green)),
                                        Text('- ${_money(couponDiscountPaise)}',
                                            style: const TextStyle(
                                                color: Colors.green,
                                                fontWeight: FontWeight.w800))
                                      ])
                                ],
                                const Divider(height: 20),
                                Row(
                                    mainAxisAlignment:
                                        MainAxisAlignment.spaceBetween,
                                    children: [
                                      const Text('Payable total',
                                          style: TextStyle(
                                              color: navy,
                                              fontSize: 18,
                                              fontWeight: FontWeight.w900)),
                                      Text(_moneyFmt(payablePaise),
                                          style: const TextStyle(
                                              color: navy,
                                              fontSize: 21,
                                              fontWeight: FontWeight.w900))
                                    ])
                              ]))),
                      const SizedBox(height: 14),
                      if (Api.token != null) Card(
                          color: const Color(0xFFFFF8E7),
                          child: Padding(
                              padding: const EdgeInsets.fromLTRB(14, 12, 14, 8),
                              child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(children: [
                                      const Icon(Icons.local_offer_rounded,
                                          color: Color(0xFF9A6500)),
                                      const SizedBox(width: 8),
                                      const Expanded(
                                          child: Text('Coupons & offers',
                                              style: TextStyle(
                                                  color: navy,
                                                  fontWeight:
                                                      FontWeight.w900))),
                                      IconButton(
                                          tooltip: 'Refresh active coupons',
                                          onPressed: busy ? null : _loadCoupons,
                                          icon: const Icon(
                                              Icons.refresh_rounded)),
                                      if (selectedCoupon != null)
                                        TextButton(
                                            onPressed: () => setState(() { selectedCoupon = null; couponDismissed = true; }),
                                            child: const Text('Remove'))
                                    ]),
                                    if (coupons.isEmpty)
                                      const Padding(
                                          padding: EdgeInsets.only(bottom: 8),
                                          child: Text(
                                              'No active coupons available right now.'))
                                    else
                                      DropdownButtonFormField<String>(
                                          value: selectedCoupon?['code']
                                              ?.toString(),
                                          isExpanded: true,
                                          decoration: const InputDecoration(
                                              labelText: 'Select a coupon',
                                              prefixIcon: Icon(Icons
                                                  .confirmation_number_outlined)),
                                          items: [
                                            const DropdownMenuItem<String>(
                                                value: '',
                                                child: Text(
                                                    'Do not apply coupon')),
                                            for (final c
                                                in coupons.whereType<Map>())
                                              DropdownMenuItem<String>(
                                                  value: '${c['code']}',
                                                  child: Text(
                                                      '${c['name']} • ${_money(c['discountPaise'])} off • Min ${_money(c['minOrderPaise'] ?? 0)}'))
                                          ],
                                          onChanged: (v) => setState(() =>
                                              selectedCoupon = v == null ||
                                                      v.isEmpty
                                                  ? null
                                                  : Map<String, dynamic>.from(
                                                      coupons.firstWhere((c) =>
                                                          c['code'] == v)))),
                                    if (selectedCoupon != null &&
                                        couponDiscountPaise == 0)
                                      const Padding(
                                          padding: EdgeInsets.only(top: 6),
                                          child: Text(
                                              'Minimum order value is not reached for this coupon.',
                                              style: TextStyle(
                                                  color: Colors.deepOrange)))
                                  ]))),
                      const SizedBox(height: 18),
                      const Text('Choose payment method',
                          style: TextStyle(
                              color: navy,
                              fontSize: 18,
                              fontWeight: FontWeight.w900)),
                      const SizedBox(height: 9),
                      _paymentTile('cod', Icons.payments_outlined,
                          'Cash on Delivery', 'Pay when your order arrives'),
                      const SizedBox(height: 9),
                      _paymentTile('upi', Icons.account_balance_wallet_outlined,
                          'Online UPI', 'Secure payment powered by Cashfree'),
                    ]),
        ),
        bottomNavigationBar: SafeArea(
            child: Padding(
                padding: const EdgeInsets.all(16),
                child: ValueListenableBuilder<List<CartLine>>(
                    valueListenable: CartStore.lines,
                    builder: (_, lines, __) => FilledButton.icon(
                          onPressed: busy || lines.isEmpty ? null : placeOrder,
                          style: FilledButton.styleFrom(
                              backgroundColor: storeCta,
                              padding:
                                  const EdgeInsets.symmetric(vertical: 16)),
                          icon: Icon(paymentMethod == 'upi'
                              ? Icons.lock_rounded
                              : Icons.check_circle_outline),
                          label: busy
                              ? const SizedBox(
                                  width: 22,
                                  height: 22,
                                  child: CircularProgressIndicator(
                                      strokeWidth: 2, color: Colors.white))
                              : Text(Api.token == null
                                  ? 'Login to place order  •  ${_moneyFmt(payablePaise)}'
                                  : paymentMethod == 'upi'
                                  ? 'Pay securely  •  ${_moneyFmt(payablePaise)}'
                                  : 'Place COD order  •  ${_moneyFmt(payablePaise)}'),
                        )))),
      );

  Widget _cartLine(CartLine line, int index) => Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
          padding: const EdgeInsets.all(11),
          child: Row(children: [
            Container(
                width: 72,
                height: 72,
                decoration: BoxDecoration(
                    color: const Color(0xFFF1F6FF),
                    borderRadius: BorderRadius.circular(14)),
                clipBehavior: Clip.antiAlias,
                child: ProductPhoto(
                    product: {'imageUrl': line.imageUrl, 'name': line.name},
                    fit: BoxFit.contain)),
            const SizedBox(width: 12),
            Expanded(
                child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                  Text(line.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          color: navy,
                          fontWeight: FontWeight.w900,
                          fontSize: 16)),
                  const SizedBox(height: 3),
                  Text('${line.packaging} • ${line.piecesPerPack} pcs',
                      style:
                          const TextStyle(color: Colors.black54, fontSize: 12)),
                  const SizedBox(height: 8),
                  Row(children: [
                    Container(
                        decoration: BoxDecoration(
                            color: const Color(0xFFEAF2FF),
                            borderRadius: BorderRadius.circular(18)),
                        child: Row(children: [
                          IconButton(
                              onPressed: () => CartStore.setQuantity(
                                  index, line.quantity - 1),
                              icon: const Icon(Icons.remove, size: 17),
                              visualDensity: VisualDensity.compact),
                          Text('${line.quantity}',
                              style: const TextStyle(
                                  color: navy, fontWeight: FontWeight.w900)),
                          IconButton(
                              onPressed: () => CartStore.setQuantity(
                                  index, line.quantity + 1),
                              icon: const Icon(Icons.add, size: 17),
                              visualDensity: VisualDensity.compact)
                        ])),
                    const SizedBox(width: 12),
                    Expanded(
                        child: PriceLine(line.quantity * line.unitPricePaise,
                            line.quantity * line.mrpPaise,
                            size: 16))
                  ])
                ]))
          ])));

  Widget _paymentTile(
          String value, IconData icon, String title, String subtitle) =>
      InkWell(
          onTap: () => setState(() => paymentMethod = value),
          borderRadius: BorderRadius.circular(17),
          child: Container(
              padding: const EdgeInsets.all(13),
              decoration: BoxDecoration(
                  color: paymentMethod == value
                      ? const Color(0xFFEAF2FF)
                      : Colors.white,
                  borderRadius: BorderRadius.circular(17),
                  border: Border.all(
                      color: paymentMethod == value
                          ? blue
                          : const Color(0xFFDCE5F1),
                      width: paymentMethod == value ? 2 : 1)),
              child: Row(children: [
                Icon(icon,
                    color: paymentMethod == value ? blue : Colors.black54,
                    size: 28),
                const SizedBox(width: 12),
                Expanded(
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                      Text(title,
                          style: const TextStyle(
                              color: navy, fontWeight: FontWeight.w800)),
                      const SizedBox(height: 3),
                      Text(subtitle,
                          style: const TextStyle(
                              color: Colors.black54, fontSize: 12))
                    ])),
                Icon(
                    paymentMethod == value
                        ? Icons.radio_button_checked
                        : Icons.radio_button_off,
                    color: paymentMethod == value ? blue : Colors.black26)
              ])));
}

class ProductEditorPage extends StatefulWidget {
  const ProductEditorPage({super.key, this.product});
  final Map<String, dynamic>? product;
  @override
  State<ProductEditorPage> createState() => _ProductEditorPageState();
}

class _PackInput {
  _PackInput({String name = '', String units = '', String price = '', String discount = '', String cost = '', Map? online, Map? cod, Map? legacy})
      : name = TextEditingController(text: name),
        units = TextEditingController(text: units),
        price = TextEditingController(text: price),
        discount = TextEditingController(text: discount),
        cost = TextEditingController(text: cost),
        onlineEnabled = (online ?? legacy ?? const {})['enabled'] == true,
        onlineMinQuantity = TextEditingController(text: '${(online ?? legacy ?? const {})['minQuantity'] ?? ''}'),
        onlineMinSpend = TextEditingController(text: _formatPaise((online ?? legacy ?? const {})['minSpendPaise'])),
        onlineReward = TextEditingController(text: _formatPaise((online ?? legacy ?? const {})['rewardPaise'])),
        codEnabled = (cod ?? legacy ?? const {})['enabled'] == true,
        codMinQuantity = TextEditingController(text: '${(cod ?? legacy ?? const {})['minQuantity'] ?? ''}'),
        codMinSpend = TextEditingController(text: _formatPaise((cod ?? legacy ?? const {})['minSpendPaise'])),
        codReward = TextEditingController(text: _formatPaise((cod ?? legacy ?? const {})['rewardPaise']));
  static String _formatPaise(dynamic value) { final n = (num.tryParse('$value') ?? 0) / 100; return n == 0 ? '' : n.toStringAsFixed(n == n.roundToDouble() ? 0 : 2); }
  // price is before discount; discount and cost are for one pack.
  int get basePaise => ((num.tryParse(price.text.trim()) ?? 0) * 100).round();
  int get offPaise => percent
      ? (basePaise * (num.tryParse(discount.text.trim()) ?? 0) / 100).round()
      : ((num.tryParse(discount.text.trim()) ?? 0) * 100).round();
  int get finalPaise => basePaise - offPaise;
  int get costPaise => ((num.tryParse(cost.text.trim()) ?? 0) * 100).round();
  bool percent = false;
  final TextEditingController name, units, price, discount, cost, onlineMinQuantity, onlineMinSpend, onlineReward, codMinQuantity, codMinSpend, codReward;
  bool onlineEnabled, codEnabled;
  void dispose() { for (final c in [name, units, price, discount, cost, onlineMinQuantity, onlineMinSpend, onlineReward, codMinQuantity, codMinSpend, codReward]) { c.dispose(); } }
}

class _ProductEditorPageState extends State<ProductEditorPage> {
  final form = GlobalKey<FormState>();
  late final TextEditingController name, category, description;
  List<String> managedCategories = [];
  late List<_PackInput> packs;
  final Set<String> audienceSelection = <String>{};
  final _deals={'customer':_DealFields(),'retailer':_DealFields()};
  late bool nonRefundable;
  late List<String> imageUrls;
  Uint8List? previewBytes;
  bool busy = false;
  double uploadProgress = 0;
  String? error;

  String _rupees(dynamic paise) {
    if (paise == null) return '';
    final n = (num.tryParse('$paise') ?? 0) / 100;
    return n == n.roundToDouble() ? n.toStringAsFixed(0) : n.toStringAsFixed(2);
  }
  List<String> _initialImageUrls() {
    final many = widget.product?['imageUrls'];
    final urls = many is List ? many.map((e) => '$e').where((e) => e.startsWith('http')).toList() : <String>[];
    final one = widget.product?['imageUrl']?.toString() ?? '';
    if (urls.isEmpty && one.startsWith('http')) urls.add(one);
    while (urls.length < 3) urls.add('');
    return urls.take(3).toList();
  }
  @override
  void initState() {
    super.initState();
    final p = widget.product ?? <String, dynamic>{};
    name = TextEditingController(text: '${p['name'] ?? ''}');
    category = TextEditingController(text: '${p['category'] ?? ''}');
    description = TextEditingController(text: '${p['description'] ?? ''}');
    unawaited(_loadCategories());
    final savedAudience = '${p['audience'] ?? (widget.product == null ? 'customer' : 'retailer')}';
    if (savedAudience == 'both') {
      audienceSelection.addAll(const ['retailer', 'customer']);
    } else {
      audienceSelection.add(savedAudience == 'customer' ? 'customer' : 'retailer');
    }
    _deals.forEach((role,fields){
      final deal=p['deals']?[role];
      fields.minimum.text=_rupees(deal?['minPaise']);
      fields.discount.text=_rupees(deal?['offPaise']);
    });
    nonRefundable = p['nonRefundable'] == true;
    imageUrls = _initialImageUrls();
    final offer = p['scratchOffer'] is Map ? Map<String, dynamic>.from(p['scratchOffer']) : <String, dynamic>{};
    final saved = p['packaging'];
    packs = saved is List && saved.isNotEmpty
        ? saved.whereType<Map>().map((x) => _PackInput(name: '${x['name'] ?? ''}', units: '${x['units'] ?? ''}', price: _rupees(math.max(packMrpPaise(p, x), paiseOf(x['pricePaise']))), discount: packMrpPaise(p, x) > 0 ? _rupees(packMrpPaise(p, x) - paiseOf(x['pricePaise'])) : '', cost: paiseOf(x['costPaise']) > 0 ? _rupees(x['costPaise']) : (saved.length == 1 && paiseOf(p['wholesalePricePaise']) > 0 ? _rupees(p['wholesalePricePaise']) : ''), online: x['onlineScratchOffer'] is Map && x['onlineScratchOffer']['enabled'] == true ? Map<String,dynamic>.from(x['onlineScratchOffer']) : null, cod: x['codScratchOffer'] is Map && x['codScratchOffer']['enabled'] == true ? Map<String,dynamic>.from(x['codScratchOffer']) : null, legacy: offer)).toList()
        : [_PackInput(name: '1 bag', units: '30', price: '220')];
  }
  @override
  void dispose() {
    for(final f in _deals.values){f.dispose();}
    for (final c in [name, category, description]) { c.dispose(); }
    for (final pack in packs) { pack.dispose(); }
    super.dispose();
  }
  Future<void> _loadCategories() async {
    try {
      final list = await Api.adminCategories();
      final names = list
          .where((c) => c['active'] != false)
          .map((c) => '${c['name'] ?? ''}'.trim())
          .where((c) => c.isNotEmpty)
          .toList();
      if (!mounted) return;
      setState(() {
        managedCategories = names;
        if (category.text.trim().isEmpty && managedCategories.isNotEmpty) {
          category.text = managedCategories.first;
        }
      });
    } catch (_) {}
  }
  void removeImage(int slot) => setState(() { imageUrls[slot] = ''; previewBytes = null; });
  void _toggleAudience(String value, bool selected) {
    setState(() {
      if (selected) {
        audienceSelection.add(value);
      } else if (audienceSelection.length > 1) {
        // At least one audience must stay selected.
        audienceSelection.remove(value);
      }
    });
  }
  Future<void> pickImage(int slot) async {
    try {
      final file = await ImagePicker().pickImage(source: ImageSource.gallery, imageQuality: 82);
      if (file == null) return;
      final bytes = await file.readAsBytes();
      if (!mounted) return;
      setState(() { previewBytes = bytes; busy = true; uploadProgress = 0; error = null; });
      final url = await Api.upload(file, folder: 'products', onProgress: (v) { if (mounted) setState(() => uploadProgress = v); });
      if (mounted) setState(() { imageUrls[slot] = url; previewBytes = null; });
    } catch (e) { if (mounted) setState(() => error = 'Image upload failed: $e'); }
    finally { if (mounted) setState(() => busy = false); }
  }
  Future<void> save() async {
    if (!(form.currentState?.validate() ?? false)) return;
    setState(() { busy = true; error = null; });
    try {
      final packageRows = <Map<String, dynamic>>[];
      for (final pack in packs) {
        final parsedUnits = int.tryParse(pack.units.text.trim()) ?? 1;
        final units = parsedUnits > 0 ? parsedUnits : 1;
        final price = pack.finalPaise;
        if (pack.offPaise < 0 || pack.offPaise > 0 && price <= 0) throw ApiException('Discount must be less than the price.');
        if (pack.name.text.trim().isEmpty || price <= 0) throw ApiException('Each package needs a name and a valid price.');
        Map<String,dynamic> offer(bool enabled, TextEditingController qty, TextEditingController spend, TextEditingController reward) { final minQty = int.tryParse(qty.text.trim()) ?? 0; final minSpend = ((num.tryParse(spend.text.trim()) ?? 0) * 100).round(); final rewardP = ((num.tryParse(reward.text.trim()) ?? 0) * 100).round(); if (enabled && (minQty <= 0 && minSpend <= 0 || rewardP <= 0)) throw ApiException('Har enabled scratch offer ke liye threshold aur reward amount set karein.'); return {'enabled': enabled, 'minQuantity': enabled ? minQty : 0, 'minSpendPaise': enabled ? minSpend : 0, 'rewardPaise': enabled ? rewardP : 0}; }
        packageRows.add({'name': pack.name.text.trim(), 'units': units, 'pricePaise': price, 'mrpPaise': pack.offPaise > 0 ? pack.basePaise : 0, 'costPaise': math.max(0, pack.costPaise), 'onlineScratchOffer': offer(pack.onlineEnabled, pack.onlineMinQuantity, pack.onlineMinSpend, pack.onlineReward), 'codScratchOffer': offer(pack.codEnabled, pack.codMinQuantity, pack.codMinSpend, pack.codReward)});
      }
      final selectedUrls = imageUrls.where((u) => u.isNotEmpty).take(3).toList();
      final body = <String, dynamic>{
        'name': name.text.trim(), 'category': category.text.trim(), 'description': description.text.trim(),
        'deals':_deals.map((k,f)=>MapEntry(k,f.read())),
        'audience': audienceSelection.length > 1 ? 'both' : audienceSelection.first, 'nonRefundable': nonRefundable,
        'mrpPaise': packs.first.basePaise,
        'wholesalePricePaise': math.max(0, packs.first.costPaise),
        'packaging': packageRows, 'imageUrls': selectedUrls,
        'scratchOffer': {'enabled': false, 'minQuantity': 0, 'minSpendPaise': 0, 'rewardPaise': 0},
      };
      if (selectedUrls.isNotEmpty) body['imageUrl'] = selectedUrls.first;
      await Api.saveProduct(body, widget.product?['id']?.toString() ?? widget.product?['_id']?.toString());
      if (mounted) Navigator.pop(context, true);
    } catch (e) { if (mounted) setState(() => error = e.toString()); }
    finally { if (mounted) setState(() => busy = false); }
  }
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.product == null ? 'Add product' : 'Edit product')),
    body: Form(key: form, child: ListView(padding: const EdgeInsets.all(18), children: [
      Row(children: [for (var slot=0; slot<3; slot++) Expanded(child: Padding(padding: const EdgeInsets.only(right:6), child: GestureDetector(onTap: busy ? null : () => pickImage(slot), child: Container(height:125, decoration: BoxDecoration(color:Colors.white,borderRadius:BorderRadius.circular(14),border:Border.all(color:const Color(0xFFDCE4EE))), child: Stack(children:[Positioned.fill(child:imageUrls[slot].isNotEmpty?Image.network(imageUrls[slot],fit:BoxFit.contain,errorBuilder:(_,__,___)=>const Icon(Icons.broken_image_outlined,color:Colors.redAccent)):const Icon(Icons.add_a_photo_outlined,color:blue)),if(imageUrls[slot].isNotEmpty)Positioned(top:0,right:0,child:IconButton(icon:const Icon(Icons.close,color:Colors.red),onPressed:busy?null:()=>removeImage(slot)))])))))]),
      const SizedBox(height:6), const Text('Cloudinary photos: up to 3 per product',textAlign:TextAlign.center,style:TextStyle(color:Colors.black54)),
      if (busy && previewBytes != null) ...[const SizedBox(height:8),LinearProgressIndicator(value:uploadProgress==0?null:uploadProgress),Text('Uploading ${(uploadProgress*100).round()}%',textAlign:TextAlign.center)],
      const SizedBox(height:14), _input(name,'Product name',required:true), const SizedBox(height:10),
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(
          child: managedCategories.isEmpty
              ? _input(category, 'Category', required: true)
              : DropdownButtonFormField<String>(
                  value: () {
                    final current = category.text.trim();
                    final all = <String>{...managedCategories, if (current.isNotEmpty) current}.toList();
                    return all.contains(current) ? current : (all.isNotEmpty ? all.first : null);
                  }(),
                  decoration: const InputDecoration(labelText: 'Category *'),
                  validator: (v) => v == null || v.trim().isEmpty ? 'Category is required' : null,
                  items: [
                    for (final c in <String>{...managedCategories, if (category.text.trim().isNotEmpty) category.text.trim()})
                      DropdownMenuItem(value: c, child: Text(c)),
                  ],
                  onChanged: busy ? null : (v) => setState(() => category.text = v ?? ''),
                ),
        ),
        const SizedBox(width: 8),
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: IconButton.filledTonal(
            tooltip: 'Manage categories',
            onPressed: busy
                ? null
                : () async {
                    await Navigator.push(context, MaterialPageRoute(builder: (_) => const AdminCategoriesPage()));
                    await _loadCategories();
                  },
            icon: const Icon(Icons.add),
          ),
        ),
      ]),
      const SizedBox(height:10), _input(description,'Description',lines:3), const SizedBox(height:10),
      InputDecorator(decoration:const InputDecoration(labelText:'Catalogue audience (dono select kar sakte hain)'), child:Padding(padding:const EdgeInsets.only(top:10,bottom:2), child:Wrap(spacing:10, children:[
        FilterChip(label:const Text('Seller / Retailer'), selected:audienceSelection.contains('retailer'), onSelected:busy?null:(v)=>setState(()=>_toggleAudience('retailer',v))),
        FilterChip(label:const Text('Customer'), selected:audienceSelection.contains('customer'), onSelected:busy?null:(v)=>setState(()=>_toggleAudience('customer',v))),
      ]))),
      _deals['customer']!.fields('Customer'),
      _deals['retailer']!.fields('Retailer'),
      const Text('Once per product across all packs. Clear both amounts to disable.',style:TextStyle(fontSize:12)),
      const SizedBox(height:10), SwitchListTile(contentPadding:EdgeInsets.zero,title:const Text('Non-refundable product'),subtitle:const Text('On karo to is product ka order return ya refund available nahi hoga. Ye order lagne ke waqt order mein save hota hai.'),value:nonRefundable,onChanged:busy?null:(v)=>setState(()=>nonRefundable=v)),
      if (nonRefundable) Padding(padding:const EdgeInsets.only(left:4,bottom:6,top:0),child:Row(children:const [Icon(Icons.block,color:Colors.redAccent,size:17),SizedBox(width:6),Expanded(child:Text('Non-refundable badge product card par dikhega',style:TextStyle(color:Colors.redAccent,fontSize:12,fontWeight:FontWeight.w700)))])),
      const SizedBox(height:18), Row(children:[const Expanded(child:Text('Package options / prices',style:TextStyle(fontWeight:FontWeight.bold,fontSize:16))),TextButton.icon(onPressed:busy?null:()=>setState(()=>packs.add(_PackInput(name:'',units:'',price:''))),icon:const Icon(Icons.add),label:const Text('Add option'))]),
      for(var i=0;i<packs.length;i++) ...[
        Card(margin:const EdgeInsets.only(top:10), child:Padding(padding:const EdgeInsets.all(12), child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[Row(children:[Expanded(child:_input(packs[i].name,'Package type / version',required:true)),IconButton(tooltip:'Remove package',onPressed:packs.length<=1?null:()=>setState(()=>packs.removeAt(i).dispose()),icon:const Icon(Icons.delete_outline,color:Colors.redAccent))]),Row(children:[Expanded(child:_input(packs[i].units,'Pack qty (optional)',numeric:true)),const SizedBox(width:10),Expanded(child:_input(packs[i].price,'Price (₹)',numeric:true,required:true))]),_packPricing(packs[i]),const Divider(),SwitchListTile(contentPadding:EdgeInsets.zero,title:const Text('Online payment scratch offer'),value:packs[i].onlineEnabled,onChanged:busy?null:(v)=>setState(()=>packs[i].onlineEnabled=v)),if(packs[i].onlineEnabled)...[Row(children:[Expanded(child:_input(packs[i].onlineMinQuantity,'Min quantity',numeric:true)),const SizedBox(width:8),Expanded(child:_input(packs[i].onlineMinSpend,'Min spend ₹',numeric:true))]),_input(packs[i].onlineReward,'Online reward ₹',numeric:true,required:true)],SwitchListTile(contentPadding:EdgeInsets.zero,title:const Text('Cash / COD scratch offer'),subtitle:const Text('Cash order reward can be configured separately.'),value:packs[i].codEnabled,onChanged:busy?null:(v)=>setState(()=>packs[i].codEnabled=v)),if(packs[i].codEnabled)...[Row(children:[Expanded(child:_input(packs[i].codMinQuantity,'Min quantity',numeric:true)),const SizedBox(width:8),Expanded(child:_input(packs[i].codMinSpend,'Min spend ₹',numeric:true))]),_input(packs[i].codReward,'COD reward ₹',numeric:true,required:true)]])))],
      if(error!=null) Padding(padding:const EdgeInsets.only(top:12),child:Text(error!,style:const TextStyle(color:Colors.red))),const SizedBox(height:20),FilledButton(onPressed:busy?null:save,child:busy?const SizedBox(width:20,height:20,child:CircularProgressIndicator(strokeWidth:2)):Text(widget.product==null?'Create product':'Save changes'))
    ])));
  Widget _packPricing(_PackInput pack) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
                child: _input(pack.discount,
                    pack.percent ? 'Discount (%)' : 'Discount (₹)',
                    numeric: true)),
            const SizedBox(width: 8),
            SegmentedButton<bool>(
              showSelectedIcon: false,
              segments: const [
                ButtonSegment(value: false, label: Text('₹')),
                ButtonSegment(value: true, label: Text('%')),
              ],
              selected: {pack.percent},
              onSelectionChanged: (value) =>
                  setState(() => pack.percent = value.first),
            ),
          ]),
          const SizedBox(height: 8),
          _input(pack.cost, 'Supplier rate for this pack (₹)', numeric: true),
          const SizedBox(height: 8),
          AnimatedBuilder(
            animation:
                Listenable.merge([pack.price, pack.discount, pack.cost]),
            builder: (context, _) {
              if (pack.basePaise <= 0) return const SizedBox.shrink();
              if (pack.offPaise < 0 || pack.finalPaise <= 0) {
                return const Text('Discount must be less than the price.',
                    style: TextStyle(color: Colors.red));
              }
              final gain = pack.finalPaise - pack.costPaise;
              return Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(children: [
                      const Text('Buyer pays  '),
                      Flexible(
                          child: PriceLine(pack.finalPaise,
                              pack.offPaise > 0 ? pack.basePaise : 0)),
                    ]),
                    Text(
                        pack.costPaise <= 0
                            ? 'Add the supplier rate to see profit'
                            : '${gain < 0 ? 'Loss' : 'Profit'} ${rupees(gain.abs())} per pack',
                        style: TextStyle(
                            color: pack.costPaise > 0 && gain < 0
                                ? Colors.red
                                : storeGreen)),
                  ]);
            },
          ),
        ],
      );
  Widget _input(TextEditingController c,String label,{bool numeric=false,bool required=false,int lines=1})=>TextFormField(controller:c,keyboardType:numeric?const TextInputType.numberWithOptions(decimal:true):TextInputType.text,maxLines:lines,validator:required?(v)=>v==null||v.trim().isEmpty?'$label is required':null:null,decoration:InputDecoration(labelText:label));
}

Widget _state(String title, String message,
        {IconData icon = Icons.cloud_off_outlined,
        Future<void> Function()? onRetry}) =>
    Center(
        child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Icon(icon, size: 48, color: Colors.blueGrey),
              const SizedBox(height: 12),
              Text(title,
                  style: const TextStyle(
                      fontSize: 18, fontWeight: FontWeight.bold)),
              const SizedBox(height: 6),
              Text(message,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: Colors.blueGrey)),
              if (onRetry != null) ...[
                const SizedBox(height: 14),
                OutlinedButton.icon(
                    onPressed: onRetry,
                    icon: const Icon(Icons.refresh),
                    label: const Text('Try again'))
              ]
            ])));
void _snack(BuildContext context, String text) =>
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));

class ReportsPage extends StatelessWidget {
  const ReportsPage({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: const Text('Reports'),
          backgroundColor: navy,
          foregroundColor: Colors.white),
      body: FutureBuilder<List<dynamic>>(
        future: Api.routeReports(),
        builder: (_, snap) {
          if (snap.connectionState == ConnectionState.waiting)
            return const Center(child: CircularProgressIndicator());
          if (snap.hasError)
            return _state('Reports unavailable', '${snap.error}',
                icon: Icons.analytics_outlined);
          final rows = snap.data ?? [];
          final orderCount = rows.fold<int>(
              0, (sum, r) => sum + (int.tryParse('${r['orders'] ?? 0}') ?? 0));
          final value = rows.fold<int>(0,
              (sum, r) => sum + (int.tryParse('${r['valuePaise'] ?? 0}') ?? 0));
          return RefreshIndicator(
              onRefresh: () async {},
              child: ListView(padding: const EdgeInsets.all(18), children: [
                const Text('Business overview',
                    style: TextStyle(
                        fontSize: 25,
                        fontWeight: FontWeight.w900,
                        color: navy)),
                const SizedBox(height: 5),
                const Text(
                    'Orders and revenue grouped by delivery route and status.',
                    style: TextStyle(color: Colors.black54)),
                const SizedBox(height: 16),
                Row(children: [
                  Expanded(
                      child: _reportMetric('Reported orders', '$orderCount',
                          Icons.receipt_long, const Color(0xFFEAF2FF))),
                  const SizedBox(width: 10),
                  Expanded(
                      child: _reportMetric('Order value', _money(value),
                          Icons.payments_outlined, const Color(0xFFE8F8F1)))
                ]),
                const SizedBox(height: 20),
                const Text('Route breakdown',
                    style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w900,
                        color: navy)),
                const SizedBox(height: 8),
                if (rows.isEmpty)
                  Card(
                      child: Padding(
                          padding: const EdgeInsets.all(22),
                          child: Column(children: const [
                            Icon(Icons.analytics_outlined,
                                size: 42, color: blue),
                            SizedBox(height: 8),
                            Text('No report data yet',
                                style: TextStyle(fontWeight: FontWeight.w800)),
                            SizedBox(height: 4),
                            Text(
                                'Reports will appear here after orders are placed.',
                                textAlign: TextAlign.center,
                                style: TextStyle(color: Colors.black54))
                          ])))
                else
                  for (final r in rows.whereType<Map>())
                    Card(
                        child: ListTile(
                            leading: CircleAvatar(
                                backgroundColor: const Color(0xFFEAF2FF),
                                child: const Icon(Icons.route, color: blue)),
                            title: Text(
                                '${r['area'] ?? 'Unknown'} • ${'${r['status'] ?? 'pending'}'.replaceAll('_', ' ').toUpperCase()}',
                                style: const TextStyle(
                                    fontWeight: FontWeight.w800)),
                            subtitle: Text('${r['orders'] ?? 0} orders'),
                            trailing: Text(_money(r['valuePaise'] ?? 0),
                                style: const TextStyle(
                                    fontWeight: FontWeight.bold, color: navy))))
              ]));
        },
      ));

  Widget _reportMetric(
          String label, String value, IconData icon, Color color) =>
      Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
              color: color, borderRadius: BorderRadius.circular(18)),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Icon(icon, color: navy),
            const SizedBox(height: 8),
            Text(value,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                    fontSize: 18, fontWeight: FontWeight.w900, color: navy)),
            Text(label,
                style: const TextStyle(fontSize: 12, color: Colors.black54))
          ]));
}

class SettingsPage extends StatelessWidget {
  const SettingsPage({super.key});
  @override
  Widget build(BuildContext context) => ListView(
        padding: const EdgeInsets.all(18),
        children: [
          const Text('Settings',
              style: TextStyle(
                  fontSize: 25, fontWeight: FontWeight.w900, color: navy)),
          const SizedBox(height: 14),
          const Card(
              child: ListTile(
                  leading: Icon(Icons.branding_watermark, color: blue),
                  title: Text('Shiv Special branding'),
                  subtitle: Text('The app is branded as Shiv Special.'))),
          Card(
              child: ListTile(
                  leading: const Icon(Icons.local_offer_outlined, color: blue),
                  title: const Text('Coupons'),
                  subtitle:
                      const Text('Create, edit or delete discount coupons'),
                  onTap: () => Navigator.push(context,
                      MaterialPageRoute(builder: (_) => const CouponPage())))),
          const SizedBox(height: 12),
          Card(
              child: ListTile(
                  leading: const Icon(Icons.person_remove_outlined,
                      color: Colors.redAccent),
                  title: const Text('Account deletion requests'),
                  subtitle: const Text(
                      'Retailer and customer requests to delete their account and data'),
                  onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                          builder: (_) => const AdminDeletionRequestsPage())))),
          const SizedBox(height: 12),
          Card(
              child: ListTile(
                  leading: const Icon(Icons.support_agent_outlined, color: blue),
                  title: const Text('Customer support contact'),
                  subtitle:
                      const Text('Support phone number and email shown in the app'),
                  onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                          builder: (_) => const AdminSupportContactPage())))),
        ],
      );
}

class AdminDeletionRequestsPage extends StatefulWidget {
  const AdminDeletionRequestsPage({super.key});
  @override
  State<AdminDeletionRequestsPage> createState() =>
      _AdminDeletionRequestsPageState();
}

class _AdminDeletionRequestsPageState extends State<AdminDeletionRequestsPage> {
  List<dynamic> requests = [];
  bool loading = true;
  bool busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      requests = await Api.adminDeletionRequests();
      error = null;
    } catch (e) {
      error = '$e';
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _resolve(Map request, bool accept) async {
    final id = '${request['id'] ?? request['_id'] ?? ''}';
    final name = '${request['name'] ?? 'account'}';
    final role = _roleLabel('${request['role'] ?? ''}');
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
                title: Text(accept
                    ? 'Delete $role account?'
                    : 'Reject deletion request?'),
                content: Text(accept
                    ? '"$name" ka account aur personal data permanently delete ho jayega. Order history anonymised rahegi. Ye aage undo nahi ho sakta.'
                    : '"$name" ki deletion request reject ho jayegi aur user dobara request kar sakta hai.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      style: FilledButton.styleFrom(
                          backgroundColor:
                              accept ? Colors.red.shade700 : navy),
                      onPressed: () => Navigator.pop(c, true),
                      child: Text(accept ? 'Delete account' : 'Reject request'))
                ]));
    if (confirmed != true || id.isEmpty) return;
    setState(() => busy = true);
    try {
      await Api.resolveDeletionRequest(id, accept: accept);
      await load();
      if (mounted) {
        _snack(context, accept
            ? 'Account deleted and data removed'
            : 'Deletion request rejected');
      }
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  String _roleLabel(String role) => switch (role) {
        'retailer' => 'Retailer',
        'customer' => 'Customer',
        'delivery' => 'Delivery partner',
        _ => 'User',
      };

  @override
  Widget build(BuildContext context) => Scaffold(
      backgroundColor: const Color(0xFFF7F9FC),
      appBar: AppBar(
          title: const Text('Deletion requests'),
          backgroundColor: navy,
          foregroundColor: Colors.white),
      body: RefreshIndicator(
          onRefresh: load,
          child: ListView(
              padding: const EdgeInsets.fromLTRB(16, 18, 16, 30),
              children: [
                const Text('Account deletion requests',
                    style: TextStyle(
                        fontSize: 22, fontWeight: FontWeight.w900, color: navy)),
                const SizedBox(height: 6),
                const Text(
                    'Retailers, customers and delivery partners who asked to delete their account. Accept to permanently delete the account and personal data.'),
                const SizedBox(height: 16),
                if (loading) const Center(child: CircularProgressIndicator()),
                if (error != null)
                  Padding(
                      padding: const EdgeInsets.all(12),
                      child: Text(error!,
                          style: const TextStyle(color: Colors.red))),
                if (!loading && error == null && requests.isEmpty)
                  const Card(
                      child: Padding(
                          padding: EdgeInsets.all(20),
                          child: Text(
                              'No pending account deletion requests right now.'))),
                for (final raw in requests.whereType<Map>())
                  Builder(builder: (_) {
                    final request = Map<String, dynamic>.from(raw);
                    final deletion = request['deletionRequest'] is Map
                        ? Map<String, dynamic>.from(request['deletionRequest'])
                        : <String, dynamic>{};
                    final phone = '${request['phone'] ?? ''}';
                    final requestedAt =
                        DateTime.tryParse('${deletion['requestedAt'] ?? ''}');
                    return Card(
                        margin: const EdgeInsets.only(bottom: 12),
                        child: Padding(
                            padding: const EdgeInsets.all(14),
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(children: [
                                    CircleAvatar(
                                        backgroundColor: const Color(0xFFFFEEEE),
                                        child: const Icon(
                                            Icons.person_remove_outlined,
                                            color: Colors.redAccent)),
                                    const SizedBox(width: 12),
                                    Expanded(
                                        child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                          Text(
                                              '${request['name'] ?? 'Account'} • ${_roleLabel('${request['role'] ?? ''}')}',
                                              style: const TextStyle(
                                                  fontWeight: FontWeight.w800,
                                                  fontSize: 15,
                                                  color: navy)),
                                          const SizedBox(height: 3),
                                          Text(
                                              requestedAt == null
                                                  ? 'Request date unknown'
                                                  : 'Requested ${_dateTimeLabel(deletion['requestedAt'])}',
                                              style: const TextStyle(
                                                  color: Colors.black54,
                                                  fontSize: 12)),
                                        ])),
                                    if (phone.trim().isNotEmpty)
                                      IconButton(
                                          tooltip: 'Call ${request['name'] ?? ''}',
                                          onPressed: busy
                                              ? null
                                              : () =>
                                                  _callPhone(context, phone),
                                          icon: const Icon(Icons.call,
                                              color: Colors.green)),
                                  ]),
                                  if (phone.trim().isNotEmpty)
                                    Padding(
                                        padding:
                                            const EdgeInsets.only(top: 4),
                                        child: Text(phone,
                                            style: const TextStyle(
                                                fontWeight: FontWeight.w700))),
                                  const SizedBox(height: 12),
                                  Row(children: [
                                    Expanded(
                                        child: FilledButton.icon(
                                            style: FilledButton.styleFrom(
                                                backgroundColor: navy),
                                            onPressed: busy
                                                ? null
                                                : () => _resolve(
                                                    request, false),
                                            icon: const Icon(
                                                Icons.close),
                                            label:
                                                const Text('Reject'))),
                                    const SizedBox(width: 10),
                                    Expanded(
                                        child: FilledButton.icon(
                                            style: FilledButton.styleFrom(
                                                backgroundColor: Colors
                                                    .red.shade700),
                                            onPressed: busy
                                                ? null
                                                : () =>
                                                    _resolve(request, true),
                                            icon: const Icon(
                                                Icons.delete_forever),
                                            label: const Text(
                                                'Accept & delete'))),
                                  ]),
                                ])));
                  }),
              ])));
}

class AdminSupportContactPage extends StatefulWidget {
  const AdminSupportContactPage({super.key});
  @override
  State<AdminSupportContactPage> createState() =>
      _AdminSupportContactPageState();
}

class _AdminSupportContactPageState extends State<AdminSupportContactPage> {
  final phone = TextEditingController();
  final email = TextEditingController();
  bool loading = true;
  bool busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    load();
  }

  @override
  void dispose() {
    phone.dispose();
    email.dispose();
    super.dispose();
  }

  Future<void> load() async {
    try {
      final data = await Api.supportContact();
      phone.text = '${data['phone'] ?? defaultSupportPhone}';
      email.text = '${data['email'] ?? ''}';
      error = null;
    } catch (e) {
      error = '$e';
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> save() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await Api.saveSupportContact(
          {'phone': phone.text.trim(), 'email': email.text.trim()});
      if (mounted) _snack(context, 'Support contact saved');
    } catch (e) {
      if (mounted) setState(() => error = '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      backgroundColor: const Color(0xFFF7F9FC),
      appBar: AppBar(
          title: const Text('Support contact'),
          backgroundColor: navy,
          foregroundColor: Colors.white),
      body: loading
          ? const Center(child: CircularProgressIndicator())
          : ListView(padding: const EdgeInsets.all(18), children: [
              const Text('Customer support contact',
                  style: TextStyle(
                      fontSize: 22, fontWeight: FontWeight.w900, color: navy)),
              const SizedBox(height: 6),
              const Text(
                  'Ye phone number aur email retailer aur customer app mein "Customer support" section mein dikhega. Call button direct phone dialer khol dega.'),
              const SizedBox(height: 18),
              TextField(
                  controller: phone,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                      labelText: 'Support phone number',
                      prefixIcon: Icon(Icons.phone_outlined),
                      hintText: 'e.g. $defaultSupportPhone')),
              const SizedBox(height: 12),
              TextField(
                  controller: email,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(
                      labelText: 'Support email (optional)',
                      prefixIcon: Icon(Icons.email_outlined),
                      hintText: 'support@example.com')),
              if (error != null)
                Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(error!,
                        style: const TextStyle(color: Colors.red))),
              const SizedBox(height: 20),
              FilledButton.icon(
                  style: FilledButton.styleFrom(
                      backgroundColor: navy,
                      padding: const EdgeInsets.symmetric(vertical: 14)),
                  onPressed: busy ? null : save,
                  icon: busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2))
                      : const Icon(Icons.save_outlined),
                  label: const Text('Save support contact')),
            ]));
}

class SellerCouponsPage extends StatefulWidget {
  const SellerCouponsPage({super.key});
  @override
  State<SellerCouponsPage> createState() => _SellerCouponsPageState();
}

class _SellerCouponsPageState extends State<SellerCouponsPage> {
  late Future<List<dynamic>> future = Api.availableCoupons();
  Future<void> reload() async {
    setState(() => future = Api.availableCoupons());
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      backgroundColor: const Color(0xFFF7F9FC),
      body: RefreshIndicator(
          onRefresh: reload,
          child: FutureBuilder<List<dynamic>>(
              future: future,
              builder: (_, snap) => ListView(
                      padding: const EdgeInsets.fromLTRB(18, 20, 18, 30),
                      children: [
                        const Text('Coupons',
                            style: TextStyle(
                                fontSize: 27,
                                fontWeight: FontWeight.w900,
                                color: navy)),
                        const SizedBox(height: 6),
                        const Text(
                            'Your available coupons and scratch rewards.'),
                        const SizedBox(height: 16),
                        if (snap.connectionState == ConnectionState.waiting)
                          const Center(child: CircularProgressIndicator()),
                        if ((snap.data ?? []).isEmpty &&
                            snap.connectionState != ConnectionState.waiting)
                          const Card(
                              child: Padding(
                                  padding: EdgeInsets.all(20),
                                  child: Text(
                                      'No scratch coupon is available yet. Place an eligible online or cash order to earn one.'))),
                        if ((snap.data ?? []).whereType<Map>().any((c) => c['type'] == 'scratch')) ...[
                          const Text('Scratch cards', style: TextStyle(fontSize:18,fontWeight:FontWeight.w900,color:navy)),
                          const SizedBox(height:8),
                          for (final raw in (snap.data ?? []).whereType<Map>().where((c) => c['type'] == 'scratch')) _SellerScratchCard(coupon: raw),
                        ],
                        if ((snap.data ?? []).whereType<Map>().any((c) => c['type'] != 'scratch')) ...[
                          const SizedBox(height:12),
                          const Text('Fixed coupons', style: TextStyle(fontSize:18,fontWeight:FontWeight.w900,color:navy)),
                          const SizedBox(height:8),
                          for (final raw in (snap.data ?? []).whereType<Map>().where((c) => c['type'] != 'scratch')) Card(child: ListTile(leading: const Icon(Icons.local_offer_outlined,color:blue),title: Text('${raw['name'] ?? 'Coupon'}'),subtitle: Text('${raw['code']}\n${_money(raw['discountPaise'])} off • minimum ${_money(raw['minOrderPaise'])}'),isThreeLine:true)),
                        ]
                      ]))));
}

class _SellerScratchCard extends StatefulWidget {
  const _SellerScratchCard({required this.coupon});
  final Map coupon;
  @override State<_SellerScratchCard> createState() => _SellerScratchCardState();
}
class _SellerScratchCardState extends State<_SellerScratchCard> {
  int scratches = 0;
  @override Widget build(BuildContext context) {
    final revealed = scratches >= 6;
    return Card(color: const Color(0xFFFFF3C4), child: GestureDetector(
      onPanUpdate: (_) { if (!revealed) setState(() => scratches++); },
      onTap: () { if (!revealed) setState(() => scratches = 6); },
      child: Container(width:double.infinity,padding:const EdgeInsets.all(18),decoration:BoxDecoration(borderRadius:BorderRadius.circular(14),border:Border.all(color:const Color(0xFFE6B93D),width:2)),child:Column(children:[const Icon(Icons.redeem_rounded,color:Color(0xFF9A6500),size:30),const SizedBox(height:5),Text(revealed?'Scratch reward unlocked':'Scratch to reveal your reward',style:const TextStyle(fontWeight:FontWeight.w900,color:navy)),const SizedBox(height:5),Text(revealed?'${_money(widget.coupon['discountPaise'])} OFF • ${widget.coupon['code']}':'Scratch this golden card with your finger',textAlign:TextAlign.center,style:const TextStyle(color:Color(0xFF755000),fontWeight:FontWeight.w700)),const SizedBox(height:4),Text('Next order • min ${_money(widget.coupon['minOrderPaise'])}',style:const TextStyle(fontSize:12,color:Colors.black54))]))));
  }
}

class CouponPage extends StatefulWidget {
  const CouponPage({super.key});
  @override
  State<CouponPage> createState() => _CouponPageState();
}

class _CouponPageState extends State<CouponPage> {
  late Future<List<dynamic>> future = Api.adminCoupons();
  late Future<List<dynamic>> scratchFuture = Api.adminScratchCoupons();
  void reloadCoupons() {
    setState(() {
      future = Api.adminCoupons();
      scratchFuture = Api.adminScratchCoupons();
    });
  }

  Future<void> add() async {
    final code = TextEditingController(),
        name = TextEditingController(),
        discount = TextEditingController(),
        minimum = TextEditingController();
    DateTime startsAt = DateTime.now();
    DateTime endsAt = DateTime.now().add(const Duration(days: 365));
    final ok = await showDialog<bool>(
        context: context,
        builder: (c) => StatefulBuilder(
            builder: (c, setDialog) => AlertDialog(
                    title: const Text('Create coupon'),
                    content: SingleChildScrollView(
                        child: Column(children: [
                      _field(code, 'Coupon code'),
                      _field(name, 'Coupon name'),
                      _field(discount, 'Discount (₹)', numeric: true),
                      _field(minimum, 'Minimum order (₹)', numeric: true),
                      ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: const Icon(Icons.event_available_outlined),
                          title: const Text('Start date'),
                          subtitle: Text(_couponDateLabel(startsAt)),
                          onTap: () async {
                            final picked = await showDatePicker(
                                context: c,
                                initialDate: startsAt,
                                firstDate: DateTime.now()
                                    .subtract(const Duration(days: 1)),
                                lastDate: DateTime(2100));
                            if (picked != null)
                              setDialog(() => startsAt = DateTime(
                                  picked.year, picked.month, picked.day));
                          }),
                      ListTile(
                          contentPadding: EdgeInsets.zero,
                          leading: const Icon(Icons.event_outlined),
                          title: const Text('End date'),
                          subtitle: Text(_couponDateLabel(endsAt)),
                          onTap: () async {
                            final picked = await showDatePicker(
                                context: c,
                                initialDate: endsAt,
                                firstDate: startsAt,
                                lastDate: DateTime(2100));
                            if (picked != null)
                              setDialog(() => endsAt = DateTime(picked.year,
                                  picked.month, picked.day, 23, 59, 59));
                          })
                    ])),
                    actions: [
                      TextButton(
                          onPressed: () => Navigator.pop(c, false),
                          child: const Text('Cancel')),
                      FilledButton(
                          onPressed: () => Navigator.pop(c, true),
                          child: const Text('Save'))
                    ])));
    if (ok != true) return;
    try {
      await Api.saveCoupon({
        'code': code.text.trim(),
        'name': name.text.trim(),
        'discountPaise': ((num.tryParse(discount.text) ?? 0) * 100).round(),
        'minOrderPaise': ((num.tryParse(minimum.text) ?? 0) * 100).round(),
        // Explicit UTC prevents Render (UTC) from treating an India local
        // timestamp as a future start time.
        'startsAt': startsAt.toUtc().toIso8601String(),
        'endsAt': endsAt.toUtc().toIso8601String(),
        'active': true
      });
      reloadCoupons();
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    }
  }

  Future<void> editScratch(Map coupon) async {
    final discount = TextEditingController(
        text: ((num.tryParse('${coupon['discountPaise'] ?? 0}') ?? 0) / 100)
            .toStringAsFixed(0));
    final minimum = TextEditingController(
        text: ((num.tryParse('${coupon['minOrderPaise'] ?? 0}') ?? 0) / 100)
            .toStringAsFixed(0));
    final ok = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
                title: const Text('Edit scratch coupon'),
                content: Column(mainAxisSize: MainAxisSize.min, children: [
                  _field(discount, 'Discount (₹)', numeric: true),
                  _field(minimum, 'Minimum order (₹)', numeric: true)
                ]),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(c, true),
                      child: const Text('Save'))
                ]));
    if (ok != true) return;
    try {
      await Api.saveScratchCoupon('${coupon['id'] ?? coupon['_id']}', {
        'discountPaise': ((num.tryParse(discount.text) ?? 0) * 100).round(),
        'minOrderPaise': ((num.tryParse(minimum.text) ?? 0) * 100).round()
      });
      reloadCoupons();
      if (mounted) _snack(context, 'Scratch coupon updated.');
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    }
  }

  String _couponDateLabel(DateTime value) =>
      '${value.day.toString().padLeft(2, '0')}/${value.month.toString().padLeft(2, '0')}/${value.year}';

  String _couponDate(dynamic raw) {
    final parsed = DateTime.tryParse('$raw')?.toLocal();
    return parsed == null ? '—' : _couponDateLabel(parsed);
  }

  Widget _field(TextEditingController c, String label,
          {bool numeric = false}) =>
      Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: TextField(
              controller: c,
              keyboardType: numeric ? TextInputType.number : null,
              decoration: InputDecoration(labelText: label)));
  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: const Text('Coupons'),
          backgroundColor: navy,
          foregroundColor: Colors.white),
      body: FutureBuilder<List<dynamic>>(
          future: future,
          builder: (_, snap) {
            final rows = snap.data ?? [];
            return ListView(padding: const EdgeInsets.all(18), children: [
              Row(children: [
                const Expanded(
                    child: Text('Coupons',
                        style: TextStyle(
                            fontSize: 25,
                            fontWeight: FontWeight.w900,
                            color: navy))),
                FilledButton.icon(
                    onPressed: add,
                    icon: const Icon(Icons.add),
                    label: const Text('New'))
              ]),
              const SizedBox(height: 14),
              for (final c in rows.whereType<Map>())
                Card(
                    child: ListTile(
                        title: Text('${c['code']} • ${c['name']}'),
                        subtitle: Text(
                            '${_money(c['discountPaise'])} off • minimum ${_money(c['minOrderPaise'])}\nValid: ${_couponDate(c['startsAt'])} to ${_couponDate(c['endsAt'])}'),
                        isThreeLine: true,
                        trailing: IconButton(
                            icon: const Icon(Icons.delete_outline,
                                color: Colors.red),
                            onPressed: () async {
                              await Api.deleteCoupon('${c['id'] ?? c['_id']}');
                              reloadCoupons();
                            }))),
              const SizedBox(height: 18),
              const Text('Generated scratch coupons',
                  style: TextStyle(
                      fontSize: 20, fontWeight: FontWeight.w900, color: navy)),
              const SizedBox(height: 8),
              FutureBuilder<List<dynamic>>(
                  future: scratchFuture,
                  builder: (_, scratch) => Column(children: [
                        if (scratch.hasError)
                          Text('Scratch coupons unavailable: ${scratch.error}'),
                        for (final raw in (scratch.data ?? []).whereType<Map>())
                          Card(
                              child: ListTile(
                            leading:
                                const Icon(Icons.redeem_rounded, color: navy),
                            title: Text('${raw['code'] ?? 'Scratch reward'}'),
                            subtitle: Text(
                                '${raw['retailer'] ?? 'Seller'} • ${raw['sourceOrder'] ?? 'Online payment'}\n${_money(raw['discountPaise'])} off • minimum ${_money(raw['minOrderPaise'])}\n${raw['usedAt'] == null ? 'Available' : 'Used'}'),
                            isThreeLine: true,
                            trailing: Wrap(children: [
                              IconButton(
                                  icon: const Icon(Icons.edit_outlined,
                                      color: navy),
                                  onPressed: () => editScratch(raw)),
                              IconButton(
                                  icon: const Icon(Icons.delete_outline,
                                      color: Colors.red),
                                  onPressed: () async {
                                    try {
                                      await Api.deleteScratchCoupon(
                                          '${raw['id'] ?? raw['_id']}');
                                      reloadCoupons();
                                    } catch (e) {
                                      if (mounted)
                                        _snack(context, e.toString());
                                    }
                                  })
                            ]),
                          )),
                        if (!scratch.hasError && (scratch.data ?? []).isEmpty)
                          const Text('No scratch coupons issued yet.')
                      ]))
            ]);
          }));
}

class AdminManagementPage extends StatelessWidget {
  const AdminManagementPage({super.key});
  @override
  Widget build(BuildContext context) {
    void open(Widget page) =>
        Navigator.push(context, MaterialPageRoute(builder: (_) => page));
    Widget sectionHeader(String title, String caption) => Padding(
          padding: const EdgeInsets.only(top: 18, bottom: 10),
          child: Row(children: [
            Container(
              width: 5,
              height: 22,
              decoration: BoxDecoration(
                  color: blue, borderRadius: BorderRadius.circular(4)),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(title,
                      style: const TextStyle(
                          color: navy,
                          fontSize: 16,
                          fontWeight: FontWeight.w900)),
                  Text(caption,
                      style:
                          const TextStyle(color: Colors.black54, fontSize: 11)),
                ],
              ),
            ),
          ]),
        );
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 30),
      children: [
        Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFF0A3DA8), Color(0xFF175BE0)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(22),
          ),
          child: const Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Management Hub',
                  style: TextStyle(
                      color: Colors.white,
                      fontSize: 22,
                      fontWeight: FontWeight.w900)),
              SizedBox(height: 4),
              Text(
                'Categories, Suppliers / Farmhouse, Partners, Website SEO & Service Regions cleanly arranged in one place.',
                style: TextStyle(color: Color(0xD9FFFFFF), fontSize: 12),
              ),
            ],
          ),
        ),
        sectionHeader('Catalog & Offers', 'Dynamic shop tabs and promotions'),
        _ManagementCard(
          icon: Icons.category_rounded,
          accent: const Color(0xFF0A68E8),
          title: 'Product Categories',
          subtitle: 'Pre-create Namkeen, Sweets, Murabba & more for Shop tabs',
          onTap: () => open(const AdminCategoriesPage()),
        ),
        const SizedBox(height: 10),
        _ManagementCard(
          icon: Icons.local_offer_rounded,
          accent: const Color(0xFFB7791F),
          title: 'Coupons & Scratch Rewards',
          subtitle: 'Create discount coupons and scratch offer rules',
          onTap: () => open(const CouponPage()),
        ),
        sectionHeader('Partners & Operations',
            'Suppliers, farmhouse packing, delivery & retailer accounts'),
        _ManagementCard(
          icon: Icons.factory_rounded,
          accent: Colors.deepPurple.shade600,
          title: 'Suppliers / Farmhouse',
          subtitle:
              'Create farmhouse accounts, assign categories & track packing',
          onTap: () => open(const AdminSuppliersPage()),
        ),
        const SizedBox(height: 10),
        _ManagementCard(
          icon: Icons.receipt_long_rounded,
          accent: storeGreen,
          title: 'Supplier Bills & Profit',
          subtitle: 'Orders sent to each supplier, amount to pay and profit',
          onTap: () => open(const SupplierBillPage()),
        ),
        const SizedBox(height: 10),
        _ManagementCard(
          icon: Icons.local_shipping_rounded,
          accent: Colors.teal.shade700,
          title: 'Delivery Partners',
          subtitle: 'Approve delivery riders, view stats and manage access',
          onTap: () => open(const DeliveryApprovalPage()),
        ),
        const SizedBox(height: 10),
        _ManagementCard(
          icon: Icons.storefront_rounded,
          accent: Colors.indigo.shade700,
          title: 'Seller Accounts & Purchases',
          subtitle: 'Retailer profiles, order totals and purchase history',
          onTap: () => open(const RetailerManagementPage()),
        ),
        const SizedBox(height: 10),
        _ManagementCard(
          icon: Icons.verified_user_rounded,
          accent: Colors.green.shade700,
          title: 'Account Approvals',
          subtitle: 'Approve or reject new seller & delivery applications',
          onTap: () => open(const AccountApprovalPage()),
        ),
        sectionHeader('Website SEO & Service Regions',
            'Samastipur search ranking, FSSAI details & areas'),
        _ManagementCard(
          icon: Icons.travel_explore_rounded,
          accent: Colors.deepOrange.shade700,
          title: 'Website SEO Manager',
          subtitle:
              'Per-page meta tags, Samastipur keywords & S.S Food FSSAI info',
          onTap: () => open(const AdminSeoPage()),
        ),
        const SizedBox(height: 10),
        _ManagementCard(
          icon: Icons.map_rounded,
          accent: Colors.blueGrey.shade700,
          title: 'Service Locations',
          subtitle: 'Enable or disable State, District & Block registration areas',
          onTap: () => open(const AdminLocationSettingsPage()),
        ),
      ],
    );
  }
}

class AdminLocationSettingsPage extends StatefulWidget {
  const AdminLocationSettingsPage({super.key});
  @override
  State<AdminLocationSettingsPage> createState() =>
      _AdminLocationSettingsPageState();
}

class _AdminLocationSettingsPageState extends State<AdminLocationSettingsPage> {
  List<Map<String, dynamic>> locations = [];
  int selected = 0;
  bool loading = true, busy = false;
  String? error;
  @override
  void initState() {
    super.initState();
    load();
  }

  Future<void> load() async {
    try {
      final data = await Api.locations();
      locations = (data['locations'] as List? ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList();
      if (locations.isEmpty) error = 'Server returned no locations.';
    } catch (e) {
      error = '$e';
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Map<String, dynamic>? get current => locations.isEmpty
      ? null
      : locations[selected.clamp(0, locations.length - 1)];
  Future<void> save() async {
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await Api.saveAdminLocations(locations);
      if (mounted)
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Location settings saved')));
    } catch (e) {
      if (mounted) setState(() => error = '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void setChildren(List<dynamic> children, bool value) {
    for (final child in children.whereType<Map>()) {
      child['enabled'] = value;
      final blocks = child['blocks'];
      if (blocks is List)
        for (final b in blocks.whereType<Map>()) {
          b['enabled'] = value;
        }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (loading)
      return Scaffold(
          appBar: AppBar(title: const Text('Location controls')),
          body: const Center(child: CircularProgressIndicator()));
    final state = current;
    return Scaffold(
        appBar: AppBar(title: const Text('Location controls'), actions: [
          TextButton(
              onPressed: busy || locations.isEmpty ? null : save,
              child: const Text('SAVE'))
        ]),
        body: state == null
            ? Center(child: Text(error ?? 'No locations loaded'))
            : ListView(padding: const EdgeInsets.all(14), children: [
                const Text(
                    'Choose a state, then enable/disable its districts and blocks. Save changes to apply them to registration.',
                    style: TextStyle(color: Colors.black54)),
                const SizedBox(height: 12),
                DropdownButtonFormField<int>(
                    value: selected,
                    decoration: const InputDecoration(labelText: 'State'),
                    items: [
                      for (int i = 0; i < locations.length; i++)
                        DropdownMenuItem(
                            value: i, child: Text('${locations[i]['state']}'))
                    ],
                    onChanged:
                        busy ? null : (v) => setState(() => selected = v ?? 0)),
                SwitchListTile(
                    title: Text('${state['state']}'),
                    subtitle:
                        const Text('Enable this state for new registrations'),
                    value: state['enabled'] == true,
                    onChanged: busy
                        ? null
                        : (v) => setState(() {
                              state['enabled'] = v;
                              if (!v)
                                setChildren(
                                    state['districts'] as List? ?? [], false);
                            })),
                if (error != null)
                  Padding(
                      padding: const EdgeInsets.all(8),
                      child: Text(error!,
                          style: const TextStyle(color: Colors.red))),
                if (busy) const LinearProgressIndicator(),
                for (final district
                    in (state['districts'] as List? ?? []).whereType<Map>())
                  ExpansionTile(
                      key: ValueKey('${state['state']}/${district['name']}'),
                      title: Text('${district['name']}'),
                      initiallyExpanded: false,
                      leading: Switch(
                          value: district['enabled'] == true,
                          onChanged: busy || state['enabled'] != true
                              ? null
                              : (v) => setState(() {
                                    district['enabled'] = v;
                                    setChildren(
                                        district['blocks'] as List? ?? [], v);
                                  })),
                      children: [
                        for (final block in (district['blocks'] as List? ?? [])
                            .whereType<Map>())
                          CheckboxListTile(
                              title: Text('${block['name']}'),
                              dense: true,
                              value: block['enabled'] == true,
                              onChanged: busy ||
                                      state['enabled'] != true ||
                                      district['enabled'] != true
                                  ? null
                                  : (v) => setState(
                                      () => block['enabled'] = v == true))
                      ]),
              ]));
  }
}

class AccountApprovalPage extends StatefulWidget {
  const AccountApprovalPage({super.key});
  @override
  State<AccountApprovalPage> createState() => _AccountApprovalPageState();
}

class _AccountApprovalPageState extends State<AccountApprovalPage> {
  late final PagedFeed feed = PagedFeed(Api.pendingAccountsPage);
  bool busy = false;
  @override
  void initState() {
    super.initState();
    unawaited(feed.refresh());
  }

  @override
  void dispose() {
    feed.dispose();
    super.dispose();
  }

  void reload() => unawaited(feed.refresh());
  Future<void> decide(Map account, bool approve) async {
    setState(() => busy = true);
    try {
      await Api.decideAccount('${account['id'] ?? account['_id']}', approve);
      reload();
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Account approvals'), actions: [
        IconButton(onPressed: reload, icon: const Icon(Icons.refresh))
      ]),
      body: PagedListView(
          feed: feed,
          emptyMessage: 'No accounts awaiting approval.',
          padding: EdgeInsets.zero,
          itemBuilder: (context, index) {
            final a =
                feed.items[index] is Map ? feed.items[index] as Map : const {};
            return Card(
                margin: const EdgeInsets.all(10),
                child: ListTile(
                    title: Text(
                        '${a['name'] ?? 'Account'} • ${'${a['role']}'.toUpperCase()}'),
                    subtitle: Text(
                        '${a['phone'] ?? ''}\n${a['state'] ?? ''} ${a['district'] ?? ''} ${a['block'] ?? ''}'),
                    isThreeLine: true,
                    trailing: Wrap(children: [
                      IconButton(
                          onPressed: busy ? null : () => decide(a, false),
                          icon: const Icon(Icons.close, color: Colors.red)),
                      IconButton(
                          onPressed: busy ? null : () => decide(a, true),
                          icon: const Icon(Icons.check, color: Colors.green))
                    ])));
          }));
}

class _ManagementCard extends StatelessWidget {
  const _ManagementCard(
      {required this.icon,
      required this.title,
      required this.subtitle,
      required this.onTap,
      this.accent = blue});
  final IconData icon;
  final String title, subtitle;
  final VoidCallback onTap;
  final Color accent;
  @override
  Widget build(BuildContext context) => Card(
      elevation: 1.5,
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(18),
          side: const BorderSide(color: Color(0xFFE3ECFA))),
      child: ListTile(
          contentPadding:
              const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          leading: Container(
              width: 46,
              height: 46,
              decoration: BoxDecoration(
                  color: accent.withOpacity(.12),
                  borderRadius: BorderRadius.circular(14)),
              child: Icon(icon, color: accent)),
          title: Text(title,
              style: const TextStyle(
                  color: navy, fontWeight: FontWeight.w800, fontSize: 15)),
          subtitle: Padding(
              padding: const EdgeInsets.only(top: 3),
              child: Text(subtitle,
                  style: const TextStyle(fontSize: 12, color: Colors.black54))),
          trailing: Icon(Icons.chevron_right_rounded, color: accent),
          onTap: onTap));
}

class DeliveryApprovalPage extends StatefulWidget {
  const DeliveryApprovalPage({super.key});
  @override
  State<DeliveryApprovalPage> createState() => _DeliveryApprovalPageState();
}

class _DeliveryApprovalPageState extends State<DeliveryApprovalPage> {
  late final PagedFeed feed = PagedFeed(Api.deliveryAccountsPage);
  bool busy = false;
  @override
  void initState() {
    super.initState();
    unawaited(feed.refresh());
  }

  @override
  void dispose() {
    feed.dispose();
    super.dispose();
  }

  void reload() => unawaited(feed.refresh());
  String idOf(Map<String, dynamic> account) =>
      '${account['id'] ?? account['_id']}';

  Future<bool> confirm(String title, String message, String action) async =>
      await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
                title: Text(title),
                content: Text(message),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(context, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(context, true),
                      child: Text(action))
                ],
              )) ??
      false;

  Future<void> perform(Future<void> Function() operation) async {
    setState(() => busy = true);
    try {
      await operation();
      reload();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> approval(Map<String, dynamic> account, bool approve) async {
    if (!await confirm(
        approve ? 'Approve delivery partner?' : 'Reject delivery request?',
        '${account['name'] ?? 'This account'}: ${approve ? 'approval allows delivery work only while the account is active' : 'rejection keeps the account unable to take delivery work'}.',
        approve ? 'Approve' : 'Reject')) return;
    await perform(() => Api.setDeliveryApproval(idOf(account), approve));
  }

  Future<void> toggleStatus(Map<String, dynamic> account) async {
    final suspend = (account['accountStatus'] ?? 'active') == 'active';
    final next = suspend ? 'suspended' : 'active';
    if (!await confirm(
        suspend ? 'Suspend account?' : 'Reactivate account?',
        suspend
            ? 'This partner will immediately lose access. Existing sessions are revoked.'
            : 'This partner can sign in again. Delivery approval is still required.',
        suspend ? 'Suspend' : 'Reactivate')) return;
    await perform(() async {
      await Api.setAdminAccountStatus('delivery-accounts', idOf(account), next);
    });
  }

  Future<void> deleteAccount(Map<String, dynamic> account) async {
    if (!await confirm(
        'Delete delivery account?',
        'This deactivates the account and revokes access. Completed history is retained and unfinished deliveries are unassigned.',
        'Delete account')) return;
    await perform(
        () => Api.deleteAdminAccount('delivery-accounts', idOf(account)));
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Delivery partners'), actions: [
          IconButton(onPressed: reload, icon: const Icon(Icons.refresh))
        ]),
        body: PagedListView(
          feed: feed,
          emptyMessage: 'No delivery-partner accounts yet.',
          padding: const EdgeInsets.all(14),
          headerBuilder: (context, feed) {
            final pending = feed.items
                .where((raw) =>
                    raw is Map &&
                    raw['approvalStatus'] == 'pending' &&
                    (raw['accountStatus'] ?? 'active') != 'deleted')
                .length;
            return [
              Text('$pending pending • ${feed.items.length} loaded',
                  style: const TextStyle(fontWeight: FontWeight.w800)),
              if (busy) const LinearProgressIndicator()
            ];
          },
          itemBuilder: (context, index) {
            final account = Map<String, dynamic>.from(feed.items[index] as Map);
            return Card(
                child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(children: [
                            Expanded(
                                child: Text(
                                    '${account['name'] ?? 'Delivery partner'}',
                                    style: const TextStyle(
                                        fontWeight: FontWeight.w800,
                                        fontSize: 17))),
                            Chip(
                                label: Text(
                                    '${account['approvalStatus'] ?? 'pending'}')),
                            const SizedBox(width: 5),
                            Chip(
                                label: Text(
                                    '${account['accountStatus'] ?? 'active'}'))
                          ]),
                          Text('${account['phone'] ?? ''}'),
                          if ('${account['address'] ?? ''}'.isNotEmpty)
                            Text('${account['address']}'),
                          if ('${account['area'] ?? ''}'.isNotEmpty)
                            Text('Area: ${account['area']}'),
                          Wrap(spacing: 6, runSpacing: 2, children: [
                            TextButton(
                                onPressed: busy
                                    ? null
                                    : () => Navigator.push(
                                            context,
                                            MaterialPageRoute(
                                                builder: (_) =>
                                                    AdminDeliveryDetailPage(
                                                        id: idOf(account))))
                                        .then((_) => reload()),
                                child: const Text('View / edit')),
                            if (account['approvalStatus'] != 'approved' &&
                                (account['accountStatus'] ?? 'active') !=
                                    'deleted') ...[
                              TextButton(
                                  onPressed: busy
                                      ? null
                                      : () => approval(account, false),
                                  child: const Text('Reject')),
                              FilledButton(
                                  onPressed: busy
                                      ? null
                                      : () => approval(account, true),
                                  child: const Text('Approve')),
                            ],
                            if ((account['accountStatus'] ?? 'active') !=
                                'deleted') ...[
                              OutlinedButton(
                                  onPressed:
                                      busy ? null : () => toggleStatus(account),
                                  child: Text(
                                      account['accountStatus'] == 'suspended'
                                          ? 'Reactivate'
                                          : 'Suspend')),
                              TextButton(
                                  onPressed: busy
                                      ? null
                                      : () => deleteAccount(account),
                                  child: const Text('Delete')),
                            ],
                          ]),
                        ])));
          },
        ),
      );
}

class AdminDeliveryDetailPage extends StatefulWidget {
  const AdminDeliveryDetailPage({super.key, required this.id});
  final String id;
  @override
  State<AdminDeliveryDetailPage> createState() =>
      _AdminDeliveryDetailPageState();
}

class _AdminDeliveryDetailPageState extends State<AdminDeliveryDetailPage> {
  late final PagedFeed feed = PagedFeed(_loadPage);
  final form = GlobalKey<FormState>();
  final name = TextEditingController(),
      phone = TextEditingController(),
      address = TextEditingController(),
      city = TextEditingController(),
      area = TextEditingController();
  bool editing = false, saving = false;
  Map<String, dynamic> account = {};
  Future<PagedResponse> _loadPage(String? cursor) async {
    final page = await Api.deliveryOrdersPage(widget.id, cursor);
    if (cursor == null) {
      account = Map<String, dynamic>.from(page.metadata['account'] ?? {});
      name.text = '${account['name'] ?? ''}';
      phone.text = '${account['phone'] ?? ''}';
      address.text = '${account['address'] ?? ''}';
      city.text = (account['city'] ?? '').toString();
      area.text = '${account['area'] ?? ''}';
    }
    return page;
  }

  @override
  void initState() {
    super.initState();
    unawaited(feed.refresh());
  }

  @override
  void dispose() {
    name.dispose();
    phone.dispose();
    address.dispose();
    city.dispose();
    area.dispose();
    feed.dispose();
    super.dispose();
  }

  void reload() => unawaited(feed.refresh());
  Future<bool> confirm(String title, String message, String action) async =>
      await showDialog<bool>(
          context: context,
          builder: (context) =>
              AlertDialog(title: Text(title), content: Text(message), actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: Text(action))
              ])) ??
      false;
  Future<void> save() async {
    if (!(form.currentState?.validate() ?? false)) return;
    setState(() => saving = true);
    try {
      await Api.updateDeliveryProfile(widget.id, {
        'name': name.text.trim(),
        'phone': phone.text.trim(),
        'address': address.text.trim(),
        'city': city.text.trim(),
        if (area.text.trim() != (account['area'] ?? '')) 'area': area.text.trim()
      });
      if (mounted) {
        setState(() {
          saving = false;
          editing = false;
        });
        reload();
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Delivery partner details updated')));
      }
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> changeStatus() async {
    final status = (account['accountStatus'] ?? 'active') == 'active'
        ? 'suspended'
        : 'active';
    if (!await confirm(
        status == 'suspended'
            ? 'Suspend delivery account?'
            : 'Reactivate delivery account?',
        status == 'suspended'
            ? 'The account immediately loses access and existing sessions are revoked.'
            : 'The account can sign in again, but approval is still required.',
        status == 'suspended' ? 'Suspend' : 'Reactivate')) return;
    setState(() => saving = true);
    try {
      await Api.setAdminAccountStatus('delivery-accounts', widget.id, status);
      if (mounted)
        setState(() {
          saving = false;
        });
      if (mounted) reload();
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> setApproval(bool approve) async {
    if (!await confirm(
        approve ? 'Approve delivery partner?' : 'Reject delivery partner?',
        'This changes delivery permission but does not suspend or delete the account.',
        approve ? 'Approve' : 'Reject')) return;
    setState(() => saving = true);
    try {
      await Api.setDeliveryApproval(widget.id, approve);
      if (mounted)
        setState(() {
          saving = false;
        });
      if (mounted) reload();
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> deleteAccount() async {
    if (!await confirm(
        'Delete delivery account?',
        'This deactivates sign-in, retains completed history, and unassigns unfinished deliveries.',
        'Delete account')) return;
    setState(() => saving = true);
    try {
      await Api.deleteAdminAccount('delivery-accounts', widget.id);
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Delivery partner details'), actions: [
          IconButton(
              onPressed: saving || (account['accountStatus'] == 'deleted')
                  ? null
                  : () => setState(() => editing = !editing),
              icon: Icon(editing ? Icons.close : Icons.edit_outlined))
        ]),
        body: PagedListView(
          feed: feed,
          emptyMessage: 'No assigned deliveries yet.',
          headerBuilder: (context, feed) {
            final summary =
                Map<String, dynamic>.from(feed.metadata['summary'] ?? {});
            final inactive =
                (account['accountStatus'] ?? 'active') == 'deleted';
            return [
              Card(
                  child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('${account['name'] ?? 'Delivery partner'}',
                                style: const TextStyle(
                                    fontSize: 21, fontWeight: FontWeight.w900)),
                            Text('${account['phone'] ?? ''}'),
                            Text(
                                '${account['address'] ?? ''} • ${account['area'] ?? ''}'),
                            Wrap(spacing: 6, children: [
                              Chip(
                                  label: Text(
                                      'Approval: ${account['approvalStatus'] ?? 'pending'}')),
                              Chip(
                                  label: Text(
                                      'Account: ${account['accountStatus'] ?? 'active'}')),
                            ]),
                            Text(
                                '${summary['orderCount'] ?? 0} assignments • ${summary['activeCount'] ?? 0} active • ${summary['deliveredCount'] ?? 0} delivered'),
                            FilledButton.icon(
                              icon: const Icon(Icons.history),
                              label: const Text('Delivery & pickup history'),
                              onPressed: () => Navigator.push(context, MaterialPageRoute(
                                  builder: (_) => PartnerHistory(widget.id)))),
                            if (!inactive)
                              Wrap(spacing: 6, children: [
                                if (account['approvalStatus'] != 'approved')
                                  FilledButton(
                                      onPressed: saving
                                          ? null
                                          : () => setApproval(true),
                                      child: const Text('Approve')),
                                if (account['approvalStatus'] != 'rejected')
                                  OutlinedButton(
                                      onPressed: saving
                                          ? null
                                          : () => setApproval(false),
                                      child: const Text('Reject')),
                                OutlinedButton(
                                    onPressed: saving ? null : changeStatus,
                                    child: Text(
                                        account['accountStatus'] == 'suspended'
                                            ? 'Reactivate'
                                            : 'Suspend')),
                                TextButton(
                                    onPressed: saving ? null : deleteAccount,
                                    child: const Text('Delete account')),
                              ]),
                          ]))),
              if (editing && !inactive)
                Card(
                    child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Form(
                            key: form,
                            child: Column(children: [
                              const Align(
                                  alignment: Alignment.centerLeft,
                                  child: Text('Edit details',
                                      style: TextStyle(
                                          fontSize: 18,
                                          fontWeight: FontWeight.w900))),
                              TextFormField(
                                  controller: name,
                                  decoration:
                                      const InputDecoration(labelText: 'Name'),
                                  validator: (v) => (v ?? '').trim().length < 2
                                      ? 'Enter a valid name'
                                      : null),
                              TextFormField(
                                  controller: phone,
                                  decoration:
                                      const InputDecoration(labelText: 'Phone'),
                                  validator: (v) => (v ?? '').trim().isEmpty
                                      ? 'Phone is required'
                                      : null),
                              TextFormField(
                                  controller: address,
                                  decoration: const InputDecoration(
                                      labelText: 'Address'),
                                  maxLines: 2),
                              TextFormField(controller: city, maxLength: 100,
                                  decoration: const InputDecoration(labelText: 'City / town')),
                              TextFormField(
                                  controller: area,
                                  decoration: const InputDecoration(
                                      labelText: 'Service area')),
                              const SizedBox(height: 12),
                              Align(
                                  alignment: Alignment.centerRight,
                                  child: FilledButton(
                                      onPressed: saving ? null : save,
                                      child: saving
                                          ? const SizedBox(
                                              width: 18,
                                              height: 18,
                                              child: CircularProgressIndicator(
                                                  strokeWidth: 2))
                                          : const Text('Save changes'))),
                            ])))),
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 12),
                  child: Text('Delivery history',
                      style: TextStyle(
                          fontWeight: FontWeight.w900, fontSize: 19))),
            ];
          },
          itemBuilder: (context, index) {
            final order = Map<String, dynamic>.from(feed.items[index] as Map);
            final retailer = order['retailer'] is Map
                ? Map<String, dynamic>.from(order['retailer'])
                : <String, dynamic>{};
            return Card(
                child: ListTile(
              title: Text(
                  'Order ${order['orderNo'] ?? ''} • ${order['status'] ?? ''}'),
              subtitle: Text(
                  'Seller: ${retailer['name'] ?? '—'} • ${retailer['phone'] ?? ''}\n${_dateTimeLabel(order['createdAt'])}'),
              isThreeLine: true,
            ));
          },
        ),
      );
}

class RetailerManagementPage extends StatefulWidget {
  const RetailerManagementPage({super.key});
  @override
  State<RetailerManagementPage> createState() => _RetailerManagementPageState();
}

class _RetailerManagementPageState extends State<RetailerManagementPage> {
  late final PagedFeed feed = PagedFeed(Api.retailersPage);
  bool busy = false;
  @override
  void initState() {
    super.initState();
    unawaited(feed.refresh());
  }

  @override
  void dispose() {
    feed.dispose();
    super.dispose();
  }

  void reload() => unawaited(feed.refresh());
  String idOf(Map<String, dynamic> retailer) =>
      '${retailer['id'] ?? retailer['_id']}';
  Future<void> approval(Map<String, dynamic> retailer, bool approve) async {
    final name = retailer['name'] ?? 'This seller';
    final ok = await showDialog<bool>(
            context: context,
            builder: (context) => AlertDialog(
                  title: Text(approve ? 'Approve seller?' : 'Reject seller?'),
                  content: Text(
                    '$name will ${approve ? 'be allowed to sign in and place orders' : 'remain unable to use the app until approved'}.',
                  ),
                  actions: [
                    TextButton(
                        onPressed: () => Navigator.pop(context, false),
                        child: const Text('Cancel')),
                    FilledButton(
                        onPressed: () => Navigator.pop(context, true),
                        child: Text(approve ? 'Approve' : 'Reject'))
                  ],
                )) ??
        false;
    if (!ok) return;
    setState(() => busy = true);
    try {
      await Api.setRetailerApproval(idOf(retailer), approve);
      reload();
    } catch (e) {
      if (mounted)
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  String rupees(dynamic paise) =>
      '₹${((paise is num ? paise : num.tryParse('$paise') ?? 0) / 100).toStringAsFixed(2)}';
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
            title: const Text('Seller accounts & purchases'),
            actions: [
              IconButton(onPressed: reload, icon: const Icon(Icons.refresh))
            ]),
        body: PagedListView(
          feed: feed,
          padding: const EdgeInsets.all(14),
          emptyMessage: 'No seller accounts were returned.',
          headerBuilder: (context, feed) {
            final counts =
                Map<String, dynamic>.from(feed.metadata['counts'] ?? {});
            return [
              Card(
                  child: Padding(
                      padding: const EdgeInsets.all(18),
                      child: Row(children: [
                        const Icon(Icons.groups_outlined,
                            color: blue, size: 32),
                        const SizedBox(width: 14),
                        Expanded(
                            child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                              Text(
                                  '${counts['active'] ?? feed.metadata['count'] ?? feed.items.length} active sellers',
                                  style: const TextStyle(
                                      fontSize: 19,
                                      fontWeight: FontWeight.w900)),
                              Text(
                                  '${counts['pending'] ?? 0} pending approval • ${counts['suspended'] ?? 0} suspended • ${counts['deleted'] ?? 0} deleted • ${counts['total'] ?? feed.items.length} total',
                                  style:
                                      const TextStyle(color: Colors.black54)),
                            ])),
                      ])))
            ];
          },
          itemBuilder: (context, index) {
            final retailer =
                Map<String, dynamic>.from(feed.items[index] as Map);
            return Card(
                child: ListTile(
              leading: CircleAvatar(
                  backgroundImage: '${retailer['avatarUrl'] ?? ''}'.isEmpty
                      ? null
                      : NetworkImage('${retailer['avatarUrl']}'),
                  child: '${retailer['avatarUrl'] ?? ''}'.isEmpty
                      ? const Icon(Icons.storefront)
                      : null),
              title: Text(
                  '${retailer['name'] ?? 'Seller'} • ${retailer['accountStatus'] ?? 'active'}',
                  style: const TextStyle(fontWeight: FontWeight.w800)),
              subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                        '${retailer['phone'] ?? ''} • ${retailer['orderCount'] ?? 0} orders • ${retailer['unitsPurchased'] ?? 0} units\nSpent ${rupees(retailer['totalSpentPaise'])}'),
                    const SizedBox(height: 5),
                    Chip(
                        label: Text(
                            'Approval: ${retailer['approvalStatus'] ?? 'pending'}')),
                    if (retailer['approvalStatus'] != 'approved' &&
                        (retailer['accountStatus'] ?? 'active') != 'deleted')
                      Wrap(spacing: 6, children: [
                        TextButton(
                            onPressed:
                                busy ? null : () => approval(retailer, false),
                            child: const Text('Reject')),
                        FilledButton(
                            onPressed:
                                busy ? null : () => approval(retailer, true),
                            child: const Text('Approve')),
                      ]),
                  ]),
              isThreeLine: true,
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.push(
                      context,
                      MaterialPageRoute(
                          builder: (_) =>
                              RetailerDetailPage(retailer: retailer)))
                  .then((_) => reload()),
            ));
          },
        ),
      );
}

class RetailerDetailPage extends StatefulWidget {
  const RetailerDetailPage({super.key, required this.retailer});
  final Map<String, dynamic> retailer;
  @override
  State<RetailerDetailPage> createState() => _RetailerDetailPageState();
}

class _RetailerDetailPageState extends State<RetailerDetailPage> {
  late final PagedFeed feed = PagedFeed(_loadPage);
  bool editing = false, saving = false;
  String accountStatus = 'active';
  final form = GlobalKey<FormState>();
  late final name =
      TextEditingController(text: '${widget.retailer['name'] ?? ''}');
  late final phone =
      TextEditingController(text: '${widget.retailer['phone'] ?? ''}');
  late final address =
      TextEditingController(text: '${widget.retailer['address'] ?? ''}');
  late final area =
      TextEditingController(text: '${widget.retailer['area'] ?? ''}');
  Future<PagedResponse> _loadPage(String? cursor) => Api.retailerOrdersPage(
      '${widget.retailer['id'] ?? widget.retailer['_id']}', cursor);

  @override
  void initState() {
    super.initState();
    accountStatus = '${widget.retailer['accountStatus'] ?? 'active'}';
    unawaited(feed.refresh());
  }

  String rupees(dynamic paise) =>
      '₹${((paise is num ? paise : num.tryParse('$paise') ?? 0) / 100).toStringAsFixed(2)}';
  @override
  void dispose() {
    name.dispose();
    phone.dispose();
    address.dispose();
    area.dispose();
    feed.dispose();
    super.dispose();
  }

  Future<void> save() async {
    if (!(form.currentState?.validate() ?? false)) return;
    setState(() => saving = true);
    try {
      await Api.updateRetailer(
          '${widget.retailer['id'] ?? widget.retailer['_id']}', {
        'name': name.text.trim(),
        'phone': phone.text.trim(),
        'address': address.text.trim(),
        'area': area.text.trim()
      });
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Seller details updated')));
        setState(() {
          saving = false;
          editing = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<bool> confirmAccountAction(
          String title, String message, String action) async =>
      await showDialog<bool>(
          context: context,
          builder: (context) =>
              AlertDialog(title: Text(title), content: Text(message), actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Cancel')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: Text(action))
              ])) ??
      false;

  Future<void> changeAccountStatus() async {
    final next = accountStatus == 'active' ? 'suspended' : 'active';
    if (!await confirmAccountAction(
        next == 'suspended' ? 'Suspend seller?' : 'Reactivate seller?',
        next == 'suspended'
            ? 'The seller loses access immediately and existing sessions are revoked.'
            : 'The seller will be able to sign in again.',
        next == 'suspended' ? 'Suspend' : 'Reactivate')) return;
    setState(() => saving = true);
    try {
      await Api.setAdminAccountStatus('retailers',
          '${widget.retailer['id'] ?? widget.retailer['_id']}', next);
      if (mounted)
        setState(() {
          accountStatus = next;
          saving = false;
        });
      if (mounted) await feed.refresh();
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  Future<void> deleteAccount() async {
    if (!await confirmAccountAction(
        'Delete seller account?',
        'This permanently deletes the seller profile and phone number, removes OTP records, and revokes sign-in. Order history is retained without seller-identifying details.',
        'Delete account')) return;
    setState(() => saving = true);
    try {
      await Api.deleteAdminAccount(
          'retailers', '${widget.retailer['id'] ?? widget.retailer['_id']}');
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        setState(() => saving = false);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(e.toString())));
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Seller profile'), actions: [
          IconButton(
              onPressed: editing || saving || accountStatus == 'deleted'
                  ? null
                  : () => setState(() => editing = true),
              icon: const Icon(Icons.edit_outlined))
        ]),
        body: PagedListView(
          feed: feed,
          emptyMessage: 'No completed or active purchases yet.',
          headerBuilder: (context, feed) {
            final retailer = Map<String, dynamic>.from(
                feed.metadata['retailer'] ?? widget.retailer);
            final summary =
                Map<String, dynamic>.from(feed.metadata['summary'] ?? {});
            accountStatus = '${retailer['accountStatus'] ?? accountStatus}';
            return [
              Card(
                  child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('${retailer['name'] ?? ''}',
                                style: const TextStyle(
                                    fontSize: 21, fontWeight: FontWeight.w900)),
                            Text('${retailer['phone'] ?? ''}'),
                            Text(
                                '${retailer['address'] ?? ''} • ${retailer['area'] ?? ''}'),
                            const Divider(),
                            Text(
                                '${summary['orderCount'] ?? retailer['orderCount'] ?? 0} orders • ${summary['unitsPurchased'] ?? retailer['unitsPurchased'] ?? 0} units purchased',
                                style: const TextStyle(
                                    fontWeight: FontWeight.w700)),
                            Text(
                                'Total spend: ${rupees(summary['totalSpentPaise'] ?? retailer['totalSpentPaise'])}',
                                style: const TextStyle(
                                    fontWeight: FontWeight.w800)),
                            Wrap(spacing: 6, children: [
                              Chip(label: Text('Account: $accountStatus')),
                              if (accountStatus != 'deleted')
                                OutlinedButton(
                                    onPressed:
                                        saving ? null : changeAccountStatus,
                                    child: Text(accountStatus == 'suspended'
                                        ? 'Reactivate'
                                        : 'Suspend')),
                              TextButton(
                                  onPressed: saving ? null : deleteAccount,
                                  child: Text(accountStatus == 'deleted'
                                      ? 'Permanently erase data'
                                      : 'Delete account')),
                            ]),
                          ]))),
              if (editing && accountStatus != 'deleted')
                Card(
                    child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Form(
                            key: form,
                            child: Column(children: [
                              const Align(
                                  alignment: Alignment.centerLeft,
                                  child: Text('Edit seller details',
                                      style: TextStyle(
                                          fontWeight: FontWeight.w900,
                                          fontSize: 18))),
                              TextFormField(
                                  controller: name,
                                  decoration:
                                      const InputDecoration(labelText: 'Name'),
                                  validator: (v) => (v ?? '').trim().length < 2
                                      ? 'Enter a valid name'
                                      : null),
                              TextFormField(
                                  controller: phone,
                                  decoration:
                                      const InputDecoration(labelText: 'Phone'),
                                  validator: (v) => (v ?? '').trim().isEmpty
                                      ? 'Phone is required'
                                      : null),
                              TextFormField(
                                  controller: address,
                                  decoration: const InputDecoration(
                                      labelText: 'Address'),
                                  maxLines: 2),
                              TextFormField(
                                  controller: area,
                                  decoration:
                                      const InputDecoration(labelText: 'Area')),
                              const SizedBox(height: 12),
                              Row(
                                  mainAxisAlignment: MainAxisAlignment.end,
                                  children: [
                                    TextButton(
                                        onPressed: saving
                                            ? null
                                            : () =>
                                                setState(() => editing = false),
                                        child: const Text('Cancel')),
                                    FilledButton(
                                        onPressed: saving ? null : save,
                                        child: saving
                                            ? const SizedBox(
                                                width: 18,
                                                height: 18,
                                                child:
                                                    CircularProgressIndicator(
                                                        strokeWidth: 2))
                                            : const Text('Save changes')),
                                  ]),
                            ])))),
              const Padding(
                  padding: EdgeInsets.symmetric(vertical: 12),
                  child: Text('Purchase history',
                      style: TextStyle(
                          fontWeight: FontWeight.w900, fontSize: 19))),
            ];
          },
          itemBuilder: (context, index) => _RetailerOrderCard(
              order: Map<String, dynamic>.from(feed.items[index] as Map),
              rupees: rupees),
        ),
      );
}

class _RetailerOrderCard extends StatelessWidget {
  const _RetailerOrderCard({required this.order, required this.rupees});
  final Map<String, dynamic> order;
  final String Function(dynamic) rupees;
  @override
  Widget build(BuildContext context) {
    final date = DateTime.tryParse('${order['createdAt'] ?? ''}');
    final items = (order['items'] as List? ?? []);
    return Card(
        child: ExpansionTile(
      title: Text('Order ${order['orderNo'] ?? ''}',
          style: const TextStyle(fontWeight: FontWeight.w800)),
      subtitle: Text(
          '${order['status'] ?? ''} • ${date == null ? '' : '${date.day}/${date.month}/${date.year}'} • ${rupees(order['totalPaise'])}'),
      children: [
        for (final raw in items)
          Builder(builder: (_) {
            final item = Map<String, dynamic>.from(raw as Map);
            final product = item['product'] is Map
                ? Map<String, dynamic>.from(item['product'])
                : <String, dynamic>{};
            return ListTile(
                title: Text('${item['name'] ?? product['name'] ?? 'Item'}'),
                subtitle: Text(
                    '${item['packaging'] ?? ''} • Qty ${item['quantity'] ?? 0}'),
                trailing: Text(rupees(
                    (item['unitPricePaise'] ?? 0) * (item['quantity'] ?? 0))));
          })
      ],
    ));
  }
}

Future<Map?> choosePartner(BuildContext context, List<Map> agents, {String title = 'Choose a partner'}) {
  const fields = ['state', 'district', 'city', 'block'];
  const labels = ['State', 'District', 'City', 'Block'];
  final selected = List.filled(4, '');
  var search = '';
  String field(Map a, String k) => (a[k] ?? '').toString().trim();
  String location(Map a) => [...fields, 'area'].map((k) => field(a,k))
      .where((v) => v.isNotEmpty).toSet().join(' · ');
  return showModalBottomSheet<Map>(
    context: context, isScrollControlled: true, useSafeArea: true,
    builder: (sheet) => StatefulBuilder(builder: (ctx, update) {
      var rows = agents;
      final filters = <Widget>[];
      for (int i = 0; i < fields.length; i++) {
        final key = fields[i];
        final values = rows.map((a) => field(a,key)).where((v) => v.isNotEmpty).toSet().toList()..sort();
        filters.add(SizedBox(width: (MediaQuery.sizeOf(ctx).width.clamp(0, 580) - 48) / 2,
          child: DropdownButton<String>(
            value: selected[i], isExpanded: true,
            items: [for (final v in ['', ...values])
              DropdownMenuItem(value: v, child: Text(v.isEmpty ? labels[i] + ' (all)' : v,
                overflow: TextOverflow.ellipsis))],
            onChanged: (v) => update(() {
              selected[i] = v ?? '';
              for (var j = i+1; j < fields.length; j++) { selected[j] = ''; }
            }))));
        if (selected[i].isNotEmpty) {
          rows = rows.where((a) => field(a,key) == selected[i]).toList();
        }
      }
      rows = rows.where((a) => [a['name'], a['phone'], location(a)]
          .join(' ').toLowerCase().contains(search)).toList();
      return Padding(padding: EdgeInsets.fromLTRB(16, 8, 16, MediaQuery.viewInsetsOf(ctx).bottom),
        child: SizedBox(height: MediaQuery.sizeOf(ctx).height * .8,
          child: ListView(children: [
            Text('$title (${rows.length})', style: Theme.of(ctx).textTheme.titleLarge),
            TextField(decoration: const InputDecoration(labelText: 'Name, mobile or location'),
              onChanged: (v) => update(() => search = v.trim().toLowerCase())),
            Wrap(spacing: 8, children: filters),
            if (rows.isEmpty) const Text('No matching partners. Try clearing a filter.'),
            for (final a in rows) ListTile(title: Text(field(a,'name')),
              subtitle: Text([field(a,'phone'),location(a)].join(' · ')),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => Navigator.pop(sheet, a)),
          ])));
    }));
}

class PartnerHistory extends StatefulWidget {
  const PartnerHistory(this.id, {super.key, this.profile});
  final Map? profile;
  final String id;
  @override
  State<PartnerHistory> createState() => _PartnerHistoryState();
}

class _PartnerHistoryState extends State<PartnerHistory> {
  final deliveryRate = TextEditingController();
  final pickupRate = TextEditingController();
  @override
  void dispose() {
    deliveryRate.dispose();
    pickupRate.dispose();
    super.dispose();
  }
  void period(String unit) {
    range = commissionPeriod(DateTime.now(), unit);
    load(1);
  }
  DateTimeRange? range;
  int page = 1;
  late Future<Map> request;
  String date(DateTime d) => d.toIso8601String().substring(0,10);
  String stamp(dynamic v) => DateTime.parse(v.toString()).toUtc()
      .add(const Duration(minutes:330)).toIso8601String().substring(0,16).replaceFirst('T',' ');
  String amount(num? p) => '₹${((p ?? 0)/100).toStringAsFixed(2)}';
  Future<Map> fetch() async {
    final uri = Uri.parse('$apiRoot/admin/delivery-accounts/${widget.id}/history')
        .replace(queryParameters: {'page': '$page', if (range != null) ...{
          'from': date(range!.start), 'to': date(range!.end)}});
    return Api._decode(await http.get(uri, headers: Api.headers)
        .timeout(const Duration(seconds: 30))) as Map;
  }
  @override
  void initState() {
    super.initState();
    range=commissionPeriod(DateTime.now(),'Today');
    request = fetch();
  }
  void load(int n) => setState(() { page = n; request = fetch(); });
  Future<void> pick() async {
    final d = await showDateRangePicker(context: context, initialDateRange: range,
      firstDate: DateTime(2000), lastDate: DateTime(2100));
    if (mounted && d != null) { range = d; load(1); }
  }
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Delivery Man'), actions: [IconButton(onPressed: () => load(1), icon: const Icon(Icons.refresh))]),
    body: SafeArea(child: Column(children: [
      Wrap(children: [
        for (final unit in ['Today','This week','This month'])
          TextButton(onPressed: () => period(unit), child: Text(unit)),
        TextButton(onPressed: pick, child: Text(range == null ? 'Choose dates (IST)' :
            '${date(range!.start)} – ${date(range!.end)}')),
        TextButton(onPressed: () { range = null; load(1); }, child: const Text('All time')),
      ]),
      Expanded(child: FutureBuilder<Map>(future: request, builder: (context,snap) {
        if (snap.connectionState != ConnectionState.done) {
          return const Center(child: CircularProgressIndicator());
        }
        if (snap.hasError) {
          return Center(child: TextButton(onPressed: () => load(page), child: const Text('Could not load. Retry')));
        }
        final data = snap.data!, s = data['summary'] as Map;
        return ListView(key: ValueKey(request), padding: const EdgeInsets.all(16), children: [
          Text(data['name'].toString(), style: Theme.of(context).textTheme.titleLarge),
          if (widget.profile != null)
            Text([for (final key in ['phone','area','block','city','district','state','approvalStatus','accountStatus'])
              if ('${widget.profile![key] ?? ''}'.trim().isNotEmpty) widget.profile![key]].toSet().join(' · ')),
          Text(range == null ? 'All time' : '${date(range!.start)} – ${date(range!.end)} IST'),
          CommissionCard(s, deliveryRate, pickupRate),
          Text("Delivered ${s['deliveries']}   •   Picked up ${s['pickups']}   •   Open ${s['pending']}"),
          Text("COD confirmed by partner   ${amount(s['codPaise'])}"),
          const Text('Activity in IST. Open counts current tasks assigned in this period.'),
          if (s['total'] == 0) const Text('No activity.'),
          for (final r in data['items'] as List)
            Card(child:Column(children:[ ListTile(
              title: Text("${r['kind']}  #${r['orderNo']}"),
              subtitle: Text([
                "${r['status']} · ${r['method']} · Order ${amount(r['amount'])}",
                if (r['assigned'] != null) "Assigned ${stamp(r['assigned'])}",
                if (r['done'] != null) "Completed ${stamp(r['done'])}${r['completed']==true ? '' : ' (outside period)'}",
                if (r['end'] != null) "Updated ${stamp(r['end'])}",
                if (r['codPaise'] > 0) "Collected ${amount(r['codPaise'])}",
              ].join('\n'))),_partnerProducts(r)])),
          Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            TextButton(onPressed: page > 1 ? () => load(page-1) : null, child: const Text('Previous')),
            Text('$page'),
            TextButton(onPressed: data['hasMore'] == true ? () => load(page+1) : null, child: const Text('Next')),
          ]),
        ]);
      })),
    ])));
}
Future<void> openDeliveryReport(BuildContext context) async {
  try {
    final partners = await Api.adminDeliveryAccounts().timeout(
      const Duration(seconds: 20),
    );
    if (!context.mounted) return;
    final partner = await choosePartner(
      context,
      partners.whereType<Map>().toList(),
      title: 'Delivery Man',
    );
    if (!context.mounted || partner == null) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => PartnerHistory(partnerId(partner)!, profile: partner),
      ),
    );
  } catch (_) {
    if (context.mounted)
      _snack(context, 'Could not load delivery partners. Please retry.');
  }
}

DateTimeRange commissionPeriod(DateTime instant, String unit) {
  final ist = instant.toUtc().add(const Duration(minutes: 330));
  final d = DateTime.utc(ist.year, ist.month, ist.day);
  final start = switch (unit) {
    'This week' => d.subtract(Duration(days: d.weekday - 1)),
    'This month' => DateTime.utc(d.year, d.month),
    _ => d,
  };
  return DateTimeRange(start: start, end: d);
}

int? commissionPaise(String input) {
  final text = input.trim();
  if (text.isEmpty) return 0;
  if (!RegExp(r'^\d{1,7}(\.\d{1,2})?$').hasMatch(text)) return null;
  final parts = text.split('.');
  return int.parse(parts.first) * 100 +
      (parts.length == 1 ? 0 : int.parse(parts.last.padRight(2, '0')));
}

class CommissionCard extends StatelessWidget {
  const CommissionCard(this.summary, this.delivery, this.pickup, {super.key});
  final Map summary;
  final TextEditingController delivery, pickup;

  @override
  Widget build(BuildContext context) => Card(
    child: Padding(
      padding: const EdgeInsets.all(14),
      child: ListenableBuilder(
        listenable: Listenable.merge([delivery, pickup]),
        builder: (context, _) {
          final d = commissionPaise(delivery.text),
              p = commissionPaise(pickup.text);
          final n = summary['deliveries'] as int, m = summary['pickups'] as int;
          String money(int v) => '₹${(v / 100).toStringAsFixed(2)}';
          Widget rate(
            String label,
            TextEditingController controller,
            int? value,
          ) => TextField(
            controller: controller,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: InputDecoration(
              labelText: label,
              prefixText: '₹ ',
              hintText: '0.00',
              errorText: value == null ? 'Enter 0 to 9999999.99' : null,
            ),
          );
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Commission estimate',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const Text('Only completed work counts. Rates are temporary.'),
              rate('Per delivery', delivery, d),
              rate('Per return pickup', pickup, p),
              const SizedBox(height: 12),
              if (d != null && p != null) ...[
                Text('$n deliveries × ${money(d)} = ${money(n * d)}'),
                Text('$m pickups × ${money(p)} = ${money(m * p)}'),
                const Divider(),
                Text(
                  'Total ${money(n * d + m * p)}',
                  style: const TextStyle(
                    fontSize: 20,
                    color: navy,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ],
            ],
          );
        },
      ),
    ),
  );
}
