const API='https://api.shivspecialnamkeen.tech/api';const state={token:localStorage.getItem('shiv_token'),user:JSON.parse(localStorage.getItem('shiv_user')||'null'),products:[],cart:JSON.parse(localStorage.getItem('shiv_cart')||'[]'),locations:[],coupons:[],otpRequest:null,phoneVerified:false,cashfreePrepared:null};
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const money=p=>`₹${(Number(p||0)/100).toLocaleString('en-IN',{maximumFractionDigits:2})}`;
const idOf=x=>x?.id||x?._id;
function toast(message,error=false){const el=document.createElement('div');el.className='toast'+(error?' error':'');el.textContent=message;$('#toast-root').append(el);setTimeout(()=>el.classList.add('leaving'),3200);setTimeout(()=>el.remove(),3700)}
async function api(path,options={}){const headers={'Content-Type':'application/json',...(state.token?{Authorization:`Bearer ${state.token}`}:{})};const r=await fetch(API+path,{...options,headers:{...headers,...(options.headers||{})}});let d={};try{d=await r.json()}catch{}if(!r.ok)throw Error(d.error||d.message||`Request failed (${r.status})`);return d}
function saveAuth(data){state.token=data.token;state.user=data.user;localStorage.setItem('shiv_token',state.token);localStorage.setItem('shiv_user',JSON.stringify(state.user));updateAuthButton()}
function clearAuth(){state.token=null;state.user=null;localStorage.removeItem('shiv_token');localStorage.removeItem('shiv_user');updateAuthButton()}
function updateAuthButton(){$('#auth-btn').textContent=state.user?`Hi, ${String(state.user.name||'there').split(' ')[0]}`:'Sign in';$('#cart-count').textContent=state.cart.reduce((a,x)=>a+x.quantity,0)}
function openModal(id){$('#'+id).classList.add('open');document.body.classList.add('modal-open')}function closeModal(id){$('#'+id).classList.remove('open');if(!document.querySelector('.modal-backdrop.open'))document.body.classList.remove('modal-open')}
function imageFor(p){return p.imageUrl||(p.imageUrls&&p.imageUrls[0])||''}
function productImages(p){const list=[...(p.imageUrls||[])];if(p.imageUrl&&!list.includes(p.imageUrl))list.unshift(p.imageUrl);return list.filter(Boolean)}
function dealFor(product){
 return product?.deals?.[state.user?.role||'customer'];
}
function dealLabel(product,compact){
 const rule=dealFor(product);
 if(!rule)return '';
 const percent=Number((rule.offPaise*100/rule.minPaise).toFixed(1));
 return compact?`<span class="instant-tag">Up to ${percent}% off</span>`:
  `<button class="instant-banner" type="button" data-instant><b>Save ${money(rule.offPaise)}</b> on ${money(rule.minPaise)}+ of this product · Choose pack ↓</button>`;
}
function cartSavings(){
 const grouped=new Map();
 for(const line of state.cart)grouped.set(line.productId,(grouped.get(line.productId)||0)+line.unitPricePaise*line.quantity);
 let savings=0;
 for(const [id,total] of grouped){
   const rule=dealFor(state.products.find(p=>idOf(p)===id));
   if(rule && total>=rule.minPaise)savings+=rule.offPaise;
 }
 return savings;
}
function renderProducts(){const q=($('#product-search').value||'').toLowerCase();const cat=$('#category-filter').value;const ps=state.products.filter(p=>(!q||`${p.name} ${p.description||''}`.toLowerCase().includes(q))&&(cat==='all'||p.category===cat));if(!ps.length){$('#product-grid').innerHTML=state.products.length?'<div class="empty-state">No namkeen found for this search.</div>':'<div class="empty-state">The customer shop is being prepared — customer catalogue products will appear here soon. <br><small>Retailer catalogue items are visible after signing in with a seller account.</small></div>';return}$('#product-grid').innerHTML=ps.map(p=>{const packs=(p.packaging||[]).filter(x=>x.enabled!==false);const pack=packs[0];const images=productImages(p);return `<article class="product-card" data-product="${idOf(p)}"><div class="product-gallery" data-gallery="${idOf(p)}"><div class="product-image">${dealLabel(p,true)}${images.length?images.map((img,i)=>`<img class="gallery-image ${i===0?'active':''}" src="${img}" alt="${p.name} ${i+1}" loading="lazy" />`).join(''):' '}<span class="product-tag">${p.category||'Shiv favourite'}</span>${images.length>1?`<button class="gallery-arrow gallery-prev" data-gallery-prev="${idOf(p)}" aria-label="Previous photo">‹</button><button class="gallery-arrow gallery-next" data-gallery-next="${idOf(p)}" aria-label="Next photo">›</button>`:''}</div>${images.length>1?`<div class="gallery-dots">${images.map((_,i)=>`<button class="gallery-dot ${i===0?'active':''}" data-gallery-dot="${idOf(p)}" data-index="${i}" aria-label="Photo ${i+1}"></button>`).join('')}</div>`:''}</div><div class="product-body"><h3>${p.name}</h3>${dealLabel(p,false)}<p>${p.description||'A crunchy, delicious Shiv Special classic.'}</p><div class="pack-row">${packs.map((x,i)=>`<button class="pack-btn ${i===0?'active':''}" data-pack="${x.name}" data-price="${x.pricePaise}" data-units="${x.units}">${x.name}</button>`).join('')}</div><div class="product-bottom"><div class="price">${money(pack?.pricePaise)}<small>per ${pack?.name||'pack'}</small></div><button class="add-btn" data-add="${idOf(p)}" aria-label="Add ${p.name}">+</button></div></div></article>`}).join('');$$('.pack-btn').forEach(b=>b.onclick=()=>{b.parentElement.querySelectorAll('.pack-btn').forEach(x=>x.classList.remove('active'));b.classList.add('active');const card=b.closest('.product-card');card.querySelector('.price').innerHTML=`${money(b.dataset.price)}<small>per ${b.dataset.pack}</small>`});$$('[data-add]').forEach(b=>b.onclick=()=>{const card=b.closest('.product-card'),pack=card.querySelector('.pack-btn.active'),p=state.products.find(x=>idOf(x)===b.dataset.add);addCart(p,pack.dataset.pack)});$$('[data-instant]').forEach(b=>b.onclick=()=>b.closest('.product-card').querySelector('.pack-btn')?.focus());bindGalleries()}
function bindGalleries(){$$('[data-gallery-next],[data-gallery-prev],[data-gallery-dot]').forEach(el=>el.onclick=()=>{const gallery=el.closest('[data-gallery]'),imgs=[...gallery.querySelectorAll('.gallery-image')],dots=[...gallery.querySelectorAll('.gallery-dot')];let current=imgs.findIndex(x=>x.classList.contains('active'));let next=el.dataset.galleryNext?current+1:el.dataset.galleryPrev?current-1:Number(el.dataset.index);next=(next+imgs.length)%imgs.length;imgs.forEach((x,i)=>x.classList.toggle('active',i===next));dots.forEach((x,i)=>x.classList.toggle('active',i===next))})}
async function loadProducts(){try{const d=await api(state.token?'/products':'/products/public');state.products=Array.isArray(d)?d:(d.products||d.data||[]);const cats=[...new Set(state.products.map(p=>p.category).filter(Boolean))];$('#category-filter').innerHTML='<option value="all">All categories</option>'+cats.map(c=>`<option>${c}</option>`).join('');renderProducts()}catch(e){$('#product-grid').innerHTML='<div class="empty-state">Catalog is taking a short break. Please refresh in a moment.</div>';toast(e.message,true)}}
function addCart(p,packaging){const pack=p.packaging.find(x=>x.name===packaging);const found=state.cart.find(x=>x.productId===idOf(p)&&x.packaging===packaging);if(found)found.quantity++;else state.cart.push({productId:idOf(p),name:p.name,image:imageFor(p),packaging,quantity:1,unitPricePaise:pack.pricePaise});persistCart();renderCart();toast(`✅ ${p.name} added — basket: ${state.cart.reduce((a,x)=>a+x.quantity,0)} item${state.cart.reduce((a,x)=>a+x.quantity,0)===1?'':'s'}`)}
function persistCart(){localStorage.setItem('shiv_cart',JSON.stringify(state.cart));updateAuthButton()}
function renderCart(){const lines=$('#cart-lines');if(!state.cart.length){lines.innerHTML='<div class="empty-state">Your basket is waiting for something delicious.</div>';$('#cart-total').textContent='₹0';return}lines.innerHTML=state.cart.map((x,i)=>`<div class="cart-line"><div class="cart-line-img">${x.image?`<img src="${x.image}" style="width:100%;height:100%;object-fit:cover;border-radius:12px" />`:''}</div><div style="flex:1"><h4>${x.name}</h4><small>${x.packaging} • ${money(x.unitPricePaise)}</small><div class="qty"><button data-qty="${i}" data-change="-1">−</button><b>${x.quantity}</b><button data-qty="${i}" data-change="1">+</button><button data-remove="${i}" style="margin-left:auto;color:#b33b42;background:transparent">Remove</button></div></div></div>`).join('');const saving=cartSavings(),total=state.cart.reduce((a,x)=>a+x.unitPricePaise*x.quantity,0)-saving;
if(saving)lines.insertAdjacentHTML('beforeend',`<div class="instant-banner">Product savings − ${money(saving)}</div>`);
$('#cart-total').textContent=money(total);$('#checkout-total').textContent=money(total);$$('[data-qty]').forEach(b=>b.onclick=()=>{state.cart[+b.dataset.qty].quantity+=+b.dataset.change;if(state.cart[+b.dataset.qty].quantity<1)state.cart.splice(+b.dataset.qty,1);persistCart();renderCart()});$$('[data-remove]').forEach(b=>b.onclick=()=>{state.cart.splice(+b.dataset.remove,1);persistCart();renderCart()})}
function requireLogin(){if(!state.user){openModal('auth-modal');return false}return true}
async function login(){try{const d=await api('/auth/login',{method:'POST',body:JSON.stringify({phone:$('#login-phone').value.trim(),password:$('#login-password').value})});saveAuth(d);if(d.user?.role==='admin')return location.replace('/admin.html');await loadProducts();closeModal('auth-modal');toast(d.pending?'Your account is awaiting admin approval.':'Welcome back!');if(location.hash==='#orders')loadDashboard()}catch(e){toast(e.message,true)}}
async function sendOtp(){try{const d=await api('/auth/otp/send',{method:'POST',body:JSON.stringify({destination:$('#reg-phone').value.trim()})});state.otpRequest=d.requestId;$('#otp-row').classList.remove('hidden');toast('OTP sent to your phone')}catch(e){toast(e.message,true)}}
async function verifyOtp(){try{const d=await api('/auth/otp/verify',{method:'POST',body:JSON.stringify({destination:$('#reg-phone').value.trim(),requestId:state.otpRequest,otp:$('#reg-otp').value.trim()})});state.phoneVerified=d.verified;state.phoneVerificationToken=d.phoneVerificationToken;toast('Phone verified successfully')}catch(e){toast(e.message,true)}}
function fillLocations(){const states=state.locations||[];$('#reg-state').innerHTML=states.map(x=>`<option value="${x.state}">${x.state}</option>`).join('');const updateDistrict=()=>{const s=states.find(x=>x.state===$('#reg-state').value);$('#reg-district').innerHTML=(s?.districts||[]).filter(x=>x.enabled).map(x=>`<option>${x.name}</option>`).join('');updateBlocks()};const updateBlocks=()=>{const s=states.find(x=>x.state===$('#reg-state').value),d=s?.districts?.find(x=>x.name===$('#reg-district').value);$('#reg-block').innerHTML=(d?.blocks||[]).filter(x=>x.enabled).map(x=>`<option>${x.name}</option>`).join('')};if($('#reg-role').value==='customer')$('#reg-state').insertAdjacentHTML('afterbegin','<option selected value="">Choose state</option>');$('#reg-state').onchange=updateDistrict;$('#reg-district').onchange=updateBlocks;updateDistrict();const areas=['Samastipur','Kalyanpur','Warisnagar','Khanpur','Pusa','Tajpur','Morwa','Patori','Mohiuddinagar','Vidyapatinagar','Dalsinghsarai','Ujiarpur','Bibhutipur','Rosera','Singhia','Shivajinagar','Hasanpur','Bithan','Sarairanjan','Musri Gharari'];$('#reg-area').innerHTML=areas.map(x=>`<option>${x}</option>`).join('')}
function updateRegistrationFields(){if(state.locations?.length)fillLocations();const role=$('#reg-role').value;$('#reg-location-fields').classList.remove('hidden');$('#reg-area').closest('label').hidden=role==='customer';$('#reg-approval-note').textContent=role==='customer'?'Customer accounts are active immediately. No admin approval is needed.':'Seller and delivery accounts are created pending admin approval.'}
async function loadLocations(){try{const d=await api('/locations');state.locations=d.locations||[];fillLocations()}catch{}}
async function loadCoupons(){if(!state.token||!['retailer','customer'].includes(state.user?.role))return;try{const d=await api('/coupons/available');state.coupons=d.coupons||[]}catch{state.coupons=[]}}
function couponText(c){const discount=money(c.discountPaise);const minimum=c.minOrderPaise?` · Min order ${money(c.minOrderPaise)}`:'';return `${discount} off${minimum}`}
function renderCouponCards(target,clickable=true){const el=$(target);if(!el)return;if(!state.coupons.length){el.innerHTML='<div class="empty-state coupon-empty">No active coupons right now. New rewards will appear here.</div>';return}el.innerHTML=state.coupons.map(c=>`<div class="coupon-card"><div><b>${c.code}</b><span>${c.name||'Special offer'}</span><small>${couponText(c)}</small></div>${clickable?`<button class="btn btn-outline coupon-use" data-coupon="${c.code}">Use</button>`:''}</div>`).join('');el.querySelectorAll('.coupon-use').forEach(b=>b.onclick=()=>{const input=$('#coupon-code');if(input){input.value=b.dataset.coupon;toast(`${b.dataset.coupon} added to your order`);closeModal('checkout-modal');openModal('checkout-modal')}})}
function accountNav(view){$$('[data-account-view]').forEach(b=>b.classList.toggle('active',b.dataset.accountView===view));const title=view==='account'?'Account details':view==='coupons'?'My coupons':'My orders';$('#dashboard-title').textContent=title;history.replaceState(null,'',`#${view==='orders'?'orders':view}`)}
async function loadRetailerPage(view='orders'){await loadCoupons();const d=await api('/orders');const orders=Array.isArray(d)?d:(d.orders||d.items||[]);accountNav(view);const content=$('#dashboard-content');if(view==='account'){content.innerHTML=retailerProfile()+supportCardHtml()+`<div class="dashboard-note">Keep your delivery details updated so every fresh order reaches you smoothly.</div>`;$('#save-profile').onclick=saveProfile;return}if(view==='coupons'){content.innerHTML='<div class="page-intro"><span class="eyebrow">Save on every crunch</span><h3>Coupons & rewards</h3><p>Use an available coupon at checkout. Scratch rewards from eligible online orders also appear here.</p></div><div class="coupon-list" id="account-coupons"></div>';renderCouponCards('#account-coupons');return}content.innerHTML='<div class="page-intro"><span class="eyebrow">Order history</span><h3>Your fresh orders</h3><p>Track every order, payment and return from one simple page. Returns are available for 7 days after delivery.</p></div>'+webOrdersHtml(orders);bindWebReturnButtons()}
async function register(){if(!state.phoneVerified)return toast('Please verify your phone with OTP first',true);try{const body={name:$('#reg-name').value.trim(),phone:$('#reg-phone').value.trim(),phoneVerificationToken:state.phoneVerificationToken,password:$('#reg-password').value,address:$('#reg-address').value.trim(),...($('#reg-role').value==='customer'&&!$('#reg-state').value?{}:{...($('#reg-role').value==='customer'?{}:{area:$('#reg-area').value}),state:$('#reg-state').value,district:$('#reg-district').value,block:$('#reg-block').value}),role:$('#reg-role').value,city:$('#partner-city').value.trim()};const d=await api('/auth/register',{method:'POST',body:JSON.stringify(body)});saveAuth(d);if(d.user?.role==='admin')return location.replace('/admin.html');await loadProducts();closeModal('auth-modal');toast(body.role==='customer'?'Customer account created and active. No approval is needed.':`${body.role==='delivery'?'Delivery':'Seller / Retailer'} account created. It needs admin approval before becoming active.`)}catch(e){toast(e.message,true)}}
async function saveProfile(){try{const d=await api('/users/me',{method:'PATCH',body:JSON.stringify({name:$('#profile-name').value.trim(),address:$('#profile-address').value.trim()})});state.user=d;localStorage.setItem('shiv_user',JSON.stringify(d));updateAuthButton();toast('Profile updated successfully')}catch(e){toast(e.message,true)}}
async function updateAdminOrder(id,status){try{await api(`/orders/${id}/status`,{method:'PATCH',body:JSON.stringify({status})});toast(`Order marked ${status}`);loadDashboard()}catch(e){toast(e.message,true)}}
function retailerProfile(){return `<div class="profile-card"><h3>${state.user.name||'Your account'}</h3><p>${state.user.phone||''} · ${state.user.role||'retailer'}</p><div class="profile-grid"><label>Name<input id="profile-name" value="${state.user.name||''}" /></label><label>Phone<input value="${state.user.phone||''}" disabled /></label><label style="grid-column:1/-1">Address<input id="profile-address" value="${state.user.address||''}" placeholder="Your delivery address" /></label></div><div class="account-actions"><button class="btn btn-primary" id="save-profile">Save profile</button><a class="btn btn-outline" href="#catalog">Continue shopping</a></div></div>`}
function adminOrderCard(o){const actions=(o.status==='confirmed')?`<div class="account-actions"><button class="btn btn-outline" data-admin-action="packed" data-order-id="${idOf(o)}">Mark packed</button><button class="btn btn-primary" data-admin-action="cancelled" data-order-id="${idOf(o)}">Cancel</button></div>`:o.status==='packed'?`<div class="account-actions"><button class="btn btn-primary" data-partner-task="dispatch" data-order-id="${idOf(o)}">Assign delivery</button></div>`:'';const rr=o.returnRequest||{};const returnActions=rr.status==='requested'?`<div class="account-actions"><button class="btn btn-primary" data-admin-return="accepted" data-order-id="${idOf(o)}">Accept return</button><button class="btn btn-outline" data-admin-return="rejected" data-order-id="${idOf(o)}">Reject return</button></div>`:'';const returnLine=refundTimelineHtml(o)+(rr.reason?'<p>'+escW(rr.reason)+'</p>':'');return `<div class="order-card"><div><h3>${o.orderNo||'Order'} <span class="status ${o.status||''}">${(o.status||'pending').replace('_',' ')}</span></h3><p>${(o.items||[]).map(x=>`${x.quantity} × ${x.name}${x.nonRefundable===true?' <em class="nr-item">(non-refundable)</em>':''}`).join(', ')}</p><small><b>${o.retailer?.role==='retailer'?'Seller':o.retailer?.role==='customer'?'Customer':'Buyer'}</b> · ${escW(o.retailer?.name||'—')} · ${telLinkHtml(o.retailer?.phone)} · ${new Date(o.createdAt||Date.now()).toLocaleDateString('en-IN')} · ${o.paymentMethod==='upi'?'Cashfree UPI':'Cash on delivery'}</small>${returnLine}</div><div><strong>${money(o.totalPaise)}</strong>${actions}${returnActions}${['confirmed','assigned','dispatched'].includes(o.status)?partnerBtn(o,'dispatch'):''}${rr.status==='accepted'?partnerBtn(o,'pickup'):''}</div></div>`}
async function loadDashboard(view=location.hash==='#account'?'account':location.hash==='#coupons'?'coupons':'orders'){if(!requireLogin())return;if(['retailer','customer'].includes(state.user.role)){await loadRetailerPage(view);$('#orders').style.display='block';$('#orders').scrollIntoView({behavior:'smooth'});return;}$('#orders').style.display='block';$('#orders').scrollIntoView({behavior:'smooth'});const content=$('#dashboard-content');content.innerHTML='<div class="loading-card">Loading account…</div>';try{if(state.user.role==='admin'){const [orders,summary,products,pending,deletionData,supportData]=await Promise.all([api('/orders'),api('/admin/dashboard-summary'),api('/products'),api('/admin/accounts/pending'),api('/admin/deletion-requests'),api('/support-contact')]);const deletionRequests=deletionData.requests||deletionData||[];state.supportContact={phone:supportData.phone||'9835638346',email:supportData.email||''};content.innerHTML=`<div class="admin-grid"><div class="stat-card"><small>Catalog products</small><strong>${summary.productCount??products.length}</strong></div><div class="stat-card"><small>Total orders</small><strong>${summary.orderCount??orders.length}</strong></div><div class="stat-card"><small>Available stock units</small><strong>${summary.stockUnits??0}</strong></div></div><div class="admin-toolbar"><button class="dashboard-tab active" data-admin-tab="orders">Orders (${orders.length})</button><button class="dashboard-tab" data-admin-tab="pending">Pending accounts (${pending.length})</button><button class="dashboard-tab" data-admin-tab="products">Products (${products.length})</button><button class="dashboard-tab" data-admin-tab="deletion">Deletion requests (${deletionRequests.length})</button><button class="dashboard-tab" data-admin-tab="refunds">Refunds</button><button class="dashboard-tab" data-admin-tab="partners">Delivery reports</button><button class="dashboard-tab" data-admin-tab="pickups">Return pickups</button><button class="dashboard-tab" data-admin-tab="finance">Finance</button><button class="dashboard-tab" data-admin-tab="support">Support contact</button></div><div id="admin-view" class="dashboard-note"></div>`;const view=$('#admin-view');const renderAdmin=(tab='orders')=>{ $$('.dashboard-tab').forEach(x=>x.classList.toggle('active',x.dataset.adminTab===tab)); if(tab==='partners')return partnerPanel(view);if(tab==='pickups')return pickupList(view);if(tab==='orders')view.innerHTML=`<b>Order queue</b><div class="order-list" style="margin-top:15px">${orders.map(adminOrderCard).join('')||'No orders yet.'}</div>`;if(tab==='pending')view.innerHTML=`<b>Accounts waiting for approval</b><div class="order-list" style="margin-top:15px">${pending.map(a=>`<div class="order-card"><div><h3>${a.name}</h3><p>${a.phone} · ${a.role} · ${a.area||'Area not set'}</p></div><div class="account-actions"><button class="btn btn-primary" data-approve-id="${idOf(a)}">Approve</button><button class="btn btn-outline" data-reject-id="${idOf(a)}">Reject</button></div></div>`).join('')||'No pending accounts.'}</div>`;if(tab==='products')view.innerHTML=`<b>Product inventory</b><div class="order-list" style="margin-top:15px">${products.map(p=>`<div class="order-card"><div><h3>${p.name}</h3><p>${p.category||'Namkeen'} · ${(p.packaging||[]).length} package options</p></div><span class="status ${p.inStock===false?'cancelled':'confirmed'}">${p.inStock===false?'Out of stock':'In stock'}</span></div>`).join('')}</div>`;if(tab==='deletion')view.innerHTML=`<b>Account deletion requests</b><div class="muted" style="margin:6px 0 4px">Retailer, customer and delivery requests to delete their account and data. Accept permanently deletes the account and personal data; order history is anonymised.</div><div class="order-list" style="margin-top:15px">${deletionRequests.map(a=>`<div class="order-card"><div><h3>${escW(a.name||'Account')}</h3><p>${telLinkHtml(a.phone)} · ${escW(a.role||'user')}</p><small>Requested ${new Date(a.deletionRequest?.requestedAt||Date.now()).toLocaleDateString('en-IN')}</small></div><div class="account-actions"><button class="btn btn-outline" data-del-reject="${idOf(a)}">Reject</button><button class="btn btn-primary" style="background:#b33b42" data-del-accept="${idOf(a)}">Accept & delete</button></div></div>`).join('')||'<div class="empty-state">No pending deletion requests right now.</div>'}</div>`;if(tab==='support')view.innerHTML=`<b>Customer support contact</b><div class="muted" style="margin:6px 0 4px">Ye phone number aur email app aur website ke "Customer support" section mein dikhega. Call button direct phone dialer kholta hai.</div><div class="web-support-form" style="margin-top:15px"><label>Support phone number<input id="support-phone" value="${escW(state.supportContact.phone)}"></label><label>Support email (optional)<input id="support-email" value="${escW(state.supportContact.email)}" placeholder="support@example.com"></label><button class="btn btn-primary" data-save-support>Save support contact</button></div>`;if(tab==='refunds'){view.innerHTML='<div id="web-refund-manager"></div>';renderWebRefundManager()}if(tab==='finance'){view.innerHTML='<div id="web-finance-manager"></div>';renderWebFinance()};};renderAdmin();bindAdminPanelActions();$$('[data-admin-tab]').forEach(b=>b.onclick=()=>{renderAdmin(b.dataset.adminTab);bindAdminPanelActions()});$$('[data-admin-action]').forEach(b=>b.onclick=()=>updateAdminOrder(b.dataset.orderId,b.dataset.adminAction));$$('[data-approve-id]').forEach(b=>b.onclick=async()=>{try{await api(`/admin/accounts/${b.dataset.approveId}/approve`,{method:'PATCH'});toast('Account approved');loadDashboard()}catch(e){toast(e.message,true)}});$$('[data-reject-id]').forEach(b=>b.onclick=async()=>{try{await api(`/admin/accounts/${b.dataset.rejectId}/reject`,{method:'PATCH'});toast('Account rejected');loadDashboard()}catch(e){toast(e.message,true)}});
$$('[data-del-accept]').forEach(b=>b.onclick=async()=>{if(!confirm('Ye account aur uska personal data permanently delete ho jayega. Order history anonymised rahegi. Continue?'))return;try{await api(`/admin/deletion-requests/${b.dataset.delAccept}/accept`,{method:'PATCH'});toast('Account deleted and data removed');loadDashboard()}catch(e){toast(e.message,true)}});
$$('[data-del-reject]').forEach(b=>b.onclick=async()=>{if(!confirm('Deletion request reject karein? User dobara request kar sakta hai.'))return;try{await api(`/admin/deletion-requests/${b.dataset.delReject}/reject`,{method:'PATCH'});toast('Deletion request rejected');loadDashboard()}catch(e){toast(e.message,true)}});
$$('[data-admin-return]').forEach(b=>b.onclick=()=>adminReturnReview(b.dataset.orderId,b.dataset.adminReturn));
$$('[data-save-support]').forEach(b=>b.onclick=async()=>{try{const d=await api('/admin/support-contact',{method:'PUT',body:JSON.stringify({phone:document.getElementById('support-phone').value.trim(),email:document.getElementById('support-email').value.trim()})});state.supportContact={phone:d.phone,email:d.email};toast('Support contact saved');loadDashboard()}catch(e){toast(e.message,true)}})}else{const d=await api('/orders');const orders=Array.isArray(d)?d:(d.orders||d.items||[]);content.innerHTML=retailerProfile()+`<div class="dashboard-note" style="margin-bottom:20px">Track every fresh order from here.</div><div class="order-list">${orders.map(orderCard).join('')||'<div class="empty-state">No orders yet. Your next crunch is one click away.</div>'}</div>`;$('#save-profile').onclick=saveProfile}}catch(e){content.innerHTML=`<div class="empty-state">${e.message}</div>`}}
function orderCard(o){return `<div class="order-card"><div><h3>${o.orderNo||'Order'} <span class="status ${o.status||''}">${(o.status||'pending').replace('_',' ')}</span></h3><p>${(o.items||[]).map(x=>`${x.quantity} × ${x.name}`).join(', ')}</p><small>${new Date(o.createdAt||Date.now()).toLocaleDateString('en-IN')} · ${o.paymentMethod==='upi'?'Cashfree UPI':'Cash on delivery'}</small></div><strong>${money(o.totalPaise)}</strong></div>`}
async function checkout(){if(!requireLogin())return;renderCart();if(!['retailer','customer'].includes(state.user.role))return toast('Please use a customer or seller account to place orders.',true);if(!state.cart.length)return toast('Your basket is empty',true);const upiCard=$('input[name=payment][value=upi]').closest('.payment-card');upiCard.classList.add('checking');try{const config=await api('/payments/config');upiCard.classList.toggle('disabled',!config.enabled);upiCard.querySelector('input').disabled=!config.enabled;upiCard.querySelector('small').textContent=config.enabled?(config.environment==='production'?'Live online payment via Cashfree':'Secure payment via Cashfree'):'Online payment is temporarily unavailable';if(!config.enabled&&upiCard.querySelector('input').checked){upiCard.querySelector('input').checked=false;upiCard.classList.remove('selected');const cod=$('input[name=payment][value=cod]');cod.checked=true;cod.closest('.payment-card').classList.add('selected')}}catch(e){upiCard.classList.add('disabled');upiCard.querySelector('input').disabled=true;upiCard.querySelector('small').textContent='Could not check payment availability';toast(e.message,true)}finally{upiCard.classList.remove('checking')}await loadCoupons();renderCouponCards('#checkout-coupons');syncPaymentAction();openModal('checkout-modal')}
function syncPaymentAction(){const online=document.querySelector('input[name=payment]:checked')?.value==='upi';$('#place-order').innerHTML=online?(state.cashfreePrepared?'Open secure payment page <span>→</span>':'Prepare secure payment <span>→</span>'):'Place order <span>→</span>'}
async function verifyReturnedCashfree(){const params=new URLSearchParams(location.search);const returnedOrder=params.get('order_id');const isCashfreeReturn=params.get('cashfree_return')==='1'||Boolean(returnedOrder);if(returnedOrder)localStorage.setItem('shiv_pending_cashfree_order',returnedOrder);const pending=localStorage.getItem('shiv_pending_cashfree_order');if((!isCashfreeReturn&&!pending)||!pending||!state.token)return;try{const order=await api('/payments/cashfree/verify',{method:'POST',body:JSON.stringify({orderId:pending})});if(order.paid!==true)throw Error('Payment is still being verified. Please do not pay again.');localStorage.removeItem('shiv_pending_cashfree_order');state.cashfreePrepared=null;state.cart=[];persistCart();toast(`Payment confirmed for ${order.orderNo||order.order?.orderNo||'your order'}`);loadDashboard()}catch(e){const message=e.message||'Payment status is not confirmed yet';if(/not completed yet|ACTIVE|pending/i.test(message)){toast('Payment is not completed yet. If you did not finish the Cashfree payment, select UPI via Cashfree and try again.');}else toast(`Payment verification: ${message}`,true)}finally{history.replaceState(null,'',location.pathname+location.hash)}}
async function placeOrder(){
 const button=$('#place-order'),payment=document.querySelector('input[name="payment"]:checked').value;
 if(button.disabled)return;
 if(payment==='upi'&&state.cashfreePrepared){
  const prepared=state.cashfreePrepared;
  if(!['production','sandbox'].includes(String(prepared.session.environment||'').toLowerCase()))return toast('Cashfree payment mode is unavailable. Please contact support.',true);
  if(typeof window.Cashfree!=='function')return toast('Cashfree SDK did not load. Refresh the page and try again.',true);
  button.disabled=true;button.textContent='Opening Cashfree…';
  try{
   const cashfree=Cashfree({mode:prepared.session.environment==='sandbox'?'sandbox':'production'});
   // Launch synchronously from this fresh tap before any network wait; mobile browsers
   // may block a hosted checkout opened after asynchronous order/session requests.
   const checkoutPromise=cashfree.checkout({paymentSessionId:prepared.session.paymentSessionId,redirectTarget:'_self'});
   const result=await checkoutPromise;
   if(result?.error)throw Error(result.error.message||'Cashfree checkout could not open');
   if(result?.redirect){closeModal('checkout-modal');toast('Cashfree is handling the payment. Return here after completing it.');return}
   if(result?.paymentDetails){const paid=await api('/payments/cashfree/verify',{method:'POST',body:JSON.stringify({orderId:prepared.orderId})});if(paid.paid!==true)throw Error('Payment is still being verified. Please do not pay again.');localStorage.removeItem('shiv_pending_cashfree_order');state.cashfreePrepared=null;state.cart=[];persistCart();renderCart();closeModal('checkout-modal');toast(`Payment confirmed for ${paid.orderNo||paid.order?.orderNo||'your order'}`);loadDashboard()}
  }catch(e){try{const cleanup=await api('/payments/cashfree/cancel',{method:'POST',body:JSON.stringify({orderId:prepared.orderId})});if(cleanup.ok&&!cleanup.paymentPending&&!cleanup.paid){localStorage.removeItem('shiv_pending_cashfree_order');state.cashfreePrepared=null}else if(cleanup.paymentPending)toast(cleanup.message||'Payment is still being verified. Do not pay again.',true)}catch{}toast(e.message,true)}
  finally{button.disabled=false;syncPaymentAction()}
  return;
 }
 button.disabled=true;button.textContent=payment==='upi'?'Preparing checkout…':'Please wait…';let order=null;
 try{
  if(payment==='upi'){
   if(typeof window.Cashfree!=='function')throw Error('Cashfree SDK did not load. Check your internet connection or allow sdk.cashfree.com, then refresh.');
   const availability=await api('/payments/config');if(!availability.enabled)throw Error('Cashfree online payments are unavailable right now. Please use cash on delivery or contact support.');
  }
  const body={paymentMethod:payment,items:state.cart.map(x=>({productId:x.productId,packaging:x.packaging,quantity:x.quantity})),couponCode:$('#coupon-code').value.trim()};
  const quote=await api('/orders/quote',{method:'POST',body:JSON.stringify(body)});
  $('#checkout-total').textContent=money(quote.totalPaise);
  if(!confirm(`Product savings ${money(quote.productDiscountPaise)} · Coupon savings ${money(quote.discountPaise-quote.productDiscountPaise)}\nConfirm order for ${money(quote.totalPaise)}?`))return;
  body.expectedTotalPaise=quote.totalPaise;
  order=await api('/orders',{method:'POST',body:JSON.stringify(body)});
  if(payment==='upi'){
   const orderId=idOf(order);localStorage.setItem('shiv_pending_cashfree_order',orderId);
   const returnUrl=`${location.origin}/?cashfree_return=1&order_id=${encodeURIComponent(orderId)}`;
   const session=await api('/payments/cashfree/session',{method:'POST',body:JSON.stringify({orderId,returnUrl})});
   state.cashfreePrepared={orderId,session};syncPaymentAction();toast('Secure payment is ready. Tap “Open secure payment page” to continue.');return;
  }
  state.cart=[];persistCart();renderCart();closeModal('checkout-modal');closeDrawer();toast(`Order ${order.orderNo} placed successfully`);loadDashboard();
 }catch(e){
  if(order&&payment==='upi'){try{const cleanup=await api('/payments/cashfree/cancel',{method:'POST',body:JSON.stringify({orderId:idOf(order)})});if(cleanup.ok&&!cleanup.paymentPending&&!cleanup.paid)localStorage.removeItem('shiv_pending_cashfree_order');if(cleanup.paymentPending)toast(cleanup.message||'Payment is still being verified. Do not pay again.',true)}catch{}}
  toast(e.message,true)
 }finally{button.disabled=false;syncPaymentAction()}
}
function closeDrawer(){ $('#cart-drawer').classList.remove('open');$('#drawer-overlay').classList.remove('show')}
async function boot(){updateAuthButton();renderCart();await Promise.all([loadProducts(),loadLocations(),loadWebSupportContact()]);renderFooterSupport();if(state.token){try{state.user=await api('/users/me');if(state.user.role==='admin')return location.replace('/admin.html');localStorage.setItem('shiv_user',JSON.stringify(state.user));updateAuthButton();await verifyReturnedCashfree()}catch{clearAuth()}}}
$('#product-search').oninput=renderProducts;$('#category-filter').onchange=renderProducts;$('#cart-open').onclick=()=>{$('#cart-drawer').classList.add('open');$('#drawer-overlay').classList.add('show')};$('#drawer-overlay').onclick=closeDrawer;$('#checkout-btn').onclick=checkout;$('#place-order').onclick=placeOrder;$('#auth-btn').onclick=()=>state.user?(state.user.role==='admin'?location.assign('/admin.html'):(location.href='/account.html')):openModal('auth-modal');$('#reg-role').onchange=updateRegistrationFields;updateRegistrationFields();$('#login-submit').onclick=login;$('#send-otp').onclick=sendOtp;$('#verify-otp').onclick=verifyOtp;$('#register-submit').onclick=register;$('#forgot-btn').onclick=()=>toast('Please contact the admin to reset your password, or use the app reset flow.');$$('[data-account-view]').forEach(b=>b.onclick=()=>loadDashboard(b.dataset.accountView));$('#apply-coupon').onclick=()=>toast($('#coupon-code').value.trim()?'Coupon will be checked when you place the order.':'Enter or select a coupon first.',$('#coupon-code').value.trim()==='');$('#logout-btn').onclick=async()=>{try{await api('/auth/logout',{method:'POST'})}catch{}clearAuth();$('#orders').style.display='none';toast('Signed out safely')};$('#menu-btn').onclick=()=>$('#mobile-menu').classList.toggle('open');$$('[data-close]').forEach(b=>b.onclick=()=>closeModal(b.dataset.close));$$('[data-auth-tab]').forEach(b=>b.onclick=()=>{ $$('[data-auth-tab]').forEach(x=>x.classList.remove('active'));b.classList.add('active');$('#login-form').classList.toggle('hidden',b.dataset.authTab!=='login');$('#register-form').classList.toggle('hidden',b.dataset.authTab!=='register')});$$('.payment-card').forEach(c=>c.onclick=()=>{$$('.payment-card').forEach(x=>x.classList.remove('selected'));c.classList.add('selected');c.querySelector('input').checked=true;syncPaymentAction()});syncPaymentAction();window.addEventListener('hashchange',()=>{if(['#orders','#account','#coupons'].includes(location.hash))loadDashboard()});boot();

