'use strict';
// Offline registration check only. This does not execute application assertions.
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const filename=path.join(__dirname,'suite.cjs');
const source=fs.readFileSync(filename,'utf8').replace(/main\(\)\.catch\([\s\S]*$/,'register(); module.exports = [...cases.keys()];');
const sandbox={module:{exports:{}},process:{env:{TV2_TEST_ROOT:'C:/fake',DB_NAME:'n01sport_test_0123456789'}},Buffer,URLSearchParams,console,require(name){
 if(['./catalog.json','./remaining.cjs'].includes(name))return require(name);
 if(name==='node:fs')return {readFileSync(){return JSON.stringify({courts:{},bookings:{},actors:{}});}};
 if(name.startsWith('node:'))return require(name);
 return {};
}};
vm.runInNewContext(source,sandbox,{filename});
const ids=Array.from(sandbox.module.exports),catalog=require('./catalog.json');
assert.equal(new Set(ids).size,ids.length);assert.equal(new Set(catalog.map(x=>x.id)).size,155);
const adapters=require('./integration-adapters.cjs');
const needs={'TV2-INT-010':'approvePromotion','TV2-INT-012':'stopEarly','TV2-INT-013':'receptionLookup','TV2-INT-014':'revenue','TV2-INT-015':'revenue','TV2-INT-025':'saveNote'};
const coverage=catalog.map(c=>({id:c.id,sheet:c.sheet,row:c.row,title:c.title,implemented:ids.includes(c.id),ready:ids.includes(c.id)&&(!needs[c.id]||typeof adapters[needs[c.id]]==='function'),requiresAdapter:needs[c.id]||null,expected:c.cells[12]}));
const bySheet={};for(const c of coverage){bySheet[c.sheet]??={total:0,scripted:0,ready:0};bySheet[c.sheet].total++;if(c.implemented)bySheet[c.sheet].scripted++;if(c.ready)bySheet[c.sheet].ready++;}
const counts={total:155,scripted:ids.length,ready:coverage.filter(c=>c.ready).length,requiresFeature:coverage.filter(c=>!c.ready).length};
fs.writeFileSync(path.join(__dirname,'coverage.json'),JSON.stringify({note:'Registration only. See results/report.html within the folder of a completed run for execution results.',...counts,bySheet,cases:coverage},null,2));
console.log(JSON.stringify({...counts,bySheet}));
