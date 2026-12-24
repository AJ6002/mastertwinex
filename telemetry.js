import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import { PjmCalibratedTwin } from './pjmTwin.js';
import { TwinRegisterDb } from './registerDb.js';
import { physicsTwins } from './physicsTwins.js';
import { metroTwin } from './metroTwin.js';
import { espTwin } from './espTwin.js';
import { srpTwin } from './srpTwin.js';

const ids = ['pjm', 'solar', 'metro', 'srp', 'esp'];
const output = new Map();
const tcpClients = new Set();
const wsClients = new Map(ids.map(id => [id, new Set()]));
const base = { pjm: 31000, solar: 650, metro: 8, srp: 150, esp: 500 };
const amplitude = { pjm: 7000, solar: 420, metro: 1.4, srp: 45, esp: 120 };
const units = { pjm: 'MW', solar: 'kW', metro: 'bar', srp: 'lbf', esp: 'BPD' };
const factors = [1, 1.17, 0.82, 1.32];

export const registerDb = new TwinRegisterDb();
export const pjmTwin = new PjmCalibratedTwin(null, {
  onRow: (entry, meta) => registerDb.logGeneratedRow(entry, meta),
});
export { metroTwin, espTwin, srpTwin };
for(const twin of Object.values(physicsTwins))twin.step();
setInterval(()=>{for(const twin of Object.values(physicsTwins))twin.step();espTwin.stepAll(1.0);},1000);
setInterval(()=>{srpTwin.tick(0.2);},200);
export function getPhysicsState(id){return physicsTwins[id]?.latest||null}
export function setPhysicsScenario(id,scenario,plant){const twin=physicsTwins[id];if(!twin)throw Error('No physics twin for this instrument');if(id==='solar'&&plant!=null)twin.setPlant(plant);if(scenario)twin.setScenario(scenario);return twin.step()}

// Lane A bounded ring buffer for paired Prediction-vs-Actual logging (never stores tokens!)
const MAX_INGEST_LOG = 10000;
const ingestLog = [];
const ingestCounters = {
  accepted: 0,
  rejected_422: 0,
  auth_errors: 0,
  other_errors: 0,
  total_latency_ms: 0,
  latency_samples: 0,
  last_success_at: null,
  last_error: null,
  last_auth_fail: false,
  last_pred_next_1h: null,
  err_sum_mw: 0,
  err_count: 0,
};

function extractPrediction(reply) {
  if (!reply || typeof reply !== 'object') return null;
  const candidates = [
    reply.prediction,
    reply.predicted_value,
    reply.predicted_load_mw_next_1h,
    reply.value,
    Array.isArray(reply.outputs) ? reply.outputs[0] : undefined,
    reply.score && typeof reply.score === 'object' ? reply.score.predicted_load_mw_next_1h : undefined,
    reply.score && typeof reply.score === 'object' ? reply.score.value : undefined,
    reply.result && typeof reply.result === 'object' ? reply.result.predicted_load_mw_next_1h : undefined,
  ];
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c)) return Number(c.toFixed(2));
  }
  return null;
}

export function recordIngestResult({ entry, httpStatus, reply, latencyMs, error }) {
  const pred = extractPrediction(reply);
  let prevPredErr = null;
  if (typeof ingestCounters.last_pred_next_1h === 'number' && typeof entry?.load_mw === 'number') {
    prevPredErr = Number(Math.abs(entry.load_mw - ingestCounters.last_pred_next_1h).toFixed(2));
    ingestCounters.err_sum_mw += prevPredErr;
    ingestCounters.err_count += 1;
  }
  if (typeof pred === 'number') {
    ingestCounters.last_pred_next_1h = pred;
  }

  if (httpStatus >= 200 && httpStatus < 300) {
    ingestCounters.accepted += 1;
    ingestCounters.last_success_at = new Date().toISOString();
    ingestCounters.last_auth_fail = false;
    ingestCounters.last_error = null;
  } else if (httpStatus === 401 || httpStatus === 403) {
    ingestCounters.auth_errors += 1;
    ingestCounters.last_auth_fail = true;
    ingestCounters.last_error = error || `HTTP ${httpStatus} Unauthorized`;
  } else if (httpStatus === 422) {
    ingestCounters.rejected_422 += 1;
    const detail = Array.isArray(reply?.errors)
      ? reply.errors.map(e => `${e.field || e.name || 'field'}: ${e.reason || e.message || 'rejected'}`).join('; ')
      : reply?.message || reply?.detail || error || 'HTTP 422 rejected';
    ingestCounters.last_error = detail;
  } else {
    ingestCounters.other_errors += 1;
    ingestCounters.last_error = error || `HTTP ${httpStatus}`;
  }

  if (typeof latencyMs === 'number' && Number.isFinite(latencyMs)) {
    ingestCounters.total_latency_ms += latencyMs;
    ingestCounters.latency_samples += 1;
  }

  ingestLog.push({
    timestamp_utc: entry?.timestamp_utc || new Date().toISOString(),
    scenario: entry?.scenario || 'normal',
    temp_c: entry?.weather?.temp_c ?? null,
    cdd: entry?.weather?.cdd ?? null,
    hdd: entry?.weather?.hdd ?? null,
    actual_load_mw: entry?.load_mw ?? null,
    wp500_pred_next_1h: pred,
    prev_pred_err_mw: prevPredErr,
    http_status: httpStatus,
    latency_ms: typeof latencyMs === 'number' ? Math.round(latencyMs) : null,
    error: httpStatus >= 400 || httpStatus === 0 ? String((httpStatus === 422 ? ingestCounters.last_error : error) || ingestCounters.last_error || '').slice(0, 200) : '',
  });
  if (ingestLog.length > MAX_INGEST_LOG) ingestLog.shift();
}

