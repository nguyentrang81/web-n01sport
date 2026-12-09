'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {install}=require('./clock.cjs');
test('clock is applied per connection and reset after failure, including unsupported DB clocks',async()=>{
 const OriginalDate=Date,statements=[];let released=0,connections=0,broken=false;
 const pool={async getConnection(){connections++;let timestamp=null;return {
  async query(sql){statements.push(sql);if(sql.startsWith('SET timestamp = ')){const value=sql.slice(16);timestamp=value==='DEFAULT'?null:Number(value);}if(sql.includes('UNIX_TIMESTAMP'))return [[{t:broken?0:timestamp}]];return [[{timestamp}]];},
  async execute(sql){return [[{sql,timestamp}]];},release(){released++;}
 };}};
 const clock=install(pool),fixed=1796500000123;
 try{
  await clock.with(fixed,async()=>{
   assert.equal(Date.now(),fixed);assert.equal(+new Date(),fixed);
   const [a,b]=await Promise.all([pool.execute('one'),pool.query('two')]);
   assert.equal(a[0][0].timestamp,fixed/1000);assert.equal(b[0][0].timestamp,fixed/1000);
   assert.equal(new Date('2020-01-01T00:00:00Z').toISOString(),'2020-01-01T00:00:00.000Z');
  });
  assert.ok(Math.abs(Date.now()-OriginalDate.now())<100);
  await assert.rejects(()=>clock.with(fixed,async()=>{throw Error('scenario failed');}),/scenario failed/);
  assert.equal((await pool.query('check'))[0][0].timestamp,null);
  broken=true;await assert.rejects(()=>clock.with(fixed,async()=>assert.fail('must not execute')),/Database must support/);
  assert.equal((await pool.query('check'))[0][0].timestamp,null);
  assert.equal(released,connections);assert.ok(statements.includes('SET timestamp = DEFAULT'));
 }finally{clock.restore();assert.equal(Date,OriginalDate);}
});
