part of 'main.dart';

Future<Map<String, dynamic>?> chooseSupplierForPacking(
  BuildContext context,
  List<Map<String, dynamic>> suppliers, {
  Set<String> orderCategories = const {},
}) async {
  final noteController = TextEditingController();
  final searchController = TextEditingController();
  String? selectedId;
  final normalizedCats =
      orderCategories.map((c) => c.trim().toLowerCase()).where((c) => c.isNotEmpty).toSet();

  bool matchesCategory(Map<String, dynamic> s) {
    if (normalizedCats.isEmpty) return false;
    final cats = (s['categories'] is List ? s['categories'] as List : const [])
        .map((c) => '$c'.trim().toLowerCase());
    return cats.any(normalizedCats.contains);
  }

  final sorted = [...suppliers]..sort((a, b) {
      final am = matchesCategory(a) ? 0 : 1;
      final bm = matchesCategory(b) ? 0 : 1;
      if (am != bm) return am - bm;
      final ap = int.tryParse('${a['pendingPacking'] ?? 0}') ?? 0;
      final bp = int.tryParse('${b['pendingPacking'] ?? 0}') ?? 0;
      return ap.compareTo(bp);
    });

  if (sorted.isNotEmpty) {
    selectedId = '${sorted.first['id'] ?? sorted.first['_id'] ?? ''}';
  }

  final result = await showModalBottomSheet<Map<String, dynamic>>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
    ),
    builder: (sheet) => StatefulBuilder(
      builder: (sheet, setSheet) {
        final q = searchController.text.trim().toLowerCase();
        final filtered = q.isEmpty
            ? sorted
            : sorted.where((s) {
                final hay = [
                  '${s['name'] ?? ''}',
                  '${s['factoryName'] ?? ''}',
                  '${s['phone'] ?? ''}',
                  '${s['address'] ?? ''}',
                  ...(s['categories'] is List ? (s['categories'] as List).map((e) => '$e') : const <String>[]),
                ].join(' ').toLowerCase();
                return hay.contains(q);
              }).toList();

        return Padding(
          padding: EdgeInsets.fromLTRB(
              18, 8, 18, MediaQuery.of(sheet).viewInsets.bottom + 18),
          child: ConstrainedBox(
            constraints: BoxConstraints(
                maxHeight: MediaQuery.of(sheet).size.height * 0.85),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Dispatch for Packing',
                            style: TextStyle(
                                color: navy,
                                fontSize: 20,
                                fontWeight: FontWeight.w900)),
                        SizedBox(height: 2),
                        Text('Select a supplier / farmhouse to pack this order',
                            style: TextStyle(color: Colors.black54, fontSize: 12)),
                      ],
                    ),
                  ),
                  IconButton(
                      onPressed: () => Navigator.pop(sheet),
                      icon: const Icon(Icons.close)),
                ]),
                const SizedBox(height: 10),
                TextField(
                  controller: searchController,
                  onChanged: (_) => setSheet(() {}),
                  decoration: const InputDecoration(
                    labelText: 'Search supplier, farmhouse, category',
                    prefixIcon: Icon(Icons.search),
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 10),
                Flexible(
                  child: filtered.isEmpty
                      ? const Padding(
                          padding: EdgeInsets.symmetric(vertical: 28),
                          child: Center(
                              child: Text('No matching suppliers found.',
                                  style: TextStyle(color: Colors.black54))),
                        )
                      : ListView.separated(
                          shrinkWrap: true,
                          itemCount: filtered.length,
                          separatorBuilder: (_, __) => const SizedBox(height: 8),
                          itemBuilder: (_, index) {
                            final s = filtered[index];
                            final id = '${s['id'] ?? s['_id'] ?? ''}';
                            final isSelected = id == selectedId;
                            final isMatch = matchesCategory(s);
                            final factory = '${s['factoryName'] ?? ''}'.trim();
                            final cats = (s['categories'] is List
                                    ? s['categories'] as List
                                    : const [])
                                .map((c) => '$c')
                                .where((c) => c.trim().isNotEmpty)
                                .toList();
                            final pending =
                                int.tryParse('${s['pendingPacking'] ?? 0}') ?? 0;

                            return InkWell(
                              borderRadius: BorderRadius.circular(16),
                              onTap: () => setSheet(() => selectedId = id),
                              child: Container(
                                padding: const EdgeInsets.all(12),
                                decoration: BoxDecoration(
                                  color: isSelected
                                      ? const Color(0xFFEAF2FF)
                                      : Colors.white,
                                  borderRadius: BorderRadius.circular(16),
                                  border: Border.all(
                                    color: isSelected
                                        ? blue
                                        : const Color(0xFFD6E3F5),
                                    width: isSelected ? 2 : 1,
                                  ),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(children: [
                                      Icon(
                                        isSelected
                                            ? Icons.radio_button_checked
                                            : Icons.radio_button_off,
                                        color: isSelected ? blue : Colors.black38,
                                        size: 20,
                                      ),
                                      const SizedBox(width: 8),
                                      Expanded(
                                        child: Text(
                                          factory.isNotEmpty
                                              ? '$factory • ${s['name'] ?? 'Supplier'}'
                                              : '${s['name'] ?? 'Supplier'}',
                                          style: const TextStyle(
                                              color: navy,
                                              fontWeight: FontWeight.w800,
                                              fontSize: 15),
                                        ),
                                      ),
                                      if (isMatch)
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                              horizontal: 8, vertical: 3),
                                          decoration: BoxDecoration(
                                            color: const Color(0xFFDFF8E9),
                                            borderRadius:
                                                BorderRadius.circular(20),
                                          ),
                                          child: Text('Category match',
                                              style: TextStyle(
                                                  color: Colors.green.shade800,
                                                  fontSize: 10,
                                                  fontWeight: FontWeight.w800)),
                                        ),
                                    ]),
                                    const SizedBox(height: 5),
                                    Text(
                                        '${s['phone'] ?? ''}  •  Pending queue: $pending',
                                        style: const TextStyle(
                                            fontSize: 12,
                                            color: Colors.black54,
                                            fontWeight: FontWeight.w600)),
                                    if ('${s['address'] ?? ''}'.trim().isNotEmpty)
                                      Padding(
                                        padding: const EdgeInsets.only(top: 3),
                                        child: Text('${s['address']}',
                                            maxLines: 2,
                                            overflow: TextOverflow.ellipsis,
                                            style: const TextStyle(
                                                fontSize: 12,
                                                color: Colors.black54)),
                                      ),
                                    if (cats.isNotEmpty)
                                      Padding(
                                        padding: const EdgeInsets.only(top: 6),
                                        child: Wrap(
                                          spacing: 6,
                                          runSpacing: 4,
                                          children: [
                                            for (final c in cats)
                                              Container(
                                                padding:
                                                    const EdgeInsets.symmetric(
                                                        horizontal: 8,
                                                        vertical: 3),
                                                decoration: BoxDecoration(
                                                  color: normalizedCats.contains(
                                                          c.toLowerCase())
                                                      ? const Color(0xFFDCEEFF)
                                                      : const Color(0xFFF2F5FA),
                                                  borderRadius:
                                                      BorderRadius.circular(12),
                                                ),
                                                child: Text(c,
                                                    style: TextStyle(
                                                        fontSize: 11,
                                                        fontWeight:
                                                            FontWeight.w700,
                                                        color: normalizedCats
                                                                .contains(c
                                                                    .toLowerCase())
                                                            ? navy
                                                            : Colors.black87)),
                                              )
                                          ],
                                        ),
                                      ),
                                  ],
                                ),
                              ),
                            );
                          },
                        ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: noteController,
                  maxLines: 2,
                  decoration: const InputDecoration(
                    labelText: 'Packing instructions for supplier (optional)',
                    hintText: 'e.g. Fresh sweet box pack, seal tightly',
                    isDense: true,
                  ),
                ),
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: navy,
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    onPressed: selectedId == null || selectedId!.isEmpty
                        ? null
                        : () {
                            final chosen = sorted.firstWhere(
                              (s) =>
                                  '${s['id'] ?? s['_id'] ?? ''}' == selectedId,
                              orElse: () => sorted.first,
                            );
                            Navigator.pop(sheet, {
                              'supplier': chosen,
                              'note': noteController.text.trim(),
                            });
                          },
                    icon: const Icon(Icons.inventory_2_outlined),
                    label: const Text('Assign for Packing'),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    ),
  );
  noteController.dispose();
  searchController.dispose();
  return result;
}