export function getIngestStats(limit = 200) {
  const n = Math.min(1000, Math.max(1, Number(limit) || 200));
  const lastOkAgeSec = ingestCounters.last_success_at
    ? Math.round((Date.now() - Date.parse(ingestCounters.last_success_at)) / 1000)
    : null;
  const active = output.get('pjm')?.protocol === 'WP500 Ingest';
  const health = ingestCounters.last_auth_fail
    ? 'INGEST_AUTH_FAIL'
    : active && lastOkAgeSec !== null && lastOkAgeSec > 10
    ? 'INGEST_STALE'
    : ingestCounters.rejected_422 > 0 && ingestCounters.last_error
    ? 'INGEST_REJECTED_422'
    : active
    ? 'OK'
    : 'IDLE';
  return {
    count: ingestLog.length,
    accepted: ingestCounters.accepted,
    rejected_422: ingestCounters.rejected_422,
    auth_errors: ingestCounters.auth_errors,
    other_errors: ingestCounters.other_errors,
    avg_latency_ms: ingestCounters.latency_samples
      ? Math.round(ingestCounters.total_latency_ms / ingestCounters.latency_samples)
      : null,
    rolling_mae_mw: ingestCounters.err_count
      ? Number((ingestCounters.err_sum_mw / ingestCounters.err_count).toFixed(1))
      : null,
    last_pred_next_1h: ingestCounters.last_pred_next_1h,
    last_success_at: ingestCounters.last_success_at,
    last_error: ingestCounters.last_error,
    health,
    rows: ingestLog.slice(-n),
  };
}

export function getIngestCsv() {
  const cols = [
    'timestamp_utc',
    'scenario',
    'temp_c',
    'cdd',
    'hdd',
    'actual_load_mw',
    'wp500_pred_next_1h',
    'prev_pred_err_mw',
    'http_status',
    'latency_ms',
    'error',
  ];
  const cell = v => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.join(',')];
  for (const r of ingestLog) lines.push(cols.map(c => cell(r[c])).join(','));
  return lines.join('\n') + '\n';
}

export function clearIngestLog() {
  ingestLog.length = 0;
  Object.assign(ingestCounters, {
    accepted: 0,
    rejected_422: 0,
    auth_errors: 0,
    other_errors: 0,
    total_latency_ms: 0,
    latency_samples: 0,
    last_success_at: null,
    last_error: null,
    last_auth_fail: false,
    last_pred_next_1h: null,
    err_sum_mw: 0,
    err_count: 0,
  });
  return { cleared: true };
}

// Isolated MetroPT-3 (APU-01) anomaly ingest ring buffer & counters
const METRO_ALERT_THRESHOLD = 0.9984;
const metroIngestLog = [];
const metroIngestCounters = {
  accepted: 0,
  rejected_422: 0,
  auth_errors: 0,
  other_errors: 0,
  total_latency_ms: 0,
  latency_samples: 0,
  last_success_at: null,
  last_error: null,
  last_auth_fail: false,
  last_anomaly_score: null,
  last_is_anomaly: null,
  last_zscore_score: null,
  consecutive_anomalies: 0,
  leak_01_open: false,
};

