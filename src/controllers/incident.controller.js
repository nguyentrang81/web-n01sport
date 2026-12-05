const pool = require('../config/database');
const facilities = require('../models/facility.model');
const incidentModel = require('../models/incident.model');
const { conflict } = require('../services/booking.service');
const { ROLES } = require('../constants/roles');
const { id, dateKey, localInstant, httpError } = require('../utils/booking-time');

const url = '/quan-ly/su-co';

function text(value) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result || result.length > 2000) throw httpError(422, 'Nhập nội dung từ 1 đến 2.000 ký tự.');
  return result;
}

function staffIds(user) {
  return [...new Set(user.roles.filter(role => role.code === ROLES.STAFF).map(role => Number(role.facility_id)))];
}

async function queryScoped(sql, ids, suffix = '') {
  if (ids && !ids.length) return [];
  const where = ids ? ` AND c.facility_id IN (${ids.map(() => '?').join(',')})` : '';
  const [rows] = await pool.execute(sql + where + suffix, ids || []);
  return rows;
}

async function list(req, res) {
  const owner = facilities.hasGlobalOwnerAccess(req.user);
  const managed = facilities.getManagedFacilityIds(req.user);
  const staff = staffIds(req.user);
  const scope = owner ? null : [...new Set([...managed,...staff])];
  const [allCourts, incidents, affected] = await Promise.all([
    queryScoped(`SELECT c.id,c.code,c.name,c.status,c.facility_id,f.name AS facility_name,
      cb.incident_id AS active_incident_id,cb.reason AS block_reason,cb.estimated_reopen_at,
      (SELECT COUNT(*) FROM technical_tickets t WHERE t.court_id=c.id AND t.status<>'CLOSED'
        AND NOT EXISTS(SELECT 1 FROM court_blocks b WHERE b.incident_id=t.id)) AS pending_reports
      FROM courts c JOIN facilities f ON f.id=c.facility_id
      LEFT JOIN court_blocks cb ON cb.id=(SELECT b.id FROM court_blocks b
        WHERE b.court_id=c.id AND b.incident_id IS NOT NULL AND b.released_at IS NULL
        ORDER BY b.id DESC LIMIT 1) WHERE 1=1`,scope,' ORDER BY f.name,c.code,c.id'),
    queryScoped(`SELECT t.id,t.description,t.status,t.created_at,c.facility_id,c.name AS court_name,f.name AS facility_name,
      cb.id AS block_id,cb.starts_at,cb.released_at,cb.estimated_reopen_at
      FROM technical_tickets t JOIN courts c ON c.id=t.court_id JOIN facilities f ON f.id=c.facility_id
      LEFT JOIN court_blocks cb ON cb.incident_id=t.id WHERE 1=1`,scope,' ORDER BY t.id DESC LIMIT 100'),
    queryScoped(`SELECT cb.incident_id,b.id,b.code,b.status,b.start_at,b.end_at,c.facility_id,
      (SELECT q.status FROM booking_cancellation_requests q WHERE q.booking_id=b.id ORDER BY q.id DESC LIMIT 1) AS decision
      FROM court_blocks cb JOIN courts c ON c.id=cb.court_id
      JOIN bookings b ON b.court_id=c.id AND b.end_at>cb.starts_at
        AND b.start_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at))
      WHERE cb.incident_id IS NOT NULL AND b.status IN ('PENDING_PAYMENT','CONFIRMED','CHECKED_IN','CANCELLED')`,
    owner ? null : managed,' ORDER BY b.start_at DESC LIMIT 250')
  ]);
  const byIncident = new Map();
  for (const row of affected) {
    if (!byIncident.has(row.incident_id)) byIncident.set(row.incident_id, []);
    byIncident.get(row.incident_id).push(row);
  }
  const q = typeof req.query?.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const state = ['BLOCKED','CLEAR','INACTIVE','PENDING'].includes(req.query?.state) ? req.query.state : '';
  const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
  const courts = allCourts.filter(court => {
    if (q && !normalize(`${court.code} ${court.name} ${court.facility_name}`).includes(normalize(q))) return false;
    if (state === 'BLOCKED' && !court.active_incident_id) return false;
    if (state === 'CLEAR' && (court.active_incident_id || court.status !== 'ACTIVE')) return false;
    if (state === 'INACTIVE' && court.status === 'ACTIVE') return false;
    if (state === 'PENDING' && !Number(court.pending_reports)) return false;
    return true;
  });
  return res.render('management/incidents/index', {
    pageTitle: 'Báo cáo và chặn sân', courts, incidents, affected: byIncident, managed, staff, owner,
    q, state, totalCourts: allCourts.length,
    blockedCourts: allCourts.filter(court => court.active_incident_id).length
  });
}

async function call(sql, params) {
  try { await pool.execute(sql, params); }
  catch (error) { throw conflict(error); }
}

async function report(req, res) {
  await call('CALL tv2_report_incident(?,?,?)',[id(req.body.court_id),req.user.id,text(req.body.description)]);
  req.setFlash('success', 'Đã chuyển báo cáo sự cố đến quản lý cơ sở.');
  return res.redirect(303,url);
}

function reopeningEstimate(value) {
  let estimate = null;
  if (value) {
    const match = typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})T((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
    if (!match) throw httpError(422, 'Thời điểm dự kiến không hợp lệ.');
    estimate = localInstant(dateKey(match[1]), match[2]);
  }
  return estimate;
}

async function blockDirect(req, res) {
  const courtId = id(req.body.court_id);
  const note = text(req.body.note);
  const estimate = reopeningEstimate(req.body.estimate);
  try { await incidentModel.blockDirect(courtId, req.user.id, note, estimate); }
  catch (error) { throw conflict(error); }
  req.setFlash('success', 'Đã chặn sân và ghi nhận sự cố. Hãy kiểm tra các booking bị ảnh hưởng.');
  return res.redirect(303, url);
}

async function change(req, res) {
  const action = req.params.action;
  if (!['block','reopen'].includes(action)) throw httpError(404, 'Thao tác không tồn tại.');
  const estimate = action === 'block' ? reopeningEstimate(req.body.estimate) : null;
  await call('CALL tv2_change_incident(?,?,?,?,?)', [
    id(req.params.id), req.user.id, action.toUpperCase(), text(req.body.note), estimate
  ]);
  req.setFlash('success', action === 'block' ? 'Đã chặn sân. Hãy kiểm tra các lịch bị ảnh hưởng.' : 'Đã mở lại sân.');
  return res.redirect(303,url);
}

async function propose(req, res) {
  await call('CALL tv2_propose_cancellation(?,?,?,?)', [
    id(req.body.booking_id),id(req.params.id),req.user.id,text(req.body.reason)
  ]);
  req.setFlash('success', 'Đã gửi đề xuất hủy đến Chủ hệ thống.');
  return res.redirect(303,url);
}

module.exports = { list, report, blockDirect, change, propose };
