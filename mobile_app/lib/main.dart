import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

void main() => runApp(const ShivApp());

const navy = Color(0xFF092F66);
const blue = Color(0xFF1769AA);
const gold = Color(0xFFFFC857);
const apiRoot = 'https://shiv-special-namkeen.onrender.com/api';

class ApiException implements Exception {
  ApiException(this.message);
  final String message;
  @override
  String toString() => message;
}

class Api {
  static String? token;
  static Map<String, dynamic> _decode(http.Response response) {
    dynamic data;
    try {
      data = jsonDecode(response.body);
    } catch (_) {
      data = {};
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final msg = data is Map ? (data['message'] ?? data['error']) : null;
      throw ApiException(
          msg?.toString() ?? 'Request failed (${response.statusCode}).');
    }
    return data is Map<String, dynamic> ? data : <String, dynamic>{};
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
  static Future<void> logout() async {
    await http.post(Uri.parse('$apiRoot/auth/logout'), headers: headers);
  }

  static Future<Map<String, dynamic>> me() async =>
      _decode(await http.get(Uri.parse('$apiRoot/users/me'), headers: headers));
  static Future<Map<String, dynamic>> updateMe(
          Map<String, dynamic> body) async =>
      _decode(await http.patch(Uri.parse('$apiRoot/users/me'),
          headers: headers, body: jsonEncode(body)));
  static Future<List<dynamic>> products() async {
    final d = _decode(
        await http.get(Uri.parse('$apiRoot/products'), headers: headers));
    final v = d['products'] ?? d['data'] ?? d;
    return v is List ? v : <dynamic>[];
  }

  static Future<List<dynamic>> orders() async {
    final d =
        _decode(await http.get(Uri.parse('$apiRoot/orders'), headers: headers));
    final v = d['orders'] ?? d['data'] ?? d;
    return v is List ? v : <dynamic>[];
  }

  static Future<void> updateOrderStatus(String id, String status) async =>
      _decode(await http.patch(Uri.parse('$apiRoot/orders/$id/status'),
          headers: headers, body: jsonEncode({'status': status})));

  static Future<void> saveProduct(Map<String, dynamic> body,
          [String? id]) async =>
      _decode(await (id == null
          ? http.post(Uri.parse('$apiRoot/products'),
              headers: headers, body: jsonEncode(body))
          : http.patch(Uri.parse('$apiRoot/products/$id'),
              headers: headers, body: jsonEncode(body))));
  static Future<void> deleteProduct(String id) async => _decode(
      await http.delete(Uri.parse('$apiRoot/products/$id'), headers: headers));
  static Future<String> upload(XFile file) async {
    final request =
        http.MultipartRequest('POST', Uri.parse('$apiRoot/uploads/image'));
    if (token != null) request.headers['Authorization'] = 'Bearer $token';
    request.files.add(await http.MultipartFile.fromPath('image', file.path));
    final response = await http.Response.fromStream(await request.send());
    final data = _decode(response);
    final url = data['url']?.toString();
    if (url == null || url.isEmpty)
      throw ApiException('The server did not return an image URL.');
    return url;
  }
}

class ShivApp extends StatelessWidget {
  const ShivApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
      title: 'Shiv Special Namkeen',
      debugShowCheckedModeBanner: false,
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
      home: const LoginPage());
}

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});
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
      if (!mounted) return;
      Navigator.of(context).pushReplacement(
          MaterialPageRoute(builder: (_) => DashboardPage(user: user)));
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
                Color(0xFF071D3B),
                Color(0xFF114B81),
                Color(0xFF167C91)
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
                                    'assets/images/shiv-special-namkeen-logo.png',
                                    width: 112,
                                    height: 112,
                                    fit: BoxFit.cover)))),
                    const SizedBox(height: 25),
                    const Text('Welcome back',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                            color: Colors.white,
                            fontSize: 30,
                            fontWeight: FontWeight.w800)),
                    const SizedBox(height: 5),
                    Text('Your business, all in one place',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                            color: Colors.white.withValues(alpha: .78),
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
                              const SizedBox(height: 20),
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
                            ])),
                    const SizedBox(height: 18),
                    Text('Secure access for Shiv Special Namkeen',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                            color: Colors.white.withValues(alpha: .74),
                            fontSize: 12)),
                  ],
                )),
          ))),
        ]),
      );
  Widget _orb(double size) => Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
          shape: BoxShape.circle, color: Colors.white.withValues(alpha: .045)));
}

