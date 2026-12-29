part of 'main.dart';

// Marketplace storefront. Guests can browse and fill the cart without an
// account; signing in is asked only when the order is placed.

const storeBlue = Color(0xFF1257D6);
const storeGreen = Color(0xFF14793C);
const storeCta = Color(0xFFD9480F);
const storeLine = Color(0xFFE1E6EE);
const storeInk = Color(0xFF17233C);
const storePage = Color(0xFFF1F3F6);

int paiseOf(dynamic value) => (num.tryParse('${value ?? 0}') ?? 0).round();

String rupees(dynamic paise) {
  final value = paiseOf(paise);
  return '₹${(value / 100).toStringAsFixed(value % 100 == 0 ? 0 : 2)}';
}

String productIdOf(Map product) => '${product['id'] ?? product['_id'] ?? ''}';

List<Map> enabledPacksOf(Map product) {
  final packs = product['packaging'];
  if (packs is! List) return <Map>[];
  final names = <String>{};
  return packs
      .whereType<Map>()
      .where((p) => p['enabled'] != false && names.add('${p['name']}'))
      .toList();
}

/// Price before discount, or 0 when there is no discount. Older products with
/// a single pack keep this price on the product itself.
int packMrpPaise(Map product, Map pack) {
  final price = paiseOf(pack['pricePaise']);
  final own = paiseOf(pack['mrpPaise']);
  final packs = product['packaging'];
  final single = packs is List && packs.length == 1;
  final mrp = own > 0 ? own : (single ? paiseOf(product['mrpPaise']) : 0);
  return mrp > price ? mrp : 0;
}

/// What the buyer pays for one pack. When one pack alone reaches the product
/// offer's minimum spend, the offer is already taken off, as at checkout.
({int price, int mrp, bool offer}) buyerPrice(Map product, Map pack) {
  final price = paiseOf(pack['pricePaise']);
  final mrp = packMrpPaise(product, pack);
  final deal = _deal(product);
  final off = paiseOf(deal?['offPaise']);
  if (deal == null || off <= 0 || off >= price || price < paiseOf(deal['minPaise'])) {
    return (price: price, mrp: mrp, offer: false);
  }
  return (price: price - off, mrp: math.max(mrp, price), offer: true);
}

String offerNote(Map product) {
  final deal = _deal(product);
  return deal == null
      ? ''
      : '${rupees(deal['offPaise'])} off on ${rupees(deal['minPaise'])}+';
}

int percentOff(int mrp, int price) =>
    mrp > price && mrp > 0 ? ((mrp - price) * 100) ~/ mrp : 0;

String? firstPhotoOf(Map product) {
  final many = product['imageUrls'];
  final urls = <String>[
    '${product['imageUrl'] ?? ''}',
    if (many is List) ...many.map((e) => '$e'),
  ].where((u) => u.startsWith('http')).toList();
  return urls.isEmpty ? null : urls.first;
}

class StoreSnapshot {
  const StoreSnapshot(this.products, this.categories);
  final List<Map<String, dynamic>> products;
  final List<Map<String, dynamic>> categories;
}

class StoreCatalogue {
  static final ValueNotifier<StoreSnapshot?> data = ValueNotifier(null);
  static int _generation = 0;

  /// Call when the account changes, so one account never sees the products or
  /// rates of another.
  static void clear() {
    _generation++;
    data.value = null;
  }

  static Future<void> load({bool retailer = false}) async {
    final generation = ++_generation;
    final results = await Future.wait<List<Map<String, dynamic>>>([
      Api.token == null ? Api.publicProducts() : Api.allProducts(),
      Api.categories(audience: retailer ? 'retailer' : 'customer')
          .catchError((Object _) => <Map<String, dynamic>>[]),
    ]);
    if (generation != _generation) return;
    data.value = StoreSnapshot(results[0], results[1]);
    final removed = CartStore.sync(results[0]);
    if (removed > 0) {
      appScaffoldMessengerKey.currentState?.showSnackBar(SnackBar(
          content: Text(
              '$removed cart item${removed == 1 ? '' : 's'} not available for this account and removed.')));
    }
  }
}

void addPackToCart(Map product, Map pack) {
  final id = productIdOf(product);
  if (id.isEmpty) return;
  CartStore.add(CartLine(
      deal: _deal(product),
      productId: id,
      name: '${product['name'] ?? 'Namkeen'}',
      packaging: '${pack['name']}',
      piecesPerPack: int.tryParse('${pack['units']}') ?? 1,
      quantity: 1,
      unitPricePaise: paiseOf(pack['pricePaise']),
      mrpPaise: packMrpPaise(product, pack),
      imageUrl: firstPhotoOf(product) ?? ''));
}

class PriceLine extends StatelessWidget {
  const PriceLine(this.price, this.mrp, {super.key, this.size = 17});
  final int price, mrp;
  final double size;
  @override
  Widget build(BuildContext context) {
    final off = percentOff(mrp, price);
    return FittedBox(
      fit: BoxFit.scaleDown,
      alignment: Alignment.centerLeft,
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Text(rupees(price),
            style: TextStyle(
                fontSize: size, fontWeight: FontWeight.w800, color: storeInk)),
        if (mrp > price) ...[
          const SizedBox(width: 6),
          Text(rupees(mrp),
              style: TextStyle(
                  fontSize: size * .78,
                  color: Colors.black54,
                  decoration: TextDecoration.lineThrough)),
        ],
        if (off > 0) ...[
          const SizedBox(width: 6),
          Text('$off% off',
              style: TextStyle(
                  fontSize: size * .78,
                  fontWeight: FontWeight.w800,
                  color: storeGreen)),
        ],
      ]),
    );
  }
}

