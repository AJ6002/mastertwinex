import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';

const PORT = 4199;
const TCP_PORT = 4200;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const proc = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, PORT: String(PORT), TCP_PORT: String(TCP_PORT), HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let started = false;
for (let i = 0; i < 40; i++) {
  try {
    const r = await fetch(`${BASE}/api/status`);
    if (r.ok) { started = true; break; }
  } catch {}
  await sleep(150);
}
assert(started, 'Server failed to start on test port');

try {
  // 1. ESP Fleet & Physics checks
  const espStatus = await (await fetch(`${BASE}/api/esp/status`)).json();
  assert.equal(espStatus.well_count, 10, 'Expected 10 ESP wells');
  assert.equal(espStatus.wells['AF-123'].operating_state, 'tripped', 'AF-123 should start tripped');

  const espDetail = await (await fetch(`${BASE}/api/esp/wells/AF-201/detail`)).json();
  assert(espDetail.vfm.liquid_flow_rate_bpd > 0, 'ESP VFM flow should be positive');
  assert.equal(espDetail.telemetry.pump_model, 'B400-400');

  // Switch ESP Make-Model
  const swModel = await (await fetch(`${BASE}/api/esp/wells/AF-201/control`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'set_model', pump_model: 'TE2700', vsd_model: 'TRIOL AK-06' }),
  })).json();
  assert.equal(swModel.equipment.asset.pump_model, 'TE2700');
  assert.equal(swModel.equipment.asset.vsd_model, 'TRIOL AK-06');

  // Inject ESP scenario
  const espScen = await (await fetch(`${BASE}/api/esp/wells/AF-202/scenario`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ scenario: 'dry_well_pump_off', duration_s: 20, severity: 1 }),
  })).json();
  assert.equal(espScen.telemetry.scenario, 'dry_well_pump_off');

  // 2. SRP Fleet & Physics checks
  const srpFleet = await (await fetch(`${BASE}/api/srp/fleet`)).json();
  assert.equal(srpFleet.total_wells, 120, 'Expected 120 SRP wells');
  assert.deepEqual(srpFleet.site_ids.sort(), ['Canyon', 'Delta', 'Mesa', 'Prairie']);

  const srpDetail = await (await fetch(`${BASE}/api/srp/wells/canyon-001/detail`)).json();
  assert.equal(srpDetail.state.linkage.length, 5, '4-bar linkage must return 5 coordinate pairs');
  assert(srpDetail.history.length >= 20, 'SRP dynacard history should have >=20 points');

  // Switch SRP Make-Model to Mark II and Air-Balanced
  const mk2 = await (await fetch(`${BASE}/api/srp/wells/canyon-001/config`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pump_unit_model: 'M-456D-305-144', apply_preset: true }),
  })).json();
  assert.equal(mk2.architecture, 'MARK II');
  assert.equal(mk2.configuration.pump_unit_model, 'M-456D-305-144');

  const air = await (await fetch(`${BASE}/api/srp/wells/canyon-001/config`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pump_unit_model: 'A-640D-365-168', apply_preset: true }),
  })).json();
  assert.equal(air.architecture, 'AIR-BALANCED');

  // Inject SRP fault
  const flt = await (await fetch(`${BASE}/api/srp/wells/canyon-001/fault`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'incomplete_fillage', severity: 0.9 }),
  })).json();
  assert.equal(flt.fault.kind, 'incomplete_fillage');
  assert(flt.state.fillage_pct < 60, 'Incomplete fillage should reduce pump fillage below 60%');

  // 3. Output Protocols (REST, TCP/IP, WebSocket) for both ESP & SRP
  for (const id of ['esp', 'srp']) {
    const wellId = id === 'esp' ? 'AF-201' : 'canyon-001';
    const rRest = await fetch(`${BASE}/api/output/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: true, protocol: 'REST API', wellId }),
    });
    assert.equal(rRest.status, 200);
    const tel = await (await fetch(`${BASE}/api/telemetry/${id}`)).json();
    assert.equal(tel.instrument, id);

    await fetch(`${BASE}/api/output/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: true, protocol: 'TCP/IP', wellId }),
    });
    await new Promise((resolve, reject) => {
      const s = net.connect(TCP_PORT, '127.0.0.1');
      s.setTimeout(4000);
      s.on('data', d => {
        if (d.toString().includes(`"instrument":"${id}"`)) { s.destroy(); resolve(); }
      });
      s.on('error', reject);
      s.on('timeout', () => reject(Error(`TCP timeout for ${id}`)));
    });

    await fetch(`${BASE}/api/output/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: true, protocol: 'WebSocket', wellId }),
    });
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws/${id}`);
      const t = setTimeout(() => reject(Error(`WS timeout for ${id}`)), 4000);
      ws.onmessage = e => {
        clearTimeout(t);
        const msg = JSON.parse(e.data);
        if (msg.instrument === id) { ws.close(); resolve(); }
      };
      ws.onerror = reject;
    });

    await fetch(`${BASE}/api/output/${id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ active: false }),
    });
  }

  // 4. Static assets load check
  for (const p of ['/', '/app.js', '/multiAsset.js', '/graphics.js', '/styles.css']) {
    const res = await fetch(`${BASE}${p}`);
    assert.equal(res.status, 200, `Failed to load ${p}`);
  }

  console.log('ALL MULTI-ASSET ESP & SRP PHYSICS, MAKE-MODEL, AND PROTOCOL CHECKS PASSED');
} finally {
  proc.kill();
}