/* --- Shared web additions: escapes, call links, 7-day return window, support contact --- */
function escW(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function telLinkHtml(phone){const raw=String(phone||'').trim();if(!raw)return '';return `<a class="tel-link" href="tel:${raw.replace(/[^0-9+]/g,'')}">📞 ${escW(raw)}</a>`}
function returnStatusLabels(rr){
  const online=isOnlineRefundMethod(rr.refundMethod);
  const steps=online
    ?[['requested','Return Requested'],['accepted','Return Approved'],['picked_up','Product Picked Up'],['received','Product Received'],['refund_pending','Refund Initiated'],['refunded','Refund Successful']]
    :[['requested','Return Requested'],['accepted','Return Approved'],['picked_up','Product Picked Up'],['received','Product Received'],['paid','Cash Refund Completed']];
  if(rr.status==='rejected')return [{key:'requested',label:'Return Requested',state:'done'},{key:'rejected',label:'Return Rejected',state:'rejected'}];
  steps.splice(2,0,['pickup_assigned','Pickup Assigned']);
  const current=rr.status==='accepted'&&rr.pickupAgent?'pickup_assigned':rr.status;
  const pos=steps.findIndex(([k])=>k===current);
  return steps.map(([key,label],i)=>({key,label,state:i<pos?'done':i===pos?'current':'pending'}));
}
function isOnlineRefundMethod(m){return m==='online'||m==='upi'}
function refundTimelineHtml(o){
  const rr=o.returnRequest||{};
  if(!rr.status||rr.status==='none')return '';
  const steps=returnStatusLabels(rr);
  const tl=steps.map(s=>{
    const event=(rr.events||[]).findLast(e=>e.status===s.key);
    const time=event?.at?new Date(event.at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}):'';
    return `<div class="tl-step ${s.state}"><span class="tl-dot">${s.state==='pending'?'':s.state==='rejected'?'×':'✓'}</span><span class="tl-label">${s.label}<small>${escW(time)}</small></span></div>`;
  }).join('');
  const info=[`Refund amount: <b>${money(rr.refundAmountPaise||o.totalPaise)}</b>`,
    `Refund method: <b>${rr.refundMethod==='manual_review'?'Under manual review':(isOnlineRefundMethod(rr.refundMethod)?'Original payment method (automatic)':'Cash')}</b>`,
    rr.refundReference?`Refund reference: <b>${escW(rr.refundReference)}</b>`:'',
    `Status: <b>${escW(String(rr.status).replace(/_/g,' '))}</b>`].filter(Boolean).join(' · ');
  return `<div class="return-timeline">${tl}<div class="return-line">${info}</div>${rr.status==='refund_pending'?'<div class="return-line muted">Your refund is being processed to your original payment method. Bank credit time may vary.</div>':''}</div>`;
}
function returnInfoPanel(o){
  const timeline=refundTimelineHtml(o);
  if(timeline)return timeline;
  if(o.status!=='delivered')return '';
  if((o.items||[]).some(x=>x.nonRefundable===true))return `<div class="return-line nr">This order contains non-refundable items. Return and refund are not available for this order.</div>`;
  const delivered=new Date(o.deliveredAt||o.updatedAt||o.createdAt||Date.now());
  const age=Date.now()-delivered.getTime();
  if(age>7*864e5)return `<div class="return-line">The 7-day return window has expired. Return and cancel options are no longer available.</div>`;
  const daysLeft=Math.max(0,7-Math.floor(age/864e5));
  return `<div class="return-line ok"><span>Return window: ${daysLeft} day${daysLeft===1?'':'s'} left (until ${new Date(delivered.getTime()+7*864e5).toLocaleDateString('en-IN')})</span><button class="btn btn-outline" data-web-return="${escW(String(idOf(o)))}" data-web-return-order="${escW(JSON.stringify({totalPaise:o.totalPaise,paymentMethod:o.paymentMethod}))}">Return item</button></div>`;
}
 function webOrdersHtml(orders){return '<div class="order-list">'+(orders.map(o=>{const panel=returnInfoPanel(o);const check=o.status==='payment_pending'&&o.paymentMethod==='upi'?`<div class="account-actions"><button class="btn btn-primary" data-web-check-payment="${idOf(o)}">Check payment status</button></div>`:'';const inner=orderCard(o)+check;return panel?`<div class="order-wrap">${inner}${panel}</div>`:(check?`<div class="order-wrap">${inner}</div>`:orderCard(o))}).join('')||'<div class="empty-state">No orders yet. Your next crunch is one click away.</div>')+'</div>'}
 function bindWebReturnButtons(){$$('[data-web-return]').forEach(b=>b.onclick=()=>{let order=null;try{order=JSON.parse(b.dataset.webReturnOrder||'null')}catch{}openWebReturnModal(b.dataset.webReturn,order)});$$('[data-web-check-payment]').forEach(b=>b.onclick=async()=>{const btn=b;btn.disabled=true;const label=btn.textContent;btn.textContent='Verifying…';try{const paid=await api('/payments/cashfree/verify',{method:'POST',body:JSON.stringify({orderId:btn.dataset.webCheckPayment})});if(paid.paid===true){toast(`Payment confirmed for ${paid.orderNo||'your order'}`);loadRetailerPage('orders')}else throw Error('Payment is not confirmed yet.')}catch(e){btn.disabled=false;btn.textContent=label;toast(e.message||'Payment is still being verified. If money was deducted, please do not pay again.',true)}})}
