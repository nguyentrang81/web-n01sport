const pool=require('../config/database');
const {httpError}=require('../utils/booking-time');
const {conflict}=require('../services/booking.service');

// Re-read effective roles AND receptionist assignments, not just the session role label.
async function facilities(userId){
  const [rows]=await pool.execute(`SELECT f.id,f.name FROM facilities f WHERE
    has_effective_role(?,'OWNER',NULL,UTC_TIMESTAMP(6)) OR
    has_effective_role(?,'FACILITY_MANAGER',f.id,UTC_TIMESTAMP(6)) OR
    (has_effective_role(?,'STAFF',f.id,UTC_TIMESTAMP(6)) AND EXISTS (
      SELECT 1 FROM facility_staff_assignments a JOIN employees e ON e.id=a.employee_id
      WHERE e.user_id=? AND e.status='ACTIVE' AND a.facility_id=f.id AND a.position_code='RECEPTIONIST'
        AND a.starts_at<=UTC_TIMESTAMP(6) AND (a.ends_at IS NULL OR a.ends_at>UTC_TIMESTAMP(6)))) ORDER BY f.id`,[userId,userId,userId,userId]);
  return rows;
}
const SORT_SQL = {
  created_desc: 'b.created_at DESC, b.id DESC',
  created_asc: 'b.created_at ASC, b.id ASC',
  start_asc: 'b.start_at ASC, b.id ASC',
  start_desc: 'b.start_at DESC, b.id DESC'
};

async function list(userId,{code='',customer='',day='',bookingId=null,sort='created_desc'}={}){
  const scope=await facilities(userId);if(!scope.length)throw httpError(403,'Bạn chưa được phân công lễ tân hoặc quản lý tại cơ sở.');
  const params=scope.map(f=>f.id),conditions=[`c.facility_id IN (${scope.map(()=>'?').join(',')})`];
  if(code){conditions.push('b.code=?');params.push(code);}
  if(customer){const kw=`%${customer}%`;conditions.push('(cu.full_name LIKE ? OR COALESCE(cu.phone,\'\') LIKE ?)');params.push(kw,kw);}
  if(bookingId){conditions.push('b.id=?');params.push(bookingId);}
  if(day&&!code&&!bookingId){conditions.push('b.start_at>=TIMESTAMP(?)-INTERVAL 7 HOUR AND b.start_at<TIMESTAMP(?)+INTERVAL 17 HOUR');params.push(day,day);}
  const orderBy = SORT_SQL[sort] || SORT_SQL.created_desc;
  const [rows]=await pool.execute(`SELECT b.id,b.code,b.status,b.start_at,b.end_at,b.created_at,b.amount_due,b.operations_note,
    c.name AS court_name,c.facility_id,f.name AS facility_name,cu.full_name AS customer_name,cu.phone AS customer_phone,
    s.stopped_at,s.reason AS stop_reason,
    EXISTS(SELECT 1 FROM booking_cancellation_requests q WHERE q.booking_id=b.id AND q.status='PENDING') AS cancellation_pending,
    EXISTS(SELECT 1 FROM court_blocks cb WHERE cb.court_id=b.court_id AND cb.incident_id IS NOT NULL
      AND cb.released_at IS NULL AND cb.starts_at<b.end_at AND b.start_at<cb.ends_at
      AND NOT EXISTS(SELECT 1 FROM booking_cancellation_requests q WHERE q.booking_id=b.id
        AND q.incident_id=cb.incident_id AND q.status='REJECTED')) AS unresolved_incident
    FROM bookings b JOIN courts c ON c.id=b.court_id JOIN facilities f ON f.id=c.facility_id
    JOIN customers cu ON cu.id=b.customer_id LEFT JOIN booking_early_stops s ON s.booking_id=b.id
    WHERE ${conditions.join(' AND ')} ORDER BY ${orderBy} LIMIT 100`,params);
  return {rows,facilities:scope};
}
async function scoped(userId,bookingId){const data=await list(userId,{bookingId});if(!data.rows[0])throw httpError(404,'Không tìm thấy booking tại cơ sở của bạn.');return data.rows[0];}
async function change(userId,bookingId,action,reason){
  await scoped(userId,bookingId);
  try{
    if(action==='stop')await pool.execute('CALL tv2_stop_early(?,?,?)',[bookingId,userId,reason]);
    else await pool.execute('CALL move_booking(?,?,?,?)',[bookingId,userId,action,reason]);
  }catch(e){throw conflict(e);}
}
module.exports={facilities,list,scoped,change};