/// "Add to cart" that turns into − 1 + once the pack is in the cart.
class CartAction extends StatelessWidget {
  const CartAction({super.key, required this.product, required this.pack});
  final Map product;
  final Map? pack;
  @override
  Widget build(BuildContext context) {
    final selected = pack;
    if (product['inStock'] == false || selected == null) {
      return const SizedBox(
          height: 40,
          width: double.infinity,
          child: OutlinedButton(onPressed: null, child: Text('Out of stock')));
    }
    return ValueListenableBuilder<List<CartLine>>(
      valueListenable: CartStore.lines,
      builder: (context, lines, _) {
        final index = lines.indexWhere((line) =>
            line.productId == productIdOf(product) &&
            line.packaging == '${selected['name']}');
        if (index < 0) {
          return SizedBox(
            height: 40,
            width: double.infinity,
            child: OutlinedButton(
              style: OutlinedButton.styleFrom(
                  foregroundColor: storeBlue,
                  padding: EdgeInsets.zero,
                  side: const BorderSide(color: storeBlue, width: 1.4),
                  shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(8))),
              onPressed: () => addPackToCart(product, selected),
              child: const Text('Add to cart',
                  style: TextStyle(fontWeight: FontWeight.w800)),
            ),
          );
        }
        return QuantityStepper(
          quantity: lines[index].quantity,
          onChanged: (value) => CartStore.setQuantity(index, value),
        );
      },
    );
  }
}

class QuantityStepper extends StatelessWidget {
  const QuantityStepper(
      {super.key, required this.quantity, required this.onChanged});
  final int quantity;
  final ValueChanged<int> onChanged;
  @override
  Widget build(BuildContext context) => Material(
        color: storeBlue,
        borderRadius: BorderRadius.circular(8),
        clipBehavior: Clip.antiAlias,
        child: SizedBox(
          height: 40,
          child: Row(children: [
            _button(Icons.remove, 'Remove one', () => onChanged(quantity - 1)),
            Expanded(
                child: Text('$quantity',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                        color: Colors.white, fontWeight: FontWeight.w800))),
            _button(Icons.add, 'Add one more', () => onChanged(quantity + 1)),
          ]),
        ),
      );

  Widget _button(IconData icon, String label, VoidCallback onTap) => InkWell(
        onTap: onTap,
        child: SizedBox(
            width: 40,
            height: 40,
            child: Icon(icon, color: Colors.white, size: 19, semanticLabel: label)),
      );
}

double _tileHeight(BuildContext context) =>
    146 + 68 + 88 * _textScale(context);

double _textScale(BuildContext context) =>
    math.max(1, MediaQuery.textScalerOf(context).scale(1)).toDouble();

class ProductTile extends StatefulWidget {
  const ProductTile({super.key, required this.product, this.onOrderCompleted});
  final Map<String, dynamic> product;
  final VoidCallback? onOrderCompleted;
  @override
  State<ProductTile> createState() => _ProductTileState();
}

class _ProductTileState extends State<ProductTile> {
  String? packName;

  @override
  Widget build(BuildContext context) {
    final p = widget.product;
    final packs = enabledPacksOf(p);
    Map? pack;
    for (final item in packs) {
      if ('${item['name']}' == packName) pack = item;
    }
    pack ??= packs.isEmpty ? null : packs.first;
    final cost = pack == null ? null : buyerPrice(p, pack);
    final price = cost?.price ?? 0;
    final mrp = cost?.mrp ?? 0;
    final off = mrp > price ? mrp - price : 0;
    // An offer that needs a bigger order is worth more than the description.
    final note = offerNote(p);
    final pendingOffer = note.isNotEmpty && cost?.offer != true;
    final about = '${p['description'] ?? ''}'.trim();
    final line = pendingOffer
        ? note
        : about.isEmpty
            ? '${p['category'] ?? ''}'
            : about.replaceAll(RegExp(r'\s+'), ' ');
    final sold = p['inStock'] == false || pack == null;
    final photo = firstPhotoOf(p);
    void open() => Navigator.of(context).push<void>(MaterialPageRoute(
        builder: (_) => ProductDetailPage(
            product: p,
            initialPack: '${pack?['name'] ?? ''}',
            onOrderCompleted: widget.onOrderCompleted)));
    return Material(
      color: Colors.white,
      clipBehavior: Clip.antiAlias,
      shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(8),
          side: const BorderSide(color: storeLine)),
      child: InkWell(
        onTap: open,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SizedBox(
            height: 146,
            width: double.infinity,
            child: Stack(fit: StackFit.expand, children: [
              ColoredBox(
                color: const Color(0xFFF8F9FB),
                child: Opacity(
                  opacity: sold ? .45 : 1,
                  child: photo == null
                      ? const Icon(Icons.fastfood_outlined,
                          size: 40, color: Colors.black26)
                      : Image.network(photo,
                          fit: BoxFit.contain,
                          errorBuilder: (_, __, ___) => const Icon(
                              Icons.fastfood_outlined,
                              size: 40,
                              color: Colors.black26)),
                ),
              ),
              if (off > 0)
                Positioned(
                  left: 7,
                  top: 7,
                  child: Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                    decoration: BoxDecoration(
                        color: storeGreen,
                        borderRadius: BorderRadius.circular(5)),
                    child: Text('${rupees(off)} off',
                        style: const TextStyle(
                            color: Colors.white,
                            fontSize: 12,
                            fontWeight: FontWeight.w800)),
                  ),
                ),
            ]),
          ),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(9, 8, 9, 9),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Every row takes one line, so all cards are the same size.
                  // The full description is on the product page.
                  Text('${p['name'] ?? 'Product'}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                          fontSize: 14,
                          height: 1.25,
                          fontWeight: FontWeight.w600,
                          color: storeInk)),
                  const SizedBox(height: 2),
                  Text(line,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                          fontSize: 12.5,
                          height: 1.35,
                          fontWeight:
                              pendingOffer ? FontWeight.w600 : FontWeight.w400,
                          color: pendingOffer ? storeGreen : Colors.black54)),
                  SizedBox(
                    height: 30 * _textScale(context),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: packs.length > 1
                          ? DropdownButtonHideUnderline(
                              child: DropdownButton<String>(
                                isExpanded: true,
                                isDense: true,
                                value: '${pack?['name']}',
                                style: const TextStyle(
                                    fontSize: 13, color: storeInk),
                                items: [
                                  for (final item in packs)
                                    DropdownMenuItem(
                                        value: '${item['name']}',
                                        child: Text('${item['name']}',
                                            overflow: TextOverflow.ellipsis)),
                                ],
                                onChanged: (value) =>
                                    setState(() => packName = value),
                              ),
                            )
                          : Text('${pack?['name'] ?? ''}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  fontSize: 13, color: Colors.black54)),
                    ),
                  ),
                  if (pack != null) PriceLine(price, mrp),
                  const Spacer(),
                  CartAction(product: p, pack: pack),
                ],
              ),
            ),
          ),
        ]),
      ),
    );
  }
}