function closeWebReturnModal(){document.getElementById('web-return-modal')?.remove()}
function openWebReturnModal(orderId,order){
  closeWebReturnModal();
  const refundAmount=order?money(order.totalPaise):'the paid amount';
  const paidOnline=order&&order.paymentMethod==='upi';
  const wrap=document.createElement('div');
  wrap.className='modal-backdrop open';wrap.id='web-return-modal';
  wrap.innerHTML=`<div class="modal checkout-modal"><button class="close-btn" data-close-web-return>×</button><span class="eyebrow">Return request</span><h2>Return this order?</h2><p class="muted">The return window is open for 7 days after delivery. Admin will review your request.</p><div class="refund-note">Eligible refund amount: <b>${refundAmount}</b></div><div class="refund-note muted">After verification, online refunds go to the original payment method. Cash refunds are confirmed by the admin.</div><label>Reason (optional)<textarea maxlength="500" id="web-return-reason" rows="3" placeholder="Why are you returning this order?"></textarea></label><button class="btn btn-primary full" id="web-return-submit">Send return request</button></div>`;
  document.body.append(wrap);
  wrap.querySelector('[data-close-web-return]').onclick=closeWebReturnModal;
  wrap.addEventListener('click',e=>{if(e.target===wrap)closeWebReturnModal()});
  wrap.querySelector('#web-return-submit').onclick=async()=>{
    const reason=wrap.querySelector('#web-return-reason').value.trim();
    try{
      await api(`/orders/${encodeURIComponent(orderId)}/return`,{method:'POST',body:JSON.stringify({reason})});
      closeWebReturnModal();toast('Return request sent to admin');loadDashboard();
    }catch(e){toast(e.message,true)}
  };
}
async function loadWebSupportContact(){try{const d=await api('/support-contact');state.supportContact={phone:d.phone||'9835638346',email:d.email||''}}catch{state.supportContact=state.supportContact||{phone:'9835638346',email:''}}}
function supportCardHtml(){const c=state.supportContact||{phone:'9835638346',email:''};return `<div class="profile-card support-card"><h3>Customer support</h3><p>Need help with an order? Call us directly or send an email. Support hours: 9 AM - 7 PM.</p><div class="account-actions"><a class="btn btn-primary" href="tel:${String(c.phone).replace(/[^0-9+]/g,'')}">Call ${escW(c.phone)}</a>${c.email?`<a class="btn btn-outline" href="mailto:${escW(c.email)}">${escW(c.email)}</a>`:''}</div></div>`}
function renderFooterSupport(){const f=$('#footer-support');if(!f)return;const c=state.supportContact||{phone:'9835638346',email:''};f.innerHTML=`<span>Customer support:</span><a href="tel:${String(c.phone).replace(/[^0-9+]/g,'')}">📞 ${escW(c.phone)}</a>${c.email?`<a href="mailto:${escW(c.email)}">✉ ${escW(c.email)}</a>`:''}`}
async function adminReturnReview(id,status){try{await api(`/orders/${id}/return/review`,{method:'PATCH',body:JSON.stringify({status})});toast(`Return ${status}`);loadDashboard()}catch(e){toast(e.message,true)}}
function bindAdminPanelActions(){
  $$('[data-admin-action]').forEach(b=>b.onclick=()=>updateAdminOrder(b.dataset.orderId,b.dataset.adminAction));
  $$('[data-admin-return]').forEach(b=>b.onclick=()=>adminReturnReview(b.dataset.orderId,b.dataset.adminReturn));
  $$('[data-del-accept]').forEach(b=>b.onclick=async()=>{if(!confirm('Ye account aur uska personal data permanently delete ho jayega. Order history anonymised rahegi. Continue?'))return;try{await api(`/admin/deletion-requests/${b.dataset.delAccept}/accept`,{method:'PATCH'});toast('Account deleted and data removed');loadDashboard()}catch(e){toast(e.message,true)}});
  $$('[data-del-reject]').forEach(b=>b.onclick=async()=>{if(!confirm('Deletion request reject karein? User dobara request kar sakta hai.'))return;try{await api(`/admin/deletion-requests/${b.dataset.delReject}/reject`,{method:'PATCH'});toast('Deletion request rejected');loadDashboard()}catch(e){toast(e.message,true)}});
  $$('[data-save-support]').forEach(b=>b.onclick=async()=>{try{const d=await api('/admin/support-contact',{method:'PUT',body:JSON.stringify({phone:document.getElementById('support-phone').value.trim(),email:document.getElementById('support-email').value.trim()})});state.supportContact={phone:d.phone,email:d.email};toast('Support contact saved');loadDashboard()}catch(e){toast(e.message,true)}});
}

