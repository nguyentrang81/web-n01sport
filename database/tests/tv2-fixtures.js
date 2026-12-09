/** TV2 manual-test fixtures. Creates a NEW isolated schema on every --create.
 * Never writes an existing schema; --check is read-only. No credentials are printed.
 * Run from the repository root. Connection settings come from the existing app config.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const out = path.join(root, 'outputs/n01sport-tv2-detail');
const manifestPath = path.join(out, 'db-manifest.json');
const schemaPattern = /^n01sport_test_[a-f0-9]{10}$/;

function statements(text) {
  let delimiter = ';', pending = '', result = [];
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const directive = /^\s*DELIMITER\s+(\S+)\s*$/i.exec(line);
    if (directive) { delimiter = directive[1]; continue; }
    if (!pending.trim() && /^\s*(--.*)?$/.test(line)) continue;
    pending += line + '\n';
    if (line.trimEnd().endsWith(delimiter)) {
      result.push(pending.trimEnd().slice(0, -delimiter.length));
      pending = '';
    }
  }
  if (pending.replace(/--[^\n]*/g, '').trim()) throw new Error('Unterminated SQL input');
  return result;
}

function sources() {
  const folder = path.join(root, 'database/migrations');
  return fs.readdirSync(folder).filter(f => /^\d\d_.*\.sql$/.test(f)).sort()
    .map(f => path.join(folder, f)).concat(path.join(root, 'database/seeds/002_full_roles_demo.sql'));
}