class CartIconButton extends StatelessWidget {
  const CartIconButton({super.key, this.onOrderCompleted});
  final VoidCallback? onOrderCompleted;
  @override
  Widget build(BuildContext context) => ValueListenableBuilder<List<CartLine>>(
        valueListenable: CartStore.lines,
        builder: (context, lines, _) => IconButton(
          tooltip: 'Open cart',
          onPressed: () => Navigator.of(context).push<void>(MaterialPageRoute(
              builder: (_) => CartPage(onOrderCompleted: onOrderCompleted))),
          icon: Badge(
            isLabelVisible: lines.isNotEmpty,
            backgroundColor: gold,
            textColor: storeInk,
            label: Text('${CartStore.count}'),
            child: const Icon(Icons.shopping_cart_outlined, color: Colors.white),
          ),
        ),
      );
}

/// Store home: search, categories, discounts and one shelf per category.
class StorefrontView extends StatefulWidget {
  const StorefrontView(
      {super.key,
      this.user,
      this.onNotifications,
      this.onLogin,
      this.onOrderCompleted});
  final Map<String, dynamic>? user;
  final VoidCallback? onNotifications, onLogin, onOrderCompleted;
  @override
  State<StorefrontView> createState() => _StorefrontViewState();
}

class _StorefrontViewState extends State<StorefrontView> {
  final searchController = TextEditingController();
  String category = '';
  String? error;
  bool loading = false;

  bool get retailer => widget.user?['role'] == 'retailer';

  @override
  void initState() {
    super.initState();
    unawaited(refresh());
  }

  @override
  void dispose() {
    searchController.dispose();
    super.dispose();
  }

