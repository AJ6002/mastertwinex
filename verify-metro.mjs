import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { MetroPhysicsTwin, METRO_SIGNALS } from './metroTwin.js';

const metroCfg = JSON.parse(fs.readFileSync('../../backend/app/engines/edge_seed/metro.json', 'utf8'));

const mean = arr => arr.reduce((a, b) => a + b, 0) / arr.length;

// 1. Physics & range compliance over 360 normal minutes
const twin = new MetroPhysicsTwin();
twin.reset('2026-12-24T00:00:00Z');
const normal = twin.generateBurst(360);
assert.equal(normal.length, 360);

for (let i = 0; i < normal.length; i++) {
  const r = normal[i];
  // Strictly +60_000 ms consecutive timestamps
  if (i > 0) {
    assert.equal(Date.parse(r.timestamp_utc) - Date.parse(normal[i - 1].timestamp_utc), 60_000, `timestamp step mismatch at ${i}`);
  }
  // Exact 15 finite signals within metro.json training bounds
  for (const sig of METRO_SIGNALS) {
    assert.equal(typeof r[sig], 'number', `${sig} not number at ${i}`);
    assert.ok(Number.isFinite(r[sig]), `${sig} not finite at ${i}`);
    const spec = metroCfg.inputs[sig];
    assert.ok(r[sig] >= spec.train_min - 0.005 && r[sig] <= spec.train_max + 0.005, `${sig}=${r[sig]} outside [${spec.train_min}, ${spec.train_max}] at min ${i}`);
  }
  assert.equal(r.LPS, 0, `LPS must be 0 in normal at min ${i}`);
}

// 2. Polarity verification (active-low COMP/MPG, active-high DV_eletric)
const loadedRows = normal.filter(r => r.COMP < 0.1);
const idleRows = normal.filter(r => r.COMP > 0.9 && r.Motor_current < 0.2);
assert.ok(loadedRows.length > 0, 'Expected loaded minutes (COMP < 0.1) in 360 normal min');
assert.ok(idleRows.length > 0, 'Expected idle minutes (COMP > 0.9) in 360 normal min');
for (const r of loadedRows) {
  assert.ok(r.DV_eletric > 0.9, `Expected DV_eletric > 0.9 when loaded, got ${r.DV_eletric}`);
  assert.ok(r.MPG < 0.1, `Expected MPG < 0.1 when loaded, got ${r.MPG}`);
  assert.ok(r.TP2 > 7.5, `Expected TP2 > 7.5 when loaded, got ${r.TP2}`);
  assert.ok(r.H1 < 1.5, `Expected H1 < 1.5 when loaded, got ${r.H1}`);
}
for (const r of idleRows) {
  assert.ok(r.DV_eletric < 0.1, `Expected DV_eletric < 0.1 when idle, got ${r.DV_eletric}`);
  assert.ok(r.MPG > 0.9, `Expected MPG > 0.9 when idle, got ${r.MPG}`);
  assert.ok(r.TP2 < 0.1, `Expected TP2 < 0.1 when idle, got ${r.TP2}`);
  assert.ok(r.H1 > 7.5, `Expected H1 > 7.5 when idle, got ${r.H1}`);
}

// 3. toIngestSample emits strictly timestamp_utc + 15 contract fields
const sample = twin.toIngestSample(normal[0], false);
assert.deepEqual(Object.keys(sample).sort(), ['timestamp_utc', ...METRO_SIGNALS].sort());

// 4. Scenario drift checks
const leakTwin = new MetroPhysicsTwin();
leakTwin.setScenario('air_leak_gradual');
const leakRows = leakTwin.generateBurst(360);
assert.ok(mean(leakRows.map(r => r.Motor_current)) > mean(normal.map(r => r.Motor_current)), 'Leak should raise mean Motor_current');
assert.ok(mean(leakRows.map(r => r.Oil_temperature)) > mean(normal.map(r => r.Oil_temperature)), 'Leak should raise mean Oil_temperature');
assert.ok(mean(leakRows.map(r => r.DV_pressure)) > mean(normal.map(r => r.DV_pressure)), 'Leak should raise mean DV_pressure');
assert.ok(1 - mean(leakRows.map(r => r.COMP)) > 1 - mean(normal.map(r => r.COMP)), 'Leak should raise duty cycle');

const severeTwin = new MetroPhysicsTwin();
severeTwin.setScenario('air_leak_severe');
const severeRows = severeTwin.generateBurst(120);
assert.ok(severeRows.some(r => r.LPS > 0), 'Severe leak should trigger LPS > 0');

const heatTwin = new MetroPhysicsTwin();
heatTwin.setScenario('overheating');
const heatRows = heatTwin.generateBurst(180);
assert.ok(Math.max(...heatRows.map(r => r.Oil_temperature)) > 76.3, 'Overheating should push Oil_temperature > 76.3 C');

