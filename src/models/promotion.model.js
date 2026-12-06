const pool = require('../config/database');
const { httpError } = require('../utils/booking-time');

async function list() {
  const [rows] = await pool.query(
    `SELECT v.*, p.code, p.is_enabled, p.facility_id, f.name AS facility_name
     FROM promotion_versions v
     JOIN promotions p ON p.id = v.promotion_id
     LEFT JOIN facilities f ON f.id = p.facility_id
     ORDER BY (v.approval = 'PENDING') DESC, v.id DESC
     LIMIT 100`
  );
  return rows;
}

async function listForManagement(user) {
  const isOwner = (user?.roles || []).some((r) => r.code === 'OWNER');
  const managedIds = [...new Set(
    (user?.roles || [])
      .filter((r) => r.code === 'FACILITY_MANAGER' && r.facility_id != null)
      .map((r) => Number(r.facility_id))
  )];

  if (!isOwner && !managedIds.length) {
    return { facilities: [], versions: [], isOwner: false };
  }

  let facilities;
  let versions;
  if (isOwner) {
    [facilities] = await pool.execute(
      `SELECT id, code, name FROM facilities WHERE code <> 'DEMO_DN' ORDER BY name ASC`
    );
    versions = await list();
  } else {
    const ph = managedIds.map(() => '?').join(',');
    [[facilities], [versions]] = await Promise.all([
      pool.execute(
        `SELECT id, code, name FROM facilities WHERE id IN (${ph}) ORDER BY name ASC`,
        managedIds
      ),
      pool.execute(
        `SELECT v.*, p.code, p.is_enabled, p.facility_id, f.name AS facility_name
         FROM promotion_versions v
         JOIN promotions p ON p.id = v.promotion_id
         LEFT JOIN facilities f ON f.id = p.facility_id
         WHERE p.facility_id IN (${ph}) OR p.facility_id IS NULL
         ORDER BY (v.approval = 'PENDING') DESC, v.id DESC
         LIMIT 100`,
        managedIds
      )
    ]);
  }

  return { facilities, versions, isOwner };
}

