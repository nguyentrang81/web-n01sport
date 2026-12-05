const pool = require('../config/database');
const { httpError } = require('../utils/booking-time');

async function list() {
  const [rows] = await pool.query(`SELECT v.*,p.code,p.is_enabled,p.facility_id,f.name AS facility_name
    FROM promotion_versions v JOIN promotions p ON p.id=v.promotion_id
    LEFT JOIN facilities f ON f.id=p.facility_id
    ORDER BY (v.approval='PENDING') DESC,v.id DESC LIMIT 100`);
  return rows;
}
async function decide(versionId,actorId,decision,note) {
  const c=await pool.getConnection();
  try {
    await c.beginTransaction();
    const [[ref]]=await c.execute('SELECT promotion_id FROM promotion_versions WHERE id=?',[versionId]);
    if(!ref)throw httpError(404,'Không tìm thấy phiên bản khuyến mãi.');
    await c.execute('SELECT id FROM promotions WHERE id=? FOR UPDATE',[ref.promotion_id]);
    const [[version]]=await c.execute('SELECT approval FROM promotion_versions WHERE id=? FOR UPDATE',[versionId]);
    const [[permission]]=await c.execute("SELECT has_effective_role(?,'OWNER',NULL,UTC_TIMESTAMP(6)) AS allowed",[actorId]);
    if(!Number(permission.allowed))throw httpError(403,'Chỉ Chủ hệ thống được duyệt khuyến mãi.');
    if(version.approval!=='PENDING')throw httpError(409,'Phiên bản này đã được quyết định.');
    await c.execute(`UPDATE promotion_versions SET approval=?,decided_by=?,decided_at=UTC_TIMESTAMP(6),decision_note=? WHERE id=?`,[decision,actorId,note,versionId]);
    await c.execute(`INSERT INTO audit_logs(actor_id,action,entity_type,entity_key,details)
      VALUES(?,'PROMOTION_DECIDED','promotion_version',?,?)`,[actorId,String(versionId),JSON.stringify({decision,note})]);
    await c.commit();
  }catch(e){await c.rollback();throw e;}finally{c.release();}
}
async function toggle(promotionId,actorId,enabled) {
  const c=await pool.getConnection();
  try {
    await c.beginTransaction();
    const [[permission]]=await c.execute("SELECT has_effective_role(?,'OWNER',NULL,UTC_TIMESTAMP(6)) allowed",[actorId]);
    if(!Number(permission.allowed))throw httpError(403,'Chỉ Chủ hệ thống được bật/tắt chương trình.');
    const [[p]]=await c.execute('SELECT id FROM promotions WHERE id=? FOR UPDATE',[promotionId]);
    if(!p)throw httpError(404,'Không tìm thấy chương trình.');
    if(enabled){const [[v]]=await c.execute("SELECT id FROM promotion_versions WHERE promotion_id=? AND approval='APPROVED' LIMIT 1",[promotionId]);if(!v)throw httpError(409,'Cần một phiên bản được duyệt trước khi bật.');}
    await c.execute('UPDATE promotions SET is_enabled=? WHERE id=?',[enabled?1:0,promotionId]);
    await c.execute("INSERT INTO audit_logs(actor_id,action,entity_type,entity_key,details) VALUES(?,'PROMOTION_TOGGLED','promotion',?,?)",[actorId,String(promotionId),JSON.stringify({enabled})]);
    await c.commit();
  }catch(e){await c.rollback();throw e;}finally{c.release();}
}
module.exports={list,decide,toggle};