class SupplierHomeView extends StatefulWidget {
  const SupplierHomeView({
    super.key,
    required this.user,
    required this.onOpenQueue,
    required this.onNotifications,
    required this.onBill,
    required this.onAccount,
    required this.onLogout,
  });
  final Map<String, dynamic> user;
  final void Function(String stage) onOpenQueue;
  final VoidCallback onNotifications, onBill, onAccount, onLogout;

  @override
  State<SupplierHomeView> createState() => _SupplierHomeViewState();
}

class _SupplierHomeViewState extends State<SupplierHomeView> {
  Map<String, dynamic> summary = const {};
  List<dynamic> pendingOrders = const [];
  bool loading = true;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    unawaited(refresh());
    _timer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (mounted) unawaited(refresh());
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  Future<void> refresh() async {
    try {
      final results = await Future.wait<dynamic>([
        Api.ordersSummary(),
        Api.ordersPage(null, filters: const {'stage': 'packing_assigned'}),
      ]);
      if (!mounted) return;
      setState(() {
        summary = results[0] as Map<String, dynamic>;
        pendingOrders = (results[1] as PagedResponse).items;
        loading = false;
      });
    } catch (_) {
      if (mounted) setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = '${widget.user['name'] ?? 'Supplier'}';
    final factory = '${widget.user['factoryName'] ?? ''}'.trim();
    final address = '${widget.user['address'] ?? ''}'.trim();
    final cats = (widget.user['categories'] is List
            ? widget.user['categories'] as List
            : const [])
        .map((c) => '$c')
        .where((c) => c.trim().isNotEmpty)
        .toList();

    return RefreshIndicator(
      color: blue,
      onRefresh: refresh,
      child: ListView(
        padding: EdgeInsets.zero,
        children: [
          Container(
            padding: const EdgeInsets.fromLTRB(18, 12, 18, 22),
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                colors: [Color(0xFF0A3DA8), Color(0xFF175BE0)],
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
              ),
              borderRadius: BorderRadius.vertical(bottom: Radius.circular(30)),
            ),
            child: SafeArea(
              bottom: false,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(children: [
                    Container(
                      width: 46,
                      height: 46,
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(14),
                      ),
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(14),
                        child: Image.asset(
                          'assets/images/shiv-special-namkeen-appicon.webp',
                          fit: BoxFit.cover,
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('Farmhouse / Supplier',
                              style: TextStyle(
                                  color: Colors.white,
                                  fontSize: 19,
                                  fontWeight: FontWeight.w900)),
                          Text('Packing & Dispatch Portal',
                              style: TextStyle(
                                  color: Color(0xCCFFFFFF), fontSize: 12)),
                        ],
                      ),
                    ),
                    ValueListenableBuilder<int>(
                      valueListenable: unreadUpdates,
                      builder: (_, count, __) => Stack(
                        clipBehavior: Clip.none,
                        children: [
                          IconButton(
                            onPressed: widget.onNotifications,
                            icon: const Icon(Icons.notifications_none_rounded,
                                color: Colors.white, size: 27),
                          ),
                          if (count > 0)
                            Positioned(
                              right: 4,
                              top: 4,
                              child: Container(
                                padding: const EdgeInsets.symmetric(
                                    horizontal: 5, vertical: 2),
                                decoration: const BoxDecoration(
                                    color: Color(0xFFE83D45),
                                    shape: BoxShape.circle),
                                child: Text(count > 99 ? '99+' : '$count',
                                    style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 10,
                                        fontWeight: FontWeight.bold)),
                              ),
                            ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: widget.onLogout,
                      icon: const Icon(Icons.logout_rounded,
                          color: Colors.white, size: 25),
                    ),
                  ]),
                  const SizedBox(height: 16),
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(16),
                    decoration: BoxDecoration(
                      color: Colors.white.withOpacity(0.14),
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(color: Colors.white.withOpacity(0.25)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          factory.isNotEmpty ? factory : 'Namaste, $name',
                          style: const TextStyle(
                              color: Colors.white,
                              fontSize: 21,
                              fontWeight: FontWeight.w900),
                        ),
                        if (factory.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(top: 3),
                            child: Text('Manager: $name',
                                style: const TextStyle(
                                    color: Color(0xE6FFFFFF),
                                    fontWeight: FontWeight.w600)),
                          ),
                        if (address.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(top: 4),
                            child: Text(address,
                                style: const TextStyle(
                                    color: Color(0xCCFFFFFF), fontSize: 12)),
                          ),
                        if (cats.isNotEmpty) ...[
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: [
                              for (final c in cats)
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 10, vertical: 4),
                                  decoration: BoxDecoration(
                                    color: gold,
                                    borderRadius: BorderRadius.circular(20),
                                  ),
                                  child: Text(c,
                                      style: const TextStyle(
                                          color: navy,
                                          fontSize: 11,
                                          fontWeight: FontWeight.w800)),
                                )
                            ],
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 18, 16, 26),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(children: [
                  Expanded(
                    child: _SupplierMetricCard(
                      title: 'To Pack',
                      value: '${summary['pendingPackingCount'] ?? 0}',
                      icon: Icons.inventory_2_rounded,
                      bg: const Color(0xFFFFEFE0),
                      accent: Colors.deepOrange.shade700,
                      onTap: () => widget.onOpenQueue('packing_assigned'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: _SupplierMetricCard(
                      title: 'Packed Ready',
                      value: '${summary['packedCount'] ?? 0}',
                      icon: Icons.check_circle_rounded,
                      bg: const Color(0xFFDFF8E9),
                      accent: Colors.green.shade700,
                      onTap: () => widget.onOpenQueue('packed'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: _SupplierMetricCard(
                      title: 'All Assigned',
                      value: '${summary['totalCount'] ?? 0}',
                      icon: Icons.receipt_long_rounded,
                      bg: const Color(0xFFE7F0FF),
                      accent: blue,
                      onTap: () => widget.onOpenQueue('all'),
                    ),
                  ),
                ]),
                const SizedBox(height: 12),
                Card(
                  color: Colors.white,
                  child: ListTile(
                    onTap: widget.onBill,
                    leading: const Icon(Icons.currency_rupee_rounded,
                        color: storeGreen),
                    title: const Text('My bill',
                        style: TextStyle(fontWeight: FontWeight.w800)),
                    subtitle: const Text('Total amount, item-wise and order-wise'),
                    trailing: const Icon(Icons.chevron_right),
                  ),
                ),
                const SizedBox(height: 14),
                Row(children: [
                  Container(
                    width: 6,
                    height: 26,
                    decoration: BoxDecoration(
                        color: blue, borderRadius: BorderRadius.circular(6)),
                  ),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text('Pending Packing Orders',
                        style: TextStyle(
                            color: navy,
                            fontSize: 19,
                            fontWeight: FontWeight.w900)),
                  ),
                  TextButton(
                    onPressed: () => widget.onOpenQueue('packing_assigned'),
                    child: const Text('View all'),
                  ),
                ]),
                const SizedBox(height: 8),
                if (loading)
                  const Padding(
                    padding: EdgeInsets.all(24),
                    child: Center(child: CircularProgressIndicator()),
                  )
                else if (pendingOrders.isEmpty)
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(22),
                      child: Column(children: const [
                        Icon(Icons.done_all_rounded,
                            size: 42, color: Colors.green),
                        SizedBox(height: 8),
                        Text('All caught up!',
                            style: TextStyle(
                                color: navy,
                                fontWeight: FontWeight.w900,
                                fontSize: 16)),
                        SizedBox(height: 4),
                        Text(
                          'Jab Admin naya order packing ke liye assign karega, woh yahan turant dikhega.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: Colors.black54, fontSize: 13),
                        ),
                      ]),
                    ),
                  )
                else
                  for (final raw in pendingOrders.take(5).whereType<Map>())
                    _SupplierOrderTile(
                      order: Map<String, dynamic>.from(raw),
                      onChanged: refresh,
                    ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _SupplierMetricCard extends StatelessWidget {
  const _SupplierMetricCard({
    required this.title,
    required this.value,
    required this.icon,
    required this.bg,
    required this.accent,
    required this.onTap,
  });
  final String title, value;
  final IconData icon;
  final Color bg, accent;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(18),
        child: Container(
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(
            color: bg,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: Colors.white, width: 1.2),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(icon, color: accent, size: 25),
              const SizedBox(height: 8),
              Text(value,
                  style: const TextStyle(
                      color: navy, fontSize: 24, fontWeight: FontWeight.w900)),
              Text(title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      color: navy, fontSize: 11, fontWeight: FontWeight.w700)),
            ],
          ),
        ),
      );
}

class SupplierPackingQueuePage extends StatefulWidget {
  const SupplierPackingQueuePage({
    super.key,
    this.initialStage = 'packing_assigned',
  });
  final String initialStage;

  @override
  State<SupplierPackingQueuePage> createState() =>
      _SupplierPackingQueuePageState();
}

class _SupplierPackingQueuePageState extends State<SupplierPackingQueuePage> {
  late String stage = widget.initialStage;
  String search = '';
  final TextEditingController _searchController = TextEditingController();
  Timer? _searchTimer;
  Timer? _autoTimer;
  late PagedFeed _feed = PagedFeed(_loadPage);

  @override
  void initState() {
    super.initState();
    unawaited(_feed.refresh());
    _autoTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      if (mounted) unawaited(_feed.refresh());
    });
  }

  @override
  void dispose() {
    _searchTimer?.cancel();
    _autoTimer?.cancel();
    _searchController.dispose();
    _feed.dispose();
    super.dispose();
  }

  Future<PagedResponse> _loadPage(String? cursor) => Api.ordersPage(
        cursor,
        search: search,
        filters: stage == 'all' ? const {} : {'stage': stage},
      );

  void _changeStage(String next) {
    if (stage == next) return;
    _feed.dispose();
    stage = next;
    _feed = PagedFeed(_loadPage);
    setState(() {});
    unawaited(_feed.refresh());
  }

  void _onSearch(String value) {
    _searchTimer?.cancel();
    _searchTimer = Timer(const Duration(milliseconds: 350), () {
      if (!mounted) return;
      search = value.trim();
      unawaited(_feed.refresh());
    });
  }

  @override
  Widget build(BuildContext context) => Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 16, 6),
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [
                ChoiceChip(
                  label: const Text('Pending Packing'),
                  selected: stage == 'packing_assigned',
                  onSelected: (_) => _changeStage('packing_assigned'),
                ),
                const SizedBox(width: 8),
                ChoiceChip(
                  label: const Text('Packed'),
                  selected: stage == 'packed',
                  onSelected: (_) => _changeStage('packed'),
                ),
                const SizedBox(width: 8),
                ChoiceChip(
                  label: const Text('All Assigned'),
                  selected: stage == 'all',
                  onSelected: (_) => _changeStage('all'),
                ),
              ]),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 6),
            child: TextField(
              controller: _searchController,
              onChanged: _onSearch,
              decoration: InputDecoration(
                labelText: 'Search packing orders',
                hintText: 'Order number or item',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: search.isEmpty
                    ? null
                    : IconButton(
                        onPressed: () {
                          _searchController.clear();
                          _onSearch('');
                        },
                        icon: const Icon(Icons.clear),
                      ),
              ),
            ),
          ),
          Expanded(
            child: PagedListView(
              feed: _feed,
              padding: const EdgeInsets.fromLTRB(16, 6, 16, 24),
              emptyMessage: stage == 'packing_assigned'
                  ? 'No orders waiting for packing right now.'
                  : 'No assigned packing orders found.',
              itemBuilder: (_, index) {
                final raw = _feed.items[index];
                final order = raw is Map
                    ? Map<String, dynamic>.from(raw)
                    : <String, dynamic>{};
                return _SupplierOrderTile(
                  order: order,
                  onChanged: () => unawaited(_feed.refresh()),
                );
              },
            ),
          ),
        ],
      );
}

