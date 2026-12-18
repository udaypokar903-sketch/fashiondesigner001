// Daily order capacity. Loads AFTER app.js. Touches no existing data.
let cap={capacity:4,sunday:false,closed:[]}, capBusy=false, capUnsub=null;
const $c=id=>document.getElementById(id);
const isoLocal=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
todayStr=()=>isoLocal(new Date());   // old one used UTC: wrong date before 5:30 AM in India

const dayLoad=d=>state.orders.filter(o=>o.dueDate===d).reduce((n,o)=>n+(o.slots||1),0);
const dayOff=d=>(cap.closed||[]).includes(d)||(!cap.sunday&&new Date(d+'T12:00').getDay()===0);
const dayFits=(d,s)=>!dayOff(d)&&(dayLoad(d)===0||dayLoad(d)+s<=cap.capacity);
function nextFree(slots,after){
  const d=new Date((after||todayStr())+'T12:00');
  for(let i=0;i<730;i++){ d.setDate(d.getDate()+1); if(dayFits(isoLocal(d),slots)) return isoLocal(d); }
  return '';
}
const slotsNow=()=>Math.max(1,parseInt($c('capSlots').value)||1);
function capHint(){
  const d=$c('newOrderDue').value, el=$c('capHint'); if(!d){ el.innerHTML=''; return; }
  const list=state.orders.filter(o=>o.dueDate===d), n=dayLoad(d), off=dayOff(d), full=off||n>=cap.capacity;
  el.innerHTML=`<div style="border:1px solid ${full?'var(--thread)':'var(--border)'};background:${full?'var(--thread-soft)':'var(--card)'};border-radius:12px;padding:12px 14px"><div style="font-size:18px;font-weight:700">${formatDate(d)} · ${n}/${cap.capacity} ${off?'chhutti':full?'FULL':''}</div>`+
   (full&&!$c('capUrgent').checked?'<div style="color:var(--thread);font-size:12.5px;font-weight:600;margin-top:4px">Ye din full hai. Doosri date chuno, ya Urgent tick karo.</div>':'')+
   list.map(o=>`<div style="font-size:13px;margin-top:6px"><b>${noOf(o.customerId)||'–'}</b> ${escapeHTML((customerById(o.customerId)||{}).name||'')} · ${escapeHTML(o.garment)}${o.urgent?' (URGENT)':''}</div>`).join('')+'</div>';
}
function capSuggest(){
  $c('newOrderDue').value=$c('capUrgent').checked?todayStr():nextFree(slotsNow());
  capHint();
}

const open0=openSheet;
openSheet=id=>{ open0(id); if(id==='orderSheetOverlay'){ $c('capSlots').value=1; $c('capUrgent').checked=false; capSuggest(); } };

const save0=saveNewOrder;
saveNewOrder=async function(){
  if(capBusy) return;                       // double tap = two orders
  const d=$c('newOrderDue').value, slots=slotsNow(), urgent=$c('capUrgent').checked;
  if(d&&!urgent&&!dayFits(d,slots)){ showToast('Ye din full hai. Doosri date chuno ya Urgent tick karo'); return; }
  capBusy=true;
  try{
    const n=state.orders.length; await save0();
    if(state.orders.length>n){ const o=state.orders[n]; o.slots=slots; o.urgent=urgent; await dbPut('orders',o); syncToCloud('orders',o); renderAll(); }
  } finally{ capBusy=false; }
};

// urgent tag on order cards
const tk0=ticketHTML;
ticketHTML=o=>tk0(o).replace('<div class="ticket-name">',`<div class="ticket-name">${o.urgent?'<span style="color:var(--thread);font-size:12px;font-weight:700">URGENT </span>':''}`);

async function saveCap(){
  cap.capacity=Math.max(1,parseInt($c('capNum').value)||4); cap.sunday=$c('capSun').checked;
  await dbPut('meta',{key:'cap',value:cap}); syncShopMeta({capacityCfg:cap}); showToast('Capacity saved');
}

// build UI once
$c('newOrderDue').closest('.row-2').insertAdjacentHTML('afterend',
 '<div class="row-2"><div class="field"><label>Kitni jagah lega</label><input type="number" id="capSlots" min="1" value="1"></div><div class="field"><label>&nbsp;</label><label style="display:flex;gap:8px;align-items:center;padding:12px 0"><input type="checkbox" id="capUrgent" style="width:auto"> Urgent (aaj)</label></div></div><div id="capHint" style="margin:-6px 0 14px"></div>');
