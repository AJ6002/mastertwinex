import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  clearIngestLog,
  clearMetroIngestLog,
  configureOutput,
  getIngestCsv,
  getIngestStats,
  getMetroIngestCsv,
  getMetroIngestStats,
  getOutputStatus,
  getTelemetry,
  getPhysicsState,
  setPhysicsScenario,
  pjmTwin,
  metroTwin,
  espTwin,
  srpTwin,
  postWp500Ingest,
  recordIngestResult,
  recordMetroIngestResult,
  registerDb,
  startTcp,
  upgradeWebSocket,
} from './telemetry.js';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const port = Number(process.env.PORT || 4173);
const bucket = 'ai-cx-data-833423911271';
const region = 'ap-southeast-2';
const sources = {
  pjm: 'pjm-interconnection/prepared/pjme/v1/pjme_hourly_prepared.csv',
  metro: 'metro-do-porto/prepared/metropt3/v1/metropt3_1min_prepared.csv',
  solar: 'solar-analytics/prepared/solar/v1/solar_generation_weather_prepared.parquet',
};
const cache = new Map();

function hmac(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}
function signedHeaders(key, secret, sessionToken, objectKey) {
  const now = new Date();
  const stamp = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = stamp.slice(0, 8);
  const host = `${bucket}.s3.${region}.amazonaws.com`;
  const uri = '/' + objectKey.split('/').map(encodeURIComponent).join('/');
  const headers = { host, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', 'x-amz-date': stamp };
  if (sessionToken) headers['x-amz-security-token'] = sessionToken;
  const names = Object.keys(headers).sort();
  const canonical = `GET\n${uri}\n\n${names.map(n => `${n}:${headers[n]}\n`).join('')}\n${names.join(';')}\nUNSIGNED-PAYLOAD`;
  const scope = `${date}/${region}/s3/aws4_request`;
  const hash = crypto.createHash('sha256').update(canonical).digest('hex');
  const stringToSign = `AWS4-HMAC-SHA256\n${stamp}\n${scope}\n${hash}`;
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), 's3'), 'aws4_request');
  const signature = hmac(signingKey, stringToSign).toString('hex');
  return {
    url: `https://${host}${uri}`,
    headers: {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${key}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
    },
  };
}