/* --- Admin Refund Management (website) --- */
const REFUND_TABS=[['all','All Refunds'],['pending','Pending'],['online','Online'],['cash','Cash'],['successful','Successful'],['failed','Rejected'],['awaiting_receipt','Awaiting Receipt'],['awaiting_cash','Awaiting Cash Refund'],['manual_review','Under Review'],['history','History']];
const REFUND_RANGES=[['','All time'],['today','Today'],['yesterday','Yesterday'],['last7days','Last 7 Days'],['last30days','Last 30 Days'],['thisweek','This Week'],['thismonth','This Month'],['lastmonth','Last Month'],['thisyear','This Year']];
const webRefundFilters={tab:'all',range:'',from:'',to:'',search:'',dateBasis:'requested'};
function fmtDate(v){return v?new Date(v).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}):'—'}
function statusChip(s){return `<span class="status ${s==='refunded'||s==='paid'?'confirmed':s==='rejected'?'cancelled':''}">${String(s||'').replace(/_/g,' ')}</span>`}
async function renderWebRefundManager(){
  const host=document.getElementById('web-refund-manager');if(!host)return;
  host.innerHTML='<div class="loading-card">Loading refunds…</div>';
  try{
    const q=new URLSearchParams({tab:webRefundFilters.tab,search:webRefundFilters.search,limit:'25'});
    if(webRefundFilters.range)q.set('range',webRefundFilters.range);
    if(webRefundFilters.from)q.set('from',webRefundFilters.from);
    if(webRefundFilters.to)q.set('to',webRefundFilters.to);
    q.set('dateBasis',webRefundFilters.dateBasis);
    const [summary,data]=await Promise.all([api('/admin/refunds/summary'),api(`/admin/refunds/records?${q}`)]);
    const records=data.items||[];
    const cards=[['Total refunds',money(summary.totalRefundPaise)],['Today',money(summary.todayRefundPaise)],['This month',money(summary.monthRefundPaise)],['Pending',money(summary.pendingRefundPaise)],['Successful',money(summary.successfulRefundPaise)],['Failed',money(summary.failedRefundPaise)],['Online refunds',money(summary.onlineRefundPaise)],['Cash refunds',money(summary.cashRefundPaise)],['Return requests',summary.totalReturnRequests],['Awaiting receipt',summary.awaitingProductReceipt],['Awaiting cash refund',summary.awaitingCashRefund],['Under review',summary.refundsUnderReview]];
    host.innerHTML=`<div class="admin-grid">${cards.map(([l,v])=>`<div class="stat-card"><small>${l}</small><strong>${v}</strong></div>`).join('')}</div>
    <div class="admin-toolbar refund-tabs">${REFUND_TABS.map(([k,l])=>`<button class="dashboard-tab ${webRefundFilters.tab===k?'active':''}" data-refund-tab="${k}">${l}</button>`).join('')}</div>
    <div class="web-refund-filters">
      <select id="refund-range">${REFUND_RANGES.map(([k,l])=>`<option value="${k}" ${webRefundFilters.range===k?'selected':''}>${l}</option>`).join('')}</select>
      <label>From <input type="date" id="refund-from" value="${webRefundFilters.from}"></label>
      <label>To <input type="date" id="refund-to" value="${webRefundFilters.to}"></label>
      <select id="refund-date-basis">${[['requested','Return request date'],['initiated','Refund initiation date'],['completed','Refund completion date']].map(([k,l])=>`<option value="${k}" ${webRefundFilters.dateBasis===k?'selected':''}>${l}</option>`).join('')}</select>
      <input id="refund-search" placeholder="Order number / refund reference" value="${escW(webRefundFilters.search)}">
      <button class="btn btn-outline" id="refund-apply">Apply filters</button>
      <button class="btn btn-outline" id="refund-export-csv">Export CSV</button>
      <button class="btn btn-outline" id="refund-export-xls">Export Excel</button>
      <button class="btn btn-outline" id="refund-export-pdf">PDF summary</button>
    </div>
    <div class="order-list refund-list">${records.length?records.map(webRefundCard).join(''):'<div class="empty-state">No refunds match the selected filters.</div>'}</div>
    ${data.hasMore?`<button class="btn btn-outline" id="refund-load-more" data-cursor="${escW(data.nextCursor||'')}">Load more</button>`:''}`;
    bindWebRefundActions(host);
  }catch(e){host.innerHTML=`<div class="empty-state">${escW(e.message)}</div>`}
}
function webRefundCard(r){
  const online=r.refundMethod==='online'||r.refundMethod==='upi';
  const awaitingCash=r.status==='received'&&r.refundMethod==='cash';
  const methodLabel=r.refundMethod==='manual_review'?'Pending manual review':(online?'Original payment source (Cashfree)':'Cash refund');
  return `<div class="order-card refund-record"><div>
    <h3>${escW(r.refundReference||r.orderNumber)} ${statusChip(r.status)}</h3>
    <p>Order <b>${escW(r.orderNumber)}</b> · ${escW(r.customerName)} · ${escW(r.customerPhoneMasked)}</p>
    <small>Requested ${fmtDate(r.returnRequestedAt)} · Received ${fmtDate(r.productReceivedAt)} · Initiated ${fmtDate(r.refundInitiatedAt)} · Completed ${fmtDate(r.refundCompletedAt)}</small>
    <small>${escW(r.originalPaymentMethod)} → ${online?'Original payment source (Cashfree)':'Cash refund'}${r.cashfreeRefundReference?` · Cashfree ref ${escW(r.cashfreeRefundReference)}`:''}${r.processedByAdmin?.name?` · Processed by ${escW(r.processedByAdmin.name)}`:''}${r.deliveryPartner?.name?` · Pickup: ${escW(r.deliveryPartner.name)}`:''}</small>
    ${r.returnReason?`<small>Reason: ${escW(r.returnReason)}</small>`:''}
  </div><div class="refund-side"><strong>${money(r.refundAmountPaise)}</strong>
    <button class="btn btn-outline" data-refund-details="${escW(String(r.orderId))}">View details</button>
    ${awaitingCash?`<button class="btn btn-primary" data-refund-cash-confirm="${escW(String(r.orderId))}">Mark Cash Refund as Paid</button>`:''}
  </div></div>`;
}
function bindWebRefundActions(host){
  $$('[data-refund-tab]').forEach(b=>b.onclick=()=>{webRefundFilters.tab=b.dataset.refundTab;renderWebRefundManager()});
  const apply=()=>{webRefundFilters.range=host.querySelector('#refund-range').value;webRefundFilters.from=host.querySelector('#refund-from').value;webRefundFilters.to=host.querySelector('#refund-to').value;webRefundFilters.dateBasis=host.querySelector('#refund-date-basis').value;webRefundFilters.search=host.querySelector('#refund-search').value.trim();renderWebRefundManager()};
  host.querySelector('#refund-apply')?.addEventListener('click',apply);
  host.querySelector('#refund-search')?.addEventListener('keydown',e=>{if(e.key==='Enter')apply()});
  host.querySelector('#refund-load-more')?.addEventListener('click',async b=>{toast('Use filters to narrow the list. Loading more…');try{const cursor=host.querySelector('#refund-load-more').dataset.cursor;const q=new URLSearchParams({tab:webRefundFilters.tab,search:webRefundFilters.search,limit:'25',cursor,dateBasis:webRefundFilters.dateBasis});if(webRefundFilters.range)q.set('range',webRefundFilters.range);if(webRefundFilters.from)q.set('from',webRefundFilters.from);if(webRefundFilters.to)q.set('to',webRefundFilters.to);const data=await api(`/admin/refunds/records?${q}`);const list=host.querySelector('.refund-list');(data.items||[]).forEach(r=>{const div=document.createElement('div');div.innerHTML=webRefundCard(r);list.append(...div.childNodes)})}catch(e){toast(e.message,true)}});
  ['csv','xls','pdf'].forEach(fmt=>{host.querySelector(`#refund-export-${fmt}`)?.addEventListener('click',()=>{const params=new URLSearchParams({format:fmt,type:webRefundFilters.tab==='pending'?'pending-refunds':webRefundFilters.tab==='successful'?'completed-refunds':'refunds'});if(webRefundFilters.range)params.set('range',webRefundFilters.range);if(webRefundFilters.from)params.set('from',webRefundFilters.from);if(webRefundFilters.to)params.set('to',webRefundFilters.to);window.open(API+`/admin/reports/export?${params}`,'_blank')})});
  $$('[data-refund-details]').forEach(b=>b.onclick=()=>openWebRefundDetails(b.dataset.refundDetails));
  $$('[data-refund-cash-confirm]').forEach(b=>b.onclick=()=>adminCashRefundConfirm(b.dataset.refundCashConfirm));
}
async function openWebRefundDetails(orderId){
  try{
    const d=await api(`/admin/refunds/${encodeURIComponent(orderId)}/details`);
    const r=d.record;const g=d.gatewayRefunds||[];
    const wrap=document.createElement('div');wrap.className='modal-backdrop open';wrap.id='web-refund-detail-modal';
    wrap.innerHTML=`<div class="modal checkout-modal"><button class="close-btn" data-close-refund-detail>×</button><span class="eyebrow">Refund details</span><h2>${escW(r.refundReference||r.orderNumber)}</h2>
    <p class="muted">Order ${escW(r.orderNumber)} · ${escW(r.customerName)} · ${escW(r.customerPhoneMasked)}</p>
    <p><b>${money(r.refundAmountPaise)}</b> · ${escW(r.originalPaymentMethod)} → ${r.refundMethod==='manual_review'?'Pending manual review':(r.refundMethod==='online'||r.refundMethod==='upi'?'Original payment source (Cashfree)':'Cash')} ${statusChip(r.status)}</p>
    <small>Requested: ${fmtDate(r.returnRequestedAt)}<br>Received: ${fmtDate(r.productReceivedAt)}<br>Initiated: ${fmtDate(r.refundInitiatedAt)}<br>Completed: ${fmtDate(r.refundCompletedAt)}</small>
    ${r.returnReason?`<p class="muted">Reason: ${escW(r.returnReason)}</p>`:''}
    ${g.length?`<h4 style="margin:10px 0 4px">Gateway refund history</h4>${g.map(x=>`<div class="return-line">${escW(x.internalRefundId)} · ${money(x.amountPaise)} · ${escW(x.status)}${x.failureReason?` · ${escW(x.failureReason)}`:''}</div>`).join('')}`:''}
    ${(r.statusEvents||[]).length?`<h4 style="margin:10px 0 4px">Status history</h4>${r.statusEvents.map(e=>`<div class="return-line">${fmtDate(e.at)} · ${escW(String(e.status).replace(/_/g,' '))}${e.note?` · ${escW(e.note)}`:''}</div>`).join('')}`:''}
    </div>`;
    document.body.append(wrap);
    wrap.querySelector('[data-close-refund-detail]').onclick=()=>wrap.remove();
    wrap.addEventListener('click',e=>{if(e.target===wrap)wrap.remove()});
  }catch(e){toast(e.message,true)}
}
async function adminCashRefundConfirm(orderId){
  try{
    const d=await api(`/admin/refunds/${encodeURIComponent(orderId)}/details`);
    const r=d.record;
    const wrap=document.createElement('div');wrap.className='modal-backdrop open';wrap.id='web-cash-refund-modal';
    wrap.innerHTML=`<div class="modal checkout-modal"><button class="close-btn" data-close-cash-refund>×</button><span class="eyebrow">Cash refund confirmation</span><h2>Mark Cash Refund as Paid</h2>
    <p>Order number: <b>${escW(r.orderNumber)}</b><br>Customer name: <b>${escW(r.customerName)}</b><br>Refund amount: <b>${money(r.refundAmountPaise)}</b><br>Payment method: <b>${escW(r.originalPaymentMethod)}</b></p>
    <p class="muted">Please confirm that ${money(r.refundAmountPaise)} has actually been refunded to the customer in cash. This action is recorded with your admin ID, amount and timestamp and cannot be undone.</p>
    <label>Admin note (optional)<input id="cash-refund-note" placeholder="Optional note"></label>
    <div class="account-actions"><button class="btn btn-outline" id="cash-refund-cancel">Cancel</button><button class="btn btn-primary" id="cash-refund-confirm">Confirm Cash Refund</button></div></div>`;
    document.body.append(wrap);
    const close=()=>wrap.remove();
    wrap.querySelector('[data-close-cash-refund]').onclick=close;
    wrap.querySelector('#cash-refund-cancel').onclick=close;
    wrap.addEventListener('click',e=>{if(e.target===wrap)close()});
    wrap.querySelector('#cash-refund-confirm').onclick=async()=>{
      try{
        await api(`/orders/${encodeURIComponent(orderId)}/return/cash-confirm`,{method:'POST',body:JSON.stringify({confirmed:true,note:wrap.querySelector('#cash-refund-note').value.trim()})});
        close();toast('Cash refund marked as paid');renderWebRefundManager();
      }catch(e){toast(e.message,true)}
    };
  }catch(e){toast(e.message,true)}
}

