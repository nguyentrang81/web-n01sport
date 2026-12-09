'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'../../..');
const httpError=(status,message)=>Object.assign(Error(message),{status});
function load(relative,stubs){const file=path.join(root,relative),box={module:{exports:{}},require(name){if(Object.hasOwn(stubs,name))return stubs[name];throw Error('Unmocked dependency '+name);},console};vm.runInNewContext(fs.readFileSync(file,'utf8'),box,{filename:file});return box.module.exports;}
test('resolved promotion decisions are rejected without a second write; failures roll back',async()=>{
 let state='PENDING',writes=0,commits=0,rollbacks=0,releases=0;
 const c={async beginTransaction(){},async commit(){commits++;},async rollback(){rollbacks++;},release(){releases++;},async execute(sql,args){
  if(sql.includes('SELECT promotion_id'))return [[{promotion_id:7}]];
  if(sql.includes('SELECT approval'))return [[{approval:state}]];
  if(sql.includes('has_effective_role'))return [[{allowed:1}]];
  if(sql.startsWith('UPDATE promotion_versions')){writes++;state=args[0];}
  return [[]];
 }};
 const model=load('src/models/promotion.model.js',{'../config/database':{async getConnection(){return c;}},'../utils/booking-time':{httpError}});
 await model.decide(2,1,'APPROVED','OK');assert.equal(state,'APPROVED');assert.equal(commits,1);
 await assert.rejects(()=>model.decide(2,1,'APPROVED','again'),e=>e.status===409);
 assert.equal(writes,1);assert.equal(rollbacks,1);assert.equal(releases,2);
});
test('reception lookup binds the exact code and permitted facilities; out-of-scope detail stays hidden',async()=>{
 const pool={async execute(sql,args){if(sql.includes('SELECT f.id,f.name'))return [[{id:10,name:'HC'}]];
  assert.ok(sql.includes('c.facility_id IN (?)'));assert.equal(args[0],10);return [[]];}};
 const model=load('src/models/reception.model.js',{'../config/database':pool,'../utils/booking-time':{httpError},'../services/booking.service':{conflict:e=>e}});
 const list=await model.list(1,{code:'OTHER_FAC'});assert.equal(list.rows.length,0);
 await assert.rejects(()=>model.scoped(1,99),e=>e.status===404);
});
test('pending refunds are separate from net revenue; unauthorized facility is rejected before reporting query',async()=>{
 let settled=false,queries=0;
 const pool={async execute(sql){queries++;if(sql.includes('FROM vw_revenue'))return [[{facility_id:10,category:'COURT',collected:'88000',refunded:settled?'88000':'0',net:settled?'0':'88000'}]];return [settled?[]:[{facility_id:10,amount:'88000'}]];}};
 const model=load('src/models/report.model.js',{'../config/database':pool,'./facility.model':{async listAccessibleFacilities(){return [{id:10,name:'HC'}];}},'../utils/booking-time':{httpError}});
 const args={facilityId:10,from:'2026-12-05',to:'2026-12-05'};
 let r=await model.revenue({},args);assert.equal(r.totals.net,88000);assert.equal(r.totals.pending,88000);
 settled=true;r=await model.revenue({},args);assert.equal(r.totals.net,0);assert.equal(r.totals.refunded,88000);assert.equal(r.totals.pending,0);
 const before=queries;await assert.rejects(()=>model.revenue({},{...args,facilityId:20}),e=>e.status===403);assert.equal(queries,before);
});
test('unknown actions and empty rejection reasons are rejected before calling a model',async()=>{
 const utils={id:Number,httpError,today:()=>'',dateKey:v=>v};
 const promotion=load('src/controllers/promotion.controller.js',{'../models/promotion.model':{},'../utils/booking-time':utils,'../services/booking.service':{conflict:e=>e}});
 for(const body of [{decision:'constructor'},{decision:'reject',reason:'  '}])await assert.rejects(()=>promotion.decide({body},{}),e=>e.status===422);
 const reception=load('src/controllers/reception.controller.js',{'../models/reception.model':{},'../utils/booking-time':utils});
 await assert.rejects(()=>reception.action({params:{action:'__proto__'},body:{reason:'test'}},{}),e=>e.status===404);
});
test('all three pages render real forms and escape user supplied values',async()=>{
 const ejs=require('ejs');
 const base={pageTitle:'Test',currentPath:'/',currentUser:{full_name:'Test'},currentRoles:['OWNER','STAFF','FACILITY_MANAGER'],csrfToken:'test-csrf',flash:null,money:v=>String(v),formatDateTime:v=>String(v),bookingLabels:{CHECKED_IN:'Đã nhận sân'},day:'2026-12-05'};
 const malicious='<script>alert(1)</script>';
 const samples=[['owner/promotions/index.ejs',{versions:[{id:1,promotion_id:1,code:'TEST',name:malicious,approval:'PENDING',is_enabled:1,discount_type:'PERCENT',discount_value:20,min_subtotal:0,starts_at:1,ends_at:2}]}],['reception/bookings/index.ejs',{rows:[{id:1,code:'TEST',status:'CHECKED_IN',start_at:new Date(),end_at:new Date(Date.now()+10000),customer_name:malicious,amount_due:88000}],facilities:[{id:1,name:'HC'}],code:'TEST'}],['management/reports/revenue.ejs',{from:'2026-12-05',to:'2026-12-05',facilityId:1,facilities:[{id:1,name:'HC'}],rows:[],totals:{collected:88000,refunded:0,net:88000,pending:88000},basis:'Ngày ghi sổ'}]];
 for(const [file,locals]of samples){const html=await ejs.renderFile(path.join(root,'src/views',file),{...base,...locals});assert.ok(html.includes('<form'));assert.ok(!html.includes(malicious));if(file.includes('promotions')||file.includes('reception'))assert.ok(html.includes('test-csrf'));}
});
test('migration retains all previous booking transition guards and parses as 13 complete SQL statements',()=>{
 const sourceRoot=root;
 const {statements}=require(path.join(sourceRoot,'database/tests/tv2-fixtures.js'));
 const migration=fs.readFileSync(path.join(root,'database/migrations/18_tv2_feature_completion.sql'),'utf8');
 assert.equal(statements(migration).length,13);
 const original=fs.readFileSync(path.join(sourceRoot,'database/migrations/17_tv2_workflows.sql'),'utf8');
 const extract=text=>text.match(/CREATE TRIGGER bookings_validate_transition BEFORE UPDATE ON bookings FOR EACH ROW[\s\S]*?END\$\$/)[0].replace(/\r/g,'');
 const extended="OR (NEW.status = 'COMPLETED' AND OLD.status = 'CHECKED_IN' AND (v_now >= OLD.end_at OR EXISTS (SELECT 1 FROM booking_early_stops s WHERE s.booking_id=OLD.id AND s.stopped_by=NEW.handled_by AND s.stopped_at<=v_now AND s.stopped_at>=OLD.start_at)))";
 const prior="OR (NEW.status = 'COMPLETED' AND OLD.status = 'CHECKED_IN' AND v_now >= OLD.end_at)";
 assert.equal(extract(migration).replace(extended,prior),extract(original));
 const procedure=migration.match(/CREATE PROCEDURE tv2_stop_early[\s\S]*?END\$\$/)[0];
 assert.ok(!/UPDATE\s+(payments|refunds|promotion_usages)/i.test(procedure));
 assert.ok(migration.includes('COALESCE(es.stopped_at,b.end_at)'));
});
