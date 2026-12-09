const pool=require('../config/database');
const facility=require('./facility.model');
const {httpError}=require('../utils/booking-time');
async function revenue(user,{facilityId,from,to}){
  const facilities=await facility.listAccessibleFacilities(user);
  if(!facilities.length)throw httpError(403,'Bạn không có quyền xem doanh thu.');
  if(facilityId&&!facilities.some(f=>Number(f.id)===facilityId))throw httpError(403,'Bạn không quản lý cơ sở này.');
  const selected=facilityId?facilities.filter(f=>Number(f.id)===facilityId):facilities;
  const placeholders=selected.map(()=>'?').join(','),ids=selected.map(f=>f.id);
  // Aggregate the existing posting view once. Do not join payment rows to refund attempts.
  const [entries]=await pool.execute(`SELECT facility_id,category,
      SUM(CASE WHEN signed_amount>0 THEN signed_amount ELSE 0 END) AS collected,
      -SUM(CASE WHEN signed_amount<0 THEN signed_amount ELSE 0 END) AS refunded,
      SUM(signed_amount) AS net
    FROM vw_revenue WHERE facility_id IN (${placeholders}) AND posting_date BETWEEN ? AND ?
    GROUP BY facility_id,category ORDER BY facility_id,category`,[...ids,from,to]);
  const [pending]=await pool.execute(`SELECT c.facility_id,SUM(q.amount) AS amount FROM refund_requests q
    JOIN payments p ON p.id=q.payment_id JOIN bookings b ON b.id=p.booking_id JOIN courts c ON c.id=b.court_id
    JOIN refunds r ON r.id=(SELECT MAX(r2.id) FROM refunds r2 WHERE r2.request_id=q.id)
    WHERE q.status='APPROVED' AND r.status='PENDING' AND c.facility_id IN (${placeholders})
      AND DATE(q.decided_at+INTERVAL 7 HOUR) BETWEEN ? AND ? GROUP BY c.facility_id`,[...ids,from,to]);
  const totals={collected:0,refunded:0,net:0,pending:0};
  const rows=selected.map(f=>{
    const groups=entries.filter(e=>Number(e.facility_id)===Number(f.id));
    const row={facilityId:Number(f.id),name:f.name,collected:0,refunded:0,net:0,pending:Number(pending.find(p=>Number(p.facility_id)===Number(f.id))?.amount||0),categories:groups};
    for(const e of groups)for(const key of ['collected','refunded','net'])row[key]+=Number(e[key]);
    for(const key of Object.keys(totals))totals[key]+=row[key];return row;
  });
  return {facilities,facilityId:facilityId||'',from,to,rows,totals,basis:'Ngày thu và ngày hoàn thành công theo giờ Việt Nam'};
}
module.exports={revenue};