async function create(connection, database) {
  if (!schemaPattern.test(database)) throw new Error('Invalid isolated schema name');
  for (const source of sources()) {
    const sql = fs.readFileSync(source, 'utf8').replace(/\bn01sport_dev\b/g, database);
    let index = 0;
    for (const sqlStatement of statements(sql)) {
      index++;
      try { await connection.query(sqlStatement); }
      catch (error) { throw Object.assign(new Error(`${path.basename(source)} statement ${index}: ${error.code || 'SQL_ERROR'}`), { cause: error }); }
    }
  }
  const query = async (sql, params = []) => (await connection.execute(sql, params))[0];
  const one = async (sql, params = []) => (await query(sql, params))[0];
  const owner = (await one("SELECT id FROM users WHERE email='owner@n01sport.vn'")).id;
  const customer = (await one("SELECT c.id FROM customers c JOIN users u ON u.id=c.user_id WHERE u.email='customer@n01sport.vn'")).id;
  const coach = (await one("SELECT c.id FROM customers c JOIN users u ON u.id=c.user_id WHERE u.email='coach@n01sport.vn'")).id;
  const hc = (await one("SELECT id FROM facilities WHERE code='DN_HAICHAU'")).id;
  const tk = (await one("SELECT id FROM facilities WHERE code='DN_THANHKHE'")).id;
  const sport = (await one("SELECT sport_type_id FROM courts WHERE code='HC_CL_01'")).sport_type_id;
  const [{ day }] = await query("SELECT DATE_FORMAT(DATE(UTC_TIMESTAMP()+INTERVAL 7 HOUR)+INTERVAL 7 DAY,'%Y-%m-%d') AS day");
  const manifest = { database, createdAt: new Date().toISOString(), timezone: 'Asia/Ho_Chi_Minh', day,
    fixtureOnly: true, note: 'Fixture availability is not a test result. Pending holds expire after 15 minutes.', courts: {}, promotions: {}, bookings: {} };
  async function court(code, options = {}) {
    const result = await query('INSERT INTO courts(facility_id,sport_type_id,code,name,status) VALUES(?,?,?,?,?)',
      [options.facility || hc, sport, code, 'TV2 ' + code, options.status || 'ACTIVE']);
    const id = result.insertId;
    for (let weekday = 1; weekday <= 7; weekday++) {
      if (!options.noHours) await query("INSERT INTO court_hours(court_id,weekday,opens_at,closes_at,valid_from) VALUES(?,?, '04:00','22:00','2020-01-01')", [id, weekday]);
      if (!options.noPrice) for (const [start, end, rate] of [['04:00','17:00',90000],['17:00','22:00',130000]]) {
        await query("INSERT INTO court_prices(court_id,proposed_by,decided_by,weekday,starts_time,ends_time,hourly_rate,valid_from,approval,decided_at,decision_note) VALUES(?,?,?,?,?,?,?,'2020-01-01','APPROVED',UTC_TIMESTAMP(6),'TV2 test fixture')", [id, owner, owner, weekday, start, end, rate]);
      }
    }
    manifest.courts[code] = { id, facilityId: options.facility || hc, ...options };
    return id;
  }
  for (const name of ['TV2_BASE','TV2_PAY','TV2_CANCEL','TV2_INCIDENT','TV2_TIME','TV2_PROMO']) await court(name);
  await court('TV2_NOPRICE', { noPrice: true });
  await court('TV2_CLOSED', { noHours: true });
  await court('TV2_INACTIVE', { status: 'INACTIVE' });
  await court('TV2_OTHER', { facility: tk });
  // More than one search page, with a unique keyword and identical filters.
  for (let i = 1; i <= 13; i++) await court('TV2_PAGE_' + String(i).padStart(2, '0'));
  const suspended = await query("INSERT INTO facilities(created_by,code,name,address,ward_name,status,area_code) VALUES(?,'TV2_SUSPENDED','TV2 co so tam ngung','Dia chi test','Hoa Cuong','SUSPENDED','HOA_CUONG')", [owner]);
  await court('TV2_SUSPENDED_C', { facility: suspended.insertId });
  const block = manifest.courts.TV2_BASE.id;
  await query("INSERT INTO court_blocks(court_id,created_by,starts_at,ends_at,reason) VALUES(?,?,TIMESTAMP(?,'10:00:00')-INTERVAL 7 HOUR,TIMESTAMP(?,'11:00:00')-INTERVAL 7 HOUR,'TV2 maintenance fixture')", [block, owner, day, day]);
  await query("INSERT INTO facility_suspensions(facility_id,created_by,starts_at,ends_at,reason) VALUES(?,?,TIMESTAMP(?,'12:00:00')-INTERVAL 7 HOUR,TIMESTAMP(?,'13:00:00')-INTERVAL 7 HOUR,'TV2 suspension fixture')", [hc, owner, day, day]);
  async function promo(code, opts = {}) {
    const p = await query('INSERT INTO promotions(facility_id,code,is_enabled) VALUES(?,?,?)', [opts.facility || null, code, opts.disabled ? 0 : 1]);
    const approval = opts.approval || 'APPROVED';
    const row = await query(`INSERT INTO promotion_versions(promotion_id,proposed_by,decided_by,name,discount_type,discount_value,min_subtotal,usage_limit,starts_at,ends_at,approval,decided_at,decision_note)
      VALUES(?,?,?,?,?,?,?,?,UTC_TIMESTAMP(6)+INTERVAL ? DAY,UTC_TIMESTAMP(6)+INTERVAL ? DAY,?,${approval === 'PENDING' ? 'NULL' : 'UTC_TIMESTAMP(6)'},'TV2 fixture')`,
    [p.insertId, owner, approval === 'PENDING' ? null : owner, code, opts.type || 'PERCENT', opts.value || 20, opts.min || 0, opts.limit || null, opts.start ?? -1, opts.end ?? 30, approval]);
    manifest.promotions[code] = { id: p.insertId, versionId: row.insertId, ...opts };
    return row.insertId;
  }
  await promo('TV2_EXPIRED', { start: -5, end: -1 });
  await promo('TV2_FUTURE', { start: 1, end: 5 });
  await promo('TV2_PENDING', { approval: 'PENDING' });
  await promo('TV2_REJECTED', { approval: 'REJECTED' });
  await promo('TV2_DISABLED', { disabled: true });
  await promo('TV2_WRONG_FAC', { facility: tk });
  await promo('TV2_MIN110', { min: 110000 });
  await promo('TV2_FIXED200K', { type: 'FIXED', value: 200000 });
  await promo('TV2_LIMIT1', { limit: 1 });
  // Booking fixtures are explicit starting states, not proof of workflow correctness.
  async function booking(key, courtCode, hm, status = 'CONFIRMED', opts = {}) {
    const courtId = manifest.courts[courtCode].id;
    const start = opts.start || new Date(`${day}T${hm}:00+07:00`);
    const end = new Date(+start + 3600000);
    const fee = opts.fee ?? 90000;
    const discount = opts.discount || 0;
    const created = new Date(Date.now() - (opts.expired ? 16 : 0) * 60000);
    const result = await query('INSERT INTO bookings(code,customer_id,court_id,start_at,end_at,court_fee,discount_amount,amount_due,status,created_at,expires_at,operations_note) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      ['FX-' + key, opts.coach ? coach : customer, courtId, start, end, fee, discount, fee-discount, status, created, new Date(+created+900000), 'TV2 fixture starting state']);
    const id = result.insertId;
    const price = await one("SELECT id,hourly_rate FROM court_prices WHERE court_id=? AND weekday=WEEKDAY(?)+1 AND starts_time<=TIME(?+INTERVAL 7 HOUR) AND TIME(?+INTERVAL 7 HOUR)<ends_time LIMIT 1", [courtId,start,start,start]);
    // Preserve a self-consistent snapshot, including temporal fixtures outside operating hours.
    const priceId = price ? price.id : (await one('SELECT id FROM court_prices WHERE court_id=? ORDER BY id LIMIT 1',[courtId])).id;
    if (!opts.start && hm === '16:30' && fee === 110000) {
      const middle = new Date(+start+1800000);
      const secondPrice = await one("SELECT id FROM court_prices WHERE court_id=? AND weekday=WEEKDAY(?)+1 AND starts_time='17:00:00' LIMIT 1",[courtId,start]);
      await query('INSERT INTO booking_price_lines(booking_id,court_price_id,start_at,end_at,hourly_rate,line_amount) VALUES(?,?,?,?,?,?)',[id,priceId,start,middle,90000,45000]);
      await query('INSERT INTO booking_price_lines(booking_id,court_price_id,start_at,end_at,hourly_rate,line_amount) VALUES(?,?,?,?,?,?)',[id,secondPrice.id,middle,end,130000,65000]);
    } else {
      await query('INSERT INTO booking_price_lines(booking_id,court_price_id,start_at,end_at,hourly_rate,line_amount) VALUES(?,?,?,?,?,?)', [id,priceId,start,end,fee,fee]);
    }
    if (opts.promo) await query('INSERT INTO promotion_usages(booking_id,promotion_version_id,discount_amount,status) VALUES(?,?,?,?)', [id,opts.promo,discount,status==='PENDING_PAYMENT'?'HELD':'USED']);
    let paymentId = null;
    if (opts.pay) {
      const pay = await query("INSERT INTO payments(booking_id,idempotency_key,amount,status) VALUES(?,?,?,'PENDING')", [id,'tv2:fixture:'+key,fee-discount]);
      paymentId = pay.insertId;
      const ref = 'tv2-mock:payment:'+paymentId;
      const payload = JSON.stringify({provider:'N01SPORT sandbox',reference:ref,booking:'FX-'+key,amount:fee-discount,currency:'VND'});
      await query('UPDATE payments SET provider_ref=?,qr_payload=? WHERE id=?',[ref,payload,paymentId]);
      if (opts.pay === 'SUCCEEDED') await query("UPDATE payments SET status='SUCCEEDED',received_at=UTC_TIMESTAMP(6) WHERE id=?", [paymentId]);
    }
    manifest.bookings[key] = { id, code:'FX-'+key, courtCode, start:start.toISOString(), end:end.toISOString(), status, amountDue:fee-discount, paymentId,
      setup:'Direct fixture insert. Temporal fixtures are for state/policy tests, not booking-input acceptance.' };
    return id;
  }
  await booking('PAID','TV2_PAY','16:30','CONFIRMED',{fee:110000,discount:22000,pay:'SUCCEEDED',promo:(await one("SELECT pv.id FROM promotion_versions pv JOIN promotions p ON p.id=pv.promotion_id WHERE p.code='DANANG20'")).id});
  await booking('PENDING','TV2_PAY','14:00','PENDING_PAYMENT',{pay:'PENDING'});
  await booking('EXPIRED','TV2_PAY','15:00','PENDING_PAYMENT',{expired:true,pay:'PENDING'});
  await booking('CANCELLED','TV2_CANCEL','14:00','CANCELLED',{pay:'PENDING'});
  await booking('CANCEL_PAID','TV2_CANCEL','16:30','CONFIRMED',{fee:110000,pay:'SUCCEEDED'});
  await booking('FREE','TV2_CANCEL','09:00','CONFIRMED',{fee:90000,discount:90000,promo:(await one("SELECT pv.id FROM promotion_versions pv JOIN promotions p ON p.id=pv.promotion_id WHERE p.code='TV2FREE100'")).id});
  await booking('CHECKED_IN','TV2_TIME','14:00','CHECKED_IN',{start:new Date(Date.now()-600000),pay:'SUCCEEDED'});
  await booking('COMPLETED','TV2_TIME','14:00','COMPLETED',{start:new Date(Date.now()-7200000),pay:'SUCCEEDED'});
  await booking('CANCEL_GT12','TV2_TIME','14:00','CONFIRMED',{start:new Date(Date.now()+13*3600000),pay:'SUCCEEDED'});
  await booking('CANCEL_LT12','TV2_TIME','14:00','CONFIRMED',{start:new Date(Date.now()+11*3600000),pay:'SUCCEEDED'});
  await booking('OTHER_FAC','TV2_OTHER','16:30','CONFIRMED',{fee:110000,pay:'SUCCEEDED'});
  await booking('COACH','TV2_OTHER','14:00','CONFIRMED',{coach:true});
  for (const [key, hm] of [['INC_A','14:00'],['INC_B','15:00'],['INC_C','16:00']]) await booking(key,'TV2_INCIDENT',hm,'CONFIRMED',{pay:'SUCCEEDED'});
  const limitPromo = manifest.promotions.TV2_LIMIT1.versionId;
  await booking('LIMIT_USED','TV2_PROMO','14:00','CONFIRMED',{discount:18000,promo:limitPromo,pay:'SUCCEEDED'});
  const manager = (await one("SELECT id FROM users WHERE email='manager@n01sport.vn'")).id;
  const staff = (await one("SELECT id FROM users WHERE email='staff@n01sport.vn'")).id;
  manifest.actors = { customerEmail:'customer@n01sport.vn', otherCustomerEmail:'coach@n01sport.vn', managerId:manager, staffId:staff, ownerId:owner };
  fs.mkdirSync(out, {recursive:true});
  fs.writeFileSync(manifestPath, JSON.stringify(manifest,null,2)+'\n');
  return manifest;
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--plan') {
    console.log(JSON.stringify({ mode, sources:sources().map(file=>({file:path.relative(root,file),statements:statements(fs.readFileSync(file,'utf8')).length})), writesDatabase:false },null,2));
    return;
  }
  if (!['--create','--check'].includes(mode)) throw new Error('Use --plan, --create or --check');
  const env = require(path.join(root,'src/config/env'));
  const mysql = require('mysql2/promise');
  let connection;
  try {
    const database = mode === '--create' ? 'n01sport_test_'+crypto.randomBytes(5).toString('hex') : JSON.parse(fs.readFileSync(manifestPath,'utf8')).database;
    if (!schemaPattern.test(database)) throw new Error('Refusing non-test schema');
    connection = await mysql.createConnection({...env.db,database:undefined,charset:'utf8mb4',timezone:'Z',multipleStatements:true,connectTimeout:5000});
    if (mode === '--create') {
      const result = await create(connection,database);
      console.log(JSON.stringify({database,day:result.day,courts:Object.keys(result.courts).length,bookings:Object.keys(result.bookings).length,manifest:path.relative(root,manifestPath),next:`$env:DB_NAME = '${database}'`},null,2));
    } else {
      await connection.query('USE `'+database+'`');
      const [bookings] = await connection.query("SELECT code,status,amount_due,start_at,expires_at FROM bookings WHERE code LIKE 'FX-%' ORDER BY id");
      console.log(JSON.stringify({database,bookings},null,2));
    }
  } finally { if(connection) await connection.end(); }
}
if (require.main === module) main().catch(error=>{ console.error('TV2 fixtures: '+(error.code || error.message)+'. No existing schema was reset.'); process.exitCode=1; });
module.exports = { statements, sources };