function extractMetroScores(reply) {
  if (!reply || typeof reply !== 'object') {
    return { anomaly_score: null, is_anomaly: null, zscore_score: null };
  }
  const src =
    reply.scores && typeof reply.scores === 'object'
      ? reply.scores
      : reply.score && typeof reply.score === 'object'
      ? reply.score
      : reply.result && typeof reply.result === 'object'
      ? reply.result
      : reply;
  const numOrNull = v => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(6)) : null);
  const anomaly_score = numOrNull(src.anomaly_score ?? reply.anomaly_score ?? (typeof reply.score === 'number' ? reply.score : undefined));
  const zscore_score = numOrNull(src.zscore_score ?? reply.zscore_score);
  const rawAnom = src.is_anomaly ?? reply.is_anomaly ?? reply.alert;
  const is_anomaly =
    typeof rawAnom === 'boolean'
      ? rawAnom
      : anomaly_score !== null
      ? anomaly_score >= METRO_ALERT_THRESHOLD
      : null;
  return { anomaly_score, is_anomaly, zscore_score };
}

export function recordMetroIngestResult({ entry, httpStatus, reply, latencyMs, error }) {
  const { anomaly_score, is_anomaly, zscore_score } = extractMetroScores(reply);

  if (httpStatus >= 200 && httpStatus < 300) {
    metroIngestCounters.accepted += 1;
    metroIngestCounters.last_success_at = new Date().toISOString();
    metroIngestCounters.last_auth_fail = false;
    metroIngestCounters.last_error = null;
    if (anomaly_score !== null) metroIngestCounters.last_anomaly_score = anomaly_score;
    if (zscore_score !== null) metroIngestCounters.last_zscore_score = zscore_score;
    if (is_anomaly !== null) {
      metroIngestCounters.last_is_anomaly = is_anomaly;
      if (is_anomaly) {
        metroIngestCounters.consecutive_anomalies += 1;
        if (metroIngestCounters.consecutive_anomalies >= 3) metroIngestCounters.leak_01_open = true;
      } else {
        metroIngestCounters.consecutive_anomalies = 0;
        metroIngestCounters.leak_01_open = false;
      }
    }
  } else if (httpStatus === 401 || httpStatus === 403) {
    metroIngestCounters.auth_errors += 1;
    metroIngestCounters.last_auth_fail = true;
    metroIngestCounters.last_error = error || `HTTP ${httpStatus} Unauthorized`;
  } else if (httpStatus === 422) {
    metroIngestCounters.rejected_422 += 1;
    const detail = Array.isArray(reply?.errors)
      ? reply.errors.map(e => `${e.field || e.name || 'field'}: ${e.reason || e.message || 'rejected'}`).join('; ')
      : reply?.message || reply?.detail || error || 'HTTP 422 rejected';
    metroIngestCounters.last_error = detail;
  } else {
    metroIngestCounters.other_errors += 1;
    metroIngestCounters.last_error = error || `HTTP ${httpStatus}`;
  }

  if (typeof latencyMs === 'number' && Number.isFinite(latencyMs)) {
    metroIngestCounters.total_latency_ms += latencyMs;
    metroIngestCounters.latency_samples += 1;
  }

  metroIngestLog.push({
    timestamp_utc: entry?.timestamp_utc || new Date().toISOString(),
    scenario: entry?.scenario || 'normal',
    leak_flow_m3_min: entry?.leak_flow_m3_min ?? null,
    Reservoirs: entry?.Reservoirs ?? null,
    TP2: entry?.TP2 ?? null,
    H1: entry?.H1 ?? null,
    DV_pressure: entry?.DV_pressure ?? null,
    Oil_temperature: entry?.Oil_temperature ?? null,
    Motor_current: entry?.Motor_current ?? null,
    COMP: entry?.COMP ?? null,
    DV_eletric: entry?.DV_eletric ?? null,
    anomaly_score,
    is_anomaly,
    zscore_score,
    http_status: httpStatus,
    latency_ms: typeof latencyMs === 'number' ? Math.round(latencyMs) : null,
    error:
      httpStatus >= 400 || httpStatus === 0
        ? String((httpStatus === 422 ? metroIngestCounters.last_error : error) || metroIngestCounters.last_error || '').slice(0, 200)
        : '',
  });
  if (metroIngestLog.length > MAX_INGEST_LOG) metroIngestLog.shift();
}

