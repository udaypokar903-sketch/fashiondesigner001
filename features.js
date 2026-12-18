// Daily order capacity. Loads AFTER app.js. Touches no existing data.
let cap={capacity:4,sunday:false}, capBusy=false, capUnsub=null;
const $c=id=>document.getElementById(id);
const isoLocal=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
todayStr=()=>isoLocal(new Date());   // old one used UTC: wrong date before 5:30 AM in India

const dayLoad=d=>state.orders.filter(o=>o.dueDate===d).reduce((n,o)=>n+(o.slots||1),0);
const dayOff=d=>!cap.sunday&&new Date(d+'T12:00').getDay()===0;
const dayFits=(d,s)=>!dayOff(d)&&(dayLoad(d)===0||dayLoad(d)+s<=cap.capacity);
function nextFree(slots){
  const d=new Date(todayStr()+'T12:00');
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
