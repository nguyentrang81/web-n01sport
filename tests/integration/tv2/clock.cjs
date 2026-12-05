'use strict';
// Test-process and test-connection clocks only; never changes the Windows/server clock.
const assert=require('node:assert/strict');
function install(pool){
 const RealDate=Date;let instant=null;
 const acquire=pool.getConnection.bind(pool);
 pool.getConnection=async()=>{const c=await acquire();try{
   await c.query("SET time_zone = '+00:00'");
   if(instant===null)await c.query('SET timestamp = DEFAULT');
   else await c.query('SET timestamp = '+(instant/1000).toFixed(3));
   return c;
 }catch(e){c.release();throw e;}};
 for(const method of ['execute','query'])pool[method]=async(...args)=>{const c=await pool.getConnection();try{return await c[method](...args);}finally{c.release();}};
 class TestDate extends RealDate {
  constructor(...args){super(...(args.length?args:[instant??RealDate.now()]));}
  static now(){return instant??RealDate.now();}
 }
 global.Date=TestDate;
 return {
  async set(value){instant=value===null?null:Number(value);if(instant!==null){assert.ok(Number.isFinite(instant));const [[r]]=await pool.query('SELECT UNIX_TIMESTAMP(UTC_TIMESTAMP(3)) AS t');assert.equal(Math.round(Number(r.t)*1000),instant,'Database must support the session test clock');}},
  async with(value,fn){try{await this.set(value);return await fn();}finally{await this.set(null);}},
  realNow:()=>RealDate.now(),
  restore(){instant=null;global.Date=RealDate;}
 };
}
module.exports={install};
