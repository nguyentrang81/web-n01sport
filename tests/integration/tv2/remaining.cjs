'use strict';
const assert=require('node:assert/strict');
const {install}=require('./clock.cjs');
const adapters=require('./integration-adapters.cjs');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
class MissingFeature extends Error {constructor(message){super(message);this.code='BLOCKED_FEATURE';}}
function need(name,reason){if(typeof adapters[name]!=='function')throw new MissingFeature(reason+'; chưa có adapter HTTP '+name+' trong integration-adapters.cjs.');return adapters[name];}
function register(ctx){
 const {add,sql,one,court,m,input,booking,model,availability,quote,fresh,paymentFor,webhook,pay,im,rm,refund,approve,incidentCase,req,state,callback,reject,getActors}=ctx;
 let clock;
 const getClock=()=>clock??=install(ctx.pool);
 const checkSlot=async(b,expected)=>{const local=new Date(+b.start_at+7*3600000),day=local.toISOString().slice(0,10),hm=local.toISOString().slice(11,16);const d=await availability.daily(b.court_id,day);assert.equal(d.slots.find(s=>s.startHm===hm)?.state,expected);};
 const captured=async(options={})=>{const b=await fresh(options),p=await paymentFor(b);await webhook('payment',p);return {b,p};};
 add('CANCEL',11,async()=>{
  const {customer}=getActors(),values=input({court_id:court('TV2_PAGE_12'),bat_dau:'20:00',ket_thuc:'20:30'});
  await customer('/san/'+values.court_id+'/dat-san?ngay='+m.day);
  const r=await customer('/dat-san',303,values),id=Number(r.location.split('/').at(-1));const b=await one('SELECT * FROM bookings WHERE id=?',[id]);
  assert.equal(+b.expires_at-+b.created_at,900000);
  if(process.env.TV2_REAL_TIME==='true'){
   console.log('TV2-CANCEL-011: real 15-minute wait started.');
   while(Date.now()<=+b.expires_at)await wait(Math.min(30000,Math.max(1,+b.expires_at-Date.now()+50)));
   ctx.setEvidence('Chờ đủ 15 phút thực tế; không đổi expires_at hoặc đồng hồ.');
   await finish();
  }else{
   const c=getClock();await c.with(+b.expires_at-1,async()=>{await checkSlot(b,'BOOKED');await state(b,'PENDING_PAYMENT');});
   await c.with(+b.expires_at+1,finish);
   ctx.setEvidence('Đồng hồ JS và phiên MySQL được kiểm soát: trước/sau đủ 900.000 ms. Chưa chờ 15 phút thực tế; dùng --real-time để kiểm tra thời gian thực.');
  }
  async function finish(){await checkSlot(b,'AVAILABLE');await model.expire();await state(b,'EXPIRED');}
 });
 add('INT',2,async()=>{
  const {coach}=getActors(),u=await one("SELECT id FROM users WHERE email='coach@n01sport.vn'");
  const before=await sql('SELECT b.id,b.status,b.amount_due FROM bookings b JOIN customers c ON c.id=b.customer_id WHERE c.user_id=? ORDER BY b.id',[u.id]);
  await coach('/tai-khoan/lich-dat');
  await sql("UPDATE users SET status='LOCKED' WHERE id=?",[u.id]);
  try{
   assert.equal(Number((await one('SELECT COUNT(*) n FROM auth_sessions WHERE user_id=? AND revoked_at IS NULL',[u.id])).n),0);
   for(const [url,fields] of [['/tai-khoan/lich-dat',undefined],['/dat-san',input()],['/tai-khoan/lich-dat/'+m.bookings.COACH.id+'/huy',{}]]){const r=await coach(url,302,fields);assert.match(r.location,/dang-nhap/);}
   assert.deepEqual(await sql('SELECT b.id,b.status,b.amount_due FROM bookings b JOIN customers c ON c.id=b.customer_id WHERE c.user_id=? ORDER BY b.id',[u.id]),before);
  }finally{await sql("UPDATE users SET status='ACTIVE' WHERE id=?",[u.id]);await ctx.relogin('coach');}
  ctx.setEvidence('Khoá trạng thái bằng SQL để chuẩn bị tình huống; kiểm tra trigger thu hồi phiên và HTTP. Chưa kiểm tra màn quản trị khoá tài khoản.');
 });
 add('INT',4,async()=>{
  const {owner,session}=getActors(),f=await one('SELECT id,area_code FROM facilities WHERE id=?',[m.courts.TV2_BASE.facilityId]);
  const area=await one('SELECT code FROM facility_areas WHERE code<>? ORDER BY code LIMIT 1',[f.area_code]);assert.ok(area);
  await owner('/chu-he-thong/dia-ban-co-so');
  try{await owner('/chu-he-thong/dia-ban-co-so/'+f.id,303,{area_code:area.code});
   const courtLink = new RegExp('href="/san/' + court('TV2_BASE') + '(?=[?"])');
   for(const [code,visible]of [[area.code,true],[f.area_code,false]]){
    const query = new URLSearchParams({q:'TV2_BASE',ngay:m.day,khuVuc:code});
    const {text} = await session()('/san?' + query);
    assert.equal(courtLink.test(text),visible,'Court visibility in ward ' + code);
   }
  }finally{await owner('/chu-he-thong/dia-ban-co-so/'+f.id,303,{area_code:f.area_code});}
 });
 add('INT',5,async()=>{
  const {manager,customer}=getActors(),id=court('TV2_PAGE_11'),weekday=new Date(m.day+'T12:00:00Z').getUTCDay()||7;
  // Existing confirmed booking remains inside both old and new opening hours.
  const r=await customer('/dat-san',303,input({court_id:id,bat_dau:'16:00',ket_thuc:'16:30',khuyen_mai:'TV2FREE100'}));const bid=Number(r.location.split('/').at(-1));
  await manager('/quan-ly/san/'+id+'/sua');
  try{await manager('/quan-ly/san/'+id+'/gio-hoat-dong',303,{weekdays:String(weekday),opens_at:'06:00',closes_at:'20:00',valid_from:m.day});
   const d=await availability.daily(id,m.day);for(const hm of ['04:00','20:00','21:30'])assert.equal(d.slots.find(s=>s.startHm===hm).state,'CLOSED');assert.equal(d.slots.find(s=>s.startHm==='06:00').state,'AVAILABLE');
   const api=JSON.parse((await customer('/api/san/'+id+'/lich-trong?ngay='+m.day)).text);assert.equal(api.slots.find(s=>s.startHm==='04:00').state,'CLOSED');
   await customer('/dat-san',409,input({court_id:id,bat_dau:'04:00',ket_thuc:'04:30'}));await state({id:bid},'CONFIRMED');
  }finally{await manager('/quan-ly/san/'+id+'/gio-hoat-dong',303,{weekdays:String(weekday),opens_at:'04:00',closes_at:'22:00',valid_from:m.day});}
  ctx.setEvidence('Kiểm tra HTTP cấu hình giờ, dữ liệu lịch dùng cho UI và backend từ chối đặt; chưa chạy JavaScript trình duyệt.');
 });
 add('INT',10,async()=>{
  const approvePromotion=need('approvePromotion','Module duyệt khuyến mãi chưa có controller/route thực thi trong bản nguồn đã kiểm tra');
  const {owner,manager,customer}=getActors();await reject(()=>quote({khuyen_mai:'TV2_PENDING'}),422);
  await manager('/quan-ly/su-co');await manager('/chu-he-thong/khuyen-mai/'+m.promotions.TV2_PENDING.versionId+'/duyet',403,{decision:'approve'});
  await customer('/tai-khoan/lich-dat');await customer('/chu-he-thong/khuyen-mai/'+m.promotions.TV2_PENDING.versionId+'/duyet',403,{decision:'approve'});
  await approvePromotion({owner,manifest:m});assert.equal((await quote({khuyen_mai:'TV2_PENDING'})).due,88000);
 });
 add('INT',11,async()=>{
  const {staff,manager,owner}=getActors(),b=await one('SELECT * FROM bookings WHERE id=?',[m.bookings.CHECKED_IN.id]);await state(b,'CHECKED_IN');
  await staff('/quan-ly/su-co');await staff('/quan-ly/su-co',303,{court_id:b.court_id,description:'TV2 incident while playing'});
  const ticket=await one('SELECT MAX(id) id FROM technical_tickets WHERE court_id=?',[b.court_id]);await manager('/quan-ly/su-co');
  try{await manager('/quan-ly/su-co/'+ticket.id+'/block',303,{note:'TV2 stop current session'});await manager('/quan-ly/su-co/'+ticket.id+'/de-xuat-huy',303,{booking_id:b.id,reason:'TV2 incident during play'});
   const q=await one('SELECT * FROM booking_cancellation_requests WHERE booking_id=? ORDER BY id DESC LIMIT 1',[b.id]);await owner('/chu-he-thong/hoan-tien');await owner('/chu-he-thong/hoan-tien/'+q.id+'/duyet',303,{decision:'approve',reason:'Refund incident'});await state(b,'CANCELLED');
   const history=await model.history(b.id);assert.ok(history.some(h=>h.to_status==='CANCELLED'&&h.changed_at&&h.reason));
   const r=await one('SELECT r.* FROM refunds r JOIN refund_requests q ON q.id=r.request_id WHERE q.cancellation_id=?',[q.id]);const p=await one("SELECT amount FROM payments WHERE booking_id=? AND status='SUCCEEDED'",[b.id]);assert.equal(Number(r.amount),Number(p.amount));await owner('/chu-he-thong/mo-phong/hoan-tien/'+r.id,303,{result:'success'});assert.equal((await one('SELECT status FROM refunds WHERE id=?',[r.id])).status,'SUCCEEDED');
  }finally{await manager('/quan-ly/su-co/'+ticket.id+'/reopen',303,{note:'TV2 cleanup current session'});}
  ctx.setEvidence('Bắt đầu từ fixture CHECKED_IN, chạy luồng sự cố/hoàn tiền TV2 qua HTTP. Thời điểm dừng là lịch sử CANCELLED; chưa kiểm tra check-in thật của TV3.');
 });
 add('INT',12,async()=>{
  const stop=need('stopEarly','Chưa có thao tác dừng chơi sớm; không thay bằng hoàn tất trước end_at qua SQL');
  const {staff,customer}=getActors(),{b,p}=await captured({bat_dau:'16:30',ket_thuc:'17:30',khuyen_mai:'TV2_MIN110'});const start=+b.start_at;
  await customer('/tai-khoan/lich-dat');await customer('/le-tan/lich-dat/'+b.id+'/dung-som',403,{reason:'Customer cannot perform receptionist action'});
  try{await getClock().with(start+1000,async()=>{await ctx.relogin('staff');const reception=getActors().staff;await reception('/le-tan/lich-dat/'+b.id);await reception('/le-tan/lich-dat/'+b.id+'/check-in',303,{reason:'TV2 HTTP check-in'});await stop({staff:reception,bookingId:b.id});const row=await one('SELECT status,amount_due FROM bookings WHERE id=?',[b.id]);assert.equal(row.status,'COMPLETED');assert.equal(Number(row.amount_due),Number(p.amount));assert.equal((await sql('SELECT q.id FROM refund_requests q JOIN payments p ON p.id=q.payment_id WHERE p.booking_id=?',[b.id])).length,0);assert.equal((await one('SELECT status FROM promotion_usages WHERE booking_id=?',[b.id])).status,'USED');const stopped=await one('SELECT stopped_at FROM booking_early_stops WHERE booking_id=?',[b.id]);assert.equal(+stopped.stopped_at,start+1000);});}finally{await ctx.relogin('staff');}
 });
 add('INT',13,async()=>{
  const lookup=need('receptionLookup','Module tra cứu lễ tân chưa có route/controller thực thi');const {staff}=getActors();
  const yes=await lookup({staff,code:m.bookings.PAID.code});assert.equal(yes.found,true);assert.equal(Number(yes.bookingId),Number(m.bookings.PAID.id));
  const no=await lookup({staff,code:m.bookings.OTHER_FAC.code});assert.equal(no.found,false);assert.equal(no.bookingId,undefined);
  await staff('/le-tan/lich-dat/'+m.bookings.OTHER_FAC.id,404);
  await getActors().customer('/le-tan/lich-dat',403);
 });
 for(const n of [14,15])add('INT',n,async()=>{
  const revenue=need('revenue','Chưa có báo cáo doanh thu thực thi để đối chiếu; không thay bằng công thức SQL tự viết trong test');
  const {owner,manager,customer}=getActors(),x=await incidentCase(),facilityId=m.courts.TV2_BASE.facilityId;
  await customer('/quan-ly/doanh-thu',403);await manager('/quan-ly/doanh-thu?facilityId='+m.courts.TV2_OTHER.facilityId,403);
  const day=req('src/utils/booking-time').today();
  const read=async()=>{const r=await revenue({owner,facilityId,period:{from:day,to:day,basis:'received_at/settled_at'}});assert.ok(Number.isFinite(r.net));assert.ok(Number.isFinite(r.pending));assert.ok(r.source,'Adapter must identify the real report endpoint');return r;};
  const before=await read(),r=await approve(x),pending=await read();assert.equal(pending.net,before.net,'PENDING refund must not reduce revenue');assert.equal(pending.pending,before.pending+Number(r.amount));
  if(n===15){await webhook('refund',r);const after=await read();assert.equal(after.net,before.net-Number(r.amount));assert.equal(after.pending,before.pending);await webhook('refund',r);assert.equal((await read()).net,before.net-Number(r.amount),'Duplicate callback must not deduct twice');}
 });
 add('INT',19,async()=>{
  const {b}=await captured(),estimate=Date.now()+60000;
  const t=await im.blockDirect(b.court_id,m.actors.managerId,'TV2 estimate test',new Date(estimate));
  try{await getClock().with(estimate+1,async()=>{
   const row=await one('SELECT released_at FROM court_blocks WHERE incident_id=?',[t]);assert.equal(row.released_at,null);await checkSlot(b,'BLOCKED');
   await sql('CALL tv2_change_incident(?,?,?,?,?)',[t,m.actors.managerId,'REOPEN','Manager confirms repaired',null]);await checkSlot(b,'BOOKED');
   const d=await availability.daily(b.court_id,m.day);assert.ok(d.slots.some(s=>s.state==='AVAILABLE'));});
  }finally{const row=await one('SELECT released_at FROM court_blocks WHERE incident_id=?',[t]);if(!row.released_at)await sql('CALL tv2_change_incident(?,?,?,?,?)',[t,m.actors.managerId,'REOPEN','TV2 cleanup estimate',null]);}
 });
 add('INT',21,async()=>{
  for(const delta of [-1,0,1]){const {b}=await captured();await getClock().with(+b.start_at-12*3600000+delta,async()=>{
   const {user}=getActors();if(delta<=0){await booking.cancel(user.id,b.id);await state(b,'CANCELLED');}else{await reject(()=>booking.cancel(user.id,b.id),409);await state(b,'CONFIRMED');}
  });}
  ctx.setEvidence('Ba booking riêng; DB và JS cùng đồng hồ ở trước/đúng/sau mốc 12 giờ ±1 ms. Không sửa giờ máy.');
 });
 add('INT',22,async()=>{
  const {b}=await (async()=>{const b=await fresh();return {b};})(),p=await paymentFor(b),{e,signature}=await callback('payment',p);
  await getClock().with(+b.expires_at+1,async()=>{
   const gate=await ctx.pool.getConnection();let held=false;
   const retry=async(fn)=>{for(let i=0;;i++){try{return await fn();}catch(err){if(!['ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(err.code)||i>=2)throw err;}}};
   let outcomes;
   try{await gate.beginTransaction();held=true;await gate.execute('SELECT id FROM courts WHERE id=? FOR UPDATE',[b.court_id]);
    outcomes=Promise.allSettled([retry(()=>pay.webhook(e.body,signature)),retry(()=>model.expire())]);
    await wait(30);await gate.commit();held=false;
   }finally{if(held)await gate.rollback();gate.release();}
   for(const result of await outcomes)if(result.status==='rejected')throw result.reason;
   await state(b,'EXPIRED');assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'LATE_SUCCESS');await checkSlot(b,'AVAILABLE');
   assert.equal((await sql('SELECT id FROM payment_events WHERE payment_id=?',[p.id])).length,1);
  });
  ctx.setEvidence('Hai kết nối chạy callback và job hết hạn cạnh tranh trên khoá sân, đồng hồ sau expires_at; deadlock được thử lại tối đa hai lần.');
 });
 add('INT',24,async()=>{
  const {b}=await (async()=>{const b=await fresh();return {b};})(),p=await paymentFor(b),{customer}=getActors();
  const original=pay.webhook;
  // Delay/reject at the existing callback boundary; do not invent a live gateway.
  pay.webhook=async()=>{const e=Error('Simulated callback delivery timeout');e.code='ETIMEDOUT';throw e;};
  try{await assert.rejects(()=>pay.webhook(Buffer.alloc(0),''),e=>e.code==='ETIMEDOUT');
   for(let i=0;i<2;i++){await customer('/tai-khoan/lich-dat/'+b.id+'/thanh-toan');assert.equal(await pay.request(getActors().user.id,b.id),p.id);}
   await state(b,'PENDING_PAYMENT');assert.equal((await one('SELECT status FROM payments WHERE id=?',[p.id])).status,'PENDING');assert.equal((await sql('SELECT id FROM payments WHERE booking_id=?',[b.id])).length,1);assert.equal(+(await one('SELECT expires_at FROM bookings WHERE id=?',[b.id])).expires_at,+b.expires_at);
  }finally{pay.webhook=original;}
  await webhook('payment',p);await state(b,'CONFIRMED');
  ctx.setEvidence('Mô phỏng timeout giao callback ở ranh giới service sandbox; xác nhận PENDING/QR không nhân giao dịch rồi nhận callback trễ. Chưa kiểm tra timeout mạng của cổng thanh toán thật.');
 });
 add('INT',25,async()=>{
  const save=need('saveNote','Màn quản lý booking chỉ liệt kê, chưa có route lưu ghi chú');
  const {manager,customer}=getActors(),id=m.bookings.PAID.id,note='TV2 note '+Date.now();
  const list = await manager('/quan-ly/lich-dat');
  assert.ok(list.text.includes('/quan-ly/lich-dat/'+id+'/ghi-chu'));
  await customer('/tai-khoan/lich-dat');
  assert.equal((await save({actor:manager,bookingId:id,note})).status,303);assert.equal((await one('SELECT operations_note FROM bookings WHERE id=?',[id])).operations_note,note);
  assert.ok((await manager('/quan-ly/lich-dat')).text.includes(note));
  const forbidden=await save({actor:manager,bookingId:m.bookings.OTHER_FAC.id,note});assert.ok([403,404].includes(forbidden.status));
  assert.ok([403,404].includes((await save({actor:customer,bookingId:id,note:'Unauthorized'})).status));assert.equal((await one('SELECT operations_note FROM bookings WHERE id=?',[id])).operations_note,note);
 });
 return {restore(){clock?.restore();}};
}
module.exports={register,MissingFeature};
