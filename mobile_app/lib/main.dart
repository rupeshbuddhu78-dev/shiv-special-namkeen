import 'package:flutter/material.dart';

void main() => runApp(const ShivApp());

const navy = Color(0xFF063B88);
const blue = Color(0xFF0758C9);
const yellow = Color(0xFFFFD329);

class ShivApp extends StatelessWidget {
  const ShivApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
        debugShowCheckedModeBanner: false,
        title: 'Shiv Special Namkeen',
        theme: ThemeData(useMaterial3: true, colorScheme: ColorScheme.fromSeed(seedColor: blue), scaffoldBackgroundColor: const Color(0xFFF5F7FB)),
        home: const SplashPage(),
      );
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
    Future.delayed(const Duration(milliseconds: 900), () {
      if (mounted) Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const LoginPage()));
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: navy,
        body: Center(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Container(width: 154, height: 154, padding: const EdgeInsets.all(10), decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(30)), child: Image.asset('assets/images/tasty-mixture.png', fit: BoxFit.contain)),
            const SizedBox(height: 20),
            const Text('Shiv Special Namkeen', style: TextStyle(color: Colors.white, fontSize: 27, fontWeight: FontWeight.w800)),
            const Text('Smart Business. Smart App.', style: TextStyle(color: yellow, fontSize: 16)),
          ]),
        ),
      );
}

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});
  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final phone = TextEditingController();
  final password = TextEditingController();
  @override
  void dispose() { phone.dispose(); password.dispose(); super.dispose(); }
  @override
  Widget build(BuildContext context) => Scaffold(
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(children: [
              const Spacer(),
              const Icon(Icons.fastfood, color: yellow, size: 54),
              const Text('Welcome Back', style: TextStyle(fontSize: 27, fontWeight: FontWeight.bold, color: navy)),
              const Text('Login to continue', style: TextStyle(color: Colors.grey)),
              const SizedBox(height: 28),
              TextField(controller: phone, decoration: const InputDecoration(labelText: 'Email / Mobile', prefixIcon: Icon(Icons.person_outline), border: OutlineInputBorder())),
              const SizedBox(height: 12),
              TextField(controller: password, obscureText: true, decoration: const InputDecoration(labelText: 'Password', prefixIcon: Icon(Icons.lock_outline), border: OutlineInputBorder())),
              const SizedBox(height: 20),
              SizedBox(width: double.infinity, height: 52, child: FilledButton(style: FilledButton.styleFrom(backgroundColor: blue), onPressed: () => Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const RetailerHomePage())), child: const Text('Login'))),
              const SizedBox(height: 12),
              TextButton(onPressed: () {}, child: const Text('Login with OTP')),
              const Spacer(),
              const Text('Secure access for Shiv Special Namkeen', style: TextStyle(color: Colors.grey)),
            ]),
          ),
        ),
      );
}

class RetailerHomePage extends StatefulWidget {
  const RetailerHomePage({super.key});
  @override
  State<RetailerHomePage> createState() => _RetailerHomePageState();
}

class _RetailerHomePageState extends State<RetailerHomePage> {
  int tab = 0;
  final products = const [('Tasty Mixture', '₹5 / Packet', '4.8'), ('Aloo Bhujia', '₹10 / Packet', '4.7'), ('Sev Namkeen', '₹8 / Packet', '4.6')];

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(backgroundColor: navy, foregroundColor: Colors.white, title: const Text('Hello, Ramesh!'), actions: const [Icon(Icons.notifications_none), SizedBox(width: 14)]),
        drawer: Drawer(child: ListView(children: [const DrawerHeader(decoration: BoxDecoration(color: navy), child: Text('SHIV SPECIAL NAMKEEN', style: TextStyle(color: Colors.white, fontSize: 20, fontWeight: FontWeight.bold))), for (final item in ['Home', 'Products', 'Orders', 'My Ledger', 'Offers', 'Account']) ListTile(leading: const Icon(Icons.chevron_right), title: Text(item), onTap: () => Navigator.pop(context))])),
        body: ListView(padding: const EdgeInsets.all(16), children: [
          Container(padding: const EdgeInsets.all(16), decoration: BoxDecoration(color: navy, borderRadius: BorderRadius.circular(22)), child: const Row(children: [Icon(Icons.storefront, color: yellow, size: 38), SizedBox(width: 12), Expanded(child: Text('Best Quality Namkeen\nDirect from Factory', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 18)))])),
          const SizedBox(height: 16),
          const Text('Quick Actions', style: TextStyle(fontSize: 19, fontWeight: FontWeight.bold, color: navy)),
          const SizedBox(height: 10),
          Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [_action('New Order', Icons.add_shopping_cart), _action('My Orders', Icons.receipt_long), _action('My Ledger', Icons.account_balance_wallet), _action('Offers', Icons.card_giftcard)]),
          const SizedBox(height: 20),
          const Text('Products', style: TextStyle(fontSize: 19, fontWeight: FontWeight.bold, color: navy)),
          const SizedBox(height: 8),
          for (final product in products) _product(product),
        ]),
        bottomNavigationBar: NavigationBar(selectedIndex: tab, onDestinationSelected: (value) => setState(() => tab = value), destinations: const [NavigationDestination(icon: Icon(Icons.home_outlined), label: 'Home'), NavigationDestination(icon: Icon(Icons.receipt_long_outlined), label: 'Orders'), NavigationDestination(icon: Icon(Icons.shopping_cart_outlined), label: 'Cart'), NavigationDestination(icon: Icon(Icons.person_outline), label: 'Account')]),
      );

  Widget _action(String label, IconData icon) => Column(children: [CircleAvatar(backgroundColor: blue, child: Icon(icon, color: Colors.white)), const SizedBox(height: 5), Text(label, style: const TextStyle(fontSize: 11))]);

  Widget _product((String, String, String) product) => Card(
        margin: const EdgeInsets.only(bottom: 10),
        child: Padding(padding: const EdgeInsets.all(10), child: Row(children: [
          Image.asset('assets/images/tasty-mixture.png', width: 74, height: 74, fit: BoxFit.contain),
          const SizedBox(width: 10),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(product.$1, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)), const Text('(Shiv Special)'), Text('★ ${product.$3}  |  ${product.$2}', style: const TextStyle(color: Colors.orange))])),
          FilledButton(onPressed: () {}, style: FilledButton.styleFrom(backgroundColor: yellow, foregroundColor: navy), child: const Text('Add')),
        ])),
      );
}