/* --- Admin Finance (website) --- */
async function renderWebFinance(){
  const host=document.getElementById('web-finance-manager');if(!host)return;
  host.innerHTML='<div class="loading-card">Loading finance…</div>';
  try{
    const [s,ledger]=await Promise.all([api('/admin/finance-summary'),api('/admin/finance/ledger?limit=20')]);
    const cards=[['Gross order value',money(s.grossOrderValuePaise)],['Confirmed sales',money(s.confirmedSalesPaise)],['Online collected',money(s.onlineCollectedPaise)],['COD collected (cash)',money(s.cashCollectedPaise)],['COD outstanding',money(s.codOutstandingPaise)],['Cancelled orders',s.cancelledOrders],['Returned orders',s.returnedOrders],['Pending refunds (liability)',money(s.pendingRefundPaise)],['Successful online refunds',money(s.successfulOnlineRefundPaise)],['Completed cash refunds',money(s.completedCashRefundPaise)],['Failed refunds',money(s.failedRefundPaise)],['Net collected revenue',money(s.netCollectedPaise)]];
    const rows=(ledger.items||[]);
    host.innerHTML=`<div class="page-intro"><span class="eyebrow">Finance management</span><h3>Collected revenue and refunds</h3><p>Total collected = verified online collections + actually collected COD payments. Net collected revenue = total collected − completed refunds (online + cash). Pending refunds are a separate liability. Net collection is not business profit.</p></div>
    <div class="admin-grid">${cards.map(([l,v])=>`<div class="stat-card"><small>${l}</small><strong>${v}</strong></div>`).join('')}</div>
    <div class="account-actions" style="margin:14px 0">
      <button class="btn btn-outline" id="finance-export-csv">Export collections CSV</button>
      <button class="btn btn-outline" id="finance-export-xls">Export collections Excel</button>
      <button class="btn btn-outline" id="finance-export-pdf">Net collection PDF</button>
    </div>
    <h3 style="margin:14px 0 6px">Financial transaction ledger</h3>
    <div class="order-list">${rows.length?rows.map(t=>`<div class="order-card"><div><h3>${escW(t.transactionType.replace(/_/g,' '))} <span class="status confirmed">${escW(t.transactionStatus)}</span></h3><p>Order ${escW(t.orderNumber||'—')} · ${escW(t.paymentMethod)}${t.refundMethod?` → ${escW(t.refundMethod)}`:''}</p><small>${fmtDate(t.occurredAt)}${t.refundReference?` · Ref ${escW(t.refundReference)}`:''}</small></div><strong>${money(t.amountPaise)}</strong></div>`).join(''):'<div class="empty-state">No financial events recorded yet.</div>'}</div>`;
    ['csv','xls','pdf'].forEach(fmt=>{host.querySelector(`#finance-export-${fmt}`)?.addEventListener('click',()=>window.open(API+`/admin/reports/export?format=${fmt}&type=${fmt==='pdf'?'net-collection':'collections'}&range=thisyear`,'_blank'))});
  }catch(e){host.innerHTML=`<div class="empty-state">${escW(e.message)}</div>`}
}

