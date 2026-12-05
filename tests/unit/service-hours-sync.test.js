const assert = require('node:assert/strict');
const { test } = require('node:test');
const { plan, synchronize } = require('../../database/sync-service-hours');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const day = '2026-12-05';
const court = { id: 1 };
const hour = { id: 1, court_id: 1, weekday: 1, opens_at: '06:30:00', closes_at: '22:00:00', valid_from: '2020-01-01', valid_to: null };
const price = { id: 1, court_id: 1, weekday: 1, starts_time: '06:30:00', ends_time: '17:00:00', hourly_rate: '90000', valid_from: '2020-01-01', valid_to: null };
const peak = { ...price, id: 2, starts_time: '17:00:00', ends_time: '22:00:00', hourly_rate: '130000' };

test('fills early opening and price gap using existing daytime rate without changing peak price', () => {
  const changes = plan([court], [hour], [price, peak], day);
  assert.deepEqual(changes.hours.find(row => row.weekday === 1), { courtId: 1, weekday: 1, start: '04:00:00', end: '06:30:00', from: day, to: null });
  assert.equal(changes.prices.length, 1);
  assert.equal(changes.prices[0].rate, '90000');
  assert.equal(changes.prices[0].end, '06:30:00');
  assert.equal(peak.hourly_rate, '130000');
});

test('fills all seven weekdays without inventing rates for unpriced courts', () => {
  const changes = plan([court], [], [], day);
  assert.equal(changes.hours.length, 7);
  assert.ok(changes.hours.every(row => row.start === '04:00:00' && row.end === '22:00:00'));
  assert.equal(changes.prices.length, 0);
  assert.equal(changes.unpriced.length, 7);
});

test('respects future rate versions and dates when adding supplements', () => {
  const changes = plan([court], [hour], [
    { ...price, valid_to: '2027-01-01' }, { ...peak, valid_to: '2027-01-01' },
    { ...price, id: 3, valid_from: '2027-01-01', hourly_rate: '100000' },
    { ...peak, id: 4, valid_from: '2027-01-01' }
  ], day);
  assert.equal(changes.prices.length, 2);
  assert.deepEqual(changes.prices.map(row => [row.from, row.to, row.rate]), [
    [day, '2027-01-01', '90000'], ['2027-01-01', null, '100000']
  ]);
});

test('plan is idempotent after applying generated supplements', () => {
  const first = plan([court], [hour], [price, peak], day);
  const hours = [hour, ...first.hours.map((row, index) => ({ id: index + 10, court_id: row.courtId, weekday: row.weekday, opens_at: row.start, closes_at: row.end, valid_from: row.from, valid_to: row.to }))];
  const prices = [price, peak, ...first.prices.map((row, index) => ({ id: index + 10, court_id: row.courtId, weekday: row.weekday, starts_time: row.start, ends_time: row.end, hourly_rate: row.rate, valid_from: row.from, valid_to: row.to }))];
  const again = plan([court], hours, prices, day);
  assert.equal(again.hours.length, 0);
  assert.equal(again.prices.length, 0);
});

test('trims legacy late closing hours and ignores expired historical rules', () => {
  const changes = plan([court], [{ ...hour, closes_at: '23:00:00' }, { ...hour, id: 2, valid_to: day }], [], day);
  assert.deepEqual(changes.trimHours, [{ id: 1, opens: '06:30:00', closes: '22:00:00' }]);
});

function connectionFixture(failOnWrite = false) {
  const hours = [{ ...hour }], prices = [{ ...price }, { ...peak }];
  const calls = [];
  return {
    calls,
    async beginTransaction() { calls.push('begin'); },
    async commit() { calls.push('commit'); },
    async rollback() { calls.push('rollback'); },
    async query(sql) {
      calls.push(sql);
      if (/AS\s+database\b/i.test(sql)) throw Object.assign(new Error('Reserved alias'), { code: 'ER_PARSE_ERROR' });
      if (sql.includes('FROM courts ')) return [[court]];
      if (sql.includes(' AS day')) return [[{ day }]];
      if (sql.includes('FROM court_hours')) return [hours];
      if (sql.includes('FROM court_prices')) return [prices];
      if (sql.includes('FROM users')) return [[{ id: 9 }]];
      if (sql === 'SELECT DATABASE() AS db_name') return [[{ db_name: 'test_schema' }]];
      throw new Error('Unexpected query');
    },
    async execute(sql, params) {
      calls.push(sql);
      if (failOnWrite) throw Object.assign(new Error('Write failed'), { code: 'ER_TEST_WRITE' });
      if (sql.includes('INSERT INTO court_hours')) {
        const [court_id, weekday, opens_at, closes_at, valid_from, valid_to] = params;
        hours.push({ id: hours.length + 10, court_id, weekday, opens_at, closes_at, valid_from, valid_to });
      } else if (sql.includes('INSERT INTO court_prices')) {
        const [court_id, , , weekday, starts_time, ends_time, hourly_rate, valid_from, valid_to] = params;
        prices.push({ id: prices.length + 10, court_id, weekday, starts_time, ends_time, hourly_rate, valid_from, valid_to });
      } else throw new Error('Unexpected write');
      return [{ affectedRows: 1 }];
    }
  };
}

async function withBackupDirectory(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'n01sport-hours-test-'));
  try { await run(directory); }
  finally {
    for (const name of fs.readdirSync(directory)) fs.unlinkSync(path.join(directory, name));
    fs.rmdirSync(directory);
  }
}

test('apply reaches backup, inserts and post-write verification before commit', async () => {
  await withBackupDirectory(async backupDirectory => {
    const connection = connectionFixture();
    await synchronize(connection, true, { backupDirectory });
    assert.ok(connection.calls.includes('SELECT DATABASE() AS db_name'));
    assert.ok(connection.calls.includes('commit'));
    assert.ok(!connection.calls.includes('rollback'));
    const files = fs.readdirSync(backupDirectory);
    assert.equal(files.length, 1);
    const backup = JSON.parse(fs.readFileSync(path.join(backupDirectory, files[0]), 'utf8'));
    assert.equal(backup.database, 'test_schema');
    assert.equal(backup.changes.prices[0].rate, '90000');
  });
});

test('check mode rolls back without backup or mutations', async () => {
  await withBackupDirectory(async backupDirectory => {
    const connection = connectionFixture();
    await synchronize(connection, false, { backupDirectory });
    assert.ok(connection.calls.includes('rollback'));
    assert.ok(!connection.calls.some(sql => sql.startsWith('INSERT')));
    assert.deepEqual(fs.readdirSync(backupDirectory), []);
  });
});

test('SQL failure in apply rolls back and reports the failing step', async () => {
  await withBackupDirectory(async backupDirectory => {
    const connection = connectionFixture(true);
    await assert.rejects(synchronize(connection, true, { backupDirectory }), {
      code: 'ER_TEST_WRITE', syncStage: 'update opening hours'
    });
    assert.ok(connection.calls.includes('rollback'));
    assert.ok(!connection.calls.includes('commit'));
  });
});