class DashboardPage extends StatefulWidget {
  const DashboardPage({super.key, required this.user});
  final Map<String, dynamic> user;
  @override
  State<DashboardPage> createState() => _DashboardPageState();
}

class _DashboardPageState extends State<DashboardPage> {
  late Map<String, dynamic> user = Map<String, dynamic>.from(widget.user);
  int tab = 0;
  bool busy = false;
  String? error;
  String get role => (user['role'] ?? '').toString().toLowerCase();
  bool get admin => role == 'admin';
  bool get delivery => role == 'delivery';
  String get firstName => (user['name'] ?? 'there').toString().split(' ').first;
  Future<void> logout() async {
    setState(() => busy = true);
    try {
      await Api.logout();
    } catch (_) {/* local logout still works when server is unavailable */}
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('auth_token');
    await prefs.remove('auth_user');
    Api.token = null;
    if (mounted)
      Navigator.of(context).pushAndRemoveUntil(
          MaterialPageRoute(builder: (_) => const LoginPage()), (_) => false);
  }

  @override
  Widget build(BuildContext context) {
    final secondTitle = admin
        ? 'Products'
        : delivery
            ? 'Deliveries'
            : 'Catalog';
    final titles = [
      'Overview',
      secondTitle,
      if (!delivery) 'Account',
      if (delivery) 'Account'
    ];
    return Scaffold(
      appBar: AppBar(
          backgroundColor: navy,
          foregroundColor: Colors.white,
          title: Text(titles[tab]),
          actions: [
            IconButton(
                tooltip: 'Sign out',
                onPressed: busy ? null : logout,
                icon: const Icon(Icons.logout_rounded))
          ]),
      body: IndexedStack(index: tab, children: [
        OverviewView(
            user: user,
            admin: admin,
            onProducts: () => setState(() => tab = 1),
            onAccount: () => setState(() => tab = 2)),
        admin
            ? const ProductListPage()
            : delivery
                ? const OrdersPage(deliveryMode: true)
                : const ProductListPage(readOnly: true),
        ProfilePage(user: user, onSaved: (v) => setState(() => user = v))
      ]),
      bottomNavigationBar: NavigationBar(
          selectedIndex: tab,
          onDestinationSelected: (v) => setState(() => tab = v),
          destinations: [
            const NavigationDestination(
                icon: Icon(Icons.space_dashboard_outlined),
                selectedIcon: Icon(Icons.space_dashboard),
                label: 'Home'),
            NavigationDestination(
                icon: Icon(admin
                    ? Icons.inventory_2_outlined
                    : delivery
                        ? Icons.local_shipping_outlined
                        : Icons.storefront_outlined),
                label: secondTitle),
            const NavigationDestination(
                icon: Icon(Icons.person_outline), label: 'Account')
          ]),
    );
  }
}