class _SupplierOrderTile extends StatefulWidget {
  const _SupplierOrderTile({required this.order, required this.onChanged});
  final Map<String, dynamic> order;
  final VoidCallback onChanged;

  @override
  State<_SupplierOrderTile> createState() => _SupplierOrderTileState();
}

class _SupplierOrderTileState extends State<_SupplierOrderTile> {
  bool busy = false;

  Future<void> _markPacked() async {
    final id = '${widget.order['id'] ?? widget.order['_id'] ?? ''}';
    if (id.isEmpty) return;
    final noteCtrl = TextEditingController();
    final note = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Mark Order Packed?'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Order ${widget.order['orderNo'] ?? id} packed mark karne par Admin ko instant notification jayega.',
              style: const TextStyle(fontSize: 13, color: Colors.black54),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: noteCtrl,
              maxLines: 2,
              decoration: const InputDecoration(
                labelText: 'Packing note for Admin (optional)',
                hintText: 'e.g. Packed in 2 sealed boxes, ready for pickup',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(c), child: const Text('Cancel')),
          FilledButton.icon(
            style: FilledButton.styleFrom(backgroundColor: Colors.green.shade700),
            onPressed: () => Navigator.pop(c, noteCtrl.text.trim()),
            icon: const Icon(Icons.check_circle_outline),
            label: const Text('Mark Packed'),
          ),
        ],
      ),
    );
    noteCtrl.dispose();
    if (note == null || !mounted) return;
    setState(() => busy = true);
    try {
      await Api.markOrderSupplierPacked(id, note: note);
      if (mounted) {
        _snack(context, 'Order marked packed! Admin has been notified.');
        widget.onChanged();
      }
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final o = widget.order;
    final status = '${o['status'] ?? 'packing_assigned'}';
    final orderNo = '${o['orderNo'] ?? o['orderNumber'] ?? o['id'] ?? ''}';
    final items = o['items'] is List ? (o['items'] as List).whereType<Map>().toList() : <Map>[];
    final packingNote = '${o['packingNote'] ?? ''}'.trim();
    final canPack = status == 'packing_assigned' || status == 'confirmed';

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () async {
          final changed = await Navigator.push<bool>(
            context,
            MaterialPageRoute(
              builder: (_) => OrderDetailPage(order: o, supplierMode: true),
            ),
          );
          if (changed == true) widget.onChanged();
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(children: [
                Expanded(
                  child: Text(orderNo,
                      style: const TextStyle(
                          color: navy,
                          fontSize: 16,
                          fontWeight: FontWeight.w900)),
                ),
                CurrentOrderBadge(status, const {}),
              ]),
              const SizedBox(height: 6),
              Text(_dateTimeLabel(o['supplierAssignedAt'] ?? o['createdAt']),
                  style: const TextStyle(color: Colors.black54, fontSize: 11)),
              if (packingNote.isNotEmpty) ...[
                const SizedBox(height: 8),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFF6DB),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: const Color(0xFFF3D27A)),
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(Icons.assignment_outlined,
                          size: 18, color: Color(0xFF8A5A00)),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Admin instruction: $packingNote',
                          style: const TextStyle(
                              color: Color(0xFF6B4400),
                              fontSize: 12,
                              fontWeight: FontWeight.w700),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 10),
              for (final item in items.take(4))
                Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Row(children: [
                    const Icon(Icons.circle, size: 6, color: blue),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        '${item['name'] ?? 'Item'} (${item['packaging'] ?? ''})',
                        style: const TextStyle(fontWeight: FontWeight.w700),
                      ),
                    ),
                    Text(
                        'Qty ${item['quantity'] ?? 1} · ${supplierAmountLabel(item['supplierAmountPaise'])}',
                        style: const TextStyle(
                            color: navy, fontWeight: FontWeight.w900)),
                  ]),
                ),
              if (items.length > 4)
                Text('+ ${items.length - 4} more items',
                    style: const TextStyle(color: blue, fontSize: 12)),
              const Divider(),
              Row(children: [
                const Expanded(child: Text('Your amount')),
                Text(
                    '${rupees(o['supplierTotalPaise'])}${paiseOf(o['missingRateItems']) > 0 ? ' + rate pending' : ''}',
                    style: const TextStyle(
                        color: storeGreen,
                        fontSize: 16,
                        fontWeight: FontWeight.w900)),
              ]),
              if (canPack) ...[
                const SizedBox(height: 12),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: Colors.green.shade700,
                      padding: const EdgeInsets.symmetric(vertical: 12),
                    ),
                    onPressed: busy ? null : _markPacked,
                    icon: busy
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                                strokeWidth: 2, color: Colors.white))
                        : const Icon(Icons.check_circle_outline),
                    label: const Text('Mark Packed & Notify Admin'),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class AdminCategoriesPage extends StatefulWidget {
  const AdminCategoriesPage({super.key});
  @override
  State<AdminCategoriesPage> createState() => _AdminCategoriesPageState();
}