export function getMetroIngestStats(limit = 200) {
  const n = Math.min(1000, Math.max(1, Number(limit) || 200));
  const lastOkAgeSec = metroIngestCounters.last_success_at
    ? Math.round((Date.now() - Date.parse(metroIngestCounters.last_success_at)) / 1000)
    : null;
  const active = output.get('metro')?.protocol === 'WP500 Ingest';
  const health = metroIngestCounters.last_auth_fail
    ? 'INGEST_AUTH_FAIL'
    : active && lastOkAgeSec !== null && lastOkAgeSec > 10
    ? 'INGEST_STALE'
    : metroIngestCounters.rejected_422 > 0 && metroIngestCounters.last_error
    ? 'INGEST_REJECTED_422'
    : active
    ? 'OK'
    : 'IDLE';
  return {
    count: metroIngestLog.length,
    accepted: metroIngestCounters.accepted,
    rejected_422: metroIngestCounters.rejected_422,
    auth_errors: metroIngestCounters.auth_errors,
    other_errors: metroIngestCounters.other_errors,
    avg_latency_ms: metroIngestCounters.latency_samples
      ? Math.round(metroIngestCounters.total_latency_ms / metroIngestCounters.latency_samples)
      : null,
    last_anomaly_score: metroIngestCounters.last_anomaly_score,
    last_is_anomaly: metroIngestCounters.last_is_anomaly,
    last_zscore_score: metroIngestCounters.last_zscore_score,
    alert_threshold: METRO_ALERT_THRESHOLD,
    consecutive_anomalies: metroIngestCounters.consecutive_anomalies,
    leak_01_open: metroIngestCounters.leak_01_open,
    last_success_at: metroIngestCounters.last_success_at,
    last_error: metroIngestCounters.last_error,
    health,
    rows: metroIngestLog.slice(-n),
  };
}

export function getMetroIngestCsv() {
  const cols = [
    'timestamp_utc',
    'scenario',
    'leak_flow_m3_min',
    'Reservoirs',
    'TP2',
    'H1',
    'DV_pressure',
    'Oil_temperature',
    'Motor_current',
    'COMP',
    'DV_eletric',
    'anomaly_score',
    'is_anomaly',
    'zscore_score',
    'http_status',
    'latency_ms',
    'error',
  ];
  const cell = v => {
    const s = String(v ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.join(',')];
  for (const r of metroIngestLog) lines.push(cols.map(c => cell(r[c])).join(','));
  return lines.join('\n') + '\n';
}

export function clearMetroIngestLog() {
  metroIngestLog.length = 0;
  Object.assign(metroIngestCounters, {
    accepted: 0,
    rejected_422: 0,
    auth_errors: 0,
    other_errors: 0,
    total_latency_ms: 0,
    latency_samples: 0,
    last_success_at: null,
    last_error: null,
    last_auth_fail: false,
    last_anomaly_score: null,
    last_is_anomaly: null,
    last_zscore_score: null,
    consecutive_anomalies: 0,
    leak_01_open: false,
  });
  return { cleared: true };
}

let mqttSocket = null;
let mqttReady = false;
let mqttConnecting = false;
const utf = s => {
  const b = Buffer.from(s);
  const n = Buffer.alloc(2);
  n.writeUInt16BE(b.length);
  return Buffer.concat([n, b]);
};
function remaining(n) {
  const b = [];
  do {
    let digit = n % 128;
    n = Math.floor(n / 128);
    if (n) digit |= 128;
    b.push(digit);
  } while (n);
  return Buffer.from(b);
}
function packet(type, body) {
  return Buffer.concat([Buffer.from([type]), remaining(body.length), body]);
}
function connectMqtt() {
  if (mqttSocket || mqttConnecting) return;
  mqttConnecting = true;
  const socket = net.connect(Number(process.env.MQTT_PORT || 1883), process.env.MQTT_HOST || '127.0.0.1');
  mqttSocket = socket;
  socket.on('connect', () => {
    const body = Buffer.concat([utf('MQTT'), Buffer.from([4, 2, 0, 30]), utf('mastertwinex-' + process.pid)]);
    socket.write(packet(0x10, body));
  });
  socket.on('data', buf => {
    if (buf[0] === 0x20 && buf[3] === 0) {
      mqttReady = true;
      mqttConnecting = false;
    } else if (buf[0] === 0x20) {
      socket.destroy();
    }
  });
  socket.on('error', () => {});
  socket.on('close', () => {
    mqttSocket = null;
    mqttReady = false;
    mqttConnecting = false;
  });
}
function publish(topic, value) {
  if (!mqttReady) {
    connectMqtt();
    return;
  }
  const body = Buffer.concat([utf(topic), Buffer.from(JSON.stringify(value))]);
  mqttSocket.write(packet(0x30, body));
}

export async function postWp500Ingest({ deviceUrl, slotId, token, samples, insecure = true }) {
  const resolvedToken = String(token || process.env.AIC_INGEST_TOKEN || '').trim();
  if (!resolvedToken) {
    throw Error('Ingest token missing. Provide it in the UI (kept in memory only) or set AIC_INGEST_TOKEN.');
  }
  if (!deviceUrl || !slotId) {
    throw Error('Device URL and slot_id are required.');
  }
  const target = new URL(deviceUrl.replace(/\/+$/, '') + '/api/aiconnex/v1/telemetry/ingest');
  const payload = JSON.stringify({ slot_id: slotId, samples });
  const mod = target.protocol === 'https:' ? https : http;
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const req = mod.request(
      target,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          Authorization: `Bearer ${resolvedToken}`,
        },
        timeout: 12000,
        rejectUnauthorized: target.protocol === 'https:' ? !insecure : undefined,
      },
      res => {
        let data = '';
        res.on('data', chunk => {
          data += chunk;
          if (data.length > 65536) data = data.slice(0, 65536);
        });
        res.on('end', () => {
          const latencyMs = Math.round(performance.now() - t0);
          const retryAfter = Number(res.headers['retry-after']);
          let parsed = {};
          try {
            parsed = JSON.parse(data || '{}');
          } catch {
            parsed = { raw: data.slice(0, 300) };
          }
          resolve({
            status: res.statusCode,
            body: parsed,
            latencyMs,
            retryAfterSec: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('WP500 ingest request timed out'));
    });
    req.on('error', err => reject(err));
    req.write(payload);
    req.end();
  });
}

