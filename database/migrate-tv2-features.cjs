'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const env=require('../src/config/env');
const {statements}=require('./tests/tv2-fixtures');
const source=fs.readFileSync(path.join(__dirname,'migrations/18_tv2_feature_completion.sql'),'utf8');
const queries=statements(source).filter(s=>!/^\s*(?:--[^\n]*\n)*\s*USE\s+/i.test(s));
async function main(){
 if(env.nodeEnv==='production'||!/^n01sport_(?:dev|test_[a-f0-9]+)$/.test(env.db.database))throw Error('Only n01sport_dev or an isolated n01sport_test_<id> schema is supported.');
 console.log('Migration target: '+env.db.database+'; '+queries.length+' statements.');
 if(!process.argv.includes('--apply')){console.log('Plan only. Add --apply to install feature migration.');return;}
 const mysql=require('mysql2/promise');const c=await mysql.createConnection({...env.db,charset:'utf8mb4',timezone:'Z'});
 const folder=path.join(root,'outputs/feature-migration',Date.now().toString());fs.mkdirSync(folder,{recursive:true});
 try{
  await c.query('SELECT 1 FROM booking_cancellation_requests LIMIT 0');await c.query('SELECT 1 FROM vw_revenue LIMIT 0');
  const snapshots={database:env.db.database,startedAt:new Date().toISOString(),objects:{},completedStatements:0};
  for(const [type,name]of [['TRIGGER','bookings_validate_transition'],['VIEW','vw_court_utilization'],['PROCEDURE','tv2_stop_early']]){
   try{const [rows]=await c.query('SHOW CREATE '+type+' `'+name+'`');snapshots.objects[name]=rows[0];}catch(e){if(!['ER_SP_DOES_NOT_EXIST','ER_NO_SUCH_TABLE','ER_TRG_DOES_NOT_EXIST'].includes(e.code))throw e;}
  }
  fs.writeFileSync(path.join(folder,'before.json'),JSON.stringify(snapshots,null,2));
  for(const query of queries){await c.query(query);snapshots.completedStatements++;fs.writeFileSync(path.join(folder,'state.json'),JSON.stringify(snapshots,null,2));}
  console.log('Feature migration installed. Backup: '+folder);
 }finally{await c.end();}
}
main().catch(e=>{console.error('Feature migration stopped: '+(e.code||e.message)+'. DDL changes are not transactional; inspect outputs/feature-migration before retrying.');process.exitCode=1;});