  Future<void> refresh() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      await StoreCatalogue.load(retailer: retailer);
    } catch (_) {
      if (mounted) {
        setState(() => error =
            'Products could not load. Check your internet and try again.');
      }
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  void chooseCategory(String value) => setState(() {
        category = value;
        searchController.clear();
      });

  @override
  Widget build(BuildContext context) => ColoredBox(
        color: storePage,
        child: Column(children: [
          _header(),
          Expanded(
            child: ValueListenableBuilder<StoreSnapshot?>(
              valueListenable: StoreCatalogue.data,
              builder: (context, snapshot, _) {
                if (snapshot == null) {
                  return error == null || loading
                      ? const Center(child: CircularProgressIndicator())
                      : _state('Store could not open', error!,
                          onRetry: refresh);
                }
                return RefreshIndicator(
                    onRefresh: refresh, child: _content(snapshot));
              },
            ),
          ),
        ]),
      );

  Widget _header() => Container(
        color: storeBlue,
        child: SafeArea(
          bottom: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 8, 10),
            child: Column(children: [
              Row(children: [
                ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: Image.asset(
                      'assets/images/shiv-special-namkeen-appicon.webp',
                      width: 40,
                      height: 40,
                      fit: BoxFit.cover),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text('Shiv Special',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                color: Colors.white,
                                fontSize: 18,
                                fontWeight: FontWeight.w800)),
                        Text(
                            widget.user == null
                                ? 'Samastipur, Bihar'
                                : retailer
                                    ? 'Retailer rates'
                                    : 'Hello, ${widget.user?['name'] ?? ''}',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                                color: Color(0xFFDBE7FF), fontSize: 12)),
                      ]),
                ),
                if (widget.onLogin != null)
                  FilledButton(
                    style: FilledButton.styleFrom(
                        backgroundColor: Colors.white,
                        foregroundColor: storeBlue,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(8))),
                    onPressed: widget.onLogin,
                    child: const Text('Login'),
                  ),
                if (widget.onNotifications != null)
                  ValueListenableBuilder<int>(
                    valueListenable: unreadUpdates,
                    builder: (_, count, __) => IconButton(
                      tooltip: 'Notifications',
                      onPressed: widget.onNotifications,
                      icon: Badge(
                        isLabelVisible: count > 0,
                        label: Text(count > 99 ? '99+' : '$count'),
                        child: const Icon(Icons.notifications_none_rounded,
                            color: Colors.white),
                      ),
                    ),
                  ),
                CartIconButton(onOrderCompleted: widget.onOrderCompleted),
              ]),
              const SizedBox(height: 8),
              TextField(
                controller: searchController,
                textInputAction: TextInputAction.search,
                onChanged: (_) => setState(() => category = ''),
                decoration: InputDecoration(
                  isDense: true,
                  hintText: 'Search products',
                  prefixIcon: const Icon(Icons.search, color: storeBlue),
                  suffixIcon: searchController.text.isEmpty
                      ? null
                      : IconButton(
                          tooltip: 'Clear search',
                          onPressed: () => chooseCategory(''),
                          icon: const Icon(Icons.close)),
                  border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(8),
                      borderSide: BorderSide.none),
                ),
              ),
            ]),
          ),
        ),
      );

  Widget _content(StoreSnapshot snapshot) {
    final products = snapshot.products;
    final query = searchController.text.trim().toLowerCase();
    if (query.isNotEmpty || category.isNotEmpty) {
      final list = products
          .where((p) => query.isNotEmpty
              ? '${p['name']} ${p['category']} ${p['description']}'
                  .toLowerCase()
                  .contains(query)
              : _inCategory(p, category))
          .toList();
      return CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          if (query.isEmpty) SliverToBoxAdapter(child: _categoryStrip(snapshot)),
          SliverToBoxAdapter(
              child: _heading(query.isNotEmpty ? 'Search results' : category,
                  '${list.length} product${list.length == 1 ? '' : 's'}')),
          if (list.isEmpty)
            const SliverToBoxAdapter(
                child: Padding(
                    padding: EdgeInsets.all(28),
                    child: Text(
                        'No product matches this. Try another word or category.',
                        textAlign: TextAlign.center))),
          ProductGridSliver(
              products: list, onOrderCompleted: widget.onOrderCompleted),
        ],
      );
    }
    final offers = products
        .where((p) => p['inStock'] != false && _bestOff(p) > 0)
        .toList()
      ..sort((a, b) => _bestOff(b).compareTo(_bestOff(a)));
    final shown = <Map<String, dynamic>>{};
    final shelves = <Widget>[];
    for (final c in snapshot.categories) {
      final name = '${c['name'] ?? ''}'.trim();
      final group = products.where((p) => _inCategory(p, name)).toList();
      if (name.isEmpty || group.isEmpty) continue;
      shown.addAll(group);
      shelves.add(_shelf(name, group, onAll: () => chooseCategory(name)));
    }
    final rest = products.where((p) => !shown.contains(p)).toList();
    return CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SliverToBoxAdapter(child: _categoryStrip(snapshot)),
        SliverToBoxAdapter(child: _banner()),
        if (offers.isNotEmpty)
          SliverToBoxAdapter(
              child: _shelf('Best discounts', offers.take(12).toList())),
        SliverList(delegate: SliverChildListDelegate(shelves)),
        if (rest.isNotEmpty) ...[
          SliverToBoxAdapter(
              child: _heading(
                  shelves.isEmpty ? 'All products' : 'More products', '')),
          ProductGridSliver(
              products: rest, onOrderCompleted: widget.onOrderCompleted),
        ],
        if (products.isEmpty)
          const SliverToBoxAdapter(
              child: Padding(
                  padding: EdgeInsets.all(36),
                  child: Text(
                      'No products are available right now. Please check again soon.',
                      textAlign: TextAlign.center))),
        const SliverToBoxAdapter(child: SizedBox(height: 20)),
      ],
    );
  }

  static bool _inCategory(Map p, String name) =>
      '${p['category'] ?? ''}'.trim().toLowerCase() ==
      name.trim().toLowerCase();

  static int _bestOff(Map p) => enabledPacksOf(p).fold<int>(
      0,
      (best, pack) => math.max(
          best, percentOff(buyerPrice(p, pack).mrp, buyerPrice(p, pack).price)));

  Widget _heading(String title, String note) => Padding(
        padding: const EdgeInsets.fromLTRB(12, 14, 12, 8),
        child: Row(children: [
          Expanded(
              child: Text(title,
                  style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                      color: storeInk))),
          Text(note, style: const TextStyle(color: Colors.black54)),
        ]),
      );

  Widget _categoryStrip(StoreSnapshot snapshot) {
    final names = snapshot.categories
        .map((c) => '${c['name'] ?? ''}'.trim())
        .where((n) => n.isNotEmpty)
        .toList();
    Widget tile(String label, String value, String? photo) {
      final active = category.toLowerCase() == value.toLowerCase();
      return InkWell(
        onTap: () => chooseCategory(value),
        child: SizedBox(
          width: 80,
          child: Column(children: [
            Container(
              width: 58,
              height: 58,
              clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: const Color(0xFFEAF0FD),
                  border: Border.all(
                      width: 2, color: active ? storeBlue : Colors.transparent)),
              child: photo == null
                  ? Icon(
                      value.isEmpty
                          ? Icons.grid_view_rounded
                          : Icons.fastfood_outlined,
                      color: storeBlue)
                  : Image.network(photo,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => const Icon(
                          Icons.fastfood_outlined,
                          color: storeBlue)),
            ),
            const SizedBox(height: 5),
            Text(label,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: active ? storeBlue : storeInk)),
          ]),
        ),
      );
    }

    return Container(
      color: Colors.white,
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 6),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          tile('All', '', null),
          for (final name in names)
            tile(
                name,
                name,
                snapshot.products
                    .where((p) => _inCategory(p, name))
                    .map(firstPhotoOf)
                    .firstWhere((url) => url != null, orElse: () => null)),
        ]),
      ),
    );
  }

  Widget _banner() => Container(
        margin: const EdgeInsets.fromLTRB(8, 10, 8, 0),
        clipBehavior: Clip.antiAlias,
        constraints: const BoxConstraints(minHeight: 196),
        decoration: BoxDecoration(
            color: const Color(0xFFF1E7DA),
            borderRadius: BorderRadius.circular(12),
            image: const DecorationImage(
                image: AssetImage('assets/images/store-banner.webp'),
                fit: BoxFit.cover,
                alignment: Alignment.centerRight)),
        child: MediaQuery.withClampedTextScaling(
          maxScaleFactor: 1.2,
          child: const Padding(
            padding: EdgeInsets.fromLTRB(16, 18, 0, 18),
            child: FractionallySizedBox(
              alignment: Alignment.topLeft,
              widthFactor: .47,
              child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('Fresh namkeen and sweets',
                        style: TextStyle(
                            color: Color(0xFF0C2F78),
                            fontSize: 20,
                            height: 1.18,
                            fontWeight: FontWeight.w800)),
                    SizedBox(height: 6),
                    Text('Made in Samastipur',
                        style: TextStyle(
                            color: Color(0xFF4A3B2A),
                            fontWeight: FontWeight.w600)),
                  ]),
            ),
          ),
        ),
      );

  Widget _shelf(String title, List<Map<String, dynamic>> items,
          {VoidCallback? onAll}) =>
      Container(
        margin: const EdgeInsets.only(top: 10),
        color: Colors.white,
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 6, 6),
            child: Row(children: [
              Expanded(
                  child: Text(title,
                      style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                          color: storeInk))),
              if (onAll != null)
                TextButton(onPressed: onAll, child: const Text('View all'))
              else
                const SizedBox(height: 44),
            ]),
          ),
          SizedBox(
            height: _tileHeight(context),
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              itemCount: items.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (_, index) => SizedBox(
                width: 166,
                child: ProductTile(
                    key: ValueKey('$title-${productIdOf(items[index])}'),
                    product: items[index],
                    onOrderCompleted: widget.onOrderCompleted),
              ),
            ),
          ),
          const SizedBox(height: 12),
        ]),
      );
}