/* --- Persistent in-app notifications (website) --- */
let webNotificationTimer=null;
async function initWebNotifications(){
  if(!state.token){if(webNotificationTimer){clearInterval(webNotificationTimer);webNotificationTimer=null}return}
  try{
    const d=await api('/notifications?limit=20');
    const unread=d.unreadCount||0;
    let badge=document.getElementById('web-notification-badge');
    if(!badge&&$('#auth-btn')){
      badge=document.createElement('span');badge.id='web-notification-badge';badge.className='notification-badge';
      $('#auth-btn').parentElement.style.position='relative';
      $('#auth-btn').parentElement.append(badge);
    }
    if(badge){badge.textContent=unread>99?'99+':(unread||'');badge.style.display=unread?'inline-flex':'none';badge.onclick=toggleWebNotificationPanel}
    window.__webNotifications=d.items||[];
  }catch{}
  if(!webNotificationTimer)webNotificationTimer=setInterval(initWebNotifications,60000);
}
function toggleWebNotificationPanel(){
  let panel=document.getElementById('web-notification-panel');
  if(panel){panel.remove();return}
  panel=document.createElement('div');panel.id='web-notification-panel';panel.className='notification-panel';
  const items=window.__webNotifications||[];
  panel.innerHTML=`<div class="notification-panel-head"><b>Notifications</b><button class="btn btn-outline" id="web-notif-read-all">Mark all read</button></div>`+
    (items.length?items.map(n=>`<div class="notification-item ${n.readAt?'':'unread'}" data-notif-id="${escW(String(n._id))}"><b>${escW(n.title)}</b><p>${escW(n.body)}</p><small>${fmtDate(n.createdAt)}${n.orderNo?` · Order ${escW(n.orderNo)}`:''}</small></div>`).join(''):'<div class="empty-state">All caught up.</div>');
  document.body.append(panel);
  panel.querySelector('#web-notif-read-all').onclick=async()=>{try{await api('/notifications/read-all',{method:'POST'});panel.remove();initWebNotifications()}catch(e){toast(e.message,true)}};
  panel.querySelectorAll('[data-notif-id]').forEach(el=>el.onclick=async()=>{try{await api(`/notifications/${el.dataset.notifId}/read`,{method:'PATCH'})}catch{}el.classList.remove('unread')});
}
initWebNotifications();