class _AdminCategoriesPageState extends State<AdminCategoriesPage> {
  List<Map<String, dynamic>> categories = const [];
  bool loading = true, busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  Future<void> load() async {
    setState(() {
      loading = categories.isEmpty;
      error = null;
    });
    try {
      final list = await Api.adminCategories();
      if (mounted) setState(() => categories = list);
    } catch (e) {
      if (mounted) setState(() => error = '$e');
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _openEditor([Map<String, dynamic>? existing]) async {
    final nameCtrl = TextEditingController(text: '${existing?['name'] ?? ''}');
    final descCtrl =
        TextEditingController(text: '${existing?['description'] ?? ''}');
    final sortCtrl =
        TextEditingController(text: '${existing?['sortOrder'] ?? 0}');
    var active = existing?['active'] != false;
    var saving = false;
    String? dialogError;
    final formKey = GlobalKey<FormState>();

    final saved = await showDialog<bool>(
      context: context,
      builder: (d) => StatefulBuilder(
        builder: (d, setDialog) => AlertDialog(
          title: Text(existing == null ? 'Add Category' : 'Edit Category'),
          content: Form(
            key: formKey,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextFormField(
                    controller: nameCtrl,
                    validator: (v) => v == null || v.trim().length < 2
                        ? 'Category name (min 2 letters) required'
                        : null,
                    decoration: const InputDecoration(
                      labelText: 'Category Name *',
                      hintText: 'Enter new category name',
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: descCtrl,
                    maxLines: 2,
                    decoration: const InputDecoration(
                      labelText: 'Description (optional)',
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: sortCtrl,
                    keyboardType: TextInputType.number,
                    decoration: const InputDecoration(
                      labelText: 'Display order (0 = first)',
                    ),
                  ),
                  const SizedBox(height: 6),
                  SwitchListTile(
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Show on Home & Shop'),
                    value: active,
                    onChanged: saving ? null : (v) => setDialog(() => active = v),
                  ),
                  if (dialogError != null) ...[
                    const SizedBox(height: 8),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFEEEE),
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: Colors.redAccent),
                      ),
                      child: Text(
                        dialogError!,
                        style: const TextStyle(
                            color: Colors.red,
                            fontSize: 12,
                            fontWeight: FontWeight.w700),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
                onPressed: saving ? null : () => Navigator.pop(d, false),
                child: const Text('Cancel')),
            FilledButton(
              onPressed: saving
                  ? null
                  : () async {
                      if (!(formKey.currentState?.validate() ?? false)) return;
                      setDialog(() {
                        saving = true;
                        dialogError = null;
                      });
                      try {
                        final id = existing?['id']?.toString() ??
                            existing?['_id']?.toString();
                        await Api.saveAdminCategory({
                          'name': nameCtrl.text.trim(),
                          'description': descCtrl.text.trim(),
                          'sortOrder': int.tryParse(sortCtrl.text.trim()) ?? 0,
                          'active': active,
                        }, id != null && id.isNotEmpty ? id : null);
                        if (d.mounted) Navigator.pop(d, true);
                      } catch (e) {
                        if (d.mounted) {
                          setDialog(() {
                            saving = false;
                            dialogError =
                                '$e'.replaceFirst('ApiException: ', '');
                          });
                        }
                      }
                    },
              child: saving
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                          strokeWidth: 2, color: Colors.white))
                  : Text(existing == null ? 'Create' : 'Save'),
            ),
          ],
        ),
      ),
    );
    nameCtrl.dispose();
    descCtrl.dispose();
    sortCtrl.dispose();
    if (saved == true) {
      if (mounted) {
        _snack(context,
            existing == null ? 'Category created!' : 'Category updated!');
      }
      await load();
    }
  }

  Future<void> _deleteCategory(Map<String, dynamic> cat) async {
    final id = '${cat['id'] ?? cat['_id'] ?? ''}';
    if (id.isEmpty) {
      _snack(context, 'Refresh categories list to sync.');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Delete category?'),
        content: Text(
            'Remove "${cat['name']}" from managed categories? Existing products keep their text label.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700),
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => busy = true);
    try {
      await Api.deleteAdminCategory(id);
      if (mounted) _snack(context, 'Category "${cat['name']}" deleted.');
      await load();
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          backgroundColor: navy,
          foregroundColor: Colors.white,
          title: const Text('Product Categories'),
          actions: [
            IconButton(onPressed: load, icon: const Icon(Icons.refresh)),
          ],
        ),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: busy ? null : () => _openEditor(),
          icon: const Icon(Icons.add),
          label: const Text('Add Category'),
        ),
        body: loading
            ? const Center(child: CircularProgressIndicator())
            : RefreshIndicator(
                onRefresh: load,
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 90),
                  children: [
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: const Color(0xFFEAF2FF),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: const Row(children: [
                        Icon(Icons.category_rounded, color: blue),
                        SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            'Yahan banayi gayi sabhi categories Customer aur Retailer ke Home Page aur Shop dono jagah dynamically show hongi, aur Product / Supplier form me milengi.',
                            style: TextStyle(
                                color: navy,
                                fontSize: 12,
                                fontWeight: FontWeight.w600),
                          ),
                        ),
                      ]),
                    ),
                    if (error != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Text(error!,
                            style: const TextStyle(color: Colors.red)),
                      ),
                    const SizedBox(height: 12),
                    if (categories.isEmpty)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 40),
                        child: Center(
                          child: Text('No categories yet. Tap "Add Category".',
                              style: TextStyle(color: Colors.black54)),
                        ),
                      )
                    else
                      for (final cat in categories)
                        Card(
                          margin: const EdgeInsets.only(bottom: 10),
                          child: ListTile(
                            contentPadding: const EdgeInsets.symmetric(
                                horizontal: 14, vertical: 6),
                            leading: CircleAvatar(
                              backgroundColor: cat['active'] == false
                                  ? Colors.grey.shade200
                                  : const Color(0xFFE5EEFF),
                              child: Text(
                                '${cat['sortOrder'] ?? 0}',
                                style: TextStyle(
                                    color: cat['active'] == false
                                        ? Colors.grey
                                        : navy,
                                    fontWeight: FontWeight.w900),
                              ),
                            ),
                            title: Row(children: [
                              Expanded(
                                child: Text('${cat['name'] ?? ''}',
                                    style: const TextStyle(
                                        color: navy,
                                        fontWeight: FontWeight.w800)),
                              ),
                              if (cat['active'] == false)
                                const Chip(
                                  label: Text('Hidden',
                                      style: TextStyle(fontSize: 10)),
                                  visualDensity: VisualDensity.compact,
                                ),
                            ]),
                            subtitle: Text(
                              '${cat['productCount'] ?? 0} products${'${cat['description'] ?? ''}'.trim().isNotEmpty ? ' • ${cat['description']}' : ''}',
                            ),
                            trailing: Wrap(spacing: 2, children: [
                              IconButton(
                                tooltip: 'Edit',
                                onPressed: () => _openEditor(cat),
                                icon: const Icon(Icons.edit_outlined,
                                    color: navy),
                              ),
                              IconButton(
                                tooltip: 'Delete',
                                onPressed: busy
                                    ? null
                                    : () => _deleteCategory(cat),
                                icon: const Icon(Icons.delete_outline,
                                    color: Colors.redAccent),
                              ),
                            ]),
                          ),
                        ),
                  ],
                ),
              ),
      );
}