function sample(id, config) {
  if (id === 'pjm' && config.useCalibratedTwin) {
    const pt = pjmTwin.step('stream');
    const event = {
      instrument: 'pjm',
      parameter: 'load_mw',
      value: pt.load_mw,
      load_mw: pt.load_mw,
      baseline_mw: pt.baseline_mw,
      weather_load_mw: pt.weather_load_mw,
      scenario_delta_mw: pt.scenario_delta_mw,
      unit: 'MW',
      asset_id: pt.asset_id,
      timestamp: pt.timestamp_utc,
      timestamp_utc: pt.timestamp_utc,
      local_hour_et: pt.local_hour_et,
      is_weekend: pt.is_weekend,
      weather: pt.weather,
      zones: pt.zones,
      fuel_mix: pt.fuel_mix,
      reserve_margin_mw: pt.reserve_margin_mw,
      grid_frequency_hz: pt.grid_frequency_hz,
      generation_mw: pt.generation_mw,
      power_imbalance_mw: pt.power_imbalance_mw,
      max_frequency_deviation_hz: pt.max_frequency_deviation_hz,
      alarms: pt.alarms,
      sequence: pt.sequence,
      source: pjmTwin.isV2 ? 'calibrated twin v2 (weather)' : 'calibrated twin v1',
      scenario: pt.scenario,
      scenario_name: pt.scenario_name,
    };
    config.latest = event;
    return event;
  }

  if (id === 'metro' && !config.values?.length) {
    const mt = metroTwin.step();
    const param = config.parameter && mt[config.parameter] != null ? config.parameter : 'Reservoirs';
    const event = {
      instrument: 'metro',
      asset_id: mt.asset_id,
      parameter: param,
      value: mt[param],
      unit: config.unit || 'bar',
      timestamp: mt.timestamp_utc,
      timestamp_utc: mt.timestamp_utc,
      sequence: mt.sequence,
      scenario: mt.scenario,
      scenario_name: mt.scenario_name,
      operating_state: mt.operating_state,
      leak_flow_m3_min: mt.leak_flow_m3_min,
      duty_cycle: mt.duty_cycle,
      ...metroTwin.toIngestSample(mt, false),
      source: 'MetroPT-3 physics twin (1s/60s avg)',
    };
    config.latest = event;
    return event;
  }

  if (id === 'solar' && !config.values?.length) {
    const state=physicsTwins[id].latest;
    const parameter=state.channels[config.parameter]!=null?config.parameter:'AC power';
    const event={instrument:id,parameter,value:state.channels[parameter],unit:state.units[parameter],timestamp:state.timestamp,sequence:config.index++,source:'dataset-fitted engineering simulation',scenario:state.scenario,operating_state:state.operating_state,channels:state.channels,units:state.units,simulated_time:state.simulated_hour};
    config.latest=event;return event;
  }

  if (id === 'esp' && !config.values?.length) {
    const t = espTwin.getTelemetrySample(config.wellId || null);
    const param = config.parameter && t?.measurements?.[config.parameter] != null ? config.parameter : 'flow_bpd';
    const event = {
      instrument: 'esp',
      well_id: t.well_id,
      pump_model: t.pump_model,
      manufacturer: t.manufacturer,
      vsd_model: t.vsd_model,
      parameter: param,
      value: t.measurements?.[param] ?? 0,
      unit: config.unit || 'BPD',
      timestamp: t.timestamp,
      sequence: config.index++,
      operating_state: t.operating_state,
      scenario: t.scenario,
      alarms: t.alarms,
      measurements: t.measurements,
      vfm: t.vfm,
      source: 'CCED calibrated multi-well ESP simulator',
    };
    config.latest = event;
    return event;
  }

  if (id === 'srp' && !config.values?.length) {
    const t = srpTwin.getTelemetrySample(config.wellId || null);
    const param = config.parameter && t?.[config.parameter] != null ? config.parameter : 'polished_rod_load_lbf';
    const event = {
      instrument: 'srp',
      asset_id: t.asset_id,
      site_id: t.site_id,
      pump_unit_model: t.pump_unit_model,
      architecture: t.architecture,
      parameter: param,
      value: t?.[param] ?? 0,
      unit: config.unit || 'lbf',
      timestamp: t.timestamp,
      sequence: config.index++,
      drive_state: t.drive_state,
      active_fault: t.active_fault,
      ...t,
      source: 'SRP 120-well forward rod-wave simulator',
    };
    config.latest = event;
    return event;
  }

  const i = config.index++;
  let value;
  if (config.values?.length) {
    value = Number(config.values[i % config.values.length]);
  } else {
    value = base[id] + amplitude[id] * (0.45 * Math.sin(i * 0.12) + 0.23 * Math.sin(i * 0.035) + 0.1 * Math.sin(i * 0.9));
    if (id === 'solar') value = Math.max(0, value * Math.max(0, Math.sin(((i % 24) / 24) * Math.PI)));
  }
  const event = {
    instrument: id,
    parameter: config.parameter || 'value',
    value: Number((value * (factors[config.scenarioIndex] || 1)).toFixed(4)),
    unit: config.unit || units[id],
    timestamp: new Date().toISOString(),
    sequence: i,
    source: config.values?.length ? 'measured replay' : 'illustrative demo',
    scenario: config.scenario || null,
  };
  config.latest = event;
  return event;
}