async function propose({
  actorId,
  facilityId,
  code,
  name,
  discountType,
  discountValue,
  minSubtotal,
  usageLimit,
  startsAt,
  endsAt,
  decisionNote = null
}) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [[perm]] = await c.execute(
      `SELECT has_effective_role(?, 'OWNER', NULL, UTC_TIMESTAMP(6)) AS is_owner,
              IF(? IS NULL, 0, has_effective_role(?, 'FACILITY_MANAGER', ?, UTC_TIMESTAMP(6))) AS is_manager`,
      [actorId, facilityId, actorId, facilityId]
    );
    const isOwner = Boolean(Number(perm.is_owner));
    const isManager = Boolean(Number(perm.is_manager));

    if (facilityId == null && !isOwner) {
      throw httpError(403, 'Chỉ Chủ hệ thống mới được tạo khuyến mãi áp dụng toàn hệ thống.');
    }
    if (facilityId != null && !isOwner && !isManager) {
      throw httpError(403, 'Bạn không có quyền tạo khuyến mãi cho cơ sở này.');
    }

    const [[existingPromo]] = await c.execute(
      `SELECT id, facility_id, is_enabled FROM promotions WHERE UPPER(code) = UPPER(?) FOR UPDATE`,
      [code]
    );

    let promotionId;
    if (existingPromo) {
      const existingFac = existingPromo.facility_id == null ? null : Number(existingPromo.facility_id);
      const targetFac = facilityId == null ? null : Number(facilityId);
      if (existingFac !== targetFac) {
        throw httpError(409, 'Mã khuyến mãi này đã tồn tại ở phạm vi cơ sở khác.');
      }
      const [[pendingVer]] = await c.execute(
        `SELECT id FROM promotion_versions WHERE promotion_id = ? AND approval = 'PENDING' LIMIT 1`,
        [existingPromo.id]
      );
      if (pendingVer) {
        throw httpError(409, 'Mã khuyến mãi này đang có phiên bản chờ Chủ hệ thống duyệt.');
      }
      promotionId = existingPromo.id;
      if (isOwner && !existingPromo.is_enabled) {
        await c.execute(`UPDATE promotions SET is_enabled = 1 WHERE id = ?`, [promotionId]);
      }
    } else {
      const [inserted] = await c.execute(
        `INSERT INTO promotions (facility_id, code, is_enabled) VALUES (?, ?, ?)`,
        [facilityId, code, isOwner ? 1 : 0]
      );
      promotionId = inserted.insertId;
    }

    const approval = isOwner ? 'APPROVED' : 'PENDING';
    const [verResult] = await c.execute(
      `INSERT INTO promotion_versions
         (promotion_id, proposed_by, decided_by, name, discount_type, discount_value,
          min_subtotal, usage_limit, starts_at, ends_at, approval, decided_at, decision_note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        promotionId,
        actorId,
        isOwner ? actorId : null,
        name,
        discountType,
        discountValue,
        minSubtotal,
        usageLimit,
        startsAt,
        endsAt,
        approval,
        isOwner ? new Date() : null,
        isOwner ? (decisionNote || 'Tạo và phê duyệt trực tiếp bởi Chủ hệ thống') : (decisionNote || null)
      ]
    );

    await c.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, ?, 'promotion_version', ?, ?)`,
      [
        actorId,
        facilityId,
        isOwner ? 'PROMOTION_CREATED' : 'PROMOTION_PROPOSED',
        String(verResult.insertId),
        JSON.stringify({ code, approval, discountType, discountValue })
      ]
    );

    await c.commit();
    return { promotionId, versionId: verResult.insertId, approval };
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function decide(versionId, actorId, decision, note) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [[ref]] = await c.execute('SELECT promotion_id FROM promotion_versions WHERE id=?', [versionId]);
    if (!ref) throw httpError(404, 'Không tìm thấy phiên bản khuyến mãi.');
    await c.execute('SELECT id FROM promotions WHERE id=? FOR UPDATE', [ref.promotion_id]);
    const [[version]] = await c.execute('SELECT approval FROM promotion_versions WHERE id=? FOR UPDATE', [versionId]);
    const [[permission]] = await c.execute(
      "SELECT has_effective_role(?,'OWNER',NULL,UTC_TIMESTAMP(6)) AS allowed",
      [actorId]
    );
    if (!Number(permission.allowed)) throw httpError(403, 'Chỉ Chủ hệ thống được duyệt khuyến mãi.');
    if (version.approval !== 'PENDING') throw httpError(409, 'Phiên bản này đã được quyết định.');
    await c.execute(
      `UPDATE promotion_versions SET approval=?, decided_by=?, decided_at=UTC_TIMESTAMP(6), decision_note=? WHERE id=?`,
      [decision, actorId, note, versionId]
    );
    await c.execute(
      `INSERT INTO audit_logs(actor_id,action,entity_type,entity_key,details)
       VALUES(?,'PROMOTION_DECIDED','promotion_version',?,?)`,
      [actorId, String(versionId), JSON.stringify({ decision, note })]
    );
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

async function toggle(promotionId, actorId, enabled) {
  const c = await pool.getConnection();
  try {
    await c.beginTransaction();
    const [[permission]] = await c.execute(
      "SELECT has_effective_role(?,'OWNER',NULL,UTC_TIMESTAMP(6)) allowed",
      [actorId]
    );
    if (!Number(permission.allowed)) throw httpError(403, 'Chỉ Chủ hệ thống được bật/tắt chương trình.');
    const [[p]] = await c.execute('SELECT id FROM promotions WHERE id=? FOR UPDATE', [promotionId]);
    if (!p) throw httpError(404, 'Không tìm thấy chương trình.');
    if (enabled) {
      const [[v]] = await c.execute(
        "SELECT id FROM promotion_versions WHERE promotion_id=? AND approval='APPROVED' LIMIT 1",
        [promotionId]
      );
      if (!v) throw httpError(409, 'Cần một phiên bản được duyệt trước khi bật.');
    }
    await c.execute('UPDATE promotions SET is_enabled=? WHERE id=?', [enabled ? 1 : 0, promotionId]);
    await c.execute(
      "INSERT INTO audit_logs(actor_id,action,entity_type,entity_key,details) VALUES(?,'PROMOTION_TOGGLED','promotion',?,?)",
      [actorId, String(promotionId), JSON.stringify({ enabled })]
    );
    await c.commit();
  } catch (e) {
    await c.rollback();
    throw e;
  } finally {
    c.release();
  }
}

module.exports = { list, listForManagement, propose, decide, toggle };