$c('capSlots').oninput=$c('capUrgent').onchange=capSuggest;
$c('newOrderDue').onchange=capHint;
document.querySelector('[onclick="openWordFieldManager()"]').previousElementSibling.insertAdjacentHTML('beforebegin',
 '<div class="section-label owner-only">Kaam ki capacity</div><div class="info-card owner-only"><div class="field"><label>1 din me kitne order</label><input type="number" id="capNum" min="1"></div><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="capSun" style="width:auto"> Sunday ko kaam</label></div><button class="btn btn-primary btn-block owner-only" style="margin-top:10px" onclick="saveCap()">Save capacity</button>');

// load saved capacity after login, and follow changes from the other device
const enter0=enterShop;
enterShop=async function(shopId,...rest){
  await enter0(shopId,...rest);
  try{ const r=await dbGetMeta('cap'); if(r&&r.value) cap={...cap,...r.value}; }catch(e){}
  $c('capNum').value=cap.capacity; $c('capSun').checked=cap.sunday;
  if(capUnsub) capUnsub();
  capUnsub=fbDb.collection('shops').doc(shopId).onSnapshot(doc=>{
    const c=doc.exists&&doc.data().capacityCfg; if(!c) return;
    cap={...cap,...c}; dbPut('meta',{key:'cap',value:cap});
    $c('capNum').value=cap.capacity; $c('capSun').checked=cap.sunday;
  },()=>{});
};

/* ===== Customer number = bill number (same on every device) ===== */
let numBusy=false, numFail=false, billOrder=null, slipCust=null;
const noOf=id=>customerById(id)?.no||'';

// Numbers come from a Firestore transaction, so two devices can never give the same number
async function assignNumbers(){
  if(numBusy||numFail||state.currentUserRole!=='owner'||!navigator.onLine||!currentShopId) return;
  const todo=state.customers.filter(c=>!c.no).sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));
  if(!todo.length) return;
  numBusy=true;
  try{
    for(const c of todo){
      const shopRef=fbDb.collection('shops').doc(currentShopId), cRef=shopRef.collection('customers').doc(c.id);
      c.no=await fbDb.runTransaction(async tx=>{
        const [s,cd]=await Promise.all([tx.get(shopRef),tx.get(cRef)]);
        if(cd.exists&&cd.data().no) return cd.data().no;   // already numbered on another device
        const n=((s.data()||{}).lastNo||0)+1;
        tx.set(shopRef,{lastNo:n},{merge:true});
        if(cd.exists) tx.update(cRef,{no:n}); else tx.set(cRef,{...c,no:n},{merge:true});
        return n;
      });
      await dbPut('customers',c);
    }
  }catch(e){ numFail=true; console.warn('numbering failed',e); }
  finally{ numBusy=false; renderAll(); }
}
const ra0=renderAll;
renderAll=function(){ ra0(); assignNumbers(); };

// number on cards, customer list, customer page
const tk1=ticketHTML;
ticketHTML=o=>tk1(o).replace('<div class="ticket-name">',`<div class="ticket-name"><b style="background:var(--ink);color:var(--linen);border-radius:6px;padding:0 7px;margin-right:6px">${noOf(o.customerId)||'–'}</b>`);