function wsFrame(data) {
  const body = Buffer.from(JSON.stringify(data));
  if (body.length < 126) return Buffer.concat([Buffer.from([0x81, body.length]), body]);
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(body.length, 2);
  return Buffer.concat([header, body]);
}

async function tick() {
  const nowMs = Date.now();
  for (const id of ids) {
    const config = output.get(id);
    if (!config) continue;
    if (config.nextRetryAt && nowMs < config.nextRetryAt) continue;

    const event = sample(id, config);
    if (config.protocol === 'TCP/IP') {
      for (const client of tcpClients) if (client.writable) client.write(JSON.stringify(event) + '\n');
    }
    if (config.protocol === 'WebSocket') {
      for (const client of wsClients.get(id)) if (client.writable) client.write(wsFrame(event));
    }
    if (config.protocol === 'MQTT') {
      if (id === 'esp') {
        const espBase = String(process.env.ESP_MQTT_BASE_TOPIC || 'mastertwinex/esp').replace(/\/+$/, '');
        const strictV3 = /^(true|1|yes)$/i.test(String(process.env.ESP_MQTT_STRICT_V3 || ''));
        const allWells = /^(true|1|yes)$/i.test(String(process.env.ESP_MQTT_ALL_WELLS || ''));
        if (allWells) {
          for (const sampleV3 of espTwin.getAllV3TelemetrySamples()) {
            publish(`${espBase}/${sampleV3.well_id}/telemetry`, sampleV3);
          }
        } else {
          const payload = strictV3 ? (espTwin.getV3TelemetrySample(event.well_id) || event) : event;
          publish(`mastertwinex/${id}/telemetry`, event);
          if (payload.well_id) publish(`${espBase}/${payload.well_id}/telemetry`, payload);
        }
      } else {
        publish(`mastertwinex/${id}/telemetry`, event);
        if (id === 'srp' && event.asset_id) publish(`mastertwinex/srp/${event.asset_id}/telemetry`, event);
      }
    }
    if (config.protocol === 'WP500 Ingest' && id === 'metro') {
      try {
        const batchCount = Math.min(20, Math.max(1, Number(config.batchSize) || 10));
        const generated = batchCount > 1 ? [event, ...metroTwin.generateBurst(batchCount - 1)] : [event];
        const lastEntry = generated.at(-1);
        const samples = generated.map(r => metroTwin.toIngestSample(r, config.includeAssetId));
        const res = await postWp500Ingest({
          deviceUrl: config.deviceUrl,
          slotId: config.slotId,
          token: config.token,
          samples,
          insecure: config.insecure,
        });
        const errText = res.status >= 400 ? res.body?.message || res.body?.detail || `HTTP ${res.status}` : null;
        recordMetroIngestResult({
          entry: lastEntry,
          httpStatus: res.status,
          reply: res.body,
          latencyMs: res.latencyMs,
          error: errText,
        });
        config.lastIngest = {
          at: new Date().toISOString(),
          status: res.status,
          latencyMs: res.latencyMs,
          reply: res.body,
          error: errText,
          batch: samples.length,
        };
        if (res.status === 401 || res.status === 403) {
          registerDb.logActivity('AUTH_FAILED', `WP500 rejected bearer token for Metro (HTTP ${res.status}); stream stopped`, { status: res.status, deviceUrl: config.deviceUrl, slotId: config.slotId });
          output.delete(id);
        } else if (res.status === 429 || res.status >= 500) {
          config.backoffSec = Math.min(15, (config.backoffSec || 0.5) * 2);
          const waitSec = res.retryAfterSec ? Math.min(15, res.retryAfterSec) : config.backoffSec;
          config.nextRetryAt = Date.now() + waitSec * 1000;
        } else {
          config.backoffSec = 0;
          config.nextRetryAt = 0;
        }
      } catch (err) {
        recordMetroIngestResult({ entry: event, httpStatus: 0, reply: null, latencyMs: null, error: err.message });
        config.backoffSec = Math.min(15, (config.backoffSec || 0.5) * 2);
        config.nextRetryAt = Date.now() + config.backoffSec * 1000;
        config.lastIngest = { at: new Date().toISOString(), status: 0, latencyMs: null, reply: null, error: err.message };
      }
    } else if (config.protocol === 'WP500 Ingest' && (id === 'pjm' || id === 'esp' || id === 'srp')) {
      try {
        // Lane A strict minimal contract: {timestamp_utc, load_mw} for PJM, or {timestamp_utc, value} for multi-asset
        const ingestSample = id === 'pjm'
          ? (config.useCalibratedTwin
              ? pjmTwin.toIngestSample(event, config.includeAssetId)
              : { timestamp_utc: event.timestamp, load_mw: event.value })
          : { timestamp_utc: event.timestamp, asset_id: event.well_id || event.asset_id, parameter: event.parameter, value: event.value };
        const res = await postWp500Ingest({
          deviceUrl: config.deviceUrl,
          slotId: config.slotId,
          token: config.token,
          samples: [ingestSample],
          insecure: config.insecure,
        });
        const errText = res.status >= 400 ? res.body?.message || res.body?.detail || `HTTP ${res.status}` : null;
        recordIngestResult({
          entry: event,
          httpStatus: res.status,
          reply: res.body,
          latencyMs: res.latencyMs,
          error: errText,
        });
        config.lastIngest = {
          at: new Date().toISOString(),
          status: res.status,
          latencyMs: res.latencyMs,
          reply: res.body,
          error: errText,
        };
        if (res.status === 401 || res.status === 403) {
          // Hard-stop: never spam a rotated/rejected token
          registerDb.logActivity('AUTH_FAILED', `WP500 rejected bearer token (HTTP ${res.status}); stream stopped`, { status: res.status, deviceUrl: config.deviceUrl, slotId: config.slotId });
          output.delete(id);
        } else if (res.status === 429 || res.status >= 500) {
          config.backoffSec = Math.min(15, (config.backoffSec || 0.5) * 2);
          const waitSec = res.retryAfterSec ? Math.min(15, res.retryAfterSec) : config.backoffSec;
          config.nextRetryAt = Date.now() + waitSec * 1000;
        } else {
          config.backoffSec = 0;
          config.nextRetryAt = 0;
        }
      } catch (err) {
        recordIngestResult({ entry: event, httpStatus: 0, reply: null, latencyMs: null, error: err.message });
        config.backoffSec = Math.min(15, (config.backoffSec || 0.5) * 2);
        config.nextRetryAt = Date.now() + config.backoffSec * 1000;
        config.lastIngest = { at: new Date().toISOString(), status: 0, latencyMs: null, reply: null, error: err.message };
      }
    }
  }
}

