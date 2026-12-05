const timeZone = 'Asia/Ho_Chi_Minh';
const dayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const dateTimeFormatter = new Intl.DateTimeFormat('vi-VN', { timeZone, dateStyle: 'short', timeStyle: 'short' });

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function today() {
  const parts = Object.fromEntries(dayFormatter.formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function id(value) {
  if (!['string','number'].includes(typeof value) || (typeof value === 'string' && !/^\d+$/.test(value))) {
    throw httpError(400, 'Mã đối tượng không hợp lệ.');
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw httpError(400, 'Mã đối tượng không hợp lệ.');
  return parsed;
}

function dateKey(raw) {
  const value = raw === undefined ? today() : raw;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) < '1000') {
    throw httpError(422, 'Ngày không hợp lệ.');
  }
  const valueAtMidnight = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(+valueAtMidnight) || valueAtMidnight.toISOString().slice(0, 10) !== value) {
    throw httpError(422, 'Ngày không hợp lệ.');
  }
  return value;
}

function clock(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60].map(value => String(value).padStart(2, '0')).join(':');
}

function seconds(clockText) {
  const [hours, minutes, rest = 0] = String(clockText).split(':').map(Number);
  return hours * 3600 + minutes * 60 + rest;
}

function localInstant(day, time) {
  return new Date(`${day}T${time}:00+07:00`);
}

function range(rawDay, start, end) {
  const day = dateKey(rawDay);
  if (typeof start !== 'string' || typeof end !== 'string' ||
      !/^\d{2}:(00|30)$/.test(start) || !/^\d{2}:(00|30)$/.test(end) ||
      start < '04:00' || end > '22:00' || start >= end) {
    throw httpError(422, 'Chọn khung liền nhau theo mốc 30 phút trong khoảng 04:00–22:00.');
  }
  return { day, start, end, startsAt: localInstant(day, start), endsAt: localInstant(day, end) };
}

function formatDateTime(date) {
  return date ? dateTimeFormatter.format(new Date(date)) : '—';
}

function money(value) {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(Number(value));
}

module.exports = { httpError, today, id, dateKey, clock, seconds, localInstant, range, formatDateTime, money };