class OverviewView extends StatelessWidget {
  const OverviewView(
      {super.key,
      required this.user,
      required this.admin,
      required this.onProducts,
      required this.onAccount});
  final Map<String, dynamic> user;
  final bool admin;
  final VoidCallback onProducts, onAccount;
  @override
  Widget build(BuildContext context) {
    final role = (user['role'] ?? '').toString();
    final name = (user['name'] ?? 'there').toString();
    final message = admin
        ? 'Manage your catalogue and keep the store running smoothly.'
        : role.toLowerCase() == 'delivery'
            ? 'Your delivery schedule and assigned orders are ready.'
            : 'Discover products and keep your business moving.';
    return ListView(padding: const EdgeInsets.all(18), children: [
      Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
              gradient: const LinearGradient(colors: [navy, blue]),
              borderRadius: BorderRadius.circular(22)),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Good day, $name',
                style: const TextStyle(
                    color: Colors.white,
                    fontSize: 24,
                    fontWeight: FontWeight.bold)),
            const SizedBox(height: 7),
            Text('${role.toUpperCase()} • $message',
                style: TextStyle(
                    color: Colors.white.withValues(alpha: .85), height: 1.4)),
            const SizedBox(height: 18),
            const Row(children: [
              Icon(Icons.verified_user_outlined, color: gold),
              SizedBox(width: 8),
              Text('Shiv Special Namkeen',
                  style: TextStyle(
                      color: Colors.white, fontWeight: FontWeight.w600))
            ])
          ])),
      const SizedBox(height: 22),
      const Text('Your workspace',
          style: TextStyle(
              fontWeight: FontWeight.bold, fontSize: 20, color: navy)),
      const SizedBox(height: 12),
      if (admin)
        _actionCard(context, Icons.inventory_2_outlined, 'Product catalogue',
            'Add, update or deactivate products', onProducts)
      else
        _actionCard(context, Icons.receipt_long_outlined, 'My orders',
            'View your latest order activity', onProducts),
      const SizedBox(height: 12),
      _actionCard(context, Icons.manage_accounts_outlined, 'My profile',
          'Update contact and business details', onAccount)
    ]);
  }

  Widget _actionCard(BuildContext context, IconData icon, String title,
          String subtitle, VoidCallback action) =>
      Card(
          child: ListTile(
              contentPadding: const EdgeInsets.all(12),
              leading: CircleAvatar(
                  backgroundColor: const Color(0xFFE8F1FA),
                  child: Icon(icon, color: navy)),
              title: Text(title,
                  style: const TextStyle(fontWeight: FontWeight.bold)),
              subtitle: Text(subtitle),
              trailing: const Icon(Icons.chevron_right),
              onTap: action));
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
  late final email =
      TextEditingController(text: '${widget.user['email'] ?? ''}');
  late final address =
      TextEditingController(text: '${widget.user['address'] ?? ''}');
  late String? avatar = widget.user['avatarUrl']?.toString();
  bool saving = false;
  String? error;
  @override
  void dispose() {
    name.dispose();
    phone.dispose();
    email.dispose();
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
        'email': email.text.trim(),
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
      avatar = await Api.upload(file);
      if (mounted) setState(() {});
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => saving = false);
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
        _field(email, 'Email address', Icons.email_outlined,
            type: TextInputType.emailAddress),
        const SizedBox(height: 12),
        _field(address, 'Business address', Icons.location_on_outlined,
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
            label: const Text('Save profile'))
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

class OrdersPage extends StatefulWidget {
  const OrdersPage({super.key, this.deliveryMode = false});
  final bool deliveryMode;
  @override
  State<OrdersPage> createState() => _OrdersPageState();
}