setInterval(tick, 1000);

export function configureOutput(id, body) {
  if (!ids.includes(id)) throw Error('Unknown instrument');
  if (!body.active) {
    output.delete(id);
    if (id === 'pjm') registerDb.logActivity('OUTPUT_STOPPED', 'Stopped live telemetry output for PJM');
    return { active: false, envTokenSet: Boolean(process.env.AIC_INGEST_TOKEN) };
  }
  const allowed = ['REST API', 'TCP/IP', 'MQTT', 'WebSocket', 'WP500 Ingest'];
  if (!allowed.includes(body.protocol)) throw Error('Unknown protocol');
  const values = Array.isArray(body.values) ? body.values.map(Number).filter(Number.isFinite).slice(-3000) : [];
  const useCalibratedTwin = id === 'pjm' && body.mode !== 'upload' && body.mode !== 's3' && !values.length;
  if (useCalibratedTwin && body.scenario) {
    pjmTwin.setScenario(body.scenario);
  }
  if (id === 'metro' && body.scenario && !values.length) {
    metroTwin.setScenario(body.scenario);
  }
  if (id === 'solar' && body.scenario) setPhysicsScenario(id, body.scenario);
  const config = {
    protocol: body.protocol,
    values,
    useCalibratedTwin,
    wellId: body.wellId ? String(body.wellId).trim() : null,
    parameter: String(body.parameter || (id === 'pjm' ? 'load_mw' : id === 'metro' ? 'Reservoirs' : id === 'esp' ? 'flow_bpd' : id === 'srp' ? 'polished_rod_load_lbf' : 'value')).slice(0, 100),
    unit: String(body.unit || units[id]).slice(0, 30),
    scenario: String(body.scenario || '').slice(0, 100),
    scenarioIndex: Number(body.scenarioIndex) || 0,
    index: 0,
    latest: null,
    // WP500 Ingest settings (token held in memory only; never returned by API)
    deviceUrl: String(body.deviceUrl || '').trim(),
    slotId: String(body.slotId || (id === 'metro' ? 'slot_apu_01_air_leak_detector' : 'slot_pjm_aicx_wpio_test01_wor')).trim(),
    token: String(body.token || '').trim(),
    insecure: body.insecure !== false,
    includeAssetId: Boolean(body.includeAssetId),
    batchSize: id === 'metro' ? Math.min(20, Math.max(1, Number(body.batchSize) || 10)) : 1,
    backoffSec: 0,
    nextRetryAt: 0,
    lastIngest: null,
  };
  if (config.protocol === 'WP500 Ingest') {
    if (!config.deviceUrl) throw Error('Device URL is required for WP500 Ingest.');
    if (!config.token && !process.env.AIC_INGEST_TOKEN) {
      throw Error('Ingest token is required (in memory or via AIC_INGEST_TOKEN env var).');
    }
    if (id === 'metro') metroIngestCounters.last_auth_fail = false;
    else ingestCounters.last_auth_fail = false;
  }
  output.set(id, config);
  sample(id, config);
  if (id === 'pjm') {
    registerDb.logActivity('OUTPUT_STARTED', `Started ${config.protocol} output for PJM`, {
      protocol: config.protocol,
      deviceUrl: config.protocol === 'WP500 Ingest' ? config.deviceUrl : null,
      slotId: config.protocol === 'WP500 Ingest' ? config.slotId : null,
      source: config.useCalibratedTwin ? 'calibrated_v2' : 'replay_or_demo',
    });
  }
  if (body.protocol === 'MQTT') connectMqtt();
  return getOutputStatus(id);
}

