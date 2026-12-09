'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {once}=require('node:events');
const root=process.env.TV2_TEST_ROOT;
if(!root || !/^n01sport_test_[a-f0-9]{10}$/.test(process.env.DB_NAME||'')) throw Error('Run through run.cjs.');
const req=p=>require(path.join(root,p));
const pool=req('src/config/database'), app=req('src/app');
const booking=req('src/services/booking.service'), model=req('src/models/booking.model');
const availability=req('src/services/availability.service'), pricing=req('src/services/pricing.service');
const pay=req('src/services/payment.service'), refund=req('src/services/refund.service');
const gateway=req('src/integrations/payments/sandbox.adapter');
const m=JSON.parse(fs.readFileSync(path.join(root,'outputs/n01sport-tv2-detail/db-manifest.json')));
const catalog=require('./catalog.json'), cases=new Map(), results=[];
const sql=async(q,p=[]) => (await pool.execute(q,p))[0];
const one=async(q,p=[]) => (await sql(q,p))[0];
const court=code=>m.courts[code].id;
const input=(extra={})=>({court_id:court('TV2_BASE'),ngay:m.day,bat_dau:'16:30',ket_thuc:'17:30',khuyen_mai:'',...extra});
const quote=extra=>booking.makeQuote(booking.input(input(extra)));
const reject=async(fn,status)=>assert.rejects(async()=>await fn(),e=>e.status===status);
const add=(prefix,n,fn)=>{const id='TV2-'+prefix+'-'+String(n).padStart(3,'0');if(cases.has(id)||!catalog.some(c=>c.id===id))throw Error('Invalid or duplicate case '+id);cases.set(id,fn);};
let origin, customer, coach, owner, manager, staff, user, sequence=0, evidence='',extra;
function session() {
  let cookie='',csrf='';
  return async(url,status=200,fields) => {
    const r=await fetch(origin+url,{method:fields?'POST':'GET',headers:cookie?{cookie}:{},body:fields?new URLSearchParams({_csrf:csrf,...fields}):undefined,redirect:'manual',signal:AbortSignal.timeout(15000)});
    const c=r.headers.get('set-cookie'); if(c) cookie=c.split(';')[0];
    const text=await r.text(); const token=/name="_csrf" value="([^"]+)"/.exec(text)?.[1]; if(token) csrf=token;
    if(status!==null) assert.equal(r.status,status,url);
    return {status:r.status,text,location:r.headers.get('location')};
  };
}
async function login(role) { const s=session(); await s('/dang-nhap'); await s('/dang-nhap',303,{identifier:role+'@n01sport.vn',password:'Password123!'}); return s; }
async function fresh(options={}) {
  // Separate court/time for every state-changing scenario. No fixture booking is reset.
  const n=sequence++, c=court('TV2_PAGE_'+String(Math.floor(n/12)+1).padStart(2,'0'));
  const start=4*60+(n%12)*30, hm=v=>String(Math.floor(v/60)).padStart(2,'0')+':'+String(v%60).padStart(2,'0');
  const values=booking.input(input({court_id:c,bat_dau:hm(start),ket_thuc:hm(start+30),...options}));
  const held=await booking.reserve(user,values); return one('SELECT * FROM bookings WHERE id=?',[held.id]);
}
async function paymentFor(b) {const id=await pay.request(user.id,b.id); return one('SELECT * FROM payments WHERE id=?',[id]);}
async function callback(kind,row,variant='success') {
  const item={...row}; if(variant==='wrong-amount') item.amount=Number(item.amount)+1;
  if(variant==='zero') item.amount=0; if(variant==='unknown') item.id=9007199254740000;
  const e=gateway.simulate(kind,item,variant!=='failure');
  const signature=variant==='bad-signature'?'0'.repeat(64):e.signature;
  return {e,signature};
}
async function webhook(kind,row,variant='success') { const {e,signature}=await callback(kind,row,variant); return (kind==='payment'?pay:refund).webhook(e.body,signature); }
async function state(b,s) {assert.equal((await one('SELECT status FROM bookings WHERE id=?',[b.id])).status,s);}
const rm=req('src/models/refund.model'), im=req('src/models/incident.model');
async function incidentCase(options={}) {
 const b=await fresh(options.free?{khuyen_mai:'TV2FREE100'}:{});
 let p=null;if(!options.free){p=await paymentFor(b);await webhook('payment',p);}
 const incident=await im.blockDirect(b.court_id,m.actors.managerId,'TV2 automated incident',null);
 await sql('CALL tv2_propose_cancellation(?,?,?,?)',[b.id,incident,m.actors.managerId,'TV2 automated cancellation']);
 const cancellation=await one('SELECT * FROM booking_cancellation_requests WHERE booking_id=?',[b.id]);
 return {b,p,incident,cancellation};
}
async function approve(x) {await rm.decide(x.cancellation.id,m.actors.ownerId,true,'TV2 approved');await state(x.b,'CANCELLED');return one('SELECT r.* FROM refunds r JOIN refund_requests q ON q.id=r.request_id WHERE q.cancellation_id=? ORDER BY r.id DESC LIMIT 1',[x.cancellation.id]);}
async function sqlRejected(fn) {await assert.rejects(fn,e=>e.sqlState==='45000');}
function search(params) {return '/san?'+new URLSearchParams({ngay:m.day,...params});}
function register() {
  add('SEARCH',1,async()=>assert.match((await session()(search({q:'TV2_BASE'}))).text,/TV2_BASE/));
  for(const [n,column] of [[2,'name'],[3,'address']]) add('SEARCH',n,async()=>{
    const f=await one('SELECT '+column+' AS value FROM facilities WHERE id=?',[m.courts.TV2_BASE.facilityId]);
    const html=(await session()(search({q:f.value}))).text; assert.ok(html.includes('/san/'+court('TV2_BASE')));
  });
  add('SEARCH',4,async()=>assert.ok(!(await session()(search({q:'NONEXISTENT_918213'}))).text.includes('/san/'+court('TV2_BASE')+'"')));
  add('SEARCH',5,async()=>assert.match((await session()(search({q:'  TV2_BASE  '}))).text,/TV2_BASE/));
  add('SEARCH',6,async()=>assert.ok((await session()(search({q:''}))).text.includes('/san/')));
  for(const [n,name] of [[7,'TV2_INACTIVE'],[8,'TV2_SUSPENDED_C']]) add('SEARCH',n,async()=>assert.ok(!(await session()(search({q:name}))).text.includes('/san/'+court(name)+'"')));
  add('SEARCH',9,async()=>{const h=(await session()(search({q:'TV2_PAGE_',page:'1',khuVuc:'HOA_CUONG'}))).text; assert.match(h,/page=2/); assert.match(h,/q=TV2_PAGE_/); assert.match(h,/khuVuc=HOA_CUONG/); const p=(await session()(search({q:'TV2_PAGE_',page:'2',khuVuc:'HOA_CUONG'}))).text; assert.match(p,/TV2_PAGE_/);});
  add('SEARCH',10,async()=>{const c=await one('SELECT sport_type_id FROM courts WHERE id=?',[court('TV2_BASE')]);assert.ok((await session()(search({q:'TV2_BASE',mon:c.sport_type_id}))).text.includes('/san/'+court('TV2_BASE')));});
  add('SEARCH',11,async()=>session()(search({mon:999999}),422));
  add('SEARCH',12,async()=>assert.ok((await session()(search({q:'TV2_BASE',khuVuc:'HOA_CUONG'}))).text.includes('/san/'+court('TV2_BASE'))));
  add('SEARCH',13,async()=>{const a=await one('SELECT a.code FROM facility_areas a WHERE NOT EXISTS(SELECT 1 FROM facilities f WHERE f.area_code=a.code) LIMIT 1');assert.ok(a,'Need valid empty area'); const h=(await session()(search({khuVuc:a.code}))).text;assert.ok(!h.includes('/san/'+court('TV2_BASE')+'"'));});
  add('SEARCH',14,async()=>session()(search({khuVuc:'INVALID'}),422));
  add('SEARCH',15,async()=>{const c=await one('SELECT sport_type_id FROM courts WHERE id=?',[court('TV2_BASE')]); assert.ok((await session()(search({q:'TV2_BASE',mon:c.sport_type_id,khuVuc:'HOA_CUONG'}))).text.includes('/san/'+court('TV2_BASE')));});
  add('SEARCH',16,async()=>session()(search({minPrice:'200000',maxPrice:'100000'}),422));
  add('SEARCH',17,async()=>session()(search({minPrice:'abc'}),422));
  for(const [n,sort] of [[18,'price_asc'],[19,'price_desc']]) add('SEARCH',n,async()=>{
    const cm=req('src/models/court.model'); const data=await cm.searchPublicCourts({day:m.day,sort});const rows=data.rows||data;
    const priced=rows.filter(r=>r.min_rate!==null);const values=priced.map(r=>Number(r.min_rate));assert.ok(values.length>1);assert.deepEqual(values,[...values].sort((a,b)=>sort==='price_asc'?a-b:b-a));assert.ok(rows.slice(priced.length).every(r=>r.min_rate===null));
  });
  add('SEARCH',20,async()=>session()('/san/'+court('TV2_BASE')+'?ngay='+m.day));
  add('SEARCH',21,async()=>session()('/san/'+court('TV2_INACTIVE')+'?ngay='+m.day,404));
  add('SEARCH',22,async()=>session()('/san/99999999?ngay='+m.day,404));
  add('SEARCH',23,async()=>{const d=await availability.daily(court('TV2_BASE'),m.day);assert.equal(d.slots.length,36);for(let i=0;i<35;i++)assert.equal(d.slots[i].endHm,d.slots[i+1].startHm);});
  add('SEARCH',24,async()=>{const d=await availability.daily(court('TV2_BASE'),m.day); assert.ok(!d.slots.some(s=>s.startHm<'04:00')); await reject(()=>quote({bat_dau:'03:30',ket_thuc:'04:00'}),422);});
  add('SEARCH',25,async()=>assert.equal((await quote({bat_dau:'04:00',ket_thuc:'04:30'})).amount,45000));
  add('SEARCH',26,async()=>assert.equal((await quote({bat_dau:'21:30',ket_thuc:'22:00'})).amount,65000));
  for(const [n,c,hm,expected] of [[27,'TV2_BASE','10:00','BLOCKED'],[28,'TV2_BASE','12:00','BLOCKED'],[29,'TV2_NOPRICE','14:00','UNPRICED'],[30,'TV2_CLOSED','14:00','CLOSED'],[32,'TV2_PAY','16:30','BOOKED'],[33,'TV2_PAY','15:00','AVAILABLE']]) add('SEARCH',n,async()=>assert.equal((await availability.daily(court(c),m.day)).slots.find(s=>s.startHm===hm).state,expected));
  add('SEARCH',31,async()=>{const d=await availability.daily(court('TV2_BASE'),'2020-01-01');assert.ok(d.slots.filter(s=>s.state!=='CLOSED').every(s=>s.state==='PAST'));});
  add('BOOK',1,async()=>{const r=await session()('/san/'+court('TV2_BASE')+'/dat-san?ngay='+m.day,302);assert.match(r.location,/dang-nhap/);});
  add('BOOK',2,async()=>customer('/san/'+court('TV2_BASE')+'/dat-san?ngay='+m.day));
  add('BOOK',3,async()=>{await coach('/san/'+court('TV2_BASE')+'/dat-san?ngay='+m.day); const cu=await one("SELECT * FROM users WHERE email='coach@n01sport.vn'");const b=await booking.reserve(cu,booking.input(input({court_id:court('TV2_PROMO'),bat_dau:'20:00',ket_thuc:'20:30'})));assert.ok(await one('SELECT b.id FROM bookings b JOIN customers c ON c.id=b.customer_id WHERE b.id=? AND c.user_id=?',[b.id,cu.id]));});
  for(const [n,start,end,amount] of [[4,'14:00','14:30',45000],[5,'16:30','17:30',110000],[6,'19:00','20:00',130000]]) add('BOOK',n,async()=>assert.equal((await quote({bat_dau:start,ket_thuc:end})).amount,amount));
  for(const [n,fields] of [[7,{bat_dau:'16:15'}],[8,{ket_thuc:'16:30'}],[9,{ket_thuc:'16:00'}],[10,{ket_thuc:'22:30'}],[11,{bat_dau:'03:30'}],[12,{ngay:'2026-02-30'}],[13,{bat_dau:''}],[14,{ngay:'2020-01-01'}],[15,{bat_dau:'21:30',ket_thuc:'04:30'}]]) add('BOOK',n,async()=>customer('/dat-san/bao-gia',n===14?409:422,input(fields)));
  add('BOOK',16,async()=>{const q=await quote({khuyen_mai:'DANANG20'});assert.deepEqual([q.amount,q.discount,q.due],[110000,22000,88000]);});
  for(const [n,code] of [[17,'NO_SUCH_CODE'],[18,'TV2_EXPIRED'],[19,'TV2_FUTURE'],[20,'TV2_PENDING'],[21,'TV2_REJECTED'],[22,'TV2_DISABLED'],[23,'TV2_WRONG_FAC'],[24,'TV2_LIMIT1'],[27,'x'.repeat(41)]]) add('BOOK',n,async()=>customer('/dat-san/bao-gia',422,input({khuyen_mai:code})));
  for(const [n,code] of [[25,'  DANANG20  '],[26,'danang20']]) add('BOOK',n,async()=>assert.equal((await quote({khuyen_mai:code})).due,88000));
  add('BOOK',28,async()=>assert.equal((await quote({khuyen_mai:''})).due,110000));
  add('BOOK',29,async()=>{const q=await quote({khuyen_mai:'TV2_FIXED200K'});assert.deepEqual([q.discount,q.due],[110000,0]);});
  add('BOOK',30,async()=>customer('/dat-san/bao-gia',422,input({bat_dau:'14:00',ket_thuc:'14:30',khuyen_mai:'TV2_MIN110'})));
  add('BOOK',31,async()=>assert.equal((await quote({khuyen_mai:'TV2_MIN110'})).due,88000));
  add('BOOK',32,async()=>{const b=await fresh();await state(b,'PENDING_PAYMENT');assert.equal(+b.expires_at-+b.created_at,900000);});
  add('BOOK',33,async()=>{const b=await fresh({khuyen_mai:'TV2FREE100'});await state(b,'CONFIRMED');assert.equal(Number(b.amount_due),0);assert.equal((await sql('SELECT id FROM payments WHERE booking_id=?',[b.id])).length,0);});
  add('BOOK',34,async()=>{const f=input({court_id:court('TV2_PROMO'),bat_dau:'19:00',ket_thuc:'19:30'});const r=await Promise.all([customer('/dat-san',null,f),coach('/dat-san',null,f)]);assert.deepEqual(r.map(x=>x.status).sort(),[303,409]);assert.equal(Number((await one('SELECT COUNT(*) AS n FROM bookings WHERE court_id=? AND start_at=TIMESTAMP(?,\'19:00\')-INTERVAL 7 HOUR',[court('TV2_PROMO'),m.day])).n),1);});
  add('BOOK',35,async()=>{for(const [s,e]of [['18:00','18:30'],['18:30','19:00']])await customer('/dat-san',303,input({court_id:court('TV2_BASE'),bat_dau:s,ket_thuc:e}));});
  add('BOOK',36,async()=>customer('/dat-san',409,input({court_id:court('TV2_BASE'),bat_dau:'18:00',ket_thuc:'19:00'})));
  add('BOOK',37,async()=>customer('/dat-san',409,input({bat_dau:'10:00',ket_thuc:'10:30'})));
  add('BOOK',38,async()=>{const html=(await customer('/tai-khoan/lich-dat')).text;assert.ok(html.includes(m.bookings.PAID.code));assert.ok(!html.includes(m.bookings.COACH.code));});
  add('BOOK',39,async()=>coach('/tai-khoan/lich-dat/'+m.bookings.PAID.id,404));
  add('BOOK',40,async()=>{const b=await fresh();await booking.cancel(user.id,b.id);const h=await model.history(b.id);assert.ok(h.some(x=>x.to_status==='CANCELLED'&&x.reason));});
  for(const [n,key,status] of [[1,'CANCEL_GT12',303],[2,'CANCEL_LT12',409],[3,'PENDING',303],[4,'CANCELLED',409],[5,'CHECKED_IN',409],[6,'COMPLETED',409]]) add('CANCEL',n,async()=>{await customer('/tai-khoan/lich-dat/'+m.bookings[key].id);await customer('/tai-khoan/lich-dat/'+m.bookings[key].id+'/huy',status,{});if(status===303)await state(m.bookings[key],'CANCELLED');});
  add('CANCEL',7,async()=>{const b=await fresh({bat_dau:'16:30',ket_thuc:'17:30',khuyen_mai:'DANANG20'}),p=await paymentFor(b);assert.equal(Number(p.amount),88000);await webhook('payment',p);await booking.cancel(user.id,b.id);assert.equal((await sql('SELECT q.id FROM refund_requests q JOIN payments p ON p.id=q.payment_id WHERE p.booking_id=?',[b.id])).length,0);assert.equal((await one('SELECT status FROM promotion_usages WHERE booking_id=?',[b.id])).status,'USED');});
  add('CANCEL',8,async()=>{await coach('/tai-khoan/lich-dat');await coach('/tai-khoan/lich-dat/'+m.bookings.PAID.id+'/huy',404,{});});
  add('CANCEL',9,async()=>{await model.expire();await state(m.bookings.EXPIRED,'EXPIRED');});
  add('CANCEL',10,async()=>reject(()=>pay.request(user.id,m.bookings.EXPIRED.id),409));
  add('CANCEL',12,async()=>{await model.expire();const before=await one('SELECT COUNT(*) n FROM booking_status_history WHERE booking_id=?',[m.bookings.EXPIRED.id]);await model.expire();assert.deepEqual(await one('SELECT COUNT(*) n FROM booking_status_history WHERE booking_id=?',[m.bookings.EXPIRED.id]),before);});
  add('PAY',1,async()=>{const b=await fresh(),p=await paymentFor(b);assert.equal(Number(p.amount),Number(b.amount_due));assert.equal(JSON.parse(p.qr_payload).amount,Number(b.amount_due));await customer('/tai-khoan/lich-dat/'+b.id);assert.match((await customer('/tai-khoan/lich-dat/'+b.id+'/thanh-toan')).text,/data:image\/png;base64,/);});
  add('PAY',2,async()=>{const b=await fresh();const a=await pay.request(user.id,b.id),c=await pay.request(user.id,b.id);assert.equal(a,c);assert.equal((await sql('SELECT id FROM payments WHERE booking_id=?',[b.id])).length,1);});
  add('PAY',3,async()=>{const b=await fresh();const ids=await Promise.all([pay.request(user.id,b.id),pay.request(user.id,b.id)]);assert.equal(ids[0],ids[1]);assert.equal((await sql('SELECT id FROM payments WHERE booking_id=?',[b.id])).length,1);});
  add('PAY',4,async()=>{const b=await fresh(),p=await paymentFor(b);await webhook('payment',p,'failure');assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'FAILED');assert.notEqual(await pay.request(user.id,b.id),p.id);});
  for(const [n,key]of [[5,'FREE'],[6,'CANCELLED'],[7,'PAID']])add('PAY',n,async()=>reject(()=>pay.request(user.id,m.bookings[key].id),409));
  add('PAY',8,async()=>coach('/tai-khoan/lich-dat/'+m.bookings.PAID.id+'/thanh-toan',404));
  add('PAY',9,async()=>owner('/tai-khoan/lich-dat/'+m.bookings.PAID.id+'/thanh-toan',403));
  add('PAY',10,async()=>{const b=await fresh(),p=await paymentFor(b);await webhook('payment',p);await state(b,'CONFIRMED');assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'SUCCEEDED');});
  add('PAY',11,async()=>{const b=await fresh(),p=await paymentFor(b);await webhook('payment',p,'failure');await state(b,'PENDING_PAYMENT');assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'FAILED');});
  for(const [n,variant,status]of [[12,'bad-signature',401],[13,'wrong-amount',409],[14,'zero',422],[16,'unknown',404]])add('PAY',n,async()=>{const b=await fresh(),p=await paymentFor(b);if(n===13)assert.equal((await webhook('payment',p,variant)).outcome,'MISMATCH');else await reject(()=>webhook('payment',p,variant),status);assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'PENDING');});
  add('PAY',15,async()=>{const b=await fresh(),p=await paymentFor(b),{e,signature}=await callback('payment',p);await pay.webhook(e.body,signature);assert.equal((await pay.webhook(e.body,signature)).outcome,'DUPLICATE');await state(b,'CONFIRMED');});
  for(const [n,key]of [[17,'EXPIRED'],[18,'CANCELLED']])add('PAY',n,async()=>{const b=m.bookings[key],p=await one('SELECT * FROM payments WHERE id=?',[b.paymentId]);await webhook('payment',p);assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'LATE_SUCCESS');await state(b,key==='EXPIRED'?'EXPIRED':'CANCELLED');});
  add('PAY',19,async()=>{const b=await fresh(),p=await paymentFor(b);await webhook('payment',p,'failure');const second=await paymentFor(b);await webhook('payment',second);await webhook('payment',p);assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'LATE_SUCCESS');await state(b,'CONFIRMED');});
  add('PAY',20,async()=>{await customer('/tai-khoan/lich-dat');await customer('/chu-he-thong/mo-phong/thanh-toan/'+m.bookings.PAID.paymentId,403,{result:'success'});});
  add('PAY',21,async()=>customer('/tai-khoan/lich-dat/'+m.bookings.PAID.id+'/bien-nhan'));
  add('PAY',22,async()=>coach('/tai-khoan/lich-dat/'+m.bookings.PAID.id+'/bien-nhan',404));
  add('PAY',23,async()=>{const b=await fresh();await customer('/tai-khoan/lich-dat/'+b.id+'/bien-nhan',404);});
  add('PAY',24,async()=>{const b=await fresh({khuyen_mai:'TV2FREE100'});await customer('/tai-khoan/lich-dat/'+b.id+'/bien-nhan',404);assert.equal((await sql('SELECT id FROM payments WHERE booking_id=?',[b.id])).length,0);});
  add('REFUND',1,async()=>{const x=await incidentCase();assert.equal(x.cancellation.status,'PENDING');await state(x.b,'CONFIRMED');});
  add('REFUND',2,async()=>{const x=await incidentCase();await sqlRejected(()=>sql('CALL tv2_propose_cancellation(?,?,?,?)',[x.b.id,x.incident,m.actors.managerId,'Duplicate']));assert.equal((await sql('SELECT id FROM booking_cancellation_requests WHERE booking_id=?',[x.b.id])).length,1);});
  add('REFUND',3,async()=>{const x=await incidentCase(),r=await approve(x);assert.equal(Number(r.amount),Number(x.p.amount));assert.equal(r.status,'PENDING');});
  add('REFUND',4,async()=>{const x=await incidentCase();await rm.decide(x.cancellation.id,m.actors.ownerId,false,'Keep this booking');assert.equal((await one('SELECT status FROM booking_cancellation_requests WHERE id=?',[x.cancellation.id])).status,'REJECTED');await state(x.b,'CONFIRMED');});
  add('REFUND',5,async()=>{const x=await incidentCase();await sqlRejected(()=>rm.decide(x.cancellation.id,m.actors.ownerId,false,''));assert.equal((await one('SELECT status FROM booking_cancellation_requests WHERE id=?',[x.cancellation.id])).status,'PENDING');});
  add('REFUND',6,async()=>{const x=await incidentCase();await approve(x);await sqlRejected(()=>rm.decide(x.cancellation.id,m.actors.ownerId,true,'Again'));assert.equal((await sql('SELECT id FROM refund_requests WHERE cancellation_id=?',[x.cancellation.id])).length,1);});
  add('REFUND',7,async()=>{const x=await incidentCase();await manager('/quan-ly/su-co');await manager('/chu-he-thong/hoan-tien/'+x.cancellation.id+'/duyet',403,{decision:'approve'});await state(x.b,'CONFIRMED');});
  add('REFUND',8,async()=>{
    const c=court('TV2_INCIDENT');await im.blockDirect(c,m.actors.managerId,'Three separate decisions',null);const t=await one('SELECT MAX(id) id FROM technical_tickets WHERE court_id=?',[c]);
    for(const key of ['INC_A','INC_B','INC_C'])await sql('CALL tv2_propose_cancellation(?,?,?,?)',[m.bookings[key].id,t.id,m.actors.managerId,'Incident']);
    const q=await sql('SELECT * FROM booking_cancellation_requests WHERE incident_id=? ORDER BY booking_id',[t.id]);assert.equal(q.length,3);await rm.decide(q[0].id,m.actors.ownerId,true,'Approve A');await rm.decide(q[1].id,m.actors.ownerId,false,'Reject B');
    assert.deepEqual((await sql('SELECT status FROM booking_cancellation_requests WHERE incident_id=? ORDER BY booking_id',[t.id])).map(x=>x.status),['APPROVED','REJECTED','PENDING']);
  });
  for(const n of [9,10,11,12,13,14,15,16])add('REFUND',n,async()=>{
    const x=await incidentCase(),r=await approve(x);
    if(n===9){await webhook('refund',r);assert.equal((await one('SELECT status,amount FROM refunds WHERE id=?',[r.id])).status,'SUCCEEDED');assert.equal(Number(r.amount),Number(x.p.amount));}
    if(n===10){await webhook('refund',r,'failure');assert.equal((await one('SELECT status FROM refunds WHERE id=?',[r.id])).status,'FAILED');}
    if(n===11){await webhook('refund',r,'failure');await refund.retry(r.request_id);const retry=await one("SELECT * FROM refunds WHERE request_id=? AND status='PENDING'",[r.request_id]);assert.notEqual(retry.id,r.id);await webhook('refund',retry);assert.equal((await one('SELECT status FROM refunds WHERE id=?',[retry.id])).status,'SUCCEEDED');}
    if(n===12)await reject(()=>refund.retry(r.request_id),409);
    if(n===13){await webhook('refund',r);await reject(()=>refund.retry(r.request_id),409);}
    if(n===14){await webhook('refund',r);await webhook('refund',r);assert.equal((await sql('SELECT id FROM refunds WHERE request_id=?',[r.request_id])).length,1);assert.equal((await one('SELECT status FROM refunds WHERE id=?',[r.id])).status,'SUCCEEDED');}
    if(n===15||n===16){await reject(()=>webhook('refund',r,n===15?'wrong-amount':'bad-signature'),n===15?409:401);assert.equal((await one('SELECT status FROM refunds WHERE id=?',[r.id])).status,'PENDING');}
  });
  for(const n of [17,18,19])add('REFUND',n,async()=>{const b=await fresh(),p=await paymentFor(b);await booking.cancel(user.id,b.id);await webhook('payment',p);if(n===18){await sqlRejected(()=>rm.reconcile(p.id,m.actors.ownerId,''));return;}await rm.reconcile(p.id,m.actors.ownerId,'Return late payment');if(n===19)await sqlRejected(()=>rm.reconcile(p.id,m.actors.ownerId,'Duplicate'));const q=await one('SELECT * FROM refund_requests WHERE payment_id=?',[p.id]);assert.equal(q.status,'APPROVED');assert.equal(Number(q.amount),Number(p.amount));});
  add('REFUND',20,async()=>{const x=await incidentCase({free:true});await approve(x);assert.equal((await one('SELECT status FROM promotion_usages WHERE booking_id=?',[x.b.id])).status,'RELEASED');await sqlRejected(()=>rm.decide(x.cancellation.id,m.actors.ownerId,true,'Again'));assert.equal((await sql('SELECT id FROM promotion_usages WHERE booking_id=?',[x.b.id])).length,1);});
  add('REFUND',21,async()=>{const x=await incidentCase({free:true});await approve(x);assert.equal((await sql('SELECT id FROM payments WHERE booking_id=?',[x.b.id])).length,0);assert.equal((await sql('SELECT id FROM refund_requests WHERE cancellation_id=?',[x.cancellation.id])).length,0);});
  add('INT',1,async()=>{const s=session(),p='/san/'+court('TV2_BASE')+'/dat-san?ngay='+m.day;await s(p,302);await s('/dang-nhap');const r=await s('/dang-nhap',303,{identifier:'customer@n01sport.vn',password:'Password123!'});assert.ok(r.location);await s(p);});
  add('INT',3,async()=>{const h=(await manager('/quan-ly/lich-dat?ngay='+m.day)).text;assert.ok(h.includes(m.bookings.PAID.code));assert.ok(!h.includes(m.bookings.OTHER_FAC.code));});
  add('INT',6,async()=>{const b=m.bookings.PAID;const c=await one('SELECT court_fee,discount_amount,amount_due FROM bookings WHERE id=?',[b.id]);const lines=await sql('SELECT * FROM booking_price_lines WHERE booking_id=? ORDER BY id',[b.id]);
    const weekday=new Date(m.day+'T12:00:00Z').getUTCDay()||7;
    await req('src/models/court.model').createOwnerApprovedPrices({ownerId:m.actors.ownerId,courtId:court('TV2_PAY'),weekdays:[weekday],startsTime:'04:00:00',endsTime:'17:00:00',hourlyRate:91000,validFrom:m.day,decisionNote:'TV2 snapshot test new version'});
    const d=await availability.daily(court('TV2_PAY'),m.day);assert.equal(Number(d.prices.find(p=>p.starts_time==='04:00:00').hourly_rate),91000);
    assert.deepEqual(await one('SELECT court_fee,discount_amount,amount_due FROM bookings WHERE id=?',[b.id]),c);assert.deepEqual(await sql('SELECT * FROM booking_price_lines WHERE booking_id=? ORDER BY id',[b.id]),lines);});
  add('INT',7,async()=>{const id=court('TV2_PAGE_13');assert.equal(Number((await one("SELECT COUNT(*) n FROM bookings WHERE court_id=? AND status IN ('CONFIRMED','CHECKED_IN','PENDING_PAYMENT')",[id])).n),0);await sql("UPDATE courts SET status='INACTIVE' WHERE id=?",[id]);try{await reject(()=>availability.daily(id,m.day),404);await reject(()=>booking.reserve(user,booking.input(input({court_id:id}))),404);}finally{await sql("UPDATE courts SET status='ACTIVE' WHERE id=?",[id]);}});
  add('INT',8,async()=>{const h=(await manager('/quan-ly/lich-san?courtId='+court('TV2_PAY')+'&date='+m.day)).text;assert.ok(h.includes(m.bookings.PAID.code));assert.equal((await availability.daily(court('TV2_PAY'),m.day)).slots.find(s=>s.startHm==='16:30').state,'BOOKED');});
  add('INT',9,async()=>{const values=input({court_id:court('TV2_PROMO'),bat_dau:'21:00',ket_thuc:'21:30',khuyen_mai:'TV2_FIXED200K'});await booking.makeQuote(booking.input(values));await sql("UPDATE promotions SET is_enabled=0 WHERE code='TV2_FIXED200K'");try{await reject(()=>booking.reserve(user,booking.input(values)),422);}finally{await sql("UPDATE promotions SET is_enabled=1 WHERE code='TV2_FIXED200K'");}});
  add('INT',16,async()=>{const x=await incidentCase();await approve(x);await sqlRejected(()=>rm.decide(x.cancellation.id,m.actors.ownerId,true,'Again'));const n=await sql("SELECT user_id FROM notifications WHERE booking_id=? AND kind='BOOKING_CANCELLED'",[x.b.id]);assert.equal(n.length,1);assert.equal(Number(n[0].user_id),Number(user.id));});
  add('INT',17,async()=>{const x=await incidentCase(),r=await approve(x);assert.equal((await sql("SELECT id FROM notifications WHERE booking_id=? AND kind='REFUND_SUCCEEDED'",[x.b.id])).length,0);await webhook('refund',r);const n=await sql("SELECT user_id FROM notifications WHERE booking_id=? AND kind='REFUND_SUCCEEDED'",[x.b.id]);assert.equal(n.length,1);assert.equal(Number(n[0].user_id),Number(user.id));});
  add('INT',18,async()=>{const b=await fresh(),p=await paymentFor(b);const t=await im.blockDirect(b.court_id,m.actors.managerId,'Block pending QR',null);await reject(()=>pay.request(user.id,b.id),409);await webhook('payment',p);assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'LATE_SUCCESS');assert.ok(t);});
  add('INT',20,async()=>{await staff('/quan-ly/su-co');await staff('/quan-ly/su-co/'+m.bookings.INC_A.id+'/block',403,{note:'Forbidden block'});});
  add('INT',23,async()=>{const b=await fresh(),p=await paymentFor(b),{e,signature}=await callback('payment',p);const r=await fetch(origin+'/webhooks/payments',{method:'POST',headers:{'content-type':'application/json','X-TV2-Signature':signature},body:e.body});assert.equal(r.status,200);await state(b,'CONFIRMED');});
  extra=require('./remaining.cjs').register({add,sql,one,court,m,input,booking,model,availability,quote,fresh,paymentFor,webhook,pay,im,rm,refund,approve,incidentCase,req,state,callback,reject,pool,
   setEvidence(value){evidence=value;},
   getActors(){return {customer,coach,owner,manager,staff,user,session};},
   async relogin(role){const s=await login(role);if(role==='coach')coach=s;else if(role==='staff')staff=s;else if(role==='customer')customer=s;else if(role==='manager')manager=s;else if(role==='owner')owner=s;}
  });
}
async function main(){
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');origin='http://127.0.0.1:'+server.address().port;
 try {
  [customer,coach,owner,manager,staff]=await Promise.all(['customer','coach','owner','manager','staff'].map(login));
  user=await one("SELECT * FROM users WHERE email='customer@n01sport.vn'");register();
  for(const c of catalog){const fn=cases.get(c.id);if(!fn){results.push({...c,status:'NOT_IMPLEMENTED',detail:'Chưa có kịch bản tự động trong gói này; không tính là đạt.'});continue;}
   const start=performance.now();evidence='';try{await fn();results.push({...c,status:'PASS',ms:Math.round(performance.now()-start),detail:evidence});}catch(e){results.push({...c,status:e.code==='BLOCKED_FEATURE'?'BLOCKED_FEATURE':'FAIL',ms:Math.round(performance.now()-start),detail:String(e.message).slice(0,1000)});}
   // Release only blocks created by this suite so later cases have independent availability.
   try{const blocks=await sql("SELECT incident_id FROM court_blocks WHERE released_at IS NULL AND reason IN ('TV2 automated incident','Three separate decisions','Block pending QR')");for(const block of blocks)await sql('CALL tv2_change_incident(?,?,?,?,?)',[block.incident_id,m.actors.managerId,'REOPEN','Automated test cleanup',null]);}catch(e){results.at(-1).status='FAIL';results.at(-1).detail+=' Cleanup: '+e.message;}
   console.log(c.id+' '+results.at(-1).status);
  }
 } finally {extra?.restore();await new Promise(r=>server.close(r));await pool.end();writeReport();}
 if(results.some(x=>x.status==='FAIL'))process.exitCode=1;
 else if(results.some(x=>x.status==='BLOCKED_FEATURE'))process.exitCode=2;
}
function writeReport(){
 const counts={};for(const r of results)counts[r.status]=(counts[r.status]||0)+1;
 const output=process.env.TV2_REPORT_DIR;const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({at:new Date().toISOString(),database:m.database,counts,results},null,2));
 fs.writeFileSync(path.join(output,'report.html'),'<!doctype html><meta charset="utf-8"><title>TV2 automated tests</title><style>body{font:15px system-ui;margin:32px}table{border-collapse:collapse;width:100%}td,th{padding:9px;border:1px solid #ccc;text-align:left}.PASS{background:#dcfce7}.FAIL{background:#fee2e2}.NOT_IMPLEMENTED,.BLOCKED_FEATURE{background:#fef9c3}pre{white-space:pre-wrap}</style><h1>TV2 — Kết quả test tự động</h1><p>'+esc(JSON.stringify(counts))+'</p><p>HTTP/backend + MySQL thật trên schema test riêng. Chưa kiểm tra thao tác JavaScript hoặc hiển thị trong trình duyệt. BLOCKED_FEATURE = thiếu chức năng hoặc adapter tích hợp; không tính là PASS. Các ca thời gian nhanh dùng đồng hồ JS/MySQL kiểm soát, không thay giờ máy. Xem chi tiết phạm vi từng ca.</p><table><tr><th>Mã Excel</th><th>Tab / dòng</th><th>Tình huống</th><th>Kết quả</th><th>Chi tiết</th></tr>'+results.map(r=>'<tr class="'+r.status+'"><td>'+esc(r.id)+'</td><td>'+esc(r.sheet)+' / '+r.row+'</td><td>'+esc(r.title)+'</td><td>'+r.status+'</td><td><pre>'+esc(r.detail)+'</pre></td></tr>').join('')+'</table>');
 console.log(JSON.stringify(counts));
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