class _OrdersPageState extends State<OrdersPage> {
  late Future<List<dynamic>> future = Api.orders();
  Future<void> refresh() async {
    setState(() => future = Api.orders());
    await future;
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<List<dynamic>>(
      future: future,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting)
          return const Center(child: CircularProgressIndicator());
        if (snapshot.hasError)
          return _state('Could not load orders', snapshot.error.toString(),
              onRetry: refresh);
        final list = snapshot.data ?? [];
        if (list.isEmpty)
          return _state('No orders yet',
              'When orders are available, they will appear here.',
              icon: Icons.receipt_long_outlined);
        return RefreshIndicator(
            onRefresh: refresh,
            child: ListView(
                padding: const EdgeInsets.all(16),
                children: [for (final o in list) _orderCard(o)]));
      });
  Widget _orderCard(dynamic data) {
    final o = data is Map ? data : {};
    final id =
        '${o['orderNo'] ?? o['orderNumber'] ?? o['id'] ?? o['_id'] ?? 'Order'}';
    final orderId = '${o['id'] ?? o['_id'] ?? ''}';
    final status = '${o['status'] ?? 'pending'}';
    final totalPaise = num.tryParse('${o['totalPaise'] ?? ''}');
    final totalLabel =
        totalPaise == null ? '' : '₹${(totalPaise / 100).toStringAsFixed(2)}';
    return Card(
        child: ListTile(
            leading: const CircleAvatar(child: Icon(Icons.receipt_long)),
            title:
                Text(id, style: const TextStyle(fontWeight: FontWeight.bold)),
            subtitle: Text(
                '$status • ${o['createdAt'] ?? ''}${totalLabel.isEmpty ? '' : ' • $totalLabel'}'),
            trailing: widget.deliveryMode
                ? PopupMenuButton<String>(
                    tooltip: 'Update delivery status',
                    onSelected: (value) async {
                      try {
                        await Api.updateOrderStatus(orderId, value);
                        await refresh();
                      } catch (e) {
                        if (mounted) _snack(context, e.toString());
                      }
                    },
                    itemBuilder: (_) => const [
                          PopupMenuItem(
                              value: 'dispatched',
                              child: Text('Out for delivery')),
                          PopupMenuItem(
                              value: 'delivered', child: Text('Delivered')),
                        ],
                    child: const Icon(Icons.edit_road_outlined))
                : Text(totalLabel)));
  }
}

class ProductListPage extends StatefulWidget {
  const ProductListPage({super.key, this.readOnly = false});
  final bool readOnly;
  @override
  State<ProductListPage> createState() => _ProductListPageState();
}

class _ProductListPageState extends State<ProductListPage> {
  late Future<List<dynamic>> future = Api.products();
  Future<void> refresh() async {
    setState(() => future = Api.products());
    await future;
  }

  Future<void> deactivateProduct(dynamic item) async {
    final p = item is Map ? item : {};
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (c) => AlertDialog(
                title: const Text('Deactivate product?'),
                content: Text(
                    '“${p['name'] ?? 'This product'}” will be removed from the active catalogue.'),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(c, false),
                      child: const Text('Cancel')),
                  FilledButton(
                      onPressed: () => Navigator.pop(c, true),
                      child: const Text('Deactivate'))
                ]));
    if (confirmed != true) return;
    try {
      await Api.deleteProduct('${p['id']}');
      await refresh();
    } catch (e) {
      if (mounted) _snack(context, e.toString());
    }
  }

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
      body: FutureBuilder<List<dynamic>>(
          future: future,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting)
              return const Center(child: CircularProgressIndicator());
            if (snapshot.hasError)
              return _state('Products unavailable', snapshot.error.toString(),
                  onRetry: refresh);
            final products = snapshot.data ?? [];
            if (products.isEmpty)
              return _state('No products yet',
                  'Create a product to populate the catalogue.',
                  icon: Icons.inventory_2_outlined);
            return RefreshIndicator(
                onRefresh: refresh,
                child: ListView(
                    padding: const EdgeInsets.fromLTRB(16, 16, 16, 90),
                    children: [for (final p in products) _productCard(p)]));
          }));
  Widget _productCard(dynamic item) {
    final p = item is Map ? item : {};
    final image = p['imageUrl']?.toString();
    return Card(
        margin: const EdgeInsets.only(bottom: 10),
        child: ListTile(
            contentPadding: const EdgeInsets.all(10),
            leading: image != null && image.isNotEmpty
                ? ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: Image.network(image,
                        width: 54,
                        height: 54,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) =>
                            const Icon(Icons.broken_image)))
                : const CircleAvatar(child: Icon(Icons.inventory_2_outlined)),
            title: Text('${p['name'] ?? 'Product'}',
                style: const TextStyle(fontWeight: FontWeight.bold)),
            subtitle: Text(
                '₹${_productPrice(p)} • SKU ${p['sku'] ?? '—'}${widget.readOnly ? '' : ' • Stock ${p['stockUnits'] ?? '—'}'}'),
            trailing: widget.readOnly
                ? null
                : PopupMenuButton<String>(
                    onSelected: (v) async {
                      if (v == 'edit') {
                        final saved = await Navigator.push<bool>(
                            context,
                            MaterialPageRoute(
                                builder: (_) => ProductEditorPage(
                                    product: Map<String, dynamic>.from(p))));
                        if (saved == true) refresh();
                      } else {
                        deactivateProduct(p);
                      }
                    },
                    itemBuilder: (_) => const [
                          PopupMenuItem(value: 'edit', child: Text('Edit')),
                          PopupMenuItem(
                              value: 'deactivate', child: Text('Deactivate'))
                        ])));
  }

  String _productPrice(dynamic p) {
    final paise =
        num.tryParse('${p['mrpPaise'] ?? p['wholesalePricePaise'] ?? 0}') ?? 0;
    return (paise / 100).toStringAsFixed(paise % 100 == 0 ? 0 : 2);
  }
}