class ProductGridSliver extends StatelessWidget {
  const ProductGridSliver(
      {super.key, required this.products, this.onOrderCompleted});
  final List<Map<String, dynamic>> products;
  final VoidCallback? onOrderCompleted;
  @override
  Widget build(BuildContext context) => SliverPadding(
        padding: const EdgeInsets.fromLTRB(8, 0, 8, 12),
        sliver: SliverGrid(
          gridDelegate: SliverGridDelegateWithMaxCrossAxisExtent(
              maxCrossAxisExtent: 230,
              mainAxisExtent: _tileHeight(context),
              crossAxisSpacing: 8,
              mainAxisSpacing: 8),
          delegate: SliverChildBuilderDelegate(
              (_, index) => ProductTile(
                  key: ValueKey('grid-${productIdOf(products[index])}'),
                  product: products[index],
                  onOrderCompleted: onOrderCompleted),
              childCount: products.length),
        ),
      );
}

/// Every category with its products. Uses the catalogue loaded by the home.
class StoreCategoriesView extends StatefulWidget {
  const StoreCategoriesView({super.key, this.onOrderCompleted});
  final VoidCallback? onOrderCompleted;
  @override
  State<StoreCategoriesView> createState() => _StoreCategoriesViewState();
}

class _StoreCategoriesViewState extends State<StoreCategoriesView> {
  String category = '';
  @override
  Widget build(BuildContext context) => ColoredBox(
        color: storePage,
        child: ValueListenableBuilder<StoreSnapshot?>(
          valueListenable: StoreCatalogue.data,
          builder: (context, snapshot, _) {
            if (snapshot == null) {
              return const Center(
                  child: Text('Products open here after the store loads.'));
            }
            final list = snapshot.products
                .where((p) =>
                    category.isEmpty ||
                    '${p['category'] ?? ''}'.trim().toLowerCase() ==
                        category.toLowerCase())
                .toList();
            return Column(children: [
              Container(
                color: Colors.white,
                width: double.infinity,
                child: SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                  child: Row(children: [
                    for (final name in [
                      '',
                      ...snapshot.categories
                          .map((c) => '${c['name'] ?? ''}'.trim())
                          .where((n) => n.isNotEmpty)
                    ])
                      Padding(
                        padding: const EdgeInsets.only(right: 8),
                        child: ChoiceChip(
                          label: Text(name.isEmpty ? 'All' : name),
                          selected: category == name,
                          onSelected: (_) => setState(() => category = name),
                        ),
                      ),
                  ]),
                ),
              ),
              Expanded(
                child: list.isEmpty
                    ? const Center(child: Text('No products in this category.'))
                    : CustomScrollView(slivers: [
                        const SliverToBoxAdapter(child: SizedBox(height: 10)),
                        ProductGridSliver(
                            products: list,
                            onOrderCompleted: widget.onOrderCompleted),
                      ]),
              ),
            ]);
          },
        ),
      );
}

class ProductDetailPage extends StatefulWidget {
  const ProductDetailPage(
      {super.key,
      required this.product,
      this.initialPack = '',
      this.onOrderCompleted});
  final Map<String, dynamic> product;
  final String initialPack;
  final VoidCallback? onOrderCompleted;
  @override
  State<ProductDetailPage> createState() => _ProductDetailPageState();
}

class _ProductDetailPageState extends State<ProductDetailPage> {
  late String packName = widget.initialPack;

  @override
  Widget build(BuildContext context) {
    final p = widget.product;
    final packs = enabledPacksOf(p);
    Map? pack;
    for (final item in packs) {
      if ('${item['name']}' == packName) pack = item;
    }
    pack ??= packs.isEmpty ? null : packs.first;
    final selected = pack;
    final deal = _deal(p);
    final description = '${p['description'] ?? ''}'.trim();
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
          backgroundColor: storeBlue,
          foregroundColor: Colors.white,
          title: Text('${p['name'] ?? 'Product'}'),
          actions: [CartIconButton(onOrderCompleted: widget.onOrderCompleted)]),
      body: ListView(children: [
        Container(
            height: 310,
            color: const Color(0xFFF8F9FB),
            child: ProductPhoto(product: p, fit: BoxFit.contain)),
        Padding(
          padding: const EdgeInsets.all(16),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${p['category'] ?? ''}',
                style: const TextStyle(color: Colors.black54)),
            const SizedBox(height: 2),
            Text('${p['name'] ?? 'Product'}',
                style: const TextStyle(
                    fontSize: 21,
                    height: 1.25,
                    fontWeight: FontWeight.w800,
                    color: storeInk)),
            const SizedBox(height: 10),
            if (selected != null)
              PriceLine(buyerPrice(p, selected).price,
                  buyerPrice(p, selected).mrp,
                  size: 26),
            const SizedBox(height: 14),
            const Text('Choose pack',
                style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            Wrap(spacing: 8, runSpacing: 4, children: [
              for (final item in packs)
                ChoiceChip(
                  label: Text('${item['name']}  ${rupees(buyerPrice(p, item).price)}'),
                  selected: '${item['name']}' == '${selected?['name']}',
                  onSelected: (_) =>
                      setState(() => packName = '${item['name']}'),
                ),
            ]),
            if (deal != null)
              _note(
                  '${rupees(deal['offPaise'])} off when you spend ${rupees(deal['minPaise'])} or more on this product. Given once per order.',
                  const Color(0xFFEAF7EE),
                  storeGreen),
            if (p['nonRefundable'] == true)
              _note('No return or refund on this product.',
                  const Color(0xFFFDEEEE), const Color(0xFF8D1F29)),
            const SizedBox(height: 16),
            Text(
                description.isEmpty
                    ? 'Freshly prepared by Shiv Special, Samastipur.'
                    : description,
                style: const TextStyle(height: 1.45)),
          ]),
        ),
      ]),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
          child: Row(children: [
            Expanded(child: CartAction(product: p, pack: selected)),
            if (selected != null && p['inStock'] != false) ...[
              const SizedBox(width: 10),
              Expanded(
                child: SizedBox(
                  height: 40,
                  child: FilledButton(
                    style: FilledButton.styleFrom(
                        backgroundColor: storeCta,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(8))),
                    onPressed: () {
                      final inCart = CartStore.lines.value.any((line) =>
                          line.productId == productIdOf(p) &&
                          line.packaging == '${selected['name']}');
                      if (!inCart) addPackToCart(p, selected);
                      Navigator.of(context).push<void>(MaterialPageRoute(
                          builder: (_) => CartPage(
                              onOrderCompleted: widget.onOrderCompleted)));
                    },
                    child: const Text('Buy now',
                        style: TextStyle(fontWeight: FontWeight.w800)),
                  ),
                ),
              ),
            ],
          ]),
        ),
      ),
    );
  }

  Widget _note(String text, Color background, Color color) => Container(
        width: double.infinity,
        margin: const EdgeInsets.only(top: 12),
        padding: const EdgeInsets.all(11),
        decoration: BoxDecoration(
            color: background, borderRadius: BorderRadius.circular(8)),
        child: Text(text,
            style: TextStyle(color: color, fontWeight: FontWeight.w600)),
      );
}

