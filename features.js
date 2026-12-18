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
  const d=$c('newOrderDue').value;
  $c('capHint').textContent=d?`${formatDate(d)}: ${dayLoad(d)}/${cap.capacity} bhare${dayOff(d)?' (chhutti)':''}`:'';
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
  if(d&&!urgent&&!dayFits(d,slots)&&!confirm('Ye din full ya band hai. Phir bhi order lena hai?')) return;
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
 '<div class="row-2"><div class="field"><label>Kitni jagah lega</label><input type="number" id="capSlots" min="1" value="1"></div><div class="field"><label>&nbsp;</label><label style="display:flex;gap:8px;align-items:center;padding:12px 0"><input type="checkbox" id="capUrgent" style="width:auto"> Urgent (aaj)</label></div></div><p id="capHint" style="font-size:12.5px;color:var(--muted);margin:-6px 0 14px"></p>');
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