class ProductEditorPage extends StatefulWidget {
  const ProductEditorPage({super.key, this.product});
  final Map<String, dynamic>? product;
  @override
  State<ProductEditorPage> createState() => _ProductEditorPageState();
}

class _ProductEditorPageState extends State<ProductEditorPage> {
  final form = GlobalKey<FormState>();
  late final name =
          TextEditingController(text: '${widget.product?['name'] ?? ''}'),
      sku = TextEditingController(text: '${widget.product?['sku'] ?? ''}'),
      category =
          TextEditingController(text: '${widget.product?['category'] ?? ''}'),
      description = TextEditingController(
          text: '${widget.product?['description'] ?? ''}'),
      mrp = TextEditingController(text: _rupees(widget.product?['mrpPaise'])),
      wholesale = TextEditingController(
          text: _rupees(widget.product?['wholesalePricePaise'])),
      stock =
          TextEditingController(text: '${widget.product?['stockUnits'] ?? ''}'),
      packName = TextEditingController(),
      packUnits = TextEditingController(),
      packPrice = TextEditingController();
  late String? imageUrl = widget.product?['imageUrl']?.toString();
  bool busy = false;
  String? error;
  String _rupees(dynamic paise) => paise == null
      ? ''
      : (num.tryParse('$paise') ?? 0) / 100 ==
              ((num.tryParse('$paise') ?? 0) / 100).roundToDouble()
          ? ((num.tryParse('$paise') ?? 0) / 100).toStringAsFixed(0)
          : ((num.tryParse('$paise') ?? 0) / 100).toStringAsFixed(2);
  @override
  void dispose() {
    for (final c in [
      name,
      sku,
      category,
      description,
      mrp,
      wholesale,
      stock,
      packName,
      packUnits,
      packPrice
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> pickImage() async {
    try {
      final file = await ImagePicker()
          .pickImage(source: ImageSource.gallery, imageQuality: 82);
      if (file == null) return;
      setState(() {
        busy = true;
        error = null;
      });
      imageUrl = await Api.upload(file);
    } catch (e) {
      error = e.toString();
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> save() async {
    if (!form.currentState!.validate()) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final body = <String, dynamic>{
        'name': name.text.trim(),
        'sku': sku.text.trim(),
        'category': category.text.trim(),
        'description': description.text.trim(),
        'mrpPaise': ((num.tryParse(mrp.text.trim()) ?? 0) * 100).round(),
        'wholesalePricePaise':
            ((num.tryParse(wholesale.text.trim()) ?? 0) * 100).round(),
        'stockUnits': int.tryParse(stock.text.trim()) ?? 0
      };
      if (imageUrl != null) body['imageUrl'] = imageUrl;
      final packs = <Map<String, dynamic>>[];
      final existing = widget.product?['packaging'];
      if (existing is List)
        for (final x in existing) {
          if (x is Map) packs.add(Map<String, dynamic>.from(x));
        }
      if (packName.text.trim().isNotEmpty)
        packs.add({
          'name': packName.text.trim(),
          'units': int.tryParse(packUnits.text) ?? 0,
          'pricePaise': ((num.tryParse(packPrice.text) ?? 0) * 100).round()
        });
      if (packs.isEmpty) {
        packs.add({
          'name': 'Standard pack',
          'units': 1,
          'pricePaise': ((num.tryParse(mrp.text.trim()) ?? 0) * 100).round()
        });
      }
      body['packaging'] = packs;
      await Api.saveProduct(
          body,
          widget.product?['id']?.toString() ??
              widget.product?['_id']?.toString());
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(
          title: Text(widget.product == null ? 'Add product' : 'Edit product')),
      body: Form(
          key: form,
          child: ListView(padding: const EdgeInsets.all(18), children: [
            GestureDetector(
                onTap: busy ? null : pickImage,
                child: Container(
                    height: 160,
                    decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(18),
                        border: Border.all(color: const Color(0xFFDCE4EE))),
                    child: imageUrl != null && imageUrl!.isNotEmpty
                        ? ClipRRect(
                            borderRadius: BorderRadius.circular(18),
                            child: Image.network(imageUrl!,
                                fit: BoxFit.cover,
                                errorBuilder: (_, __, ___) => const Center(
                                    child: Icon(Icons.broken_image, size: 50))))
                        : const Column(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                                Icon(Icons.add_photo_alternate_outlined,
                                    size: 42, color: blue),
                                SizedBox(height: 8),
                                Text('Choose product photo')
                              ]))),
            const SizedBox(height: 14),
            _input(name, 'Product name', required: true),
            const SizedBox(height: 10),
            _input(sku, 'SKU', required: true),
            const SizedBox(height: 10),
            _input(category, 'Category', required: true),
            const SizedBox(height: 10),
            _input(description, 'Description', lines: 3),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(
                  child: _input(mrp, 'MRP (₹)', numeric: true, required: true)),
              const SizedBox(width: 10),
              Expanded(
                  child: _input(wholesale, 'Wholesale (₹)',
                      numeric: true, required: true))
            ]),
            const SizedBox(height: 10),
            _input(stock, 'Stock units', numeric: true, required: true),
            const SizedBox(height: 18),
            const Text('Optional package size',
                style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
            const SizedBox(height: 10),
            _input(packName, 'Package name (e.g. 200 g)'),
            const SizedBox(height: 10),
            Row(children: [
              Expanded(child: _input(packUnits, 'Units', numeric: true)),
              const SizedBox(width: 10),
              Expanded(child: _input(packPrice, 'Price (₹)', numeric: true))
            ]),
            if (error != null)
              Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child:
                      Text(error!, style: const TextStyle(color: Colors.red))),
            const SizedBox(height: 20),
            FilledButton(
                onPressed: busy ? null : save,
                child: busy
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2))
                    : Text(widget.product == null
                        ? 'Create product'
                        : 'Save changes'))
          ])));
  Widget _input(TextEditingController c, String label,
          {bool numeric = false, bool required = false, int lines = 1}) =>
      TextFormField(
          controller: c,
          keyboardType: numeric
              ? const TextInputType.numberWithOptions(decimal: true)
              : TextInputType.text,
          maxLines: lines,
          validator: required
              ? (v) =>
                  v == null || v.trim().isEmpty ? '$label is required' : null
              : null,
          decoration: InputDecoration(labelText: label));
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
