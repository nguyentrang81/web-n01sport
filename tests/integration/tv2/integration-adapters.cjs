'use strict';
const assert=require('node:assert/strict');
// Real HTTP integration for the feature-completion package. No direct DB writes.
module.exports={
 async approvePromotion({owner,manifest}){
  await owner('/chu-he-thong/khuyen-mai');
  const url='/chu-he-thong/khuyen-mai/'+manifest.promotions.TV2_PENDING.versionId+'/duyet';
  await owner(url,303,{decision:'approve',reason:'Automated integration approval'});
  await owner(url,409,{decision:'approve',reason:'Duplicate approval must fail'});
 },
 async stopEarly({staff,bookingId}){
  await staff('/le-tan/lich-dat/'+bookingId);
  await staff('/le-tan/lich-dat/'+bookingId+'/dung-som',303,{reason:'Customer requests early stop; full booked fee retained'});
  await staff('/le-tan/lich-dat/'+bookingId+'/dung-som',409,{reason:'Duplicate stop must fail'});
 },
 async receptionLookup({staff,code}){
  const r=await staff('/le-tan/lich-dat?'+new URLSearchParams({q:code,format:'json'}));
  const data=JSON.parse(r.text);assert.ok(Array.isArray(data.bookings));
  if(!data.bookings.length)return {found:false};
  assert.equal(data.bookings.length,1);assert.equal(data.bookings[0].code,code);
  return {found:true,bookingId:data.bookings[0].id};
 },
 async revenue({owner,facilityId,period}){
  const url='/quan-ly/doanh-thu?'+new URLSearchParams({facilityId,from:period.from,to:period.to,format:'json'});
  const data=JSON.parse((await owner(url)).text);
  assert.equal(Number(data.facilityId),Number(facilityId));assert.equal(data.from,period.from);assert.equal(data.to,period.to);
  return {net:Number(data.totals.net),pending:Number(data.totals.pending),source:url};
 },
 async saveNote({actor,bookingId,note}){
  return actor('/quan-ly/lich-dat/'+bookingId+'/ghi-chu',null,{note});
 },
};