function syncPartnerCity(){
 const label=document.getElementById('city-label');
 if(label) label.hidden=false;
}
$('#reg-role')?.addEventListener('change',syncPartnerCity);
syncPartnerCity();
function partnerBtn(o,task){
 const pickup=task==='pickup';
 const agent=pickup?o.returnRequest?.pickupAgent:o.deliveryAgent;
 const current=typeof agent==='string'?agent:idOf(agent);
 const label=pickup?(current?'Edit pickup partner':'Assign pickup'):(current?'Edit dispatch':'Assign delivery');
 return `<button class="btn ${current?'edit-dispatch':'btn-outline'}" data-previous="${escW(current||'')}" data-partner-task="${task}" data-order-id="${escW(idOf(o))}">${label}</button>`;
}
async function pickupList(host){
 host.innerHTML='<h3>Return pickups</h3><section></section>';
 const box=host.querySelector('section');
 try{
  const orders=await api('/orders?scope=returns');
  box.innerHTML=orders.filter(o=>o.returnRequest?.status==='accepted').map(o=>'<div class="order-card"><b>'+escW(o.orderNo)+'</b> '+escW(o.retailer?.area)+' '+(o.returnRequest.pickupAgent?'Assigned · ':'')+partnerBtn(o,'pickup')+'</div>').join('')||'No accepted returns awaiting pickup.';
 }catch(e){box.textContent=e.message}
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-partner-task]');
 if(!b)return;
 const modal=document.createElement('dialog');
 modal.style.cssText='border:0;border-radius:18px;width:min(90vw,660px);max-height:85vh;padding:20px';
 modal.innerHTML='<button class="btn btn-outline">Close</button><section></section>';
 modal.querySelector('button').onclick=()=>modal.close();
 modal.onclose=()=>modal.remove();
 document.body.append(modal);modal.showModal();
 partnerPanel(modal.querySelector('section'),b.dataset.partnerTask,b.dataset.orderId,b.dataset.previous);
});
async function partnerPanel(host,task='',id='',previous=''){
 host.innerHTML='<section><h3>'+(!task?'Delivery reports':task==='pickup'?'Assign return pickup':'Assign delivery')+'</h3><input type="search" placeholder="Name, mobile or location" aria-label="Search partners"><div class="account-actions"></div><section class="order-list"></section></section>';
 const box=host.firstElementChild, input=box.querySelector('input'), filters=box.querySelector('div'),list=box.querySelector('section');
 list.textContent='Loading partners…';
 try{
  const people=(await api('/admin/delivery-accounts')).filter(p=>!task||(idOf(p)!==previous&&p.accountStatus==='active'&&p.approvalStatus==='approved'));
  const keys=['state','district','city','block'];
  const dropdowns=keys.map(k=>{const el=document.createElement('select');el.setAttribute('aria-label',k); filters.append(el);return el});
  function render(start=0){
   let rows=people;
   keys.forEach((k,i)=>{
    const el=dropdowns[i];
    if(i>=start)el.replaceChildren(new Option(['All states','All districts','All cities','All blocks'][i],''),...[...new Set(rows.map(p=>p[k]).filter(Boolean))].sort().map(v=>new Option(v,v)));
    el.onchange=()=>render(i+1);
    if(el.value)rows=rows.filter(p=>p[k]===el.value);
   });
   list.replaceChildren();
   for(const p of rows.filter(p=>[p.name,p.phone,p.area,...keys.map(k=>p[k])].join(' ').toLowerCase().includes(input.value.trim().toLowerCase()))){
    const button=document.createElement('button');button.className='btn btn-outline';
    button.textContent=[p.name,p.phone,...keys.map(k=>p[k]),p.area].filter(Boolean).join(' · ');
    button.onclick=async()=>{
     if(!task)return partnerHistory(box,p);
     if(!confirm('Assign '+(task==='pickup'?'pickup':'delivery')+' to '+p.name+'?'))return;
     button.disabled=true;
     try{
      await api('/orders/'+id+'/'+(task==='pickup'?'return/assign':'dispatch'),{method:'PATCH',body:JSON.stringify({deliveryAgentId:idOf(p),...(task==='dispatch'?{previousAgentId:previous||null}:{})})});
      host.closest('dialog').close();toast('Partner assigned');loadDashboard();
     }catch(e){button.disabled=false;alert(e.message)}
    };
    list.append(button);
   }
   if(!list.children.length)list.textContent='No matching partners. Clear a filter to expand the list.';
  }
  input.oninput=()=>render(4);render();
 }catch(e){list.textContent=e.message}
}
function partnerHistory(host,p){
 host.innerHTML='<button class="btn btn-outline">All partners</button><h3>'+escW(p.name)+'</h3><div class="account-actions"><label>From (IST)<input type="date"></label><label>To (IST)<input type="date"></label><button class="btn btn-primary">Apply</button></div><section></section>';
 const [from,to]=host.querySelectorAll('input'), box=host.querySelector('section');
 host.querySelector('button').onclick=()=>partnerPanel(host);
 host.querySelector('div button').onclick=()=>load(1);
 const fmt=d=>new Date(d).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'});
 let seq=0;
 async function load(page){
  const current=++seq;box.textContent='Loading…';
  try{
   const data=await api('/admin/delivery-accounts/'+idOf(p)+'/history?'+new URLSearchParams({from:from.value,to:to.value,page}));
   if(current!==seq)return;
   const s=data.summary;
   box.innerHTML='<p>Delivered '+s.deliveries+' · Picked up '+s.pickups+' · Open '+s.pending+' · COD confirmed by partner '+money(s.codPaise)+'</p><small>Activity in IST · newest orders first · page '+page+'</small>';
   for(const row of data.items){
    const card=document.createElement('article');card.className='order-card';
    card.textContent=[row.orderNo,row.kind,row.status,'Order '+money(row.amount),row.assigned&&'Assigned '+fmt(row.assigned),row.done&&'Completed '+fmt(row.done),row.end&&'Updated '+fmt(row.end),row.codPaise&&'COD '+money(row.codPaise)].filter(Boolean).join(' · ');box.append(card);
   }
   if(!s.total)box.append(' No activity.');
   for(const step of [-1,1])if(step<0?page>1:data.hasMore){
    const b=document.createElement('button');b.className='btn btn-outline';b.textContent=step<0?'Previous':'Next';b.onclick=()=>load(page+step);box.append(b);
   }
  }catch(e){box.textContent=e.message}
 }
 load(1);
}
if(location.hash==='#login' && !state.token)openModal('auth-modal');
