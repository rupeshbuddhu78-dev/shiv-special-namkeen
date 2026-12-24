import { Order, User, Product } from './models.js';

const same = (a,b) => !!a && String(a) === String(b);
const day = d => new Date(new Date(d).getTime()+19800000).toISOString().slice(0,10);
const valid = s => !s || (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && day(s) === s);

// Keep every recorded assignment, but count completion only for the current partner. Delivery and reverse pickup may belong to different partners.
export function partnerRows(order, id, from='', to='') {
  const rows = [];
  const r = order.returnRequest || {};
  const events = order.statusHistory || [];
  function add(kind, assigned, done, status, end, current) {
    const inRange = at => at ? (!from || day(at)>=from) && (!to || day(at)<=to) : !from && !to;
    const cash = order.cashCollection;
    const collected = current && kind==='Delivery' && order.paymentMethod==='cod' && cash?.confirmed===true &&
      same(cash.confirmedBy,id) && inRange(cash.confirmedAt);
    if (![assigned,done,end].some(at=>at && inRange(at)) && !collected && (from||to)) return;
    rows.push({kind,orderNo:order.orderNo,status,assigned,done,end,
      completed:!!done && inRange(done), amount:order.totalPaise,method:order.paymentMethod,
      codPaise:collected ? cash.amountPaise || 0 : 0,
      pending:current && !done && status!=='cancelled' && inRange(assigned)});
  }
  for (const pickup of [false,true]) {
    const current = same(pickup?r.pickupAgent:order.deliveryAgent,id);
    const history = (pickup?r.events||[]:events).filter(e=>e.status===(pickup?'pickup_assigned':'assigned'));
    const matches = history.filter(e=>same(e.partner,id));
    if (!current && !matches.length) continue;
    const kind = pickup ? 'Pickup' : 'Delivery';
    for (const event of matches) {
      const next = history[history.indexOf(event)+1];
      if (next || !current) {
        add(kind,event.at || null,null,'reassigned',next?.at || null,false);
      }
    }
    if (!current) continue;
    const assigned = history.at(-1)?.at || null;
    const done = (pickup ? r.pickupAt : order.deliveredAt) || null;
    const end = pickup ? r.receivedAt : events.find(e=>e.status==='cancelled')?.at;
    add(kind,assigned,done,pickup ? r.status : order.status,end || null,true);
  }
  return rows;
}

export async function partnerReport(req,res) {
  const {id}=req.params;
  const {from='',to='',page='1'}=req.query;
  if (!/^[a-f\d]{24}$/i.test(id) || !valid(from) || !valid(to) || (from && to && from>to) ||
      !/^[1-9]\d{0,5}$/.test(page)) return res.status(400).json({error:'Invalid partner, date range or page'});
  try {
    const user=await User.findOne({_id:id,role:'delivery'}).select('_id name').lean();
    if(!user) return res.status(404).json({error:'Partner not found'});
    const summary={deliveries:0,pickups:0,pending:0,codPaise:0,total:0};
    const start=(Number(page)-1)*25, items=[];
    const cursor=Order.find({$or:[{deliveryAgent:id},{'returnRequest.pickupAgent':id},
      {'statusHistory.partner':id},{'returnRequest.events.partner':id}]})
      .select('items.product items.name items.quantity items.packaging items.imageUrl items.imageUrls orderNo status deliveryAgent deliveredAt paymentMethod totalPaise cashCollection statusHistory returnRequest.events returnRequest.pickupAgent returnRequest.status returnRequest.pickupAt returnRequest.receivedAt')
      .sort({createdAt:-1,_id:-1}).lean().cursor();
    for await (const order of cursor) {
      for(const row of partnerRows(order,id,from,to)) {
        if(row.completed) summary[row.kind==='Delivery'?'deliveries':'pickups']++;
        if(row.pending) summary.pending++;
        summary.codPaise+=row.codPaise;
        if(summary.total>=start && items.length<25) items.push({...row,products:(order.items||[]).map(i=>({
          product:i.product,name:i.name,quantity:i.quantity,packaging:i.packaging,imageUrl:i.imageUrl||i.imageUrls?.[0]||''
        }))});
        summary.total++;
      }
    }
    // Prefer historical images. Resolve missing photos for this page only.
    const lines=items.flatMap(row=>row.products);
    const missing=[...new Set(lines.filter(i=>!i.imageUrl && i.product).map(i=>String(i.product)))];
    const photos=new Map();
    if(missing.length){
      const catalog=await Product.find({_id:{$in:missing}}).select('imageUrl imageUrls').lean();
      for(const p of catalog) photos.set(String(p._id),p.imageUrl||p.imageUrls?.[0]);
    }
    for(const line of lines){
      line.imageUrl ||= photos.get(String(line.product)) || '';
      delete line.product;
    }
    res.json({name:user.name,summary,items,hasMore:summary.total>start+items.length});
  } catch { res.status(500).json({error:'Unable to load partner history'}); }
}