/// First screen when nobody is signed in.
class GuestShell extends StatefulWidget {
  const GuestShell({super.key});
  @override
  State<GuestShell> createState() => _GuestShellState();
}

class _GuestShellState extends State<GuestShell> {
  int tab = 0;

  @override
  void initState() {
    super.initState();
    // First screen after install, so the permission is asked here.
    WidgetsBinding.instance.addPostFrameCallback(
        (_) => unawaited(AppPushNotifications.askPermission()));
  }

  void _open(Widget page) => Navigator.of(context)
      .push<void>(MaterialPageRoute(builder: (_) => page));

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: tab == 0
            ? null
            : AppBar(
                backgroundColor: storeBlue,
                foregroundColor: Colors.white,
                title: Text(tab == 1 ? 'Categories' : 'Account'),
                actions: const [CartIconButton()]),
        body: IndexedStack(index: tab, children: [
          StorefrontView(onLogin: () => _open(const LoginPage())),
          const StoreCategoriesView(),
          _account(),
        ]),
        bottomNavigationBar: ValueListenableBuilder<List<CartLine>>(
          valueListenable: CartStore.lines,
          builder: (context, lines, _) => NavigationBar(
            selectedIndex: tab == 2 ? 3 : tab,
            onDestinationSelected: (index) {
              if (index == 2) return _open(const CartPage());
              setState(() => tab = index == 3 ? 2 : index);
            },
            destinations: [
              const NavigationDestination(
                  icon: Icon(Icons.home_outlined),
                  selectedIcon: Icon(Icons.home),
                  label: 'Home'),
              const NavigationDestination(
                  icon: Icon(Icons.grid_view_outlined),
                  selectedIcon: Icon(Icons.grid_view_rounded),
                  label: 'Categories'),
              NavigationDestination(
                  icon: Badge(
                      isLabelVisible: lines.isNotEmpty,
                      label: Text('${CartStore.count}'),
                      child: const Icon(Icons.shopping_cart_outlined)),
                  label: 'Cart'),
              const NavigationDestination(
                  icon: Icon(Icons.person_outline), label: 'Account'),
            ],
          ),
        ),
      );

  Widget _account() => ListView(padding: const EdgeInsets.all(16), children: [
        const Text('Login to see your orders, coupons and profile',
            style: TextStyle(
                fontSize: 19, fontWeight: FontWeight.w800, color: storeInk)),
        const SizedBox(height: 16),
        FilledButton(
            style: FilledButton.styleFrom(
                backgroundColor: storeBlue,
                padding: const EdgeInsets.symmetric(vertical: 14)),
            onPressed: () => _open(const LoginPage()),
            child: const Text('Login')),
        const SizedBox(height: 10),
        OutlinedButton(
            style: OutlinedButton.styleFrom(
                padding: const EdgeInsets.symmetric(vertical: 14)),
            onPressed: () => _open(const RegistrationPage()),
            child: const Text('Create customer account')),
        const SizedBox(height: 22),
        Card(
          child: ListTile(
            leading: const Icon(Icons.storefront_outlined, color: storeBlue),
            title: const Text('Retailer? See retailer products and rates'),
            subtitle:
                const Text('Login with your phone number and password'),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => _open(const LoginPage()),
          ),
        ),
        Card(
          child: ListTile(
            leading: const Icon(Icons.call_outlined, color: storeBlue),
            title: const Text('Call customer support'),
            subtitle: const Text(defaultSupportPhone),
            onTap: () => _callPhone(context, defaultSupportPhone),
          ),
        ),
      ]);
}