class AdminSuppliersPage extends StatefulWidget {
  const AdminSuppliersPage({super.key});
  @override
  State<AdminSuppliersPage> createState() => _AdminSuppliersPageState();
}

class _AdminSuppliersPageState extends State<AdminSuppliersPage> {
  List<Map<String, dynamic>> suppliers = const [];
  List<Map<String, dynamic>> managedCategories = const [];
  String search = '';
  bool loading = true, busy = false;
  String? error;

  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  Future<void> load() async {
    setState(() {
      loading = suppliers.isEmpty;
      error = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        Api.adminSuppliers(),
        Api.adminCategories(),
      ]);
      if (!mounted) return;
      setState(() {
        suppliers = results[0] as List<Map<String, dynamic>>;
        managedCategories = results[1] as List<Map<String, dynamic>>;
      });
    } catch (e) {
      if (mounted) setState(() => error = '$e');
    } finally {
      if (mounted) setState(() => loading = false);
    }
  }

  Future<void> _openEditor([Map<String, dynamic>? existing]) async {
    final nameCtrl = TextEditingController(text: '${existing?['name'] ?? ''}');
    final factoryCtrl =
        TextEditingController(text: '${existing?['factoryName'] ?? ''}');
    final phoneCtrl =
        TextEditingController(text: '${existing?['phone'] ?? ''}');
    final passCtrl = TextEditingController();
    final addressCtrl =
        TextEditingController(text: '${existing?['address'] ?? ''}');
    final customCatCtrl = TextEditingController();
    final selectedCats = <String>{
      ...(existing?['categories'] is List
          ? (existing!['categories'] as List)
              .map((c) => '$c'.trim())
              .where((c) => c.isNotEmpty)
          : const <String>[])
    };
    final availableCats = <String>[
      ...managedCategories
          .where((c) => '${c['id'] ?? c['_id'] ?? ''}'.trim().isNotEmpty)
          .map((c) => '${c['name'] ?? ''}'.trim())
          .where((c) => c.isNotEmpty),
      for (final c in selectedCats)
        if (!managedCategories.any(
            (m) => '${m['name'] ?? ''}'.trim().toLowerCase() == c.toLowerCase()))
          c,
    ];
    final formKey = GlobalKey<FormState>();
    var saving = false;
    String? sheetError;

    String normalizePhoneInput(String raw) {
      var cleaned = raw.trim().replaceAll(RegExp(r'[\s().-]'), '');
      if (RegExp(r'^0[1-9]\d{9}$').hasMatch(cleaned)) {
        cleaned = cleaned.substring(1);
      }
      return cleaned;
    }

    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (sheet) => StatefulBuilder(
        builder: (sheet, setSheet) => Padding(
          padding: EdgeInsets.fromLTRB(
              18, 6, 18, MediaQuery.of(sheet).viewInsets.bottom + 18),
          child: ConstrainedBox(
            constraints: BoxConstraints(
                maxHeight: MediaQuery.of(sheet).size.height * 0.88),
            child: Form(
              key: formKey,
              child: ListView(
                shrinkWrap: true,
                children: [
                  Text(
                    existing == null
                        ? 'Add Supplier / Farmhouse'
                        : 'Edit Supplier / Farmhouse',
                    style: const TextStyle(
                        color: navy, fontSize: 20, fontWeight: FontWeight.w900),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Only Admin can create Supplier accounts. They can log in on App & Website with this phone & password.',
                    style: TextStyle(color: Colors.black54, fontSize: 12),
                  ),
                  const SizedBox(height: 14),
                  TextFormField(
                    controller: nameCtrl,
                    validator: (v) => v == null || v.trim().length < 2
                        ? 'Supplier name is required'
                        : null,
                    decoration: const InputDecoration(
                        labelText: 'Supplier / Manager Name *',
                        prefixIcon: Icon(Icons.person_outline)),
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: factoryCtrl,
                    decoration: const InputDecoration(
                        labelText: 'Farmhouse / Factory Name (optional)',
                        hintText: 'e.g. Shiv Sweet Farmhouse',
                        prefixIcon: Icon(Icons.factory_outlined)),
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: phoneCtrl,
                    keyboardType: TextInputType.phone,
                    validator: (v) {
                      final normalized = normalizePhoneInput(v ?? '');
                      if (!RegExp(r'^\+?[1-9]\d{7,14}$').hasMatch(normalized)) {
                        return 'Valid 10-digit phone number required';
                      }
                      return null;
                    },
                    decoration: const InputDecoration(
                        labelText: 'Phone Number *',
                        hintText: '10-digit mobile number',
                        prefixIcon: Icon(Icons.phone_outlined)),
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: passCtrl,
                    obscureText: true,
                    validator: (v) {
                      final val = (v ?? '').trim();
                      if (existing == null && val.length < 6) {
                        return 'Password must be at least 6 characters';
                      }
                      if (existing != null && val.isNotEmpty && val.length < 6) {
                        return 'New password must be at least 6 characters';
                      }
                      return null;
                    },
                    decoration: InputDecoration(
                      labelText: existing == null
                          ? 'Login Password *'
                          : 'New Password (leave blank to keep same)',
                      prefixIcon: const Icon(Icons.lock_outline),
                    ),
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: addressCtrl,
                    maxLines: 2,
                    validator: (v) => v == null || v.trim().length < 3
                        ? 'Address is required'
                        : null,
                    decoration: const InputDecoration(
                        labelText: 'Factory / Farmhouse Address *',
                        prefixIcon: Icon(Icons.location_on_outlined)),
                  ),
                  const SizedBox(height: 14),
                  const Text('Categories Supplied',
                      style: TextStyle(
                          color: navy,
                          fontWeight: FontWeight.w800,
                          fontSize: 14)),
                  const SizedBox(height: 6),
                  if (availableCats.isEmpty)
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: const Color(0xFFF3F6FC),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: const Text(
                        'Abhi koi category nahi bani hai. Categories page me add karein ya neeche tag type karein.',
                        style: TextStyle(color: Colors.black54, fontSize: 12),
                      ),
                    )
                  else
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      children: [
                        for (final c in availableCats)
                          FilterChip(
                            label: Text(c),
                            selected: selectedCats.contains(c),
                            onSelected: (v) => setSheet(() {
                              sheetError = null;
                              if (v) {
                                selectedCats.add(c);
                              } else {
                                selectedCats.remove(c);
                              }
                            }),
                          ),
                      ],
                    ),
                  const SizedBox(height: 8),
                  Row(children: [
                    Expanded(
                      child: TextField(
                        controller: customCatCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Add category tag (optional)',
                          hintText: 'Type category name',
                          isDense: true,
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    OutlinedButton(
                      onPressed: () {
                        final parts = customCatCtrl.text
                            .split(',')
                            .map((x) => x.trim())
                            .where((x) => x.isNotEmpty)
                            .toList();
                        if (parts.isEmpty) return;
                        setSheet(() {
                          sheetError = null;
                          for (final tag in parts) {
                            if (!availableCats.any(
                                (e) => e.toLowerCase() == tag.toLowerCase())) {
                              availableCats.add(tag);
                            }
                            selectedCats.add(tag);
                          }
                          customCatCtrl.clear();
                        });
                      },
                      child: const Text('Add'),
                    ),
                  ]),
                  if (sheetError != null) ...[
                    const SizedBox(height: 12),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFFFFEEEE),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: Colors.redAccent),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.error_outline,
                              color: Colors.red, size: 18),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              sheetError!,
                              style: const TextStyle(
                                  color: Colors.red,
                                  fontSize: 12.5,
                                  fontWeight: FontWeight.w700),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: navy,
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    onPressed: saving
                        ? null
                        : () async {
                            // Auto-capture any typed category tag even if user did not tap Add.
                            final pendingTags = customCatCtrl.text
                                .split(',')
                                .map((x) => x.trim())
                                .where((x) => x.isNotEmpty)
                                .toList();
                            if (pendingTags.isNotEmpty) {
                              setSheet(() {
                                for (final tag in pendingTags) {
                                  if (!availableCats.any((e) =>
                                      e.toLowerCase() == tag.toLowerCase())) {
                                    availableCats.add(tag);
                                  }
                                  selectedCats.add(tag);
                                }
                                customCatCtrl.clear();
                              });
                            }
                            final cleanName = nameCtrl.text.trim();
                            final cleanPhone =
                                normalizePhoneInput(phoneCtrl.text);
                            final cleanPass = passCtrl.text.trim();
                            final cleanAddress = addressCtrl.text.trim();
                            final validForm =
                                formKey.currentState?.validate() ?? false;
                            if (!validForm) {
                              final issues = <String>[];
                              if (cleanName.length < 2) {
                                issues.add('Supplier name (min 2 letters)');
                              }
                              if (!RegExp(r'^\+?[1-9]\d{7,14}$')
                                  .hasMatch(cleanPhone)) {
                                issues.add('Valid 10-digit phone number');
                              }
                              if (existing == null && cleanPass.length < 6) {
                                issues.add('Password (min 6 characters)');
                              } else if (existing != null &&
                                  cleanPass.isNotEmpty &&
                                  cleanPass.length < 6) {
                                issues.add('New password (min 6 characters)');
                              }
                              if (cleanAddress.length < 3) {
                                issues.add('Factory / Farmhouse address');
                              }
                              setSheet(() => sheetError = issues.isEmpty
                                  ? 'Please check all required fields above.'
                                  : 'Please fill: ${issues.join(', ')}');
                              return;
                            }
                            setSheet(() {
                              saving = true;
                              sheetError = null;
                            });
                            try {
                              final body = <String, dynamic>{
                                'name': cleanName,
                                'factoryName': factoryCtrl.text.trim(),
                                'phone': cleanPhone,
                                'address': cleanAddress,
                                'categories': selectedCats.toList(),
                              };
                              if (cleanPass.isNotEmpty) {
                                body['password'] = cleanPass;
                              }
                              final id = existing?['id']?.toString() ??
                                  existing?['_id']?.toString();
                              await Api.saveAdminSupplier(
                                  body, id != null && id.isNotEmpty ? id : null);
                              if (sheet.mounted) Navigator.pop(sheet, true);
                            } catch (e) {
                              if (sheet.mounted) {
                                setSheet(() => sheetError =
                                    '$e'.replaceFirst('ApiException: ', ''));
                              }
                            } finally {
                              if (sheet.mounted) {
                                setSheet(() => saving = false);
                              }
                            }
                          },
                    icon: saving
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                                strokeWidth: 2, color: Colors.white))
                        : const Icon(Icons.save_outlined),
                    label: Text(existing == null
                        ? 'Create Supplier Account'
                        : 'Save Supplier'),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
    for (final c in [
      nameCtrl,
      factoryCtrl,
      phoneCtrl,
      passCtrl,
      addressCtrl,
      customCatCtrl
    ]) {
      c.dispose();
    }
    if (saved == true) {
      if (mounted) {
        _snack(context,
            existing == null ? 'Supplier account created!' : 'Supplier updated!');
      }
      await load();
    }
  }

  Future<void> _toggleStatus(Map<String, dynamic> supplier) async {
    final id = '${supplier['id'] ?? supplier['_id'] ?? ''}';
    if (id.isEmpty) return;
    final active = '${supplier['accountStatus'] ?? 'active'}' == 'active';
    final next = active ? 'suspended' : 'active';
    setState(() => busy = true);
    try {
      await Api.setAdminSupplierStatus(id, next);
      await load();
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> _deleteSupplier(Map<String, dynamic> supplier) async {
    final id = '${supplier['id'] ?? supplier['_id'] ?? ''}';
    if (id.isEmpty) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: const Text('Remove Supplier Account?'),
        content: Text(
            'Deactivate ${supplier['name'] ?? 'this supplier'}? Active sessions will be revoked.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(c, false),
              child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colors.red.shade700),
            onPressed: () => Navigator.pop(c, true),
            child: const Text('Remove'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    setState(() => busy = true);
    try {
      await Api.deleteAdminSupplier(id);
      await load();
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = search.trim().toLowerCase();
    final visible = q.isEmpty
        ? suppliers
        : suppliers.where((s) {
            final hay = [
              '${s['name'] ?? ''}',
              '${s['factoryName'] ?? ''}',
              '${s['phone'] ?? ''}',
              '${s['address'] ?? ''}',
              ...(s['categories'] is List
                  ? (s['categories'] as List).map((e) => '$e')
                  : const <String>[]),
            ].join(' ').toLowerCase();
            return hay.contains(q);
          }).toList();

    return Scaffold(
      appBar: AppBar(
        backgroundColor: navy,
        foregroundColor: Colors.white,
        title: const Text('Suppliers / Farmhouse'),
        actions: [
          IconButton(onPressed: load, icon: const Icon(Icons.refresh)),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: busy ? null : () => _openEditor(),
        icon: const Icon(Icons.person_add_alt_1_rounded),
        label: const Text('Add Supplier'),
      ),
      body: loading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: load,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 90),
                children: [
                  TextField(
                    onChanged: (v) => setState(() => search = v),
                    decoration: const InputDecoration(
                      labelText: 'Search supplier, farmhouse, category',
                      prefixIcon: Icon(Icons.search),
                    ),
                  ),
                  if (error != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 10),
                      child: Text(error!,
                          style: const TextStyle(color: Colors.red)),
                    ),
                  const SizedBox(height: 12),
                  if (visible.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 42),
                      child: Center(
                        child: Text(
                            'No suppliers yet. Tap "Add Supplier" to create a farmhouse account.',
                            textAlign: TextAlign.center,
                            style: TextStyle(color: Colors.black54)),
                      ),
                    )
                  else
                    for (final s in visible)
                      Card(
                        margin: const EdgeInsets.only(bottom: 12),
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        '${s['factoryName'] ?? ''}'
                                                .trim()
                                                .isNotEmpty
                                            ? '${s['factoryName']}'
                                            : '${s['name'] ?? 'Supplier'}',
                                        style: const TextStyle(
                                            color: navy,
                                            fontSize: 17,
                                            fontWeight: FontWeight.w900),
                                      ),
                                      if ('${s['factoryName'] ?? ''}'
                                          .trim()
                                          .isNotEmpty)
                                        Text('Manager: ${s['name'] ?? ''}',
                                            style: const TextStyle(
                                                color: Colors.black54,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w600)),
                                    ],
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                      horizontal: 10, vertical: 4),
                                  decoration: BoxDecoration(
                                    color:
                                        '${s['accountStatus'] ?? 'active'}' ==
                                                'active'
                                            ? const Color(0xFFDFF8E9)
                                            : const Color(0xFFFFEEEE),
                                    borderRadius: BorderRadius.circular(20),
                                  ),
                                  child: Text(
                                    '${s['accountStatus'] ?? 'active'}'
                                        .toUpperCase(),
                                    style: TextStyle(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w900,
                                      color:
                                          '${s['accountStatus'] ?? 'active'}' ==
                                                  'active'
                                              ? Colors.green.shade800
                                              : Colors.red.shade700,
                                    ),
                                  ),
                                ),
                              ]),
                              const SizedBox(height: 6),
                              Row(children: [
                                Expanded(
                                  child: Text('${s['phone'] ?? ''}',
                                      style: const TextStyle(
                                          fontWeight: FontWeight.w700)),
                                ),
                                if (RegExp(r'^\+?[0-9]{6,15}$')
                                    .hasMatch('${s['phone'] ?? ''}'.trim()))
                                  IconButton(
                                    tooltip: 'Call supplier',
                                    visualDensity: VisualDensity.compact,
                                    onPressed: () =>
                                        _callPhone(context, '${s['phone']}'),
                                    icon: Icon(Icons.call,
                                        color: Colors.green.shade700),
                                  ),
                              ]),
                              if ('${s['address'] ?? ''}'.trim().isNotEmpty)
                                Text('${s['address']}',
                                    style: const TextStyle(
                                        color: Colors.black54, fontSize: 12)),
                              const SizedBox(height: 8),
                              Wrap(
                                spacing: 6,
                                runSpacing: 6,
                                children: [
                                  for (final c in (s['categories'] is List
                                      ? s['categories'] as List
                                      : const []))
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 9, vertical: 4),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFE7F0FF),
                                        borderRadius: BorderRadius.circular(14),
                                      ),
                                      child: Text('$c',
                                          style: const TextStyle(
                                              color: navy,
                                              fontSize: 11,
                                              fontWeight: FontWeight.w700)),
                                    ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              Text(
                                'Pending: ${s['pendingPacking'] ?? 0}  •  Packed: ${s['packedCount'] ?? 0}  •  Total: ${s['totalAssigned'] ?? 0}',
                                style: const TextStyle(
                                    color: blue,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w800),
                              ),
                              const Divider(height: 18),
                              Wrap(spacing: 8, children: [
                                TextButton.icon(
                                  onPressed: busy ? null : () => _openEditor(s),
                                  icon:
                                      const Icon(Icons.edit_outlined, size: 18),
                                  label: const Text('Edit'),
                                ),
                                TextButton.icon(
                                  onPressed:
                                      busy ? null : () => _toggleStatus(s),
                                  icon: Icon(
                                    '${s['accountStatus'] ?? 'active'}' ==
                                            'active'
                                        ? Icons.pause_circle_outline
                                        : Icons.play_circle_outline,
                                    size: 18,
                                  ),
                                  label: Text(
                                    '${s['accountStatus'] ?? 'active'}' ==
                                            'active'
                                        ? 'Suspend'
                                        : 'Activate',
                                  ),
                                ),
                                TextButton.icon(
                                  style: TextButton.styleFrom(
                                      foregroundColor: Colors.red.shade700),
                                  onPressed:
                                      busy ? null : () => _deleteSupplier(s),
                                  icon: const Icon(Icons.delete_outline,
                                      size: 18),
                                  label: const Text('Remove'),
                                ),
                              ]),
                            ],
                          ),
                        ),
                      ),
                ],
              ),
            ),
    );
  }
}