export function getTelemetry(id) {
  return output.get(id)?.latest || null;
}

export function getOutputStatus(id) {
  const c = output.get(id);
  if (!c) return { active: false, envTokenSet: Boolean(process.env.AIC_INGEST_TOKEN) };
  return {
    active: true,
    protocol: c.protocol,
    source: c.useCalibratedTwin
      ? pjmTwin.isV2
        ? 'calibrated twin v2 (weather)'
        : 'calibrated twin v1'
      : c.values.length
      ? 'measured replay'
      : 'illustrative demo',
    mqttConnected: mqttReady,
    envTokenSet: Boolean(process.env.AIC_INGEST_TOKEN),
    deviceUrl: c.protocol === 'WP500 Ingest' ? c.deviceUrl : undefined,
    slotId: c.protocol === 'WP500 Ingest' ? c.slotId : undefined,
    batchSize: c.protocol === 'WP500 Ingest' ? c.batchSize : undefined,
    lastIngest: c.lastIngest || undefined,
  };
}

export function startTcp(port, host) {
  const server = net.createServer(socket => {
    tcpClients.add(socket);
    socket.write(JSON.stringify({ type: 'hello', message: 'Master Twinex newline-delimited JSON telemetry' }) + '\n');
    socket.on('close', () => tcpClients.delete(socket));
    socket.on('error', () => tcpClients.delete(socket));
  });
  server.listen(port, host);
  return server;
}

export function upgradeWebSocket(req, socket) {
  const match = /^\/ws\/(pjm|solar|metro|srp|esp)$/.exec(new URL(req.url, 'http://localhost').pathname);
  const key = req.headers['sec-websocket-key'];
  if (!match || !key) {
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
      accept +
      '\r\n\r\n'
  );
  const clients = wsClients.get(match[1]);
  clients.add(socket);
  const latest = getTelemetry(match[1]);
  if (latest) socket.write(wsFrame(latest));
  socket.on('close', () => clients.delete(socket));
  socket.on('error', () => clients.delete(socket));
  socket.on('data', buf => {
    if ((buf[0] & 15) === 8) socket.end();
  });
}