const faultTwin = new MetroPhysicsTwin();
faultTwin.setScenario('compressor_fault');
const faultRows = faultTwin.generateBurst(180);
assert.ok(mean(faultRows.map(r => r.duty_cycle)) > mean(normal.map(r => r.duty_cycle)), 'Compressor fault should increase loaded duty');

// 5. Mock WP500 HTTP ingest + isolation from PJM log + 422 + 401 hard-stop
let mockMode = 'ok';
let receivedBatches = [];
const mockWp500 = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => (body += c));
  req.on('end', () => {
    const parsed = JSON.parse(body || '{}');
    receivedBatches.push(parsed);
    if (mockMode === '401') {
      res.writeHead(401, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ message: 'Invalid bearer token' }));
    }
    if (mockMode === '422') {
      res.writeHead(422, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ errors: [{ field: 'TP2', reason: 'Out of range' }] }));
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'SCORED', anomaly_score: 0.21, is_anomaly: false, zscore_score: 0.4 }));
  });
});
await new Promise(resolve => mockWp500.listen(5296, '127.0.0.1', resolve));

const child = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, PORT: '5293', TCP_PORT: '5294', MQTT_PORT: '5295', HOST: '127.0.0.1' },
  stdio: 'ignore',
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
try {
  await sleep(600);
  const warmup = await fetch('http://127.0.0.1:5293/api/wp500/send-warmup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      instrument: 'metro',
      deviceUrl: 'http://127.0.0.1:5296',
      token: 'test-token-only',
      count: 360,
    }),
  });
  assert.equal(warmup.status, 200);
  const wd = await warmup.json();
  assert.equal(wd.sent, 360);
  assert.equal(receivedBatches[0].slot_id, 'slot_apu_01_air_leak_detector');
  assert.equal(receivedBatches[0].samples.length, 360);
  assert.deepEqual(Object.keys(receivedBatches[0].samples[0]).sort(), ['timestamp_utc', ...METRO_SIGNALS].sort());

  const metroLog = await (await fetch('http://127.0.0.1:5293/api/metro/ingest-log')).json();
  const pjmLog = await (await fetch('http://127.0.0.1:5293/api/pjm/ingest-log')).json();
  assert.equal(metroLog.accepted, 1);
  assert.equal(metroLog.last_anomaly_score, 0.21);
  assert.equal(pjmLog.count, 0, 'Metro ingest must not pollute PJM ingest-log');

  // Invalid limit check -> 400
  const badLim = await fetch('http://127.0.0.1:5293/api/metro/ingest-log?limit=0');
  assert.equal(badLim.status, 400);

  // 422 logging
  mockMode = '422';
  await fetch('http://127.0.0.1:5293/api/wp500/send-warmup', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ instrument: 'metro', deviceUrl: 'http://127.0.0.1:5296', token: 'test-token-only', count: 5 }),
  });
  const m422 = await (await fetch('http://127.0.0.1:5293/api/metro/ingest-log')).json();
  assert.equal(m422.rejected_422, 1);
  assert.match(m422.last_error, /TP2: Out of range/);

  // 401 hard-stop on live stream
  mockMode = '401';
  const cfg = await fetch('http://127.0.0.1:5293/api/output/metro', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ active: true, protocol: 'WP500 Ingest', deviceUrl: 'http://127.0.0.1:5296', token: 'bad-tok', batchSize: 5 }),
  });
  assert.equal(cfg.status, 200);
  await sleep(1600);
  const st = await (await fetch('http://127.0.0.1:5293/api/output/metro')).json();
  const m401 = await (await fetch('http://127.0.0.1:5293/api/metro/ingest-log')).json();
  assert.equal(st.active, false, '401 must hard-stop Metro stream');
  assert.equal(m401.health, 'INGEST_AUTH_FAIL');

  console.log('Stage 1 passed: Metro physics, polarity, ranges, scenarios, and mock WP500 ingest verified.');
  console.log(`Normal duty_cycle=${(1 - mean(normal.map(r => r.COMP))).toFixed(3)}, oil_mean=${mean(normal.map(r => r.Oil_temperature)).toFixed(2)} C, current_mean=${mean(normal.map(r => r.Motor_current)).toFixed(3)} A`);
  console.log(`Leak duty_cycle=${(1 - mean(leakRows.map(r => r.COMP))).toFixed(3)}, oil_mean=${mean(leakRows.map(r => r.Oil_temperature)).toFixed(2)} C, current_mean=${mean(leakRows.map(r => r.Motor_current)).toFixed(3)} A, dvp_mean=${mean(leakRows.map(r => r.DV_pressure)).toFixed(3)} bar`);
} finally {
  child.kill();
  mockWp500.close();
}
process.exit(0);