class AdminSeoPage extends StatefulWidget {
  const AdminSeoPage({super.key});
  @override
  State<AdminSeoPage> createState() => _AdminSeoPageState();
}

class _AdminSeoPageState extends State<AdminSeoPage> {
  static const pageKeys = [
    ('home', 'Home & Shop (/)'),
    ('orders', 'Orders (/orders.html)'),
    ('account', 'Account (/account.html)'),
    ('coupons', 'Coupons (/coupons.html)'),
    ('privacy', 'Privacy (/privacy.html)'),
    ('account-deletion', 'Account Deletion (/account-deletion.html)'),
  ];

  bool loading = true, saving = false;
  int section = 0; // 0 = Business & Local SEO, 1 = Per-Page SEO
  String selectedPage = 'home';
  Map<String, dynamic> business = {};
  Map<String, Map<String, dynamic>> pages = {};
  String? error;

  final brandCtrl = TextEditingController();
  final legalCtrl = TextEditingController();
  final fssaiCtrl = TextEditingController();
  final secondLegalCtrl = TextEditingController();
  final secondFssaiCtrl = TextEditingController();
  final secondStreetCtrl = TextEditingController();
  final siteUrlCtrl = TextEditingController();
  final streetCtrl = TextEditingController();
  final localityCtrl = TextEditingController();
  final cityCtrl = TextEditingController();
  final stateCtrl = TextEditingController();
  final postalCtrl = TextEditingController();
  final phoneCtrl = TextEditingController();
  final serviceAreasCtrl = TextEditingController();
  final specialtiesCtrl = TextEditingController();
  final globalKeywordsCtrl = TextEditingController();