/// Asks for an address and saves it to the profile. Returns false on cancel.
Future<bool> askDeliveryAddress(BuildContext context) async {
  final controller = TextEditingController();
  var saving = false;
  String? problem;
  final saved = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => StatefulBuilder(
      builder: (dialogContext, update) => AlertDialog(
        title: const Text('Delivery address'),
        content: TextField(
          controller: controller,
          maxLines: 3,
          autofocus: true,
          decoration: InputDecoration(
              hintText: 'House or shop, road, village or town, PIN code',
              errorText: problem),
        ),
        actions: [
          TextButton(
              onPressed:
                  saving ? null : () => Navigator.pop(dialogContext, false),
              child: const Text('Cancel')),
          FilledButton(
            onPressed: saving
                ? null
                : () async {
                    final value = controller.text.trim();
                    if (value.length < 5) {
                      update(() => problem = 'Enter the full address');
                      return;
                    }
                    update(() {
                      saving = true;
                      problem = null;
                    });
                    try {
                      await Api.updateMe({'address': value});
                      if (dialogContext.mounted) {
                        Navigator.pop(dialogContext, true);
                      }
                    } catch (e) {
                      if (dialogContext.mounted) {
                        update(() {
                          saving = false;
                          problem = '$e';
                        });
                      }
                    }
                  },
            child: const Text('Save and continue'),
          ),
        ],
      ),
    ),
  );
  return saved == true;
}

/* ---------- Supplier bill and admin profit ---------- */

String supplierAmountLabel(dynamic paise) =>
    paiseOf(paise) > 0 ? rupees(paise) : 'Rate pending';

/// Suppliers see only their own orders and amounts. Admin also sees the
/// selling value and profit; the server never sends those to a supplier.
class SupplierBillView extends StatefulWidget {
  const SupplierBillView({super.key, this.admin = false});
  final bool admin;
  @override
  State<SupplierBillView> createState() => _SupplierBillViewState();
}

class _SupplierBillViewState extends State<SupplierBillView> {
  static const periods = ['Today', 'This month', 'Last month', 'All time'];
  String period = 'This month';
  Map<String, dynamic>? report;
  String? error;
  bool filling = false;
  int _request = 0;

  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  Map<String, String> _range() {
    String day(DateTime d) => d.toIso8601String().substring(0, 10);
    final now = DateTime.now().toUtc().add(const Duration(hours: 5, minutes: 30));
    switch (period) {
      case 'Today':
        return {'from': day(now), 'to': day(now)};
      case 'This month':
        return {'from': day(DateTime.utc(now.year, now.month)), 'to': day(now)};
      case 'Last month':
        return {
          'from': day(DateTime.utc(now.year, now.month - 1)),
          'to': day(DateTime.utc(now.year, now.month, 0)),
        };
      default:
        return {};
    }
  }

  Future<void> load() async {
    final request = ++_request;
    try {
      final next = await Api.supplierReport(admin: widget.admin, range: _range());
      if (!mounted || request != _request) return;
      setState(() {
        report = next;
        error = null;
      });
    } catch (e) {
      if (mounted && request == _request) setState(() => error = '$e');
    }
  }

  Future<void> fillMissing() async {
    setState(() => filling = true);
    try {
      final filled = await Api.fillSupplierRates();
      if (mounted) {
        _snack(
            context,
            filled > 0
                ? '$filled item lines updated'
                : 'No matching rate found. Set the supplier rate in Products first.');
      }
      await load();
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => filling = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final current = report;
    final totals = current?['totals'] is Map ? current!['totals'] as Map : const {};
    final suppliers = current?['suppliers'] is List
        ? (current!['suppliers'] as List).whereType<Map>().toList()
        : <Map>[];
    final missing = paiseOf(totals['missingRateLines']);
    final profit = paiseOf(totals['profitPaise']);
    return RefreshIndicator(
      onRefresh: load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.all(14),
        children: [
          Wrap(spacing: 8, children: [
            for (final name in periods)
              ChoiceChip(
                label: Text(name),
                selected: period == name,
                onSelected: (_) {
                  setState(() {
                    period = name;
                    report = null;
                    error = null;
                  });
                  unawaited(load());
                },
              ),
          ]),
          const SizedBox(height: 10),
          if (error != null)
            _state('Bill could not load', error!, onRetry: load)
          else if (current == null)
            const Padding(
                padding: EdgeInsets.all(40),
                child: Center(child: CircularProgressIndicator()))
          else ...[
            Row(children: [
              _metric('Supplier total', rupees(totals['amountPaise']), storeInk),
              const SizedBox(width: 10),
              if (widget.admin)
                _metric(profit < 0 ? 'Gross loss' : 'Gross profit',
                    rupees(profit.abs()), profit < 0 ? Colors.red : storeGreen)
              else
                _metric('Orders', '${paiseOf(totals['orders'])}', storeInk),
            ]),
            const SizedBox(height: 10),
            Row(children: [
              if (widget.admin) ...[
                _metric('Orders', '${paiseOf(totals['orders'])}', storeInk),
                const SizedBox(width: 10),
              ],
              _metric('Packs', '${paiseOf(totals['packs'])}', storeInk),
            ]),
            if (missing > 0)
              Card(
                color: const Color(0xFFFFF6DB),
                margin: const EdgeInsets.only(top: 12),
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(widget.admin
                            ? '$missing item lines have no supplier rate. They are not in the total or profit. Set the rate in Products, then fill them here.'
                            : '$missing item lines are waiting for a rate from Admin and are not in this total.'),
                        if (widget.admin)
                          TextButton(
                              onPressed: filling ? null : fillMissing,
                              child: Text(filling
                                  ? 'Updating…'
                                  : 'Fill missing rates')),
                      ]),
                ),
              ),
            if (current['truncated'] == true)
              const Padding(
                  padding: EdgeInsets.only(top: 10),
                  child: Text(
                      'Only the latest 5,000 orders are included. Choose a shorter period.')),
            const SizedBox(height: 12),
            if (suppliers.isEmpty)
              const Padding(
                  padding: EdgeInsets.all(28),
                  child: Text('No supplier orders in this period.',
                      textAlign: TextAlign.center)),
            for (final supplier in suppliers) _supplier(supplier),
            Text(
                widget.admin
                    ? 'Gross profit = selling value after discounts and refunds − supplier amount. Delivery and other expenses are in Finance. Cancelled orders are not counted.'
                    : 'Cancelled orders are not counted.',
                style: const TextStyle(color: Colors.black54, fontSize: 12)),
          ],
        ],
      ),
    );
  }

  Widget _metric(String label, String value, Color color) => Expanded(
        child: Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
              color: Colors.white,
              border: Border.all(color: storeLine),
              borderRadius: BorderRadius.circular(10)),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: const TextStyle(color: Colors.black54)),
            const SizedBox(height: 4),
            FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(value,
                    style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                        color: color))),
          ]),
        ),
      );

  String _profit(Map row) {
    if (paiseOf(row['amountPaise']) == 0) return 'Rate not set';
    final value = paiseOf(row['profitPaise']);
    return '${value < 0 ? 'Loss' : 'Profit'} ${rupees(value.abs())}';
  }

  Widget _row(String title, String subtitle, Map row) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 7),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
              child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                Text(title,
                    style: const TextStyle(fontWeight: FontWeight.w700)),
                Text(subtitle,
                    style:
                        const TextStyle(color: Colors.black54, fontSize: 12)),
              ])),
          Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Text(supplierAmountLabel(row['amountPaise']),
                style: const TextStyle(fontWeight: FontWeight.w800)),
            if (widget.admin)
              Text(_profit(row),
                  style: TextStyle(
                      fontSize: 12,
                      color: paiseOf(row['profitPaise']) < 0
                          ? Colors.red
                          : storeGreen)),
          ]),
        ]),
      );

  Widget _supplier(Map supplier) {
    final items = (supplier['items'] as List? ?? const []).whereType<Map>();
    final orders =
        (supplier['orderRows'] as List? ?? const []).whereType<Map>().toList();
    final factory = '${supplier['factoryName'] ?? ''}'.trim();
    return Card(
      color: Colors.white,
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (widget.admin)
            Text(
                factory.isEmpty
                    ? '${supplier['name']}'
                    : '${supplier['name']} · $factory',
                style: const TextStyle(
                    fontSize: 17, fontWeight: FontWeight.w800, color: storeInk))
          else
            const Text('Item-wise total',
                style: TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w800,
                    color: storeInk)),
          if (widget.admin)
            _row('Total', '${supplier['orders']} orders · ${supplier['packs']} packs',
                supplier),
          const Divider(),
          for (final item in items)
            _row('${item['name']}',
                '${item['packaging']} · Qty ${item['packs']}', item),
          Theme(
            data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
            child: ExpansionTile(
              tilePadding: EdgeInsets.zero,
              title: Text('Orders (${orders.length})'),
              children: [
                for (final order in orders)
                  _row(
                      '${order['orderNo']}',
                      '${_orderDisplayStatus('${order['status']}')} · ${_dateTimeLabel(order['assignedAt'])}',
                      order),
              ],
            ),
          ),
        ]),
      ),
    );
  }
}

