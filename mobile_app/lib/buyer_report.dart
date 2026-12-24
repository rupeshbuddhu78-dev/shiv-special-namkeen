part of 'main.dart';

const _windows = {
  'all': 'All time',
  'today': 'Today',
  'week': 'This week',
  'month': 'This month',
};

class _BuyerLinks extends StatelessWidget {
  const _BuyerLinks();

  @override
  Widget build(BuildContext context) {
    Widget shortcut(String role, String label, IconData icon, Color color) =>
        Expanded(
          child: Card(
            color: color,
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute<void>(
                  settings: RouteSettings(name: '/admin/buyers/$role'),
                  builder: (_) => _BuyerReport(role: role),
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(icon, color: navy),
                        const Spacer(),
                        const Icon(
                          Icons.arrow_forward_rounded,
                          size: 18,
                          color: navy,
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(
                      label,
                      style: const TextStyle(
                        color: navy,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const Text(
                      'Sales & orders',
                      style: TextStyle(fontSize: 12),
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
    return Padding(
      padding: const EdgeInsets.only(top: 14),
      child: Row(
        children: [
          shortcut(
            'customer',
            'Customers',
            Icons.people_alt_outlined,
            const Color(0xffe1efff),
          ),
          shortcut(
            'retailer',
            'Retailers',
            Icons.storefront_outlined,
            const Color(0xffe1f6ed),
          ),
        ],
      ),
    );
  }
}

class _BuyerReport extends StatefulWidget {
  final String role;
  final Map? buyer;
  final String period;
  const _BuyerReport({required this.role, this.buyer, this.period = 'all'});
  @override
  State<_BuyerReport> createState() => _BuyerReportState();
}

class _BuyerReportState extends State<_BuyerReport> {
  late String period;
  String search = '';
  late Future<Map> result;
  final scroll = ScrollController();
  final input = TextEditingController();
  bool get detail => widget.buyer != null;
  @override
  void initState() {
    super.initState();
    period = widget.period;
    result = fetch(1);
  }

  @override
  void dispose() {
    scroll.dispose();
    input.dispose();
    super.dispose();
  }

  Future<Map> fetch(int page) async {
    final path = detail ? '/${widget.buyer!['_id']}/orders' : '';
    final uri = Uri.parse('$apiRoot/admin/buyers$path').replace(
      queryParameters: {
        'role': widget.role,
        'period': period,
        'page': '$page',
        'search': search,
      },
    );
    return Api._decode(
          await http
              .get(uri, headers: Api.headers)
              .timeout(const Duration(seconds: 25)),
        )
        as Map;
  }

  void load([int page = 1]) {
    if (scroll.hasClients) scroll.jumpTo(0);
    setState(() => result = fetch(page));
  }

  Widget summary(String label, int amount, String caption) => Container(
    width: double.infinity,
    padding: const EdgeInsets.all(18),
    margin: const EdgeInsets.only(bottom: 12),
    decoration: BoxDecoration(
      borderRadius: BorderRadius.circular(20),
      gradient: const LinearGradient(colors: [navy, Color(0xff176bb1)]),
    ),
    child: DefaultTextStyle(
      style: const TextStyle(color: Colors.white, height: 1.5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label),
          Text(
            _moneyFmt(amount),
            style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w800),
          ),
          Text(caption),
        ],
      ),
    ),
  );

  Widget account(Map u) {
    final place = [
      u['area'],
      u['city'],
      u['district'],
    ].whereType<String>().where((s) => s.isNotEmpty).toSet().join(', ');
    return Card(
      child: ListTile(
        contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        leading: CircleAvatar(
          backgroundColor: u['rank'] <= 3 && u['sales'] > 0
              ? const Color(0xffffe6a4)
              : const Color(0xffe5efff),
          child: FittedBox(
            child: Text(
              '#${u['rank']}',
              style: const TextStyle(color: navy, fontWeight: FontWeight.bold),
            ),
          ),
        ),
        title: Text(
          u['name'],
          style: const TextStyle(fontWeight: FontWeight.bold, color: navy),
        ),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              [
                u['phone'],
                place,
              ].whereType<String>().where((s) => s.isNotEmpty).join(' · '),
            ),
            Text(
              _moneyFmt(u['sales']),
              style: const TextStyle(
                color: Color(0xff00765a),
                fontWeight: FontWeight.bold,
                fontSize: 18,
              ),
            ),
            Text("${u['orders']} orders · ${u['completed']} kept"),
            if (u['last'] != null)
              Text(
                'Last · ${_dateTimeLabel(u['last'])}',
                style: const TextStyle(fontSize: 12),
              ),
          ],
        ),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => Navigator.push(
          context,
          MaterialPageRoute<void>(
            settings: RouteSettings(
              name: "/admin/buyers/${widget.role}/${u['_id']}/orders",
            ),
            builder: (_) =>
                _BuyerReport(role: widget.role, buyer: u, period: period),
          ),
        ),
      ),
    );
  }

  Widget product(Map i) {
    const fallback = Icon(Icons.inventory_2_outlined, color: Colors.blueGrey);
    final url = i['imageUrl']?.toString() ?? '';
    return ListTile(
      contentPadding: EdgeInsets.zero,
      leading: SizedBox.square(
        dimension: 52,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: url.startsWith('https://')
              ? Image.network(
                  url,
                  fit: BoxFit.contain,
                  cacheWidth: 160,
                  errorBuilder: (_, __, ___) => fallback,
                )
              : fallback,
        ),
      ),
      title: Text(i['name'] ?? 'Product'),
      subtitle: Text(
        "${i['packaging'] ?? ''} · ${i['quantity']} × ${_moneyFmt(i['unitPricePaise'])}",
      ),
    );
  }

