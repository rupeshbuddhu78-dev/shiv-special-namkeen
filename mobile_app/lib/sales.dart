part of 'main.dart';

const _geoKeys = ['state', 'district', 'city', 'block', 'area'];
String _routeText(dynamic u) {
  if (u is! Map) return '';
  final labels = {
    'state': 'State',
    'district': 'District',
    'city': 'City',
    'block': 'Block',
    'area': 'Area',
  };
  final parts = [
    for (final key in _geoKeys)
      if ('${u[key] ?? ''}'.trim().isNotEmpty) '${labels[key]} · ${u[key]}',
  ];
  return parts.isEmpty ? 'Location not saved' : parts.join('  /  ');
}

Future<Map<String, String>?> _chooseRoute(
  BuildContext context,
  Map<String, String> selected,
) async {
  final next = {...selected};
  try {
    final rows =
        Api._decode(
              await http
                  .get(
                    Uri.parse('$apiRoot/admin/order-locations'),
                    headers: Api.headers,
                  )
                  .timeout(const Duration(seconds: 15)),
            )
            as List;
    if (!context.mounted) return null;
    return showModalBottomSheet<Map<String, String>>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => StatefulBuilder(
        builder: (c, update) {
          return SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'Filter delivery area',
                  style: TextStyle(
                    fontSize: 20,
                    fontWeight: FontWeight.bold,
                    color: navy,
                  ),
                ),
                for (final key in _geoKeys)
                  Builder(
                    builder: (_) {
                      final previous = _geoKeys.takeWhile((k) => k != key);
                      final options =
                          rows
                              .where(
                                (r) => previous.every(
                                  (k) => next[k] == null || next[k] == r[k],
                                ),
                              )
                              .map((r) => r[key])
                              .whereType<String>()
                              .where((x) => x.isNotEmpty)
                              .toSet()
                              .toList()
                            ..sort();
                      return DropdownButton<String>(
                        isExpanded: true,
                        value: options.contains(next[key]) ? next[key] : '',
                        items: [
                          DropdownMenuItem(
                            value: '',
                            child: Text('All $key options'),
                          ),
                          for (final v in options)
                            DropdownMenuItem(
                              value: v,
                              child: Text(
                                '$key · $v',
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                        ],
                        onChanged: (v) => update(() {
                          next.removeWhere((k, _) => !previous.contains(k));
                          if (v != null && v.isNotEmpty) next[key] = v;
                        }),
                      );
                    },
                  ),
                Row(
                  children: [
                    TextButton(
                      onPressed: () => update(next.clear),
                      child: const Text('Clear filters'),
                    ),
                    const Spacer(),
                    FilledButton(
                      onPressed: () => Navigator.pop(ctx, next),
                      child: const Text('Show orders'),
                    ),
                  ],
                ),
              ],
            ),
          );
        },
      ),
    );
  } catch (_) {
    if (context.mounted)
      _snack(context, 'Location list unavailable. Try again.');
    return null;
  }
}

Map? _deal(Map product) {
  final deals = product['deals'];
  if (deals is! Map) return null;
  return deals['customer'] ?? deals['retailer'];
}

class _DealLabel extends StatelessWidget {
  const _DealLabel(this.product, this.onTap, {this.compact = false});
  final Map product;
  final VoidCallback? onTap;
  final bool compact;
  @override
  Widget build(BuildContext context) {
    final deal = _deal(product);
    if (deal == null) return const SizedBox.shrink();
    final min = deal['minPaise'], off = deal['offPaise'];
    final percent = (100 * off / min)
        .toStringAsFixed(1)
        .replaceFirst(RegExp(r'\.0$'), '');
    return Material(
      color: compact ? const Color(0xff075b51) : const Color(0xffffefc7),
      borderRadius: BorderRadius.circular(13),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(13),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 11),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.local_offer_rounded,
                size: 17,
                color: compact ? Colors.white : const Color(0xff995600),
              ),
              Text(
                compact ? 'Up to $percent% off' : 'Save ${_moneyFmt(off)}',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w900,
                  color: compact ? Colors.white : const Color(0xff734100),
                ),
              ),
              if (!compact)
                Text(
                  'Spend ${_moneyFmt(min)}+ on this item',
                  style: const TextStyle(
                    fontSize: 12,
                    color: Color(0xff734100),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DealFields {
  final minimum = TextEditingController(), discount = TextEditingController();
  void dispose() {
    minimum.dispose();
    discount.dispose();
  }

  Map? read() {
    final m = commissionPaise(minimum.text), d = commissionPaise(discount.text);
    if (m == 0 && d == 0) return null;
    if (m == null || d == null || d <= 0 || d >= m)
      throw ApiException(
        'Enter a positive discount smaller than minimum spend, or leave both blank.',
      );
    return {'minPaise': m, 'offPaise': d};
  }

  Widget fields(String role) => Padding(
    padding: const EdgeInsets.only(top: 14),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '$role · Instant discount',
          style: const TextStyle(fontWeight: FontWeight.bold, color: navy),
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: TextFormField(
                controller: minimum,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: const InputDecoration(labelText: 'Min spend ₹'),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: TextFormField(
                controller: discount,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                decoration: const InputDecoration(labelText: 'Flat off ₹'),
              ),
            ),
          ],
        ),
      ],
    ),
  );
}

Widget _partnerProducts(Map r) => Column(
  children: [
    for (final p in r['products'] ?? [])
      ListTile(
        leading: SizedBox.square(
          dimension: 46,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(8),
            child: '${p['imageUrl']}'.startsWith('https://')
                ? Image.network(
                    p['imageUrl'],
                    fit: BoxFit.contain,
                    cacheWidth: 140,
                    errorBuilder: (_, __, ___) =>
                        const Icon(Icons.inventory_2_outlined),
                  )
                : const Icon(Icons.inventory_2_outlined),
          ),
        ),
        title: Text(
          p['name'] ?? 'Product',
          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
        ),
        subtitle: Text("${p['packaging'] ?? ''} · Qty ${p['quantity']}"),
      ),
  ],
);