class SupplierBillPage extends StatelessWidget {
  const SupplierBillPage({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        backgroundColor: storePage,
        appBar: AppBar(
            backgroundColor: storeBlue,
            foregroundColor: Colors.white,
            title: const Text('Supplier bills & profit')),
        body: const SupplierBillView(admin: true),
      );
}

/// App logo without a frame, so no white edge shows on coloured screens.
class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, this.size = 112});
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(
            color: const Color(0xFF0B1F52),
            borderRadius: BorderRadius.circular(size * .24),
            boxShadow: const [
              BoxShadow(
                  color: Color(0x40000000), blurRadius: 20, offset: Offset(0, 8))
            ]),
        // The picture has its own rounded corners; zoom past them.
        child: Transform.scale(
            scale: 1.12,
            child: Image.asset(
                'assets/images/shiv-special-namkeen-appicon.webp',
                fit: BoxFit.cover)),
      );
}

/// What a test alert result means, in words the user can act on.
String testAlertMessage(Map result) {
  if (paiseOf(result['sent']) > 0) {
    return 'Test sent. It should appear on this phone in a few seconds.';
  }
  final codes = result['codes'] is List ? (result['codes'] as List).join(', ') : '';
  switch ('${result['reason']}') {
    case 'no-device-registered':
      return 'This phone is not registered yet. Check the internet, close and open the app, then try again.';
    case 'firebase-admin-credentials-not-configured':
      return 'The server has no working Firebase key (FIREBASE_SERVICE_ACCOUNT_JSON). Admin must add it.';
    default:
      return 'Firebase did not accept the message.${codes.isEmpty ? '' : ' ($codes)'}';
  }
}

/// Shows whether Android allows alerts, with a test and a way to turn them on.
class PhoneAlertsCard extends StatefulWidget {
  const PhoneAlertsCard({super.key});
  @override
  State<PhoneAlertsCard> createState() => _PhoneAlertsCardState();
}

class _PhoneAlertsCardState extends State<PhoneAlertsCard>
    with WidgetsBindingObserver {
  bool? enabled;
  bool busy = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(check());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(check());
  }

  Future<void> check() async {
    final value = await AppPushNotifications.phoneAlertsEnabled();
    if (mounted) setState(() => enabled = value);
  }

  Future<void> test() async {
    setState(() => busy = true);
    String message;
    try {
      await AppPushNotifications.initialize();
      message = testAlertMessage(await Api.testNotification());
    } catch (e) {
      message = '$e';
    }
    if (!mounted) return;
    setState(() => busy = false);
    await showDialog<void>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Test notification'),
        content: Text(message),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('OK')),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (enabled == null) return const SizedBox.shrink();
    final on = enabled == true;
    return Card(
      margin: const EdgeInsets.only(bottom: 14),
      child: ListTile(
        leading: Icon(
            on
                ? Icons.notifications_active_outlined
                : Icons.notifications_off_outlined,
            color: on ? storeGreen : Colors.red),
        title: Text(on
            ? 'Phone notifications are on'
            : 'Phone notifications are off'),
        trailing: TextButton(
          onPressed: busy
              ? null
              : on
                  ? test
                  : AppPushNotifications.openPhoneSettings,
          child: Text(busy ? 'Sending…' : on ? 'Send test' : 'Turn on'),
        ),
      ),
    );
  }
}