// Contiguous tail slice (fixes old step=48 bug)
function parseCsv(text, maxRows = 3000) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  const parse = line => {
    const out = [];
    let value = '';
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        if (quoted && line[i + 1] === '"') {
          value += '"';
          i++;
        } else quoted = !quoted;
      } else if (c === ',' && !quoted) {
        out.push(value);
        value = '';
      } else value += c;
    }
    out.push(value);
    return out;
  };
  const columns = parse(lines[0]);
  const dataLines = lines.slice(1);
  const start = Math.max(0, dataLines.length - maxRows);
  const rows = [];
  for (let i = start; i < dataLines.length; i++) {
    const values = parse(dataLines[i]);
    if (values.length === columns.length) rows.push(Object.fromEntries(columns.map((c, j) => [c, values[j]])));
  }
  return { columns, rows, totalRows: dataLines.length, contiguousSlice: true, startRow: start + 1 };
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
async function readJson(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 300000) throw Error('Request too large');
  }
  return JSON.parse(text || '{}');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // Silence browser favicon 404
  if (url.pathname === '/favicon.ico') {
    res.writeHead(204);
    return res.end();
  }

  if (url.pathname === '/api/status') {
    return json(res, 200, {
      configured: Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY),
      region,
      bucket,
      pjmTwinReady: true,
      pjmTwinVersion: pjmTwin.getModelVersion(),
      wp500EnvTokenSet: Boolean(process.env.AIC_INGEST_TOKEN),
    });
  }

  const physicsMatch=/^\/api\/physics\/(solar|metro)$/.exec(url.pathname);
  if(physicsMatch){try{if(req.method==='GET')return json(res,200,getPhysicsState(physicsMatch[1]));if(req.method==='POST'){const body=await readJson(req);return json(res,200,setPhysicsScenario(physicsMatch[1],String(body.scenario||''),body.plant))}}catch(e){return json(res,400,{error:e.message})}}

  // PJM Calibrated Twin endpoints (v1 + Tier 2 additive fields)
  if (url.pathname === '/api/pjm/twin' && req.method === 'GET') {
    return json(res, 200, pjmTwin.getSummary());
  }
  if (url.pathname === '/api/pjm/history' && req.method === 'GET') {
    const n = Number(url.searchParams.get('n') || 96);
    return json(res, 200, { rows: pjmTwin.getHistory(n), scenario: pjmTwin.getScenario() });
  }
  if (url.pathname === '/api/pjm/step' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const count = Math.min(200, Math.max(1, Number(body.count) || 1));
      const rows = pjmTwin.generateBurst(count, count > 1 ? 'burst' : 'step');
      registerDb.logActivity('STEP_GENERATED', `Generated +${count} simulated hour(s)`, { count, last_load_mw: rows.at(-1)?.load_mw });
      return json(res, 200, { rows, latest: rows.at(-1), scenario: pjmTwin.getScenario() });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  if (url.pathname === '/api/pjm/scenario' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const scenario = pjmTwin.setScenario(body.scenario);
      registerDb.logActivity('SCENARIO_CHANGED', `Scenario set to ${scenario.name} (${scenario.id})`, { scenario_id: scenario.id, scenario_name: scenario.name });
      return json(res, 200, { scenario });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  if (url.pathname === '/api/pjm/controls' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const result = pjmTwin.setControls(body);
      registerDb.logActivity('CONTROLS_UPDATED', `Updated weather/growth controls`, { controls: result.controls, load_mw: result.latest?.load_mw });
      return json(res, 200, result);
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  if (url.pathname === '/api/pjm/reset' && req.method === 'POST') {
    pjmTwin.reset();
    registerDb.logActivity('TWIN_RESET', 'Reset PJM twin to baseline 25-hour seed');
    return json(res, 200, pjmTwin.getSummary());
  }

  // Persistent local SQLite Generated-Data Register endpoints
  if (url.pathname === '/api/pjm/register' && req.method === 'GET') {
    const limit = Number(url.searchParams.get('limit') || 100);
    const offset = Number(url.searchParams.get('offset') || 0);
    const scenario = url.searchParams.get('scenario') || '';
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    return json(res, 200, registerDb.queryRows({ limit, offset, scenario, from, to }));
  }
  if (url.pathname === '/api/pjm/register/activity' && req.method === 'GET') {
    const limit = Number(url.searchParams.get('limit') || 100);
    return json(res, 200, { rows: registerDb.queryActivity({ limit }) });
  }
  if (url.pathname === '/api/pjm/register/export.csv' && req.method === 'GET') {
    const scenario = url.searchParams.get('scenario') || '';
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="pjm_generated_register.csv"',
      'cache-control': 'no-store',
    });
    return res.end(registerDb.exportCsv({ scenario, from, to }));
  }
  if (url.pathname === '/api/pjm/register/export.jsonl' && req.method === 'GET') {
    const scenario = url.searchParams.get('scenario') || '';
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'content-disposition': 'attachment; filename="pjm_generated_register.jsonl"',
      'cache-control': 'no-store',
    });
    return res.end(registerDb.exportJsonl({ scenario, from, to }));
  }
  if (url.pathname === '/api/pjm/register/clear' && req.method === 'POST') {
    return json(res, 200, registerDb.clearAll());
  }

  // Lane A ingest verification & paired Prediction-vs-Actual logging
  if (url.pathname === '/api/pjm/ingest-log' && req.method === 'GET') {
    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit === null ? 200 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      return json(res, 400, { error: 'limit must be an integer between 1 and 1000.' });
    }
    return json(res, 200, getIngestStats(limit));
  }
  if (url.pathname === '/api/pjm/ingest-log.csv' && req.method === 'GET') {
    res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="pjm_wp500_ingest_log.csv"',
      'cache-control': 'no-store',
    });
    return res.end(getIngestCsv());
  }
  if (url.pathname === '/api/pjm/ingest-log/clear' && req.method === 'POST') {
    return json(res, 200, clearIngestLog());
  }

  // MetroPT-3 (APU-01) Physics Twin endpoints
  if (url.pathname === '/api/metro/twin' && req.method === 'GET') {
    return json(res, 200, metroTwin.getSummary());
  }
  if (url.pathname === '/api/metro/history' && req.method === 'GET') {
    const n = Math.min(1440, Math.max(1, Number(url.searchParams.get('n') || 360)));
    return json(res, 200, { rows: metroTwin.getHistory(n), scenario: metroTwin.getScenario() });
  }
  if (url.pathname === '/api/metro/step' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const count = Math.min(1000, Math.max(1, Number(body.count) || 1));
      const rows = metroTwin.generateBurst(count);
      return json(res, 200, { rows, latest: rows.at(-1), scenario: metroTwin.getScenario() });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  if (url.pathname === '/api/metro/scenario' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const scenario = metroTwin.setScenario(body.scenario);
      return json(res, 200, { scenario });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  if (url.pathname === '/api/metro/reset' && req.method === 'POST') {
    metroTwin.reset();
    return json(res, 200, metroTwin.getSummary());
  }
  if (url.pathname === '/api/metro/export.jsonl' && req.method === 'GET') {
    const n = Math.min(1440, Math.max(1, Number(url.searchParams.get('n') || 1000)));
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'content-disposition': 'attachment; filename="metro_apu01_generated.jsonl"',
      'cache-control': 'no-store',
    });
    return res.end(metroTwin.toJsonl(n));
  }
  if (url.pathname === '/api/metro/ingest-log' && req.method === 'GET') {
    const rawLimit = url.searchParams.get('limit');
    const limit = rawLimit === null ? 200 : Number(rawLimit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      return json(res, 400, { error: 'limit must be an integer between 1 and 1000.' });
    }
    return json(res, 200, getMetroIngestStats(limit));
  }
  if (url.pathname === '/api/metro/ingest-log.csv' && req.method === 'GET') {
    res.writeHead(200, {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="metro_wp500_ingest_log.csv"',
      'cache-control': 'no-store',
    });
    return res.end(getMetroIngestCsv());
  }
  if (url.pathname === '/api/metro/ingest-log/clear' && req.method === 'POST') {
    return json(res, 200, clearMetroIngestLog());
  }

  // WP500 Ingest warm-up burst (PJM default 25 hrs; Metro default 360 min)
  if (url.pathname === '/api/wp500/send-warmup' && req.method === 'POST') {
    try {
      const body = await readJson(req);
      const instrument = String(body.instrument || 'pjm').trim().toLowerCase();
      if (instrument !== 'pjm' && instrument !== 'metro') {
        return json(res, 400, { error: `Unsupported instrument for warm-up: ${instrument}` });
      }
      if (instrument === 'metro') {
        const count = Math.min(1000, Math.max(1, Number(body.count) || 360));
        const slotId = String(body.slotId || 'slot_apu_01_air_leak_detector').trim();
        const generated = metroTwin.generateBurst(count);
        const samples = generated.map(r => metroTwin.toIngestSample(r, Boolean(body.includeAssetId)));
        const result = await postWp500Ingest({
          deviceUrl: String(body.deviceUrl || '').trim(),
          slotId,
          token: body.token,
          samples,
          insecure: body.insecure !== false,
        });
        recordMetroIngestResult({
          entry: generated.at(-1),
          httpStatus: result.status,
          reply: result.body,
          latencyMs: result.latencyMs,
          error: result.status >= 400 ? result.body?.message || result.body?.detail || `HTTP ${result.status}` : null,
        });
        return json(res, 200, {
          instrument: 'metro',
          sent: samples.length,
          first_timestamp_utc: samples[0]?.timestamp_utc,
          last_timestamp_utc: samples.at(-1)?.timestamp_utc,
          latency_ms: result.latencyMs,
          wp500_status: result.status,
          wp500_reply: result.body,
        });
      }
      const count = Math.min(100, Math.max(1, Number(body.count) || 25));
      const generated = pjmTwin.generateBurst(count);
      const samples = generated.map(r => pjmTwin.toIngestSample(r, Boolean(body.includeAssetId)));
      const result = await postWp500Ingest({
        deviceUrl: String(body.deviceUrl || '').trim(),
        slotId: String(body.slotId || 'slot_pjm_aicx_wpio_test01_wor').trim(),
        token: body.token,
        samples,
        insecure: body.insecure !== false,
      });
      const last = generated.at(-1);
      recordIngestResult({
        entry: last,
        httpStatus: result.status,
        reply: result.body,
        latencyMs: result.latencyMs,
        error: result.status >= 400 ? result.body?.message || result.body?.detail || `HTTP ${result.status}` : null,
      });
      registerDb.logActivity('BURST_SENT', `Sent ${samples.length}-row warm-up burst (HTTP ${result.status})`, {
        count: samples.length,
        http_status: result.status,
        latency_ms: result.latencyMs,
        slotId: String(body.slotId || 'slot_pjm_aicx_wpio_test01_wor').trim(),
      });
      return json(res, 200, {
        sent: samples.length,
        first_timestamp_utc: samples[0]?.timestamp_utc,
        last_timestamp_utc: samples.at(-1)?.timestamp_utc,
        last_load_mw: samples.at(-1)?.load_mw,
        latency_ms: result.latencyMs,
        wp500_status: result.status,
        wp500_reply: result.body,
      });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  // ============================================================================
  // ESP Multi-Asset Digital Twin endpoints
  // ============================================================================
  if (url.pathname === '/api/esp/status' && req.method === 'GET') {
    return json(res, 200, espTwin.getStatus());
  }
  if (url.pathname === '/api/esp/events' && req.method === 'GET') {
    const wellId = url.searchParams.get('well_id');
    const rows = wellId ? espTwin.eventLog.filter(e => e.well_id === wellId) : espTwin.eventLog;
    return json(res, 200, { rows: rows.slice(0, 40) });
  }
  if (url.pathname === '/api/esp/assets' && req.method === 'POST') {
    try {
      return json(res, 201, espTwin.addAsset(await readJson(req)));
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  const espAutoMatch = /^\/api\/esp\/auto\/(true|false)$/.exec(url.pathname);
  if (espAutoMatch && req.method === 'POST') {
    espTwin.autoEnabled = espAutoMatch[1] === 'true';
    return json(res, 200, { auto_enabled: espTwin.autoEnabled });
  }
  const espAssetDel = /^\/api\/esp\/assets\/([^/]+)$/.exec(url.pathname);
  if (espAssetDel && req.method === 'DELETE') {
    try {
      return json(res, 200, espTwin.deleteAsset(decodeURIComponent(espAssetDel[1])));
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  const espWellMatch = /^\/api\/esp\/wells\/([^/]+)(?:\/(detail|scenario|control|equipment|engineering|behavior))?$/.exec(url.pathname);
  if (espWellMatch) {
    const wellId = decodeURIComponent(espWellMatch[1]);
    const sub = espWellMatch[2] || 'detail';
    try {
      const w = espTwin.getWell(wellId);
      if (!w || w.asset.well_id !== wellId) return json(res, 404, { error: `Unknown ESP well: ${wellId}` });
      if (sub === 'detail' && req.method === 'GET') {
        return json(res, 200, espTwin.getWellDetail(wellId));
      }
      if (sub === 'scenario' && req.method === 'POST') {
        const b = await readJson(req);
        w.startScenario(String(b.scenario || 'normal'), Number(b.duration_s || 180), Number(b.severity || 1), 'manual');
        w.step(1.0);
        return json(res, 200, espTwin.getWellDetail(wellId));
      }
      if (sub === 'scenario' && req.method === 'DELETE') {
        w.clearScenario();
        w.step(1.0);
        return json(res, 200, espTwin.getWellDetail(wellId));
      }
      if (sub === 'control' && req.method === 'POST') {
        const b = await readJson(req);
        if (b.action === 'stop') w.stop();
        else if (b.action === 'restart') w.restart();
        else if (b.action === 'clear_scenario') w.clearScenario();
        else if (b.action === 'set_frequency') w.setFrequency(b.frequency_hz);
        else if (b.action === 'set_model') w.setMakeModel(b.pump_model, espTwin.profilesByModel, b.vsd_model);
        else throw Error(`Unsupported action: ${b.action}`);
        w.step(1.0);
        return json(res, 200, espTwin.getWellDetail(wellId));
      }
      if (sub === 'equipment') {
        if (req.method === 'GET') return json(res, 200, w.equipmentConfiguration());
        if (req.method === 'PATCH') {
          const cfg = w.updateEquipment(await readJson(req), espTwin.profilesByModel);
          w.step(1.0);
          return json(res, 200, { configuration: cfg, detail: espTwin.getWellDetail(wellId) });
        }
        if (req.method === 'DELETE') {
          const cfg = w.resetEquipment();
          w.step(1.0);
          return json(res, 200, { configuration: cfg, detail: espTwin.getWellDetail(wellId) });
        }
      }
      if (sub === 'engineering') {
        if (req.method === 'GET') return json(res, 200, w.engineeringInputs());
        if (req.method === 'PATCH') {
          const inputs = w.updateEngineering(await readJson(req));
          w.step(1.0);
          return json(res, 200, { inputs, detail: espTwin.getWellDetail(wellId) });
        }
        if (req.method === 'DELETE') {
          const inputs = w.resetEngineering();
          w.step(1.0);
          return json(res, 200, { inputs, detail: espTwin.getWellDetail(wellId) });
        }
      }
      if (sub === 'behavior' && req.method === 'PATCH') {
        const b = await readJson(req);
        w.behaviorSettings = {
          mode: b.mode || w.behaviorSettings.mode,
          blend_strength: b.blend_strength != null ? Number(b.blend_strength) : w.behaviorSettings.blend_strength,
          quality_mode: b.quality_mode || w.behaviorSettings.quality_mode,
        };
        w.step(1.0);
        return json(res, 200, espTwin.getWellDetail(wellId));
      }
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  // ============================================================================
  // SRP Multi-Asset Digital Twin endpoints
  // ============================================================================
  if (url.pathname === '/api/srp/fleet' && req.method === 'GET') {
    return json(res, 200, srpTwin.getFleetOverview());
  }
  if (url.pathname === '/api/srp/references' && req.method === 'GET') {
    return json(res, 200, { cards: srpTwin.echometerCards });
  }
  if (url.pathname === '/api/srp/events' && req.method === 'GET') {
    return json(res, 200, { rows: srpTwin.eventLog.slice(0, 60) });
  }
  if (url.pathname === '/api/srp/commission' && req.method === 'POST') {
    try {
      return json(res, 201, srpTwin.commissionWell(await readJson(req)));
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  if (url.pathname === '/api/srp/fleet/action' && req.method === 'POST') {
    try {
      const b = await readJson(req);
      return json(res, 200, srpTwin.fleetAction(b.action, b.speed));
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  const srpWellMatch = /^\/api\/srp\/wells\/([^/]+)(?:\/(detail|fault|control|config))?$/.exec(url.pathname);
  if (srpWellMatch) {
    const assetId = decodeURIComponent(srpWellMatch[1]);
    const sub = srpWellMatch[2] || 'detail';
    try {
      const eng = srpTwin.getWell(assetId);
      if (!eng || eng.well.asset_id !== assetId) return json(res, 404, { error: `Unknown SRP well: ${assetId}` });
      if (sub === 'detail' && req.method === 'GET') {
        return json(res, 200, srpTwin.getWellDetail(assetId));
      }
      if (sub === 'fault' && req.method === 'POST') {
        return json(res, 200, srpTwin.injectFault(assetId, await readJson(req)));
      }
      if (sub === 'fault' && req.method === 'DELETE') {
        return json(res, 200, srpTwin.injectFault(assetId, { kind: 'healthy', severity: 0 }));
      }
      if (sub === 'control' && req.method === 'POST') {
        const b = await readJson(req);
        return json(res, 200, srpTwin.controlWell(assetId, b.action, b));
      }
      if (sub === 'config' && req.method === 'PATCH') {
        return json(res, 200, srpTwin.updateWellConfig(assetId, await readJson(req)));
      }
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }

  const outputMatch = /^\/api\/output\/(pjm|solar|metro|srp|esp)$/.exec(url.pathname);
  if (outputMatch) {
    const id = outputMatch[1];
    if (req.method === 'GET') return json(res, 200, getOutputStatus(id));
    if (req.method === 'POST') {
      try {
        return json(res, 200, configureOutput(id, await readJson(req)));
      } catch (e) {
        return json(res, 400, { error: e.message });
      }
    }
  }
  const telemetryMatch = /^\/api\/telemetry\/(pjm|solar|metro|srp|esp)$/.exec(url.pathname);
  if (telemetryMatch) {
    const value = getTelemetry(telemetryMatch[1]);
    return value
      ? json(res, 200, value)
      : json(res, 409, { error: 'Activate REST API output for this instrument first.' });
  }
  if (url.pathname.startsWith('/api/dataset/')) {
    const id = url.pathname.split('/').pop();
    if (!sources[id]) return json(res, 404, { error: 'Unknown dataset' });
    if (id === 'solar') {
      return json(res, 501, { error: 'Solar source is Parquet. Export a CSV and upload it in the app to use measured data.' });
    }
    if (cache.has(id)) return json(res, 200, cache.get(id));
    const key = process.env.AWS_ACCESS_KEY_ID;
    const secret = process.env.AWS_SECRET_ACCESS_KEY;
    if (!key || !secret) {
      return json(res, 503, { error: 'S3 credentials are not configured. Set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY on the server.' });
    }
    try {
      const request = signedHeaders(key, secret, process.env.AWS_SESSION_TOKEN, sources[id]);
      const response = await fetch(request.url, { headers: request.headers });
      if (!response.ok) return json(res, response.status, { error: `S3 returned ${response.status}. Check access to ${sources[id]}.` });
      const data = parseCsv(await response.text());
      cache.set(id, data);
      return json(res, 200, data);
    } catch (e) {
      return json(res, 502, { error: `Could not load S3 data: ${e.message}` });
    }
  }
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const target = path.resolve(root, '.' + pathname);
  if (!target.startsWith(root + path.sep)) {
    res.writeHead(403);
    return res.end();
  }
  fs.readFile(target, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(target);
    res.writeHead(200, {
      'content-type':
        { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' }[ext] ||
        'application/octet-stream',
    });
    res.end(data);
  });
});

const host = process.env.HOST || '127.0.0.1';
server.listen(port, host, () => console.log(`Master Twinex running at http://${host}:${port} (PJM v${pjmTwin.getModelVersion()})`));
server.on('upgrade', upgradeWebSocket);
startTcp(Number(process.env.TCP_PORT || 4174), host);
