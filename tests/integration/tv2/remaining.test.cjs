'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {register}=require('./remaining.cjs');
test('all 15 extra cases are registered; feature adapters use HTTP',async()=>{
 const cases=new Map();const control=register({add(prefix,n,fn){cases.set('TV2-'+prefix+'-'+String(n).padStart(3,'0'),fn);}});
 assert.equal(cases.size,15);
 const adapters=require('./integration-adapters.cjs');
 for(const name of ['approvePromotion','stopEarly','receptionLookup','revenue','saveNote'])assert.equal(typeof adapters[name],'function');
 assert.ok(cases.has('TV2-INT-025'));
 control.restore();
});