const cl0=renderCustomersList;
renderCustomersList=function(){
  const box=$c('customerSearch'), q=box.value.trim(), num=/^\d{1,4}$/.test(q);
  if(num) box.value=''; cl0(); if(num) box.value=q;
  document.querySelectorAll('#customersList .customer-row').forEach(r=>{
    const c=customerById((r.getAttribute('onclick').match(/'([^']+)'/)||[])[1]); if(!c) return;
    if(c.no) r.querySelector('.avatar').textContent=c.no;
    if(num&&c.no!==+q) r.remove();
  });
  // lined up 1, 2, 3...
  const list=$c('customersList'), rows=[...list.querySelectorAll('.customer-row')];
  const key=r=>((customerById((r.getAttribute('onclick').match(/'([^']+)'/)||[])[1])||{}).no)||1e9;
  rows.sort((a,b)=>key(a)-key(b)).forEach(r=>list.appendChild(r));
};
const hm0=renderHomeOrders;
renderHomeOrders=function(){
  hm0(); const q=$c('homeSearch').value.trim();
  if(/^\d{1,4}$/.test(q)) $c('homeOrderList').innerHTML=visibleOrders().filter(o=>noOf(o.customerId)===+q).map(ticketHTML).join('')||emptyStateHTML('Is number ka order nahi','Number check karo');
};
const cd0=openCustomerDetail;
openCustomerDetail=function(id){ cd0(id); const c=customerById(id); if(c&&c.no) $c('custDetailName').textContent=`${c.no} · ${c.name}`; };

// bill: customer number as receipt no, fixed order date as bill date; slip gets the number too
const pr0=printReceipt;
printReceipt=function(id){ billOrder=state.orders.find(o=>o.id===id)||null; try{ pr0(id); } finally{ billOrder=null; } };
const ms0=printMeasurementSlip;
printMeasurementSlip=function(cid,g){ slipCust=customerById(cid)||null; try{ ms0(cid,g); } finally{ slipCust=null; } };
const pw0=openPrintWindow;
openPrintWindow=function(html,...rest){
  if(billOrder){
    html=html.replace(/(Receipt no\. <\/span><b>)#[^<]*/,`$1${noOf(billOrder.customerId)||'—'}`)
             .replace(/(rc-label">Date <\/span><b>)[^<]*/,`$1${formatDate(billOrder.orderDate)}`);
  }
  if(slipCust&&slipCust.no) html=html.replace('<div class="slip-meta"><b>',`<div class="slip-meta"><b style="font-size:20px">${slipCust.no}</b> · <b>`);
  return pw0(html,...rest);
};

/* ===== Private marks, karigar parchi + tag, close day, delivered hide, look ===== */
const MARKS={vip:'⭐',check:'🔍',wait:'⏳'};   // symbols only, no words
const isOwner=()=>state.currentUserRole==='owner';
const mk=c=>isOwner()&&c?(c.tags||[]).map(t=>MARKS[t]).join(''):'';   // never printed anywhere

// marks on cards and list (owner screen only)
const tk2=ticketHTML;
ticketHTML=o=>{ const m=mk(customerById(o.customerId)); const h=tk2(o);
  return m?h.replace('<div class="ticket-meta">',`<div class="ticket-meta" style="color:var(--thread);font-weight:600">${m}</div><div class="ticket-meta">`):h; };
const cl1=renderCustomersList;
renderCustomersList=function(){ cl1();
  document.querySelectorAll('#customersList .customer-row').forEach(r=>{
    const c=customerById((r.getAttribute('onclick').match(/'([^']+)'/)||[])[1]);
    if(c&&mk(c)) r.querySelector('.customer-name').append(' '+mk(c)); }); };

// edit marks + private note on the customer page
$c('custDetailInfo').insertAdjacentHTML('afterend','<div id="priv"></div>');
const cd1=openCustomerDetail;
openCustomerDetail=function(id){
  cd1(id); const c=customerById(id), box=$c('priv'); if(!c||!isOwner()){ box.innerHTML=''; return; }
  box.innerHTML='<div class="section-label">Sirf aapke liye</div>'+Object.entries(MARKS).map(([k,v])=>
    `<button class="btn btn-sm ${(c.tags||[]).includes(k)?'btn-chalk':'btn-outline'}" data-k="${k}" style="display:inline-flex;margin:0 6px 8px 0">${v}</button>`).join('')+
    '<div class="field"><input id="pnote" placeholder="Private note (bill par nahi aayega)"></div>';
  $c('pnote').value=c.note||'';
  $c('pnote').onchange=async e=>{ c.note=e.target.value.trim(); await dbPut('customers',c); syncToCloud('customers',c); };
  box.querySelectorAll('button').forEach(b=>b.onclick=async()=>{
    const t=new Set(c.tags||[]); t.has(b.dataset.k)?t.delete(b.dataset.k):t.add(b.dataset.k);
    c.tags=[...t]; await dbPut('customers',c); syncToCloud('customers',c); renderAll(); openCustomerDetail(id); });
};
// show mark + note while taking an order
$c('customerPickerWrap').parentElement.insertAdjacentHTML('afterend','<div id="capCust" style="font-size:13px;font-weight:600;color:var(--thread);margin:-6px 0 12px"></div>');
function showCust(){ const c=customerById($c('newOrderCustomer').value); $c('capCust').textContent=c&&isOwner()?`${mk(c)} ${c.note||''}`.trim():''; }
const pk0=pickCustomerFromDropdown; pickCustomerFromDropdown=id=>{ pk0(id); showCust(); };
$c('customerPickerInput').addEventListener('input',showCust);

// karigar parchi: number, garment, naap, tags. No price, no phone, no marks.
function printKarigar(){
  const o=state.orders.find(x=>x.id===state.currentOrderId); if(!o) return;
  const c=customerById(o.customerId)||{}, q=o.qty||1, m=(getMeasurementsByGarment(c)||{})[o.garment];
  let rows='';
  if(m&&m.values){ const tpl=getFieldTemplateFor(o.garment), ks=Object.keys(m.values).filter(k=>m.values[k]);
    rows=[...tpl.filter(f=>ks.includes(f)),...ks.filter(f=>!tpl.includes(f))].map(k=>`<div class="slip-row"><span>${escapeHTML(k)}</span><span>${formatMeasureValue(k,m.values[k],m.unit)}</span></div>`).join(''); }
  const body=`<div style="font-size:44px;font-weight:800;line-height:1">${c.no||''}</div><div class="slip-meta"><b>${escapeHTML(c.name||'')}</b></div>`+
   `<div class="slip-meta">${escapeHTML(o.garment)} · Qty ${q}${o.color?' · '+escapeHTML(o.color.name):''}${o.urgent?' · <b>URGENT</b>':''}</div><div class="slip-meta">Delivery: <b>${formatDate(o.dueDate)}</b></div><div class="slip-divider"></div>${rows}`+
   (m&&m.notes?`<div class="slip-notes">${escapeHTML(m.notes)}</div>`:'')+(o.notes?`<div class="slip-notes">${escapeHTML(o.notes)}</div>`:'')+'<div class="slip-divider"></div>'+
   Array.from({length:Math.min(q,20)},(_,i)=>`<div style="border:1px dashed #000;padding:6px;margin:6px 0;font-size:13px"><b style="font-size:18px">${c.no||''}</b> · ${formatDate(o.dueDate)} · ${escapeHTML(o.garment)} ${i+1}/${q}</div>`).join('');
  openPrintWindow(body,'@page{ size:80mm auto; margin:5mm; }',SLIP_PRINT_CSS,80,true);
}
document.querySelector('[onclick="printReceipt(state.currentOrderId)"]').insertAdjacentHTML('afterend','<button class="btn btn-outline btn-block" style="margin-top:10px" onclick="printKarigar()">Karigar parchi + tag</button>');

// close a day: unfinished orders move to the next free day, only after you confirm the list
async function persistCap(){
  cap.closed=(cap.closed||[]).filter(d=>d>=todayStr());
  await dbPut('meta',{key:'cap',value:cap}); syncShopMeta({capacityCfg:cap}); showClosed();
}
function showClosed(){ const el=$c('closedList'); if(el) el.textContent=(cap.closed||[]).length?'Band: '+cap.closed.filter(d=>d>=todayStr()).sort().map(formatDate).join(', '):''; }
async function closeDay(){
  const d=$c('closeDate').value; if(!d){ showToast('Date chuno'); return; }
  cap.closed=cap.closed||[];
  if(cap.closed.includes(d)){ if(confirm(formatDate(d)+' wapas kholna hai?')){ cap.closed=cap.closed.filter(x=>x!==d); await persistCap(); } return; }
  const list=state.orders.filter(o=>o.dueDate===d&&(o.status==='pending'||o.status==='progress')).sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));
  cap.closed.push(d);
  const after=d>todayStr()?d:todayStr(), old=list.map(o=>o.dueDate);
  list.forEach(o=>{ o.dueDate=nextFree(o.slots||1,after); });
  const text=list.map(o=>{ const c=customerById(o.customerId)||{}; return `${c.no||'-'} ${c.name||''} ${c.phone||''} → ${formatDate(o.dueDate)}`; }).join('\n');
  if(!confirm(`${formatDate(d)} band karna hai?\n\n${text||'Koi order shift nahi hoga.'}`)){ list.forEach((o,i)=>o.dueDate=old[i]); cap.closed.pop(); return; }
  for(const o of list){ o.updatedAt=Date.now(); await dbPut('orders',o); syncToCloud('orders',o); }
  await persistCap(); renderAll(); showToast(list.length+' order shift hue');
}
$c('capSun').closest('.info-card').insertAdjacentHTML('beforeend','<div class="field" style="margin-top:12px"><label>Band din (achanak chhutti)</label><input type="date" id="closeDate"></div><button class="btn btn-outline btn-block" onclick="closeDay()">Ye din band / kholo</button><p id="closedList" style="font-size:12.5px;color:var(--thread)"></p>');
const ra1=renderAll; renderAll=function(){ ra1(); showClosed(); };

// delivered orders leave the Home screen after the delivery day (still in Orders + customer page)
const us0=updateOrderStatus;
updateOrderStatus=async function(st){
  await us0(st); const o=state.orders.find(x=>x.id===state.currentOrderId); if(!o) return;
  o.deliveredAt=st==='delivered'?todayStr():null; await dbPut('orders',o); syncToCloud('orders',o);
};
const hm1=renderHomeOrders;
renderHomeOrders=function(){
  if($c('homeSearch').value.trim()){ hm1(); return; }
  const all=state.orders, t=todayStr();
  state.orders=all.filter(o=>o.status!=='delivered'||(o.deliveredAt||isoLocal(new Date(o.updatedAt||o.createdAt||0)))>=t);
  try{ hm1(); } finally{ state.orders=all; }
};

// slightly cooler look (delete this line to go back to the old colours)
document.head.insertAdjacentHTML('beforeend','<style>:root{--ink:#243447;--ink-soft:#3d5066;--linen:#EEF1F4;--linen-raised:#F8FAFB;--border:#DCE2E8}.topbar.scrolled{background:rgba(238,241,244,.92)}</style>');
