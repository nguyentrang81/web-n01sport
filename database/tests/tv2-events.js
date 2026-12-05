'use strict';
// Service-level simulator for a manifest-created test schema; not a browser/HTTP test.
const fs = require('node:fs');
const path = require('node:path');
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../outputs/n01sport-tv2-detail/db-manifest.json'),'utf8'));
if (!/^n01sport_test_[a-f0-9]{10}$/.test(manifest.database)) throw new Error('Refusing non-test schema');
process.env.DB_NAME = manifest.database;
const pool = require('../../src/config/database');
const mock = require('../../src/integrations/payments/sandbox.adapter');
async function main() {
  const [type, rawId, variant] = process.argv.slice(2);
  if(type === 'expire') {
    const [result] = await pool.query('CALL expire_bookings()');
    console.log(JSON.stringify(result[0])); return;
  }
  if(!['payment','refund'].includes(type) || !/^[1-9]\d*$/.test(rawId || '') || !['success','failure','bad-signature','wrong-amount','zero-amount','duplicate','unknown-id'].includes(variant))
    throw new Error('Use payment|refund <id> success|failure|bad-signature|wrong-amount|zero-amount|duplicate|unknown-id, or expire');
  const [rows] = await pool.execute('SELECT id,amount FROM '+(type==='payment'?'payments':'refunds')+' WHERE id=?',[Number(rawId)]);
  if(!rows[0]) throw new Error('Transaction ID not found in isolated schema');
  const item = {...rows[0]};
  if(variant === 'wrong-amount') item.amount = Number(item.amount)+1;
  if(variant === 'zero-amount') item.amount = 0;
  if(variant === 'unknown-id') item.id = 9007199254740000;
  const event = mock.simulate(type,item,variant !== 'failure');
  const service = require('../../src/services/'+(type==='payment'?'payment':'refund')+'.service');
  const signature = variant === 'bad-signature' ? '0'.repeat(64) : event.signature;
  try {
    console.log(JSON.stringify(await service.webhook(event.body,signature)));
    if(variant === 'duplicate') console.log(JSON.stringify(await service.webhook(event.body,signature)));
  } catch(error) {
    if(error.status) { console.log(JSON.stringify({rejected:true,status:error.status})); return; }
    throw error;
  }
}
main().catch(error=>{console.error('TV2 event: '+(error.code || error.message));process.exitCode=1;}).finally(()=>pool.end());
