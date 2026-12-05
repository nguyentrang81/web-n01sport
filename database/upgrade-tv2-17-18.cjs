'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createRequire}=require('node:module'),{spawnSync}=require('node:child_process');
const projectArgument = process.argv.slice(2).find(argument => !argument.startsWith('--'));
const root = path.resolve(projectArgument || process.cwd());
const projectRequire = createRequire(path.join(root, 'package.json'));
const env=projectRequire('./src/config/env');
const {statements}=projectRequire('./database/tests/tv2-fixtures');
const file=path.join(root,'database/migrations/17_tv2_workflows.sql');
const content=fs.readFileSync(file,'utf8'),queries=statements(content).filter(s=>!/^USE\s+/i.test(s));
async function main(){
 if(env.nodeEnv==='production'||!/^n01sport_(dev|test_[a-f0-9]+)$/.test(env.db.database))throw Error('Only a development/test schema is supported.');
 console.log('Target: '+env.db.database+'; migration 17: '+queries.length+' statements, then migration 18.');
 if(!process.argv.includes('--apply')){console.log('Plan only. Add --apply while the web server is stopped.');return;}
 if(!fs.existsSync(path.join(root,'database/migrate-tv2-features.cjs')))throw Error('Missing database/migrate-tv2-features.cjs.');
 const mysql=projectRequire('mysql2/promise');
 const c=await mysql.createConnection({...env.db,charset:'utf8mb4',timezone:'Z'});
 const folder=path.join(root,'outputs/tv2-upgrade-17',Date.now().toString());fs.mkdirSync(folder,{recursive:true});
 const state={database:env.db.database,sourceHash:crypto.createHash('sha256').update(content).digest('hex'),completed:0,stage:'preflight',objects:{}};
 const save=()=>fs.writeFileSync(path.join(folder,'state.json'),JSON.stringify(state,null,2));save();
 let locked=false;
 try{
  const [[lock]]=await c.execute('SELECT GET_LOCK(?,0) AS ok',[env.db.database+':tv2-upgrade']);if(Number(lock.ok)!==1)throw Error('Another upgrade holds the database upgrade lock.');locked=true;
  const [[existing]]=await c.query("SELECT COUNT(*) n FROM information_schema.tables WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='booking_cancellation_requests'");
  const [[columns]]=await c.query("SELECT COUNT(*) n FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='court_blocks' AND COLUMN_NAME IN ('incident_id','estimated_reopen_at')) OR (TABLE_NAME='refund_requests' AND COLUMN_NAME='cancellation_id'))");
  const [[routines]]=await c.query("SELECT COUNT(*) n FROM information_schema.routines WHERE ROUTINE_SCHEMA=DATABASE() AND ROUTINE_NAME LIKE 'tv2_%'");
  if(Number(existing.n)||Number(columns.n)||Number(routines.n))throw Error('Migration 17 is already present or partially installed. Stopped without executing its DDL; inspect the earlier upgrade log before retrying.');
  await c.query('SELECT 1 FROM vw_revenue LIMIT 0');
  for(const name of ['technical_tickets','bookings','users','courts','refund_requests','court_blocks']){const [rows]=await c.query('SHOW CREATE TABLE `'+name+'`');state.objects[name]=rows[0];}
  for(const query of queries){const match=/^DROP (PROCEDURE|TRIGGER) IF EXISTS (\w+)/.exec(query);if(!match)continue;
   try{const [rows]=await c.query('SHOW CREATE '+match[1]+' `'+match[2]+'`');state.objects[match[2]]=rows[0];}catch(e){if(!['ER_SP_DOES_NOT_EXIST','ER_TRG_DOES_NOT_EXIST'].includes(e.code))throw e;}
  }
  fs.writeFileSync(path.join(folder,'before.json'),JSON.stringify(state,null,2));
  for(let i=0;i<queries.length;i++){state.stage='migration 17 statement '+(i+1);state.statement=queries[i].split('\n')[0];save();await c.query(queries[i]);state.completed=i+1;save();}
  state.stage='migration 17 completed';save();console.log('Migration 17 installed. Backup/log: '+folder);
 }catch(e){state.error={code:e.code||null,message:e.sqlMessage||e.message};save();console.error('Stopped at '+state.stage+': '+(e.sqlMessage||e.message));console.error('Log: '+folder+'; do not reset or reinstall the database.');throw e;}
 finally{if(locked)await c.execute('SELECT RELEASE_LOCK(?)',[env.db.database+':tv2-upgrade']);await c.end();}
 const r=spawnSync(process.execPath,['database/migrate-tv2-features.cjs','--apply'],{cwd:root,stdio:'inherit',env:{...process.env,DB_NAME:env.db.database}});
 const at=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'medium'}).format(new Date());
 fs.appendFileSync(path.join(root,'docs/WORK_LOG.md'),'\n\n### '+at+' — Upgrade TV2 prerequisites\n- User diagnosis: migration-17 columns/routines and booking_cancellation_requests missing, vw_revenue present.\n- Applied migration 17 incrementally, backed up definitions in '+path.relative(root,folder)+'.\n- Migration 18 child exit: '+r.status+'. Application tests have not been run by this upgrade.\n');
 if(r.status!==0){process.exitCode=1;console.error('Migration 17 completed; migration 18 needs review. Do not rerun this one-time upgrade; inspect its output.');return;}
 console.log('Migrations 17 and 18 completed. Next: node tests/integration/tv2/run.cjs "'+root+'"');
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;});
