/* Customer storefront and admin product-management additions. Loaded after app.js. */
(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const oldRenderProducts = renderProducts;
  renderProducts = function () {
    oldRenderProducts();
    for (const card of document.querySelectorAll('.product-card')) {
      const p = state.products.find(x => String(idOf(x)) === card.dataset.product);
      if (p?.nonRefundable === true) {
        const badge = document.createElement('div');
        badge.className = 'nonrefundable-badge';
        badge.textContent = 'NON-REFUNDABLE · No return or refund on this product';
        card.querySelector('.product-body')?.append(badge);
      }
      const offer = p?.scratchOffer;
      if (!offer?.enabled || !(Number(offer.rewardPaise) > 0)) continue;
      const terms = [];
      if (Number(offer.minQuantity) > 0) terms.push(`${offer.minQuantity} pack${Number(offer.minQuantity) === 1 ? '' : 's'}`);
      if (Number(offer.minSpendPaise) > 0) terms.push(`₹${(Number(offer.minSpendPaise) / 100).toLocaleString('en-IN')} spend on this product`);
      const trigger = terms.join(' OR ');
      const badge = document.createElement('div');
      badge.className = 'scratch-badge';
      badge.textContent = `Pay online & get ${money(offer.rewardPaise)} scratch coupon after ${trigger}`;
      card.querySelector('.product-body')?.append(badge);
    }
  };
  $('#product-search').oninput = renderProducts;
  $('#category-filter').onchange = renderProducts;

  const oldSaveAuth = saveAuth;
  saveAuth = function (data) { oldSaveAuth(data); };
  // Ensure a role change after sign-in updates the scoped catalogue immediately.
  const oldLogin = login;
  login = async function () { await oldLogin(); if (state.user && state.user.role !== 'admin') await loadProducts(); };
  const oldRegister = register;
  register = async function () { await oldRegister(); if (state.user && state.user.role !== 'admin') await loadProducts(); };

  let adminRows = [];
  const webMoneyPaise = value => Math.round((Number(String(value || '0').replace(',', '.')) || 0) * 100);
  const adminProductView = () => document.querySelector('#admin-view');
  async function loadAdminProducts() {
    try {
      const data = await api('/products');
      adminRows = Array.isArray(data) ? data : (data.products || data.items || []);
      renderAdminProducts();
    } catch (e) { toast(e.message, true); }
  }
  function renderAdminProducts() {
    const view = adminProductView();
    if (!view) return;
    view.innerHTML = `<div class="web-product-tools"><div><b>Product catalogue</b><div class="muted">Seller and customer products, prices, Cloudinary photos, packages and online scratch rewards.</div></div><button class="btn btn-primary" data-web-product-add>Add product</button></div><div class="order-list">${adminRows.map(p => `<article class="order-card"><div><h3>${esc(p.name)}</h3><p>${esc(p.category || 'Namkeen')} · ${p.audience === 'customer' ? 'Customer catalogue' : p.audience === 'both' ? 'Retailer + Customer catalogue' : 'Seller catalogue'} · ${(p.packaging || []).length} package options</p><small>${(p.packaging || []).map(x => `${esc(x.name)} ${money(x.pricePaise)}`).join(' · ')}</small>${p.nonRefundable === true ? `<div class="nonrefundable-badge">Non-refundable product</div>` : ''}${p.scratchOffer?.enabled ? `<div class="scratch-badge">Online offer: ${money(p.scratchOffer.rewardPaise)} coupon · qty ${Number(p.scratchOffer.minQuantity || 0)} / spend ${money(p.scratchOffer.minSpendPaise || 0)}</div>` : ''}</div><div class="web-product-actions"><button class="btn btn-outline" data-web-product-edit="${esc(idOf(p))}">Edit</button><button class="btn btn-outline" data-web-product-delete="${esc(idOf(p))}">Delete</button></div></article>`).join('') || '<div class="empty-state">No products yet. Add the first catalogue item.</div>'}</div><div id="web-product-editor"></div>`;
  }
  function showProductForm(product = null) {
    const form = document.querySelector('#web-product-editor');
    if (!form) return;
    const offer = product?.scratchOffer || {};
    const photos = [...(product?.imageUrls || [])];
    if (!photos.length && product?.imageUrl) photos.push(product.imageUrl);
    while (photos.length < 3) photos.push('');
    const packs = product?.packaging?.length ? product.packaging : [{ name: '1 bag', units: 1, pricePaise: 0 }];
    form.innerHTML = `<section class="web-product-form" data-product-id="${esc(idOf(product) || '')}"><h3>${product ? 'Edit product' : 'Add product'}</h3><div class="web-grid"><label>Product name<input data-w-name value="${esc(product?.name || '')}" required></label><label>Category<input data-w-category value="${esc(product?.category || '')}" required></label><label>MRP ₹<input data-w-mrp type="number" min="0" step="0.01" value="${esc((Number(product?.mrpPaise || 0)/100).toFixed(2))}"></label><label>Wholesale price ₹<input data-w-wholesale type="number" min="0" step="0.01" value="${esc((Number(product?.wholesalePricePaise || 0)/100).toFixed(2))}"></label><label>Stock units<input data-w-stock type="number" min="0" step="1" value="${esc(product?.stockUnits ?? 0)}"></label><label>Catalogue audience<select data-w-audience><option value="retailer" ${!['customer','both'].includes(product?.audience) ? 'selected' : ''}>Seller / Retailer</option><option value="customer" ${product?.audience === 'customer' ? 'selected' : ''}>Customer</option><option value="both" ${product?.audience === 'both' ? 'selected' : ''}>Both (Retailer + Customer)</option></select></div><label class="web-offer-toggle"><input data-w-nonrefundable type="checkbox" ${product?.nonRefundable === true ? 'checked' : ''}> Non-refundable product (is product ke orders par return ya refund available nahi hoga)</label><label>Description<textarea data-w-description rows="3">${esc(product?.description || '')}</textarea></label><h4>Product photos (Cloudinary, up to 3)</h4><div>${photos.map((url,i)=>`<div class="web-image-slot"><img data-w-preview="${i}" src="${esc(url)}" alt="Photo ${i+1}" style="visibility:${url ? 'visible' : 'hidden'}"><input type="file" accept="image/*" data-w-photo="${i}"><input type="hidden" data-w-url="${i}" value="${esc(url)}"><button type="button" class="btn btn-outline" data-w-image-remove="${i}">Remove</button></div>`).join('')}</div><h4>Package types & prices</h4><div data-w-packages>${packs.map((x,i)=>packRow(x,i)).join('')}</div><button type="button" class="btn btn-outline" data-w-pack-add>Add package option</button><h4>Per-product online scratch coupon</h4><label class="web-offer-toggle"><input data-w-offer-enabled type="checkbox" ${offer.enabled ? 'checked' : ''}> Enable only after successful online payment</label><div class="web-offer-fields"><label>Minimum package qty (0 = skip)<input data-w-min-qty type="number" min="0" value="${esc(offer.minQuantity || 0)}"></label><label>Minimum product spend ₹ (0 = skip)<input data-w-min-spend type="number" min="0" step="0.01" value="${esc((Number(offer.minSpendPaise || 0)/100).toFixed(2))}"></label><label>Scratch coupon reward ₹<input data-w-reward type="number" min="0" step="0.01" value="${esc((Number(offer.rewardPaise || 0)/100).toFixed(2))}"></label></div><div class="web-product-actions"><button class="btn btn-primary" data-w-save>${product ? 'Save changes' : 'Create product'}</button><button class="btn btn-outline" data-w-cancel>Cancel</button></div></section>`;
    form.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function packRow(pack = {}, index = 0) {
    return `<div class="web-pack-row"><input data-w-pack-name placeholder="Type (e.g. 1 kg bag)" value="${esc(pack.name || '')}"><input data-w-pack-units type="number" min="1" placeholder="Units" value="${esc(pack.units ?? 1)}"><input data-w-pack-price type="number" min="0.01" step="0.01" placeholder="Price ₹" value="${pack.pricePaise ? esc((Number(pack.pricePaise)/100).toFixed(2)) : ''}"><button type="button" class="btn btn-outline" data-w-pack-remove>Remove</button></div>`;
  }
  async function uploadAdminImage(file) {
    const body = new FormData(); body.append('folder','products'); body.append('image',file);
    const headers = state.token ? {Authorization:`Bearer ${state.token}`} : {};
    const response = await fetch('https://api.shivspecialnamkeen.tech/api/uploads/image',{method:'POST',headers,body});
    let data={}; try { data=await response.json(); } catch {}
    if (!response.ok || !data.url) throw Error(data.error || 'Photo upload failed');
    return data.url;
  }
  async function saveWebProduct(button) {
    const form = button.closest('.web-product-form');
    try {
      button.disabled=true; button.textContent='Saving…';
      const packages=[...form.querySelectorAll('.web-pack-row')].map(row=>({name:row.querySelector('[data-w-pack-name]').value.trim(),units:Number(row.querySelector('[data-w-pack-units]').value),pricePaise:webMoneyPaise(row.querySelector('[data-w-pack-price]').value)}));
      if (!packages.length || packages.some(x=>!x.name || !Number.isInteger(x.units) || x.units<=0 || x.pricePaise<=0)) throw Error('Har package ke liye naam, units aur valid price bharein.');
      const enabled=form.querySelector('[data-w-offer-enabled]').checked, qty=Number(form.querySelector('[data-w-min-qty]').value||0), spend=webMoneyPaise(form.querySelector('[data-w-min-spend]').value), reward=webMoneyPaise(form.querySelector('[data-w-reward]').value);
      if(enabled && ((qty<=0 && spend<=0) || reward<=0)) throw Error('Offer ke liye quantity ya spend threshold aur reward set karein.');
      const imageUrls=[...form.querySelectorAll('[data-w-url]')].map(x=>x.value).filter(Boolean).slice(0,3);
      const body={name:form.querySelector('[data-w-name]').value.trim(),category:form.querySelector('[data-w-category]').value.trim(),description:form.querySelector('[data-w-description]').value.trim(),mrpPaise:webMoneyPaise(form.querySelector('[data-w-mrp]').value),wholesalePricePaise:webMoneyPaise(form.querySelector('[data-w-wholesale]').value),stockUnits:Number(form.querySelector('[data-w-stock]').value||0),audience:form.querySelector('[data-w-audience]').value,nonRefundable:form.querySelector('[data-w-nonrefundable]').checked,packaging:packages,imageUrls,scratchOffer:{enabled,minQuantity:enabled?qty:0,minSpendPaise:enabled?spend:0,rewardPaise:enabled?reward:0}};
      if(!body.name || !body.category) throw Error('Product name aur category zaroori hain.');
      if(imageUrls.length) body.imageUrl=imageUrls[0];
      const id=form.dataset.productId;
      await api(id?`/products/${encodeURIComponent(id)}`:'/products',{method:id?'PATCH':'POST',body:JSON.stringify(body)});
      toast('Product saved'); await loadAdminProducts();
    } catch(e) { toast(e.message,true); button.disabled=false; button.textContent='Save / Create product'; }
  }
  document.body.addEventListener('click', event => {
    const tab=event.target.closest('[data-admin-tab="products"]');
    if(tab) setTimeout(loadAdminProducts,0);
    const add=event.target.closest('[data-web-product-add]'); if(add) showProductForm();
    const edit=event.target.closest('[data-web-product-edit]'); if(edit) showProductForm(adminRows.find(p=>String(idOf(p))===edit.dataset.webProductEdit));
    const cancel=event.target.closest('[data-w-cancel]'); if(cancel) document.querySelector('#web-product-editor').innerHTML='';
    const addPack=event.target.closest('[data-w-pack-add]'); if(addPack) document.querySelector('[data-w-packages]').insertAdjacentHTML('beforeend',packRow({},document.querySelectorAll('.web-pack-row').length));
    const removePack=event.target.closest('[data-w-pack-remove]'); if(removePack) { const rows=document.querySelectorAll('.web-pack-row'); if(rows.length>1) removePack.closest('.web-pack-row').remove(); }
    const removeImage=event.target.closest('[data-w-image-remove]'); if(removeImage) { const slot=removeImage.dataset.wImageRemove; document.querySelector(`[data-w-url="${slot}"]`).value=''; document.querySelector(`[data-w-preview="${slot}"]`).removeAttribute('src'); }
    const save=event.target.closest('[data-w-save]'); if(save) saveWebProduct(save);
    const del=event.target.closest('[data-web-product-delete]'); if(del && confirm('Is product ko permanently delete karna hai?')) api(`/products/${encodeURIComponent(del.dataset.webProductDelete)}`,{method:'DELETE'}).then(()=>{toast('Product deleted');loadAdminProducts()}).catch(e=>toast(e.message,true));
  });
  document.body.addEventListener('change', async event => {
    const input=event.target.closest('[data-w-photo]'); if(!input?.files?.[0]) return;
    try { const url=await uploadAdminImage(input.files[0]); const slot=input.dataset.wPhoto; document.querySelector(`[data-w-url="${slot}"]`).value=url; const img=document.querySelector(`[data-w-preview="${slot}"]`); img.src=url; img.style.visibility='visible'; toast('Photo Cloudinary par upload ho gayi'); }
    catch(e){toast(e.message,true);}
  });
})();