  Widget order(Map o) {
    final ret = o['returnRequest']?['status'];
    final stage = ret != null && ret != 'none'
        ? 'Return · $ret'
        : o['status'].toString();
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              o['orderNo'],
              style: const TextStyle(color: navy, fontWeight: FontWeight.w800),
            ),
            Text(_dateTimeLabel(o['createdAt'])),
            Text(
              stage.replaceAll('_', ' ').toUpperCase(),
              style: const TextStyle(
                color: Color(0xff6046ac),
                fontWeight: FontWeight.bold,
              ),
            ),
            for (final i in o['items']) product(i),
            const Divider(),
            Text(
              "Total ${_moneyFmt(o['totalPaise'])} · ${o['paymentMethod'] ?? ''}",
              style: const TextStyle(fontWeight: FontWeight.bold),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        detail
            ? 'Order history'
            : widget.role == 'customer'
            ? 'Customers'
            : 'Retailers',
      ),
      actions: [
        IconButton(onPressed: () => load(), icon: const Icon(Icons.refresh)),
      ],
    ),
    body: SafeArea(
      child: Column(
        children: [
          if (!detail) ...[
            Padding(
              padding: const EdgeInsets.all(12),
              child: TextField(
                controller: input,
                maxLength: 100,
                textInputAction: TextInputAction.search,
                onSubmitted: (v) {
                  search = v.trim();
                  load();
                },
                decoration: InputDecoration(
                  hintText: 'Name, phone or area',
                  counterText: '',
                  prefixIcon: IconButton(
                    icon: const Icon(Icons.search),
                    onPressed: () {
                      search = input.text.trim();
                      load();
                    },
                  ),
                  suffixIcon: IconButton(
                    icon: const Icon(Icons.clear),
                    onPressed: () {
                      input.clear();
                      search = '';
                      load();
                    },
                  ),
                ),
              ),
            ),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  for (final e in _windows.entries)
                    Padding(
                      padding: const EdgeInsets.only(left: 8),
                      child: ChoiceChip(
                        label: Text(e.value),
                        selected: e.key == period,
                        onSelected: (_) {
                          period = e.key;
                          load();
                        },
                      ),
                    ),
                ],
              ),
            ),
          ],
          Expanded(
            child: FutureBuilder<Map>(
              future: result,
              builder: (context, snapshot) {
                if (snapshot.connectionState != ConnectionState.done)
                  return const Center(child: CircularProgressIndicator());
                if (snapshot.hasError)
                  return Center(
                    child: TextButton(
                      onPressed: () => load(),
                      child: const Text('Could not load report · Retry'),
                    ),
                  );
                final data = snapshot.data!, rows = data['items'] as List;
                final int page = data['page'];
                final s = data['summary'], u = data['buyer'];
                final bool more = detail
                    ? data['more']
                    : page * data['size'] < s['count'];
                return ListView(
                  controller: scroll,
                  padding: const EdgeInsets.all(12),
                  children: [
                    if (detail)
                      summary(
                        "${u['name']} · ${_windows[period]}",
                        widget.buyer!['sales'],
                        "${u['phone']} · ${widget.buyer!['orders']} orders\n${u['address'] ?? ''}",
                      )
                    else
                      summary(
                        "Net sales · ${s['count']} accounts",
                        s['sales'],
                        "${s['orders']} orders · ${s['completed']} kept\nBy order date (IST). Delivered sales exclude goods received back.",
                      ),
                    if (rows.isEmpty)
                      const Center(child: Text('No matching records')),
                    for (final row in rows)
                      if (detail) order(row) else account(row),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        IconButton(
                          onPressed: page > 1 ? () => load(page - 1) : null,
                          icon: const Icon(Icons.arrow_back),
                        ),
                        Text('Page $page'),
                        IconButton(
                          onPressed: more ? () => load(page + 1) : null,
                          icon: const Icon(Icons.arrow_forward),
                        ),
                      ],
                    ),
                  ],
                );
              },
            ),
          ),
        ],
      ),
    ),
  );
}