  final pageTitleCtrl = TextEditingController();
  final pageDescCtrl = TextEditingController();
  final pageKeywordsCtrl = TextEditingController();
  final pageRobotsCtrl = TextEditingController();
  final pageOgCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    unawaited(load());
  }

  @override
  void dispose() {
    for (final c in [
      brandCtrl,
      legalCtrl,
      fssaiCtrl,
      secondLegalCtrl,
      secondFssaiCtrl,
      secondStreetCtrl,
      siteUrlCtrl,
      streetCtrl,
      localityCtrl,
      cityCtrl,
      stateCtrl,
      postalCtrl,
      phoneCtrl,
      serviceAreasCtrl,
      specialtiesCtrl,
      globalKeywordsCtrl,
      pageTitleCtrl,
      pageDescCtrl,
      pageKeywordsCtrl,
      pageRobotsCtrl,
      pageOgCtrl,
    ]) {
      c.dispose();
    }
    super.dispose();
  }

  String _joinList(dynamic v) =>
      v is List ? v.map((e) => '$e').join(', ') : '${v ?? ''}';

  void _syncPageToControllers(String key) {
    final p = pages[key] ?? const {};
    pageTitleCtrl.text = '${p['title'] ?? ''}';
    pageDescCtrl.text = '${p['description'] ?? ''}';
    pageKeywordsCtrl.text = '${p['keywords'] ?? ''}';
    pageRobotsCtrl.text = '${p['robots'] ?? 'index, follow'}';
    pageOgCtrl.text = '${p['ogImage'] ?? ''}';
  }

  void _commitCurrentPage() {
    pages[selectedPage] = {
      'title': pageTitleCtrl.text.trim(),
      'description': pageDescCtrl.text.trim(),
      'keywords': pageKeywordsCtrl.text.trim(),
      'robots': pageRobotsCtrl.text.trim().isEmpty
          ? 'index, follow'
          : pageRobotsCtrl.text.trim(),
      'ogImage': pageOgCtrl.text.trim(),
    };
  }

  Future<void> load() async {
    setState(() {
      loading = true;
      error = null;
    });
    try {
      final data = await Api.adminSeo();
      final b = data['business'] is Map
          ? Map<String, dynamic>.from(data['business'] as Map)
          : <String, dynamic>{};
      final rawPages = data['pages'] is Map ? data['pages'] as Map : const {};
      final nextPages = <String, Map<String, dynamic>>{};
      for (final (key, _) in pageKeys) {
        final v = rawPages[key];
        nextPages[key] =
            v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{};
      }
      if (!mounted) return;
      business = b;
      pages = nextPages;
      brandCtrl.text = '${b['brandName'] ?? 'Shiv Special'}';
      legalCtrl.text = '${b['legalName'] ?? 'S.S Food and Company'}';
      fssaiCtrl.text = '${b['fssaiNumber'] ?? '20419331000278'}';
      secondLegalCtrl.text = '${b['secondLegalName'] ?? 'Shiv Bhujia Bhandar'}';
      secondFssaiCtrl.text = '${b['secondFssaiNumber'] ?? '10416330000067'}';
      secondStreetCtrl.text =
          '${b['secondStreetAddress'] ?? 'Ahar Road, At-Chak Madhoul, P.O.-Motipur, Via-Tajpur'}';
      siteUrlCtrl.text = '${b['siteUrl'] ?? ''}';
      streetCtrl.text = '${b['streetAddress'] ?? ''}';
      localityCtrl.text = '${b['locality'] ?? ''}';
      cityCtrl.text = '${b['city'] ?? 'Samastipur'}';
      stateCtrl.text = '${b['state'] ?? 'Bihar'}';
      postalCtrl.text = '${b['postalCode'] ?? '848130'}';
      phoneCtrl.text = '${b['phone'] ?? ''}';
      serviceAreasCtrl.text = _joinList(b['serviceAreas']);
      specialtiesCtrl.text = _joinList(b['specialties']);
      globalKeywordsCtrl.text = _joinList(b['globalKeywords']);
      _syncPageToControllers(selectedPage);
      setState(() => loading = false);
    } catch (e) {
      if (mounted) {
        setState(() {
          error = '$e';
          loading = false;
        });
      }
    }
  }

  Future<void> save() async {
    _commitCurrentPage();
    setState(() => saving = true);
    try {
      final rawSiteUrl = siteUrlCtrl.text.trim();
      final payload = {
        'business': {
          'brandName': brandCtrl.text.trim(),
          'legalName': legalCtrl.text.trim(),
          'fssaiNumber': fssaiCtrl.text.trim(),
          'secondLegalName': secondLegalCtrl.text.trim(),
          'secondFssaiNumber': secondFssaiCtrl.text.trim(),
          'secondStreetAddress': secondStreetCtrl.text.trim(),
          if (rawSiteUrl.isNotEmpty) 'siteUrl': rawSiteUrl,
          'streetAddress': streetCtrl.text.trim(),
          'locality': localityCtrl.text.trim(),
          'city': cityCtrl.text.trim(),
          'state': stateCtrl.text.trim(),
          'postalCode': postalCtrl.text.trim(),
          'phone': phoneCtrl.text.trim(),
          'serviceAreas': serviceAreasCtrl.text.trim(),
          'specialties': specialtiesCtrl.text.trim(),
          'globalKeywords': globalKeywordsCtrl.text.trim(),
        },
        'pages': pages,
      };
      await Api.saveAdminSeo(payload);
      if (mounted) _snack(context, 'Website SEO settings saved!');
    } catch (e) {
      if (mounted) _snack(context, '$e');
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(
          backgroundColor: navy,
          foregroundColor: Colors.white,
          title: const Text('Website SEO Manager'),
          actions: [
            TextButton(
              onPressed: loading || saving ? null : save,
              child: const Text('SAVE',
                  style: TextStyle(
                      color: gold, fontWeight: FontWeight.w900)),
            ),
          ],
        ),
        body: loading
            ? const Center(child: CircularProgressIndicator())
            : ListView(
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 30),
                children: [
                  Row(children: [
                    Expanded(
                      child: ChoiceChip(
                        label: const Text('Local & FSSAI SEO'),
                        selected: section == 0,
                        onSelected: (_) => setState(() => section = 0),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: ChoiceChip(
                        label: const Text('Per-Page SEO'),
                        selected: section == 1,
                        onSelected: (_) => setState(() => section = 1),
                      ),
                    ),
                  ]),
                  if (error != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 10),
                      child: Text(error!,
                          style: const TextStyle(color: Colors.red)),
                    ),
                  const SizedBox(height: 14),
                  if (section == 0) ...[
                    _seoField(brandCtrl, 'Brand Name'),
                    _seoField(legalCtrl, 'FSSAI Legal Entity Name'),
                    _seoField(fssaiCtrl, 'FSSAI Registration No.'),
                    _seoField(secondLegalCtrl, 'Second Business Name (Company 2)'),
                    _seoField(secondFssaiCtrl, 'Second Business FSSAI Reg. No.'),
                    _seoField(secondStreetCtrl, 'Second Business Address'),
                    _seoField(siteUrlCtrl, 'Website URL'),
                    _seoField(streetCtrl, 'Street Address (FSSAI)', lines: 2),
                    _seoField(localityCtrl, 'Locality / Block'),
                    Row(children: [
                      Expanded(child: _seoField(cityCtrl, 'City')),
                      const SizedBox(width: 10),
                      Expanded(child: _seoField(stateCtrl, 'State')),
                    ]),
                    Row(children: [
                      Expanded(child: _seoField(postalCtrl, 'PIN Code')),
                      const SizedBox(width: 10),
                      Expanded(child: _seoField(phoneCtrl, 'Business Phone')),
                    ]),
                    _seoField(serviceAreasCtrl,
                        'Service Areas (comma separated)', lines: 2),
                    _seoField(specialtiesCtrl,
                        'Food Specialties (Namkeen, Sweets, Murabba, Soan Papdi...)',
                        lines: 3),
                    _seoField(globalKeywordsCtrl,
                        'Global Samastipur Search Keywords (comma separated)',
                        lines: 4),
                  ] else ...[
                    DropdownButtonFormField<String>(
                      value: selectedPage,
                      decoration:
                          const InputDecoration(labelText: 'Select Website Page'),
                      items: [
                        for (final (key, label) in pageKeys)
                          DropdownMenuItem(value: key, child: Text(label)),
                      ],
                      onChanged: (v) {
                        if (v == null) return;
                        _commitCurrentPage();
                        setState(() {
                          selectedPage = v;
                          _syncPageToControllers(v);
                        });
                      },
                    ),
                    const SizedBox(height: 14),
                    Card(
                      color: const Color(0xFFF8FAFF),
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text('LIVE GOOGLE PREVIEW',
                                style: TextStyle(
                                    color: Colors.black45,
                                    fontSize: 10,
                                    fontWeight: FontWeight.w800)),
                            const SizedBox(height: 4),
                            Text(
                              '${siteUrlCtrl.text.trim().isEmpty ? 'https://shivspecial.in' : siteUrlCtrl.text.trim()}/${selectedPage == 'home' ? '' : '$selectedPage.html'}',
                              style: TextStyle(
                                  color: Colors.green.shade800, fontSize: 11),
                            ),
                            const SizedBox(height: 3),
                            Text(
                              pageTitleCtrl.text.trim().isEmpty
                                  ? 'Page Title'
                                  : pageTitleCtrl.text.trim(),
                              style: const TextStyle(
                                  color: Color(0xFF1A0DAB),
                                  fontSize: 16,
                                  fontWeight: FontWeight.w700),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              pageDescCtrl.text.trim().isEmpty
                                  ? 'Meta description preview will appear here.'
                                  : pageDescCtrl.text.trim(),
                              maxLines: 3,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                  color: Colors.black87, fontSize: 12),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    _seoField(pageTitleCtrl, 'Meta Title',
                        onChanged: (_) => setState(() {})),
                    _seoField(pageDescCtrl, 'Meta Description',
                        lines: 3, onChanged: (_) => setState(() {})),
                    _seoField(pageKeywordsCtrl, 'Meta Keywords', lines: 3),
                    _seoField(pageRobotsCtrl, 'Robots (e.g. index, follow)'),
                    _seoField(pageOgCtrl, 'OG Share Image URL'),
                  ],
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    style: FilledButton.styleFrom(
                      backgroundColor: navy,
                      padding: const EdgeInsets.symmetric(vertical: 15),
                    ),
                    onPressed: saving ? null : save,
                    icon: saving
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                                strokeWidth: 2, color: Colors.white))
                        : const Icon(Icons.save_rounded),
                    label: const Text('Save SEO Settings'),
                  ),
                ],
              ),
      );

  Widget _seoField(
    TextEditingController ctrl,
    String label, {
    int lines = 1,
    ValueChanged<String>? onChanged,
  }) =>
      Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: TextField(
          controller: ctrl,
          maxLines: lines,
          onChanged: onChanged,
          decoration: InputDecoration(labelText: label),
        ),
      );
}
