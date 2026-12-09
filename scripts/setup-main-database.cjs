'use strict';
// Upgrade the existing database only. No fixtures, no replacement database, no seed reset.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
process.chdir(root);
const mysql = require('mysql2/promise');
const dotenv = require('dotenv');
const local = dotenv.parse(fs.readFileSync('.env', 'utf8'));
for (const key of ['DB_HOST','DB_PORT','DB_USER','DB_PASSWORD','DB_NAME','NODE_ENV']) {
  if (Object.hasOwn(local,key)) process.env[key] = local[key]; else delete process.env[key];
}
const env = require('../src/config/env');
const { statements } = require('../database/tests/tv2-fixtures');
const qid = value => '`' + value.replace(/`/g,'``') + '`';
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
async function main() {
  if (env.nodeEnv === 'production' || env.db.database !== 'n01sport_dev') throw Error('Expected existing n01sport_dev. .env was not changed.');
  // Refuse an upgrade while the usual web port is occupied. Stop npm run dev first.
  await new Promise((resolve,reject)=>{
    const probe=require('node:net').createServer();
    probe.once('error',()=>reject(Error('Stop the web server before upgrading the database.')));
    probe.listen(env.port,()=>probe.close(resolve));
  });
  const connection = await mysql.createConnection({...env.db,connectTimeout:5000,dateStrings:true});
  const statePath = '.env.tv2-upgrade-state.json';
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath,'utf8')) : {database:env.db.database,completed:{}};
  const save = () => fs.writeFileSync(statePath,JSON.stringify(state,null,2));
  let locked = false;
  let server;
  let pool;
  const exists = async (kind,name) => {
    const field = kind === 'tables' ? 'table_name' : kind === 'columns' ? 'column_name' : 'routine_name';
    const [rows] = await connection.execute(`SELECT COUNT(*) n FROM information_schema.${kind} WHERE ${kind === 'routines' ? 'routine_schema' : 'table_schema'}=? AND ${field}=?`,[env.db.database,name]);
    return Number(rows[0].n)>0;
  };
  async function migration(number) {
    const file = fs.readdirSync('database/migrations').find(name => name.startsWith(number+'_'));
    const source = fs.readFileSync(path.join('database/migrations',file),'utf8');
    const hash = digest(source);
    if (state.completed[number] === hash) return;
    if (state.completed[number]) throw Error(`Migration ${number} source changed after application; review required.`);
    const sql = statements(source).filter(s=>!/^\s*(?:--[^\n]*\n)*\s*USE\s+/i.test(s));
    for(let index=0;index<sql.length;index++) {
      state.inProgress={number,index:index+1};save();
      await connection.query(sql[index]);
    }
    delete state.inProgress;state.completed[number]=hash;save();
    console.log(`Migration ${number} completed.`);
  }
  try {
    if (state.database!==env.db.database || state.inProgress) throw Error('Earlier upgrade is incomplete. Inspect .env.tv2-upgrade-state.json; do not blindly retry DDL.');
    const [[lock]] = await connection.execute('SELECT GET_LOCK(?,0) ok',[env.db.database+':tv2-upgrade']);
    if(Number(lock.ok)!==1) throw Error('Another upgrade is active');locked=true;
    for(const table of ['users','facilities','court_blocks','refund_requests','technical_tickets','bookings']) {
      if(!await exists('tables',table)) throw Error(`Missing prerequisite table ${table}; stopped before changes.`);
    }
    const [cols] = await connection.execute('SELECT table_name AS tableName,column_name AS columnName FROM information_schema.columns WHERE table_schema=?',[env.db.database]);
    const hasCol = (table,col)=>cols.some(r=>r.tableName===table && r.columnName===col);
    const flags16=[await exists('tables','facility_areas'),hasCol('facilities','area_code')];
    const flags17=[await exists('tables','booking_cancellation_requests'),hasCol('court_blocks','incident_id'),hasCol('court_blocks','estimated_reopen_at'),hasCol('refund_requests','cancellation_id')];
    for(const name of ['tv2_report_incident','tv2_change_incident','tv2_propose_cancellation','tv2_decide_cancellation','tv2_approve_reconciliation']) flags17.push(await exists('routines',name));
    for(const [number,flags] of [['16',flags16],['17',flags17]]) {
      if(flags.some(Boolean)&&!flags.every(Boolean)) throw Error(`Migration ${number} is partially installed. Stopped before changes.`);
    }
    // Consistent data snapshot plus all table, routine, view and trigger definitions.
    const backup={database:env.db.database,at:new Date().toISOString(),tables:{},views:{},routines:{},triggers:{}};
    await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    try {
      const [tables]=await connection.query('SHOW FULL TABLES');
      for(const row of tables) {
        const name=Object.values(row)[0];
        if(row.Table_type==='VIEW') { backup.views[name]=(await connection.query('SHOW CREATE VIEW '+qid(name)))[0][0]; continue; }
        backup.tables[name]={definition:(await connection.query('SHOW CREATE TABLE '+qid(name)))[0][0],rows:(await connection.query('SELECT * FROM '+qid(name)))[0]};
      }
      const [routines]=await connection.execute('SELECT routine_name AS routineName,routine_type AS routineType FROM information_schema.routines WHERE routine_schema=?',[env.db.database]);
      for(const r of routines) backup.routines[r.routineName]=(await connection.query('SHOW CREATE '+r.routineType+' '+qid(r.routineName)))[0][0];
      const [triggers]=await connection.query('SHOW TRIGGERS');
      for(const t of triggers) backup.triggers[t.Trigger]=(await connection.query('SHOW CREATE TRIGGER '+qid(t.Trigger)))[0][0];
      const filename='.env.database-backup-'+Date.now()+'.json';
      fs.writeFileSync(filename,JSON.stringify(backup),{flag:'wx'});
      await connection.commit();console.log('Database snapshot saved locally (excluded from Git).');
    } catch(error) { await connection.rollback();throw error; }
    if(!flags16.every(Boolean)) await migration('16');
    if(!flags17.every(Boolean)) await migration('17');
    await migration('18');
    const result=spawnSync(process.execPath,['database/sync-service-hours.js','--apply'],{cwd:root,stdio:'inherit',env:{...process.env,DB_NAME:env.db.database}});
    if(result.error||result.status!==0) throw Error('Service hours sync failed');
    const [accounts]=await connection.execute('SELECT id,status FROM users WHERE email=?',['customer@n01sport.vn']);
    if(!accounts.length) {
      const seed=fs.readFileSync('database/seeds/002_full_roles_demo.sql','utf8');
      const hash=seed.match(/scrypt\$[^'\s]+/);
      if(!hash)throw Error('Cannot find account hash in committed source');
      await connection.beginTransaction();
      try {
        const [created]=await connection.execute("INSERT INTO users(email,full_name,password_hash,status) VALUES(?,?,?,'ACTIVE')",['customer@n01sport.vn','Khách hàng',hash[0]]);
        await connection.execute('INSERT INTO customers(user_id,full_name) VALUES(?,?)',[created.insertId,'Khách hàng']);
        await connection.commit();
      }catch(error){await connection.rollback();throw error;}
      console.log('Created missing customer account only; other account passwords preserved.');
    }
    const [[customer]]=await connection.execute('SELECT id FROM users WHERE email=?',['customer@n01sport.vn']);
    const [[grant]]=await connection.execute("SELECT has_effective_role(?,'CUSTOMER',NULL,UTC_TIMESTAMP(6)) ok",[customer.id]);
    if(!Number(grant.ok)) await connection.execute('CALL grant_application_role(NULL, ?, ?, NULL, NULL, NULL, NULL, ?) ',[customer.id,'CUSTOMER','Restore missing customer access during TV2 upgrade']);
    pool=require('../src/config/database');
    const app=require('../src/app');
    server=await new Promise((resolve,reject)=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));s.once('error',reject);});
    for(const route of ['/','/san','/dang-nhap']) {
      const response=await fetch(`http://127.0.0.1:${server.address().port}${route}`,{signal:AbortSignal.timeout(15000)});
      await response.text();if(response.status!==200)throw Error(`HTTP ${response.status} at ${route}`);
    }
    console.log('Existing n01sport_dev upgraded; 3 HTTP checks passed. No database was created and .env was not changed.');
  }finally {
    if(server)await new Promise(resolve=>server.close(resolve));
    if(pool)await pool.end();
    if(locked)await connection.execute('SELECT RELEASE_LOCK(?)',[env.db.database+':tv2-upgrade']);
    await connection.end();
  }
}
main().catch(error=>{console.error('Upgrade stopped: '+(error.code||error.message));process.exitCode=1;});
