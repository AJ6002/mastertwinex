import { instrumentGraphic } from './graphics.js';
import { renderEspWorkspace, renderSrpWorkspace } from './multiAsset.js';

const app = document.querySelector('#app');
const ALERT_LINE_MW = 55000;
const WARN_LINE_MW = 48000;

const FUEL_COLORS = {
  nuclear: '#64748b',
  hydro: '#3b82f6',
  wind: '#06b6d4',
  solar: '#eab308',
  gas: '#f97316',
  coal: '#78716c',
  imports: '#a855f7',
};

const catalog = {
  pjm: {
    name: 'PJM East Grid',
    owner: 'PJM Interconnection',
    icon: '⚡',
    kind: 'POWER GRID · T2',
    dataset: 'pjm_twin_model_v2.json',
    description: 'Weather-driven hourly demand (Open-Meteo ERA5 CDD/HDD + 8 zones + merit-order fuel mix).',
    unit: 'MW',
    base: 32079,
    amplitude: 6465,
    parameters: ['load_mw', 'temp_c', 'cdd', 'hdd', 'reserve_margin_mw'],
    sensors: ['Grid load', 'Limit: 55k MW'],
    scenarios: [
      { id: 'normal', name: 'Normal Grid' },
      { id: 'heatwave', name: 'Summer Heatwave' },
      { id: 'cold_snap', name: 'Winter Cold Snap' },
      { id: 'holiday', name: 'Low Demand / Holiday' },
      { id: 'grid_drop', name: 'Grid Drop / Outage' },
    ],
    source: 'PJME (2002-2018) + Open-Meteo ERA5 (PHL/EWR/DCA)',
  },
  metro: {
    name: 'MetroPT-3 Compressor',
    owner: 'Metro do Porto',
    icon: '🚆',
    kind: 'INDUSTRIAL IOT · 15 SIG',
    dataset: 'metropt3_1min_prepared.csv',
    description: 'APU-01 train air compressor physics twin (1-s ODE → 1-min avg, verified COMP/MPG active-low polarity).',
    unit: 'bar',
    base: 8.9,
    amplitude: 0.9,
    parameters: ['Reservoirs', 'TP3', 'TP2', 'H1', 'DV_pressure', 'Oil_temperature', 'Motor_current', 'COMP', 'DV_eletric', 'Towers', 'MPG', 'LPS', 'Pressure_switch', 'Oil_level', 'Caudal_impulses'],
    sensors: ['Air pressure', 'Motor current', 'Oil temp'],
    scenarios: [
      { id: 'normal', name: 'Normal operation' },
      { id: 'air_leak_gradual', name: 'Gradual air leak' },
      { id: 'air_leak_severe', name: 'Severe air leak' },
      { id: 'overheating', name: 'Overheating' },
      { id: 'compressor_fault', name: 'Compressor fault' },
    ],
    source: 'metro_apu01_2020-04-17T06_2020-04-18T06.jsonl',
  },
};

const multiCatalog = {
  srp: {
    name: 'SRP Digital Twin',
    owner: 'Multi-Asset Rod Pump Fleet',
    icon: '⚙️',
    kind: 'MULTI-ASSET · 120 WELLS',
    dataset: 'dataset_120_calibrated.json',
    description: 'Real calibrated 120-well sucker rod pump fleet across 4 fields with Conventional, Mark II & Air-Balanced live GGL, dynacards, and 22+ faults.',
    unit: 'lbf',
    parameters: ['polished_rod_load_lbf', 'polished_rod_position_in', 'spm', 'tubing_pa', 'casing_pa', 'liquid_rate_bpd', 'fillage_pct', 'motor_active_power_kw'],
    scenarios: [{ id: 'healthy', name: 'Healthy' }],
  },
  esp: {
    name: 'ESP Digital Twin',
    owner: 'CCED Performance Lab',
    icon: '🛢️',
    kind: 'MULTI-ASSET · 10 WELLS',
    dataset: 'fleet.yaml + cced_profiles',
    description: 'Real CCED multi-well ESP fleet (Borets, GE/Baker Hughes, Vector/Triol VSDs) with live Make-Model GGL, VFM energy balance, and 17 fault scenarios.',
    unit: 'BPD',
    parameters: ['flow_bpd', 'intake_pressure_psi', 'discharge_pressure_psi', 'motor_current_a', 'motor_temperature_c', 'vibration_g_rms'],
    scenarios: [{ id: 'normal', name: 'Normal operation' }],
  },
};

const state = {
  id: null,
  parameter: null,
  scenario: null,
  range: 72,
  protocol: 'WP500 Ingest',
  active: false,
  data: null,
  mode: 'demo', // 'calibrated' | 'demo' | 'upload' | 's3'
  selectedColumn: null,
  columns: [],
  model: null,
  physicsHistory: [],
  physicsSnapshot: null,
  injectedScenario: null,
  // Tier 2 PJM Ops state
  pjmTab: 'l1', // 'l1' | 'l2' | 'l3' | 'l4' | 'l5'
  pjmSummary: null,
  pjmHistory: [],
  ingestStats: null,
  registerData: null,
  registerActivity: [],
  registerScenario: '',
  registerOffset: 0,
  envTokenSet: false,
  // Weather / scaling controls
  tempOffsetC: 0,
  cloudCoverPct: 0,
  largeLoadGrowthPct: 0,
  // WP500 Ingest form state (token held strictly in memory; never persisted)
  wp500Url: 'https://192.168.1.44:8443',
  wp500Slot: 'slot_pjm_aicx_wpio_test01_wor',
  wp500Token: '',
  wp500Insecure: true,
  wp500LastStatus: null,
  pollTimer: null,
  metro: {
    summary: null,
    history: [],
    ingestStats: null,
    url: 'https://192.168.1.37:8443',
    slot: 'slot_apu_01_air_leak_detector',
    token: '',
    insecure: true,
    batchSize: 10,
    lastStatus: null,
  },
  esp: {
    tab: 'l1',
    selectedWell: 'AF-201',
    search: '',
    filter: 'all',
    chartSignal: 'flow_bpd',
    scenario: 'dry_well_pump_off',
    durationS: 30,
    severity: 1.0,
    status: null,
    detail: null,
  },
  srp: {
    tab: 'l1',
    selectedWell: 'canyon-001',
    search: '',
    field: 'ALL',
    stateFilter: 'ALL',
    faultKind: 'incomplete_fillage',
    faultSeverity: 0.8,
    echoRefId: '',
    fleet: null,
    detail: null,
    references: [],
  },
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function fmt(n, decimals = null) {
  if (!Number.isFinite(n)) return '—';
  if (decimals !== null) return n.toFixed(decimals);
  return Math.abs(n) >= 1000 ? Math.round(n).toLocaleString() : n.toFixed(Math.abs(n) < 10 ? 2 : 1);
}
function clock() {
  document.querySelector('#clock').textContent = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) + ' UTC';
}
clock();
setInterval(clock, 30000);

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function landing() {
  stopPolling();
  state.id = null;
  document.querySelector('#selected-brand').classList.add('hidden');
  const renderCard = ([id, x], isMulti = false) => `<button class="card" data-id="${id}"><span class="corner ${isMulti ? 'multi' : ''}">${x.kind}</span><div class="illustration"><span class="art-grid"></span><span class="instrument-art">${instrumentGraphic(id)}</span></div><h2>${x.name}</h2><p>${x.description}</p><div class="card-foot"><span class="dataset-tag" title="${x.dataset}">◫ &nbsp;${x.dataset}</span><span>OPEN TWIN →</span></div></button>`;
  app.innerHTML = `<div class="landing"><div class="intro"><div><div class="eyebrow">CONNECTED INTELLIGENCE / DIGITAL TWINS</div><h1>Instrument digital twins</h1><p>Select a uni-asset or multi-asset digital twin to explore live telemetry, equipment GGLs, causal scenarios, and protocol outputs.</p></div><input class="search" id="search" placeholder="⌕  Search instruments..."></div><div class="section-title"><span>UNI-ASSET DIGITAL TWINS</span><span>02 DIGITAL TWINS</span></div><div class="cards" id="cards">${Object.entries(catalog).map(e => renderCard(e, false)).join('')}</div><div class="section-title"><span>MULTI-ASSET DIGITAL TWINS</span><span>02 DIGITAL TWINS · REAL SITE FLEETS</span></div><div class="cards-multi" id="cards-multi">${Object.entries(multiCatalog).map(e => renderCard(e, true)).join('')}</div><div class="landing-strip"><div class="strip-item"><b>T2</b><span>Open-Meteo CDD/HDD<br>weather physics on PJM</span></div><div class="strip-item"><b>130+</b><span>Live SRP &amp; ESP assets<br>with Make-Model GGL</span></div><div class="strip-item"><b>5 Proto</b><span>REST, TCP/IP, MQTT,<br>WebSocket &amp; WP500</span></div></div></div>`;
  document.querySelectorAll('.card').forEach(b => (b.onclick = () => openTwin(b.dataset.id)));
  document.querySelector('#search').oninput = e =>
    document.querySelectorAll('.card').forEach(c => (c.hidden = !c.textContent.toLowerCase().includes(e.target.value.toLowerCase())));
}

// ============================================================================
// PJM TIER 2 — ISA-101 / ISA-18.2 4-LEVEL OPERATIONS CONSOLE
// ============================================================================
function pjmAlarmBanner(alarms, ingestHealth) {
  const banners = [];
  if (ingestHealth?.health === 'INGEST_AUTH_FAIL') {
    banners.push(`<div class="isa-alarm crit"><b>[AUTH] INGEST_AUTH_FAIL</b> — WP500 rejected bearer token (401/403). <span>Action: Rotate/paste token in L3 Ingest tab; stream stopped safely.</span></div>`);
  } else if (ingestHealth?.health === 'INGEST_STALE') {
    banners.push(`<div class="isa-alarm high"><b>[FEED] INGEST_STALE</b> — No HTTP 200 in &gt;10 s. <span>Action: Check WP500 reachability and runner status in L3.</span></div>`);
  } else if (ingestHealth?.health === 'INGEST_REJECTED_422') {
    banners.push(`<div class="isa-alarm high"><b>[FEED] INGEST_REJECTED_422</b> — ${esc(ingestHealth.last_error || 'Reading rejected')}. <span>Action: Verify contract range in L3.</span></div>`);
  }
  for (const a of alarms || []) {
    const cls = a.priority === 'CRITICAL' ? 'crit' : 'high';
    banners.push(`<div class="isa-alarm ${cls}"><b>[${esc(a.priority)}] ${esc(a.id)}</b> (${fmt(a.value)} ${esc(a.unit)} / limit ${fmt(a.limit)}) — ${esc(a.cause)} <span>Consequence: ${esc(a.consequence)} Action: ${esc(a.action)}</span></div>`);
  }
  if (!banners.length) {
    return `<div class="isa-alarm ok"><b>NORMAL</b> — All grid &amp; reserve margins within limits. No active alarms.</div>`;
  }
  return banners.join('');
}

function pjmRenderLimitBar(value, warn, crit, max) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  const wPct = (warn / max) * 100;
  const cPct = (crit / max) * 100;
  const fillCol = value >= crit ? '#ef5350' : value >= warn ? '#f59e0b' : '#64748b';
  return `<div class="isa-bar-wrap">
    <div class="isa-bar-fill" style="width:${pct}%;background:${fillCol}"></div>
    <div class="isa-bar-mark" style="left:${wPct}%" title="Warn ${fmt(warn)}"></div>
    <div class="isa-bar-mark crit" style="left:${cPct}%" title="Crit ${fmt(crit)}"></div>
  </div>`;
}

function pjmRenderL1(s, ing) {
  const latest = s?.latest || {};
  const load = latest.load_mw ?? 0;
  const prev = s?.prev_load_mw;
  const delta = prev !== null && prev !== undefined ? load - prev : 0;
  const arrow = delta > 80 ? '↗' : delta < -80 ? '↘' : '→';
  const headroom = ALERT_LINE_MW - load;
  const resMargin = s?.reserve_margin_mw ?? 0;
  const pred = ing?.last_pred_next_1h;
  const feedBadge = ing?.health === 'OK' ? 'OK' : ing?.health || 'IDLE';
  const feedCls = feedBadge === 'OK' ? 'ok' : feedBadge === 'IDLE' ? 'muted' : 'crit';
  const loadState = load >= ALERT_LINE_MW ? 'crit' : load >= WARN_LINE_MW ? 'high' : 'ok';

  return `
    ${pjmAlarmBanner(s?.active_alarms, ing)}
    <div class="isa-kpi-grid">
      <div class="isa-card ${loadState}">
        <div class="isa-label">NET REGIONAL LOAD</div>
        <div class="isa-val">${fmt(load)} <small>MW</small> <span class="isa-arrow">${arrow}</span></div>
        <div class="isa-sub">${delta >= 0 ? '+' : ''}${fmt(delta)} MW/h · ${esc(latest.timestamp_utc || '—')}</div>
        ${pjmRenderLimitBar(load, WARN_LINE_MW, ALERT_LINE_MW, 62009)}
      </div>
      <div class="isa-card ${pred && pred >= ALERT_LINE_MW ? 'crit' : ''}">
        <div class="isa-label">NEXT-HOUR FORECAST (WP500)</div>
        <div class="isa-val">${pred !== null && pred !== undefined ? fmt(pred) : '—'} <small>MW</small></div>
        <div class="isa-sub">Headroom to 55k: <b>${headroom >= 0 ? fmt(headroom) + ' MW' : 'EXCEEDED +' + fmt(-headroom)}</b></div>
        <div class="isa-sub">Rolling MAE: <b>${ing?.rolling_mae_mw != null ? fmt(ing.rolling_mae_mw) + ' MW' : 'n/a'}</b></div>
      </div>
      <div class="isa-card ${resMargin < 6000 ? 'crit' : resMargin < 12000 ? 'high' : ''}">
        <div class="isa-label">OPERATING RESERVE MARGIN</div>
        <div class="isa-val">${fmt(resMargin)} <small>MW</small></div>
        <div class="isa-sub">Available cap: ${fmt(s?.total_avail_cap_mw)} MW</div>
        <div class="isa-sub">Warn &lt;12k · Crit &lt;6k MW (proxy)</div>
      </div>
      <div class="isa-card ${feedCls}">
        <div class="isa-label">WP500 FEED HEALTH (LANE A)</div>
        <div class="isa-val" style="font-size:18px">${esc(feedBadge)}</div>
        <div class="isa-sub">Accepted: <b>${ing?.accepted ?? 0}</b> · 422: <b>${ing?.rejected_422 ?? 0}</b> · Auth: <b>${ing?.auth_errors ?? 0}</b></div>
        <div class="isa-sub">Avg latency: <b>${ing?.avg_latency_ms != null ? ing.avg_latency_ms + ' ms' : '—'}</b></div>
      </div>
    </div>
    <div class="main-grid" style="margin-top:14px">
      <div class="panel chart-panel">
        <div class="panel-head">
          <div><h3>PJM East demand &amp; WP500 forecast overlay</h3><div class="panel-note">Dashed red = 55k MW critical · Amber = 48k MW warn · Teal dots = WP500 predictions</div></div>
          <div class="chart-controls">${[48, 72, 168].map(n => `<button data-range="${n}" class="${state.range === n ? 'active' : ''}">${n === 168 ? '7D' : n + 'H'}</button>`).join('')}</div>
        </div>
        <div class="chart-wrap"><canvas id="chart"></canvas></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>PJM East grid schematic (ISA-101)</h3><span class="panel-note">${load >= ALERT_LINE_MW ? 'CRITICAL' : load >= WARN_LINE_MW ? 'HIGH' : 'NORMAL'}</span></div>
        <div class="twin-stage pjm-iso-stage"><span class="twin-object pjm-iso-obj">${instrumentGraphic('pjm', load, { reserveMw: resMargin })}</span></div>
        <div class="twin-caption">Generation → Substation → Transmission → Load Center · slate normal, amber ≥48k, red ≥55k MW.</div>
        <div class="physics-signals" style="margin-top:12px"><div><small>GRID FREQUENCY</small><b>${fmt(latest.grid_frequency_hz,3)} Hz</b></div><div><small>GENERATION</small><b>${fmt(latest.generation_mw)} MW</b></div><div><small>POWER IMBALANCE</small><b>${fmt(latest.power_imbalance_mw)} MW</b></div><div><small>MAX |Δf| IN HOUR</small><b>${fmt(latest.max_frequency_deviation_hz,3)} Hz</b></div></div>
        <p class="notice">Aggregate swing-equation response with assumed inertia, droop and governor lag. Grid topology and equipment ratings are not in PJME.</p>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Quick weather scenarios</h3><span class="panel-note">CAUSAL CDD/HDD</span></div>
        <div class="scenario-list">${(s?.scenarios || catalog.pjm.scenarios).map(sc => `<button class="scenario ${sc.id === s?.active_scenario?.id ? 'active' : ''}" data-scen-id="${esc(sc.id)}"><span>${esc(sc.name)}</span><small>${sc.id === s?.active_scenario?.id ? 'ACTIVE' : 'APPLY'}</small></button>`).join('')}</div>
        <button class="small-btn" id="step-24" style="margin-top:10px;width:100%">ADVANCE +24 SIM HOURS</button>
      </div>
    </div>`;
}

function pjmRenderL2(s) {
  const latest = s?.latest || {};
  const wx = latest.weather || {};
  const zones = latest.zones || [];
  const mix = latest.fuel_mix || {};
  const totalMix = Math.max(1, Object.values(mix).reduce((a, b) => a + Number(b || 0), 0));
  const maxZone = Math.max(1, ...zones.map(z => z.load_mw));

  return `
    <div class="isa-two-col">
      <div class="panel">
        <div class="panel-head"><h3>Weather &amp; load-growth controls</h3><span class="panel-note">LIVE CAUSAL INPUTS</span></div>
        <div class="wx-readout">
          <div><small>TEMP</small><b>${fmt(wx.temp_c, 1)} °C</b></div>
          <div><small>HUMIDITY</small><b>${fmt(wx.rh_pct, 0)} %</b></div>
          <div><small>CDD / HDD</small><b>${fmt(wx.cdd, 1)} / ${fmt(wx.hdd, 1)}</b></div>
          <div><small>SOLAR</small><b>${fmt(wx.solar_wm2, 0)} W/m²</b></div>
          <div><small>WIND</small><b>${fmt(wx.wind_kmh, 1)} km/h</b></div>
          <div><small>WX LOAD Δ</small><b>${(latest.weather_load_mw >= 0 ? '+' : '') + fmt(latest.weather_load_mw)} MW</b></div>
        </div>
        <label class="field-label">Temperature Offset: <b id="lbl-toff">${state.tempOffsetC >= 0 ? '+' : ''}${state.tempOffsetC} °C</b></label>
        <input type="range" id="ctl-toff" min="-20" max="20" step="1" value="${state.tempOffsetC}" class="isa-slider">
        <label class="field-label">Cloud Cover: <b id="lbl-cloud">${state.cloudCoverPct}%</b></label>
        <input type="range" id="ctl-cloud" min="0" max="100" step="5" value="${state.cloudCoverPct}" class="isa-slider">
        <label class="field-label">Post-2018 Large Load Growth (Data Centers): <b id="lbl-growth">+${state.largeLoadGrowthPct}%</b></label>
        <input type="range" id="ctl-growth" min="0" max="30" step="1" value="${state.largeLoadGrowthPct}" class="isa-slider">
        <div style="display:flex;gap:8px;margin-top:14px">
          <button class="activate" id="apply-controls" style="margin-top:0">APPLY WEATHER OVERRIDE</button>
          <button class="small-btn" id="reset-controls">RESET</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>8 Mid-Atlantic zones</h3><span class="panel-note">PROXY SHARES (NON-METERED)</span></div>
        <div class="isa-list">
          ${zones.map(z => `<div class="isa-zone-row">
            <span>${esc(z.name)}</span>
            <div class="isa-mini-bar"><div style="width:${(z.load_mw / maxZone) * 100}%"></div></div>
            <b>${fmt(z.load_mw)} MW</b>
          </div>`).join('')}
        </div>
      </div>
    </div>

    <div class="panel" style="margin-top:14px">
      <div class="panel-head"><h3>Merit-order generation fuel mix</h3><span class="panel-note">PROXY DISPATCH · SUMS TO ${fmt(totalMix)} MW</span></div>
      <div class="isa-stack-bar">
        ${Object.entries(mix).map(([k, v]) => {
          const pct = (Number(v || 0) / totalMix) * 100;
          if (pct <= 0.2) return '';
          return `<div title="${k}: ${fmt(v)} MW (${pct.toFixed(1)}%)" style="width:${pct}%;background:${FUEL_COLORS[k] || '#64748b'}"></div>`;
        }).join('')}
      </div>
      <div class="isa-legend">
        ${Object.entries(mix).map(([k, v]) => `<span><i style="background:${FUEL_COLORS[k] || '#64748b'}"></i>${k}: <b>${fmt(v)} MW</b> (${((Number(v || 0) / totalMix) * 100).toFixed(1)}%)</span>`).join('')}
      </div>
    </div>`;
}

function pjmRenderL3(ing) {
  const rows = (ing?.rows || []).slice().reverse().slice(0, 25);
  return `
    <div class="isa-two-col">
      <div class="panel">
        <div class="panel-head"><h3>Lane A — WP500 HTTP Ingest</h3><span class="panel-note">STRICT {timestamp_utc, load_mw}</span></div>
        <label class="field-label" for="wp-url">Device URL</label>
        <input class="select" id="wp-url" value="${esc(state.wp500Url)}" placeholder="https://192.168.1.44:8443">
        <label class="field-label" for="wp-slot">Slot ID</label>
        <input class="select" id="wp-slot" value="${esc(state.wp500Slot)}" placeholder="slot_pjm_aicx_wpio_test01_wor">
        <label class="field-label" for="wp-tok">Ingest token ${state.envTokenSet ? '(env set — optional)' : '(in-memory only, never saved)'}</label>
        <input class="select" id="wp-tok" type="password" value="${esc(state.wp500Token)}" placeholder="${state.envTokenSet ? 'Using AIC_INGEST_TOKEN env var' : 'Paste bearer token'}">
        <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#94a3b8;margin:10px 0">
          <input type="checkbox" id="wp-insecure" ${state.wp500Insecure ? 'checked' : ''}> Accept self-signed cert
        </label>
        <div style="display:flex;gap:8px">
          <button class="small-btn" id="wp-warmup" style="flex:1">SEND 25-HR WARM-UP BURST</button>
          <button class="activate" id="activate" style="flex:1;margin-top:0">${state.active ? 'STOP STREAM' : 'START LIVE STREAM'}</button>
        </div>
        ${state.wp500LastStatus ? `<div class="notice">${esc(state.wp500LastStatus)}</div>` : ''}
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Ingestion counters &amp; export</h3><span class="panel-note">${ing?.count ?? 0} ROWS LOGGED</span></div>
        <div class="wx-readout">
          <div><small>ACCEPTED (200)</small><b>${ing?.accepted ?? 0}</b></div>
          <div><small>REJECTED (422)</small><b>${ing?.rejected_422 ?? 0}</b></div>
          <div><small>AUTH FAIL (401/3)</small><b>${ing?.auth_errors ?? 0}</b></div>
          <div><small>OTHER ERR</small><b>${ing?.other_errors ?? 0}</b></div>
          <div><small>AVG LATENCY</small><b>${ing?.avg_latency_ms != null ? ing.avg_latency_ms + ' ms' : '—'}</b></div>
          <div><small>ROLLING MAE</small><b>${ing?.rolling_mae_mw != null ? fmt(ing.rolling_mae_mw) + ' MW' : '—'}</b></div>
        </div>
        <div style="display:flex;gap:8px;margin-top:14px">
          <a class="small-btn" href="/api/pjm/ingest-log.csv" download="pjm_wp500_ingest_log.csv" style="text-decoration:none;text-align:center;flex:1">EXPORT CSV</a>
          <button class="small-btn" id="clear-log" style="flex:1">CLEAR LOG</button>
        </div>
      </div>
    </div>

    <div class="panel" style="margin-top:14px">
      <div class="panel-head"><h3>Recent paired Prediction-vs-Actual log</h3><span class="panel-note">LATEST 25 OF ${ing?.count ?? 0}</span></div>
      <div style="overflow-x:auto">
        <table class="isa-table">
          <thead><tr><th>Timestamp (UTC)</th><th>Scenario</th><th>Temp °C</th><th>Actual MW</th><th>WP500 Pred MW</th><th>Err MW</th><th>HTTP</th><th>ms</th></tr></thead>
          <tbody>
            ${rows.length ? rows.map(r => `<tr>
              <td>${esc(r.timestamp_utc)}</td>
              <td>${esc(r.scenario)}</td>
              <td>${r.temp_c ?? '—'}</td>
              <td>${r.actual_load_mw != null ? fmt(r.actual_load_mw) : '—'}</td>
              <td>${r.wp500_pred_next_1h != null ? fmt(r.wp500_pred_next_1h) : '—'}</td>
              <td>${r.prev_pred_err_mw != null ? fmt(r.prev_pred_err_mw) : '—'}</td>
              <td class="${r.http_status >= 400 || r.http_status === 0 ? 'bad' : 'good'}">${r.http_status}${r.error ? ' · ' + esc(r.error.slice(0, 32)) : ''}</td>
              <td>${r.latency_ms ?? '—'}</td>
            </tr>`).join('') : '<tr><td colspan="8" style="color:#64748b">No ingest calls recorded yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;
}

function pjmRenderL4(s) {
  const wm = s?.weather_model;
  const ar = s?.ar_model || {};
  const latest = s?.latest || {};
  const laneA = latest.timestamp_utc ? { timestamp_utc: latest.timestamp_utc, load_mw: latest.load_mw } : null;
  return `
    <div class="isa-two-col">
      <div class="panel">
        <div class="panel-head"><h3>Model provenance &amp; calibration</h3><span class="panel-note">SCHEMA ${esc(s?.schema)}</span></div>
        <div class="detail-row">PROVENANCE<strong>${esc(s?.provenance)}</strong></div>
        <div class="detail-row">ROWS / WINDOW<strong>${s?.stats?.rows?.toLocaleString() || '—'} hrs · ${esc(s?.stats?.start_utc)} → ${esc(s?.stats?.end_utc)}</strong></div>
        <div class="detail-row">CONTRACT GUARDRAILS<strong>${fmt(s?.stats?.contract_min_mw)} – ${fmt(s?.stats?.contract_max_mw)} MW</strong></div>
        <div class="detail-row">WEATHER HUBS<strong>${(s?.weather_hubs || []).map(h => `${h.id} (${Math.round(h.weight * 100)}%)`).join(', ') || 'None (v1 fallback)'}</strong></div>
        <div class="detail-row">CALIBRATED AT<strong>${esc(s?.calibrated_at)}</strong></div>
      </div>
      <div class="panel">
        <div class="panel-head"><h3>Statistical fit diagnostics</h3><span class="panel-note">OFFLINE FIT</span></div>
        ${wm ? `
          <div class="detail-row">R² (WEATHER + SEASONAL)<strong>${wm.r2_weather_vs_total}</strong></div>
          <div class="detail-row">RMSE: WEATHER vs BASELINE-ONLY<strong>${fmt(wm.weather_rmse_mw)} MW vs ${fmt(wm.baseline_only_rmse_mw)} MW</strong></div>
          <div class="detail-row">CDD / CDD² COEFFS<strong>${wm.beta_cdd} / ${wm.beta_cdd_sq}</strong></div>
          <div class="detail-row">HDD / HDD² COEFFS<strong>${wm.beta_hdd} / ${wm.beta_hdd_sq}</strong></div>
          <div class="detail-row">HUM×CDD / SOLAR COEFFS<strong>${wm.beta_humidity_cdd} / ${wm.beta_solar}</strong></div>
        ` : '<div class="detail-row">WEATHER MODEL<strong>Not loaded (v1 fallback)</strong></div>'}
        <div class="detail-row">AR(1) / AR(24) / σ<strong>${ar.phi1} / ${ar.phi24} / ${ar.sigma_mw} MW</strong></div>
      </div>
    </div>
    <div class="panel" style="margin-top:14px">
      <div class="panel-head"><h3>Latest Lane A JSON payload (sent to WP500)</h3><span class="panel-note">STRICT V3 CONTRACT</span></div>
      <pre class="isa-pre">${esc(JSON.stringify({ slot_id: state.wp500Slot, samples: laneA ? [laneA] : [] }, null, 2))}</pre>
    </div>`;
}

function pjmRenderL5() {
  const reg = state.registerData;
  const rows = reg?.rows || [];
  const act = state.registerActivity || [];
  const dbKb = reg ? (reg.db_size_bytes / 1024).toFixed(1) : '0.0';
  const scenQ = state.registerScenario ? `?scenario=${encodeURIComponent(state.registerScenario)}` : '';
  const totalFiltered = reg?.filtered_rows ?? 0;
  const pageSize = 50;
  const page = Math.floor(state.registerOffset / pageSize) + 1;
  const pages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const scenOptions = (state.pjmSummary?.scenarios || catalog.pjm.scenarios)
    .map(s => `<option value="${esc(s.id)}" ${s.id === state.registerScenario ? 'selected' : ''}>${esc(s.name)}</option>`)
    .join('');

  return `
    <div class="isa-kpi-grid">
      <div class="isa-card">
        <div class="isa-label">TOTAL ROWS STORED</div>
        <div class="isa-val">${(reg?.total_rows ?? 0).toLocaleString()}</div>
        <div class="isa-sub">SQLite persistent register</div>
      </div>
      <div class="isa-card">
        <div class="isa-label">DATABASE FILE SIZE</div>
        <div class="isa-val">${dbKb} <small>KB</small></div>
        <div class="isa-sub">data/twin_register.db (WAL)</div>
      </div>
      <div class="isa-card">
        <div class="isa-label">SIM TIME SPAN</div>
        <div class="isa-val" style="font-size:13px;line-height:1.4">${esc(reg?.first_timestamp_utc || '—')}<br>→ ${esc(reg?.last_timestamp_utc || '—')}</div>
      </div>
      <div class="isa-card">
        <div class="isa-label">ACTIVITY EVENTS</div>
        <div class="isa-val">${(reg?.activity_rows ?? 0).toLocaleString()}</div>
        <div class="isa-sub">Controls, bursts, resets, auth</div>
      </div>
    </div>

    <div class="panel" style="margin-top:14px">
      <div class="panel-head" style="flex-wrap:wrap;gap:10px">
        <div><h3>Generated data register</h3><div class="panel-note">Every generated tick with all features (load, weather, CDD/HDD, 8 zones, 7 fuels, alarms) · Page ${page}/${pages}</div></div>
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">
          <select class="select" id="reg-scen" style="width:auto;padding:6px 10px;font-size:11px">
            <option value="">All scenarios</option>
            ${scenOptions}
          </select>
          <a class="small-btn" href="/api/pjm/register/export.csv${scenQ}" download="pjm_generated_register.csv" style="text-decoration:none">EXPORT CSV</a>
          <a class="small-btn" href="/api/pjm/register/export.jsonl${scenQ}" download="pjm_generated_register.jsonl" style="text-decoration:none">EXPORT JSONL</a>
          <button class="small-btn" id="reg-refresh">REFRESH</button>
          <button class="small-btn" id="reg-clear">CLEAR DB</button>
        </div>
      </div>
      <div style="overflow-x:auto">
        <table class="isa-table">
          <thead><tr><th>ID</th><th>Sim Timestamp (UTC)</th><th>Event</th><th>Scenario</th><th>Load MW</th><th>Base MW</th><th>Wx Δ</th><th>Temp °C</th><th>CDD/HDD</th><th>Solar</th><th>Reserve MW</th><th>Alarms</th></tr></thead>
          <tbody>
            ${rows.length ? rows.map(r => {
              const alarmIds = (r.alarms || []).map(a => a.id).join(', ') || '—';
              return `<tr>
                <td>${r.id}</td>
                <td>${esc(r.timestamp_utc)}</td>
                <td>${esc(r.source_event)}</td>
                <td>${esc(r.scenario_id)}</td>
                <td><b>${fmt(r.load_mw)}</b></td>
                <td>${r.baseline_mw != null ? fmt(r.baseline_mw) : '—'}</td>
                <td>${r.weather_load_mw != null ? (r.weather_load_mw >= 0 ? '+' : '') + fmt(r.weather_load_mw) : '—'}</td>
                <td>${r.temp_c != null ? fmt(r.temp_c, 1) : '—'}</td>
                <td>${r.cdd != null ? fmt(r.cdd, 1) : '—'} / ${r.hdd != null ? fmt(r.hdd, 1) : '—'}</td>
                <td>${r.solar_wm2 != null ? fmt(r.solar_wm2, 0) : '—'}</td>
                <td>${r.reserve_margin_mw != null ? fmt(r.reserve_margin_mw) : '—'}</td>
                <td class="${alarmIds === '—' ? 'good' : 'bad'}">${esc(alarmIds)}</td>
              </tr>`;
            }).join('') : '<tr><td colspan="12" style="color:#64748b">No generated rows recorded yet.</td></tr>'}
          </tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px">
        <span class="panel-note">Showing ${rows.length} of ${totalFiltered.toLocaleString()} matching rows (offset ${state.registerOffset})</span>
        <div style="display:flex;gap:8px">
          <button class="small-btn" id="reg-prev" ${state.registerOffset <= 0 ? 'disabled' : ''}>← PREV</button>
          <button class="small-btn" id="reg-next" ${state.registerOffset + pageSize >= totalFiltered ? 'disabled' : ''}>NEXT →</button>
        </div>
      </div>
    </div>

    <div class="panel" style="margin-top:14px">
      <div class="panel-head"><h3>Activity register</h3><span class="panel-note">LATEST ${act.length} EVENTS</span></div>
      <div style="overflow-x:auto">
        <table class="isa-table">
          <thead><tr><th>ID</th><th>Recorded (UTC)</th><th>Type</th><th>Summary</th></tr></thead>
          <tbody>
            ${act.length ? act.map(a => `<tr>
              <td>${a.id}</td>
              <td>${esc(a.recorded_at_utc)}</td>
              <td><b>${esc(a.event_type)}</b></td>
              <td>${esc(a.summary)}</td>
            </tr>`).join('') : '<tr><td colspan="4" style="color:#64748b">No activity events logged yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    </div>`;
}

function renderPjmOps() {
  const x = catalog.pjm;
  const s = state.pjmSummary;
  const ing = state.ingestStats;
  document.querySelector('#selected-brand').innerHTML = `<span>${x.icon}</span>${x.name}`;
  document.querySelector('#selected-brand').classList.remove('hidden');

  const body =
    state.pjmTab === 'l1'
      ? pjmRenderL1(s, ing)
      : state.pjmTab === 'l2'
      ? pjmRenderL2(s)
      : state.pjmTab === 'l3'
      ? pjmRenderL3(ing)
      : state.pjmTab === 'l4'
      ? pjmRenderL4(s)
      : pjmRenderL5();

  app.innerHTML = `<div class="workspace pjm-ops-shell">
    <aside class="side">
      <button class="back" id="back">← &nbsp; ALL INSTRUMENTS</button>
      <div class="instrument-label"><span class="emoji">${x.icon}</span><div><b>${x.name}</b><small>Tier 2 · v${s?.version || 2} ${s?.version === 2 ? 'Weather' : 'Legacy'}</small></div></div>
      <div class="side-heading">ISA-101 LEVELS</div>
      <button class="parameter ${state.pjmTab === 'l1' ? 'active' : ''}" data-tab="l1"><span>L1 · Overview</span><i>›</i></button>
      <button class="parameter ${state.pjmTab === 'l2' ? 'active' : ''}" data-tab="l2"><span>L2 · Physics &amp; Zones</span><i>›</i></button>
      <button class="parameter ${state.pjmTab === 'l3' ? 'active' : ''}" data-tab="l3"><span>L3 · Ingest &amp; Log</span><i>›</i></button>
      <button class="parameter ${state.pjmTab === 'l4' ? 'active' : ''}" data-tab="l4"><span>L4 · Diagnostics</span><i>›</i></button>
      <button class="parameter ${state.pjmTab === 'l5' ? 'active' : ''}" data-tab="l5"><span>L5 · Register &amp; DB</span><i>›</i></button>
      <div class="side-heading">SIMULATION</div>
      <div class="data-source">Calibrated on 145,391 real hours + Open-Meteo ERA5 (2002-2018).<br>No upload required.</div>
      <button class="small-btn" id="reset-twin" style="margin-top:8px;width:100%">RESET TWIN</button>
    </aside>
    <section class="workspace-main pjm-ops-main">
      <div class="breadcrumbs">OPERATIONS &nbsp; / &nbsp; <span>${x.name.toUpperCase()}</span> &nbsp; / &nbsp; <span>${state.pjmTab.toUpperCase()}</span></div>
      <div class="work-title" style="margin-bottom:14px">
        <div><h1>${x.name}</h1><p>${esc(s?.provenance || x.source)} · Scenario: <b>${esc(s?.active_scenario?.name || 'Normal Grid')}</b></p></div>
        <span class="status-pill ${state.active ? '' : 'demo'}">${state.active ? '● STREAMING LIVE' : '● LOCAL IDLE'}</span>
      </div>
      ${body}
    </section>
  </div>`;

  // Wire common nav
  document.querySelector('#back').onclick = landing;
  document.querySelectorAll('[data-tab]').forEach(b => (b.onclick = async () => {
    state.pjmTab = b.dataset.tab;
    if (state.pjmTab === 'l5') await refreshRegister();
    renderPjmOps();
  }));
  document.querySelector('#reset-twin')?.addEventListener('click', async () => {
    await fetch('/api/pjm/reset', { method: 'POST' });
    state.tempOffsetC = 0;
    state.cloudCoverPct = 0;
    state.largeLoadGrowthPct = 0;
    await refreshPjm();
    toast('PJM twin reset to baseline seed');
  });

  // Wire L1 events
  document.querySelectorAll('[data-range]').forEach(b => (b.onclick = () => {
    state.range = Number(b.dataset.range);
    drawPjmChart();
    renderPjmOps();
  }));
  document.querySelectorAll('[data-scen-id]').forEach(b => (b.onclick = async () => {
    try {
      await fetch('/api/pjm/scenario', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenario: b.dataset.scenId }) });
      await fetch('/api/pjm/step', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ count: 6 }) });
      await refreshPjm();
      toast(`Applied scenario "${b.dataset.scenId}" (+6 sim hrs)`);
    } catch (e) {
      toast(e.message);
    }
  }));
  document.querySelector('#step-24')?.addEventListener('click', async () => {
    await fetch('/api/pjm/step', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ count: 24 }) });
    await refreshPjm();
    toast('Advanced +24 simulated hours');
  });

  // Wire L2 controls
  document.querySelector('#ctl-toff')?.addEventListener('input', e => {
    state.tempOffsetC = Number(e.target.value);
    document.querySelector('#lbl-toff').textContent = `${state.tempOffsetC >= 0 ? '+' : ''}${state.tempOffsetC} °C`;
  });
  document.querySelector('#ctl-cloud')?.addEventListener('input', e => {
    state.cloudCoverPct = Number(e.target.value);
    document.querySelector('#lbl-cloud').textContent = `${state.cloudCoverPct}%`;
  });
  document.querySelector('#ctl-growth')?.addEventListener('input', e => {
    state.largeLoadGrowthPct = Number(e.target.value);
    document.querySelector('#lbl-growth').textContent = `+${state.largeLoadGrowthPct}%`;
  });
  document.querySelector('#apply-controls')?.addEventListener('click', async () => {
    try {
      const r = await fetch('/api/pjm/controls', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          temp_offset_c: state.tempOffsetC,
          cloud_cover_pct: state.cloudCoverPct,
          large_load_growth_pct: state.largeLoadGrowthPct,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Failed to apply controls');
      await refreshPjm();
      toast(`Applied weather override · load now ${fmt(d.latest?.load_mw)} MW`);
    } catch (e) {
      toast(e.message);
    }
  });
  document.querySelector('#reset-controls')?.addEventListener('click', async () => {
    state.tempOffsetC = 0;
    state.cloudCoverPct = 0;
    state.largeLoadGrowthPct = 0;
    await fetch('/api/pjm/controls', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ temp_offset_c: 0, cloud_cover_pct: 0, large_load_growth_pct: 0 }),
    });
    await refreshPjm();
    toast('Weather overrides cleared');
  });

  // Wire L3 ingest
  document.querySelector('#wp-url')?.addEventListener('input', e => (state.wp500Url = e.target.value));
  document.querySelector('#wp-slot')?.addEventListener('input', e => (state.wp500Slot = e.target.value));
  document.querySelector('#wp-tok')?.addEventListener('input', e => (state.wp500Token = e.target.value));
  document.querySelector('#wp-insecure')?.addEventListener('change', e => (state.wp500Insecure = e.target.checked));
  document.querySelector('#wp-warmup')?.addEventListener('click', sendWarmup);
  document.querySelector('#activate')?.addEventListener('click', async () => {
    try {
      await syncOutput(!state.active);
      state.active = !state.active;
      await refreshPjm();
      toast(state.active ? 'Live WP500 stream started' : 'Stream stopped');
    } catch (e) {
      toast(e.message);
    }
  });
  document.querySelector('#clear-log')?.addEventListener('click', async () => {
    await fetch('/api/pjm/ingest-log/clear', { method: 'POST' });
    await refreshPjm();
    toast('Ingest log cleared');
  });

  // Wire L5 Register & DB
  document.querySelector('#reg-scen')?.addEventListener('change', async e => {
    state.registerScenario = e.target.value;
    state.registerOffset = 0;
    await refreshRegister();
    renderPjmOps();
  });
  document.querySelector('#reg-refresh')?.addEventListener('click', async () => {
    await refreshRegister();
    renderPjmOps();
  });
  document.querySelector('#reg-prev')?.addEventListener('click', async () => {
    state.registerOffset = Math.max(0, state.registerOffset - 50);
    await refreshRegister();
    renderPjmOps();
  });
  document.querySelector('#reg-next')?.addEventListener('click', async () => {
    state.registerOffset += 50;
    await refreshRegister();
    renderPjmOps();
  });
  document.querySelector('#reg-clear')?.addEventListener('click', async () => {
    if (!confirm('Clear all generated rows from local SQLite register?')) return;
    await fetch('/api/pjm/register/clear', { method: 'POST' });
    state.registerOffset = 0;
    await refreshRegister();
    renderPjmOps();
    toast('Local SQLite register cleared');
  });

  if (state.pjmTab === 'l1') drawPjmChart();
}

function drawPjmChart() {
  const canvas = document.querySelector('#chart');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  const w = rect.width;
  const h = rect.height;
  const pad = { l: 50, r: 14, t: 16, b: 28 };
  const pts = state.pjmHistory.slice(-state.range);
  if (pts.length < 2) return;
  const data = pts.map(p => Number(p.load_mw));
  let min = Math.min(...data);
  let max = Math.max(...data, ALERT_LINE_MW + 1500);
  if (min === max) { min -= 100; max += 100; }
  const spread = max - min;
  min -= spread * 0.08;
  max += spread * 0.06;

  const px = i => pad.l + (i * (w - pad.l - pad.r)) / (data.length - 1);
  const py = v => pad.t + ((max - v) * (h - pad.t - pad.b)) / (max - min);

  c.font = '10px DM Sans';
  c.fillStyle = '#64748b';
  c.strokeStyle = '#1e293b';
  c.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const y = pad.t + ((h - pad.t - pad.b) * i) / 3;
    c.beginPath();
    c.moveTo(pad.l, y);
    c.lineTo(w - pad.r, y);
    c.stroke();
    c.fillText(fmt(max - ((max - min) * i) / 3), 3, y + 3);
  }

  // Warn (48k) & Critical (55k) reference lines
  c.save();
  c.setLineDash([4, 4]);
  c.strokeStyle = '#f59e0b88';
  c.beginPath();
  c.moveTo(pad.l, py(WARN_LINE_MW));
  c.lineTo(w - pad.r, py(WARN_LINE_MW));
  c.stroke();
  c.strokeStyle = '#ef5350';
  c.lineWidth = 1.4;
  c.beginPath();
  c.moveTo(pad.l, py(ALERT_LINE_MW));
  c.lineTo(w - pad.r, py(ALERT_LINE_MW));
  c.stroke();
  c.fillStyle = '#ef9a9a';
  c.fillText('55k MW Critical', w - pad.r - 82, Math.max(pad.t + 10, py(ALERT_LINE_MW) - 5));
  c.restore();

  // Muted ISA-101 actual load line (turns red only above 55k MW)
  c.beginPath();
  data.forEach((v, i) => (i ? c.lineTo(px(i), py(v)) : c.moveTo(px(i), py(v))));
  c.strokeStyle = data.at(-1) >= ALERT_LINE_MW ? '#ef5350' : data.at(-1) >= WARN_LINE_MW ? '#f59e0b' : '#94a3b8';
  c.lineWidth = 2;
  c.stroke();

  // Overlay WP500 predictions if present in ingestLog
  const predMap = new Map();
  for (const r of state.ingestStats?.rows || []) {
    if (r.wp500_pred_next_1h != null) predMap.set(r.timestamp_utc, r.wp500_pred_next_1h);
  }
  c.fillStyle = '#38bdf8';
  pts.forEach((p, i) => {
    const pv = predMap.get(p.timestamp_utc);
    if (typeof pv === 'number') {
      c.beginPath();
      c.arc(px(i), py(pv), 3, 0, Math.PI * 2);
      c.fill();
    }
  });

  // Latest marker
  c.beginPath();
  c.arc(px(data.length - 1), py(data.at(-1)), 4, 0, Math.PI * 2);
  c.fillStyle = data.at(-1) >= ALERT_LINE_MW ? '#ff8a80' : data.at(-1) >= WARN_LINE_MW ? '#fcd34d' : '#e2e8f0';
  c.fill();

  c.fillStyle = '#64748b';
  ['START', '25%', '50%', '75%', 'LATEST'].forEach((v, i) => c.fillText(v, pad.l + ((w - pad.l - pad.r) * i) / 4 - 12, h - 7));
}

// ============================================================================
// LEGACY WORKSPACE (Solar & Metro preserved cleanly)
// ============================================================================
function generate(x) {
  return Array.from({ length: 240 }, (_, i) => {
    let v = x.base + x.amplitude * (0.45 * Math.sin(i * 0.12) + 0.23 * Math.sin(i * 0.035) + 0.1 * Math.sin(i * 0.9));
    if (state.id === 'solar') v = Math.max(0, v * Math.max(0, Math.sin(((i % 24) / 24) * Math.PI)));
    if (state.id === 'metro') v += 0.15 * Math.sin(i * 0.4);
    return { time: i, value: v };
  });
}
function numericColumns(data) {
  return data.columns.filter(c => data.rows.slice(0, 30).some(r => r[c] !== '' && Number.isFinite(Number(r[c]))));
}
function timeColumn(data) {
  return data.columns.find(c => /date|time|timestamp/i.test(c));
}
function series() {
  const x = catalog[state.id];
  if(!state.data && state.physicsHistory.length && (state.id==='solar'||state.id==='metro'))return state.physicsHistory.map((r,i)=>({time:i,value:Number(r.channels[state.parameter])})).filter(p=>Number.isFinite(p.value));
  if (state.data && state.selectedColumn) {
    const t = timeColumn(state.data);
    return state.data.rows
      .map((r, i) => ({ time: t ? r[t] : i, value: Number(r[state.selectedColumn]) }))
      .filter(p => Number.isFinite(p.value))
      .slice(-Math.max(48, state.range * 10));
  }
  return generate(x).slice(-Math.max(48, state.range));
}
function scenarioFactor() {
  if(state.id==='solar'||state.id==='metro')return 1;
  const index = catalog[state.id].scenarios.findIndex(s => s.name === state.injectedScenario);
  return [1, 1.17, 0.82, 1.32][index] || 1;
}
function legacyDetails() {
  const id = state.id;
  const host = location.hostname;
  const rows = {
    'REST API': [['Endpoint', `${location.origin}/api/telemetry/${id}`], ['Method', 'GET · current JSON telemetry'], ['Cadence', '1 Hz']],
    'TCP/IP': [['Host', host], ['Port', '4174'], ['Format', 'Newline-delimited JSON · 1 Hz']],
    MQTT: [['Broker', `mqtt://${host}:1883`], ['Topic', `mastertwinex/${id}/telemetry`], ['QoS', '0 · 1 Hz']],
    WebSocket: [['URL', `${location.protocol === 'https:' ? 'wss' : 'ws'}://${host}${location.port ? ':' + location.port : ''}/ws/${id}`], ['Format', 'JSON messages · 1 Hz']],
  };
  return `<div class="detail-box"><h4>${state.protocol} TELEMETRY</h4>${(rows[state.protocol] || []).map(([k, v]) => `<div class="detail-row">${k.toUpperCase()}<strong>${esc(v)}</strong></div>`).join('')}</div>`;
}
function renderLegacy() {
  const x = catalog[state.id];
  const values = series();
  const current = (values.at(-1)?.value || 0) * scenarioFactor();
  const mean = (values.reduce((a, b) => a + b.value, 0) / Math.max(1, values.length)) * scenarioFactor();
  const peak = Math.max(...values.map(v => v.value)) * scenarioFactor();
  document.querySelector('#selected-brand').innerHTML = `<span>${x.icon}</span>${x.name}`;
  document.querySelector('#selected-brand').classList.remove('hidden');
  const params = state.data ? state.columns : x.parameters;
  app.innerHTML = `<div class="workspace">
    <aside class="side">
      <button class="back" id="back">← &nbsp; ALL INSTRUMENTS</button>
      <div class="instrument-label"><span class="emoji">${x.icon}</span><div><b>${x.name}</b><small>${x.owner}</small></div></div>
      <div class="side-heading">DATA PARAMETERS</div>
      <div id="parameters">${params.map(p => `<button class="parameter ${p === state.parameter ? 'active' : ''}" data-param="${esc(p)}"><span>◈ &nbsp; ${esc(p)}</span><i>›</i></button>`).join('')}</div>
      <div class="side-heading">DATA SOURCE</div>
      <div class="data-source">${state.mode === 'demo' ? 'Illustrative demo series' : state.mode === 's3' ? 'S3 prepared CSV' : 'Uploaded CSV'}<br>${state.data ? `${state.data.totalRows.toLocaleString()} source rows · ${state.data.rows.length.toLocaleString()} loaded` : esc(x.dataset)}</div>
      <label class="upload">↑ &nbsp; UPLOAD CSV<input type="file" id="upload" accept=".csv,text/csv"></label>
      <button class="small-btn" id="load-s3" style="margin-top:8px;width:100%">LOAD FROM S3</button>
    </aside>
    <section class="workspace-main">
      <div class="breadcrumbs">INSTRUMENTS &nbsp; / &nbsp; <span>${x.name.toUpperCase()}</span></div>
      <div class="work-title"><div><h1>${x.name}</h1><p>${x.description}</p></div><span class="status-pill ${state.mode === 'demo' ? 'demo' : ''}">${state.mode === 'demo' ? '● ENGINEERING SIMULATION' : '● MEASURED DATA'}</span></div>
      <div class="metrics">
        <div class="metric"><div class="metric-label">CURRENT VALUE</div><div class="metric-value">${fmt(current)}</div><div class="metric-sub">${state.data ? esc(state.parameter) : esc(state.physicsSnapshot?.units?.[state.parameter]||x.unit)}</div></div>
        <div class="metric"><div class="metric-label">PERIOD AVERAGE</div><div class="metric-value">${fmt(mean)}</div><div class="metric-sub">Selected window</div></div>
        <div class="metric"><div class="metric-label">${state.model ? 'NEXT POINT FORECAST' : 'PERIOD PEAK'}</div><div class="metric-value">${fmt(state.model ? state.model.forecast * scenarioFactor() : peak)}</div><div class="metric-sub">${state.model ? `Holdout MAE ${fmt(state.model.mae)}` : 'Observed maximum'}</div></div>
        <div class="metric"><div class="metric-label">MODEL STATE</div><div class="metric-value" style="font-size:16px;margin-top:12px">${esc(state.injectedScenario || 'Baseline')}</div><div class="metric-sub">${state.injectedScenario ? 'Scenario injected' : 'Awaiting scenario injection'}</div></div>
      </div>
      <div class="main-grid">
        <div class="panel chart-panel"><div class="panel-head"><div><h3>${esc(state.parameter)} telemetry</h3><div class="panel-note">${state.mode === 'demo' ? `Engineering simulation · ${esc(state.physicsSnapshot?.operating_state||'starting')} · 1 sec = ${state.id==='solar'?'5':'1'} sim min` : 'Measured data replay'}</div></div><div class="chart-controls">${[48, 96, 240].map(n => `<button data-range="${n}" class="${state.range === n ? 'active' : ''}">${n === 240 ? 'ALL' : n + ' PT'}</button>`).join('')}</div></div><div class="chart-wrap"><canvas id="chart"></canvas></div></div>
        <div class="panel"><div class="panel-head"><h3>Instrument diagram</h3><span class="panel-note">SENSOR MAP</span></div><div class="twin-stage"><span class="twin-object">${instrumentGraphic(state.id)}</span></div></div>
        <div class="panel"><div class="panel-head"><h3>Model scenarios</h3><span class="panel-note">${x.scenarios.length} AVAILABLE</span></div><div class="scenario-list">${x.scenarios.map(s => `<button class="scenario ${s.name === state.scenario ? 'active' : ''}" data-scenario="${esc(s.name)}"><span>${esc(s.name)}</span><small>${s.name === state.injectedScenario ? 'INJECTED' : s.name === state.scenario ? 'SELECTED' : 'SELECT →'}</small></button>`).join('')}</div><button class="activate inject" id="inject-scenario">INJECT SCENARIO →</button></div>
        <div class="panel chart-panel"><div class="panel-head"><h3>Physics & operating signals</h3><span class="panel-note">${state.id==='solar'?'DATA-FITTED RATINGS · ASSUMED TEMP COEFFICIENT':'ASSUMED EQUIPMENT RATINGS · CALIBRATION PENDING'}</span></div>${state.id==='solar'?`<label class="field-label">Plant / inverter model <select class="select" id="solar-plant"><option value="1" ${state.physicsSnapshot?.plant===1?'selected':''}>Plant 1</option><option value="2" ${state.physicsSnapshot?.plant===2?'selected':''}>Plant 2</option></select></label>`:''}<div class="physics-signals">${Object.entries(state.physicsSnapshot?.channels||{}).map(([k,v])=>`<div><small>${esc(k)}</small><b>${fmt(v)} ${esc(state.physicsSnapshot?.units?.[k]||'')}</b></div>`).join('')}</div><p class="notice">${state.id==='solar'?`Cell heat balance → DC power → inverter clipping. Estimated AC rating ${fmt(state.physicsSnapshot?.assumptions?.acRatedKw)} kW per inverter. Holdout MAE ${fmt(state.physicsSnapshot?.calibration?.holdout_daylight?.mae_kw)} kW, R² ${fmt(state.physicsSnapshot?.calibration?.holdout_daylight?.r2,3)}${state.physicsSnapshot?.plant===2?' · Plant 2 fit is poor; not validated.':''}.`:'Receiver mass balance → load/unload pressure control → motor current and oil thermal response.'}</p></div>
      </div>
    </section>
    <aside class="side right">
      <div class="side-heading">OUTPUT PROTOCOL</div>
      <select class="select" id="protocol">${['REST API', 'TCP/IP', 'MQTT', 'WebSocket'].map(p => `<option ${p === state.protocol ? 'selected' : ''}>${p}</option>`).join('')}</select>
      <button class="activate" id="activate">${state.active ? 'DEACTIVATE OUTPUT' : 'ACTIVATE OUTPUT'}</button>
      <div id="output-details">${state.active ? legacyDetails() : ''}</div>
    </aside>
  </div>`;

  document.querySelector('#back').onclick = landing;
  document.querySelectorAll('[data-param]').forEach(b => (b.onclick = () => { state.parameter = b.dataset.param; state.selectedColumn = state.data ? state.parameter : null; fitModel(); renderLegacy(); }));
  document.querySelectorAll('[data-scenario]').forEach(b => (b.onclick = () => { state.scenario = b.dataset.scenario; renderLegacy(); }));
  document.querySelector('#inject-scenario').onclick = async () => { try { const scenario=catalog[state.id].scenarios.find(s=>s.name===state.scenario);const r=await fetch(`/api/physics/${state.id}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({scenario:scenario.id})});if(!r.ok)throw Error('Scenario injection failed');state.injectedScenario=state.scenario;state.physicsSnapshot=await r.json();state.physicsHistory.push(state.physicsSnapshot);if(state.active)await syncOutput(true);renderLegacy();}catch(e){toast(e.message)} };
  document.querySelectorAll('[data-range]').forEach(b => (b.onclick = () => { state.range = Number(b.dataset.range); renderLegacy(); }));
  document.querySelector('#protocol').onchange = e => { if (state.active) syncOutput(false); state.protocol = e.target.value; state.active = false; renderLegacy(); };
  document.querySelector('#activate').onclick = async () => { try { await syncOutput(!state.active); state.active = !state.active; renderLegacy(); } catch (e) { toast(e.message); } };
  document.querySelector('#upload').onchange = upload;
  document.querySelector('#load-s3').onclick = loadS3;
  if(state.id==='solar')document.querySelector('#solar-plant').onchange=async e=>{const plant=Number(e.target.value);const r=await fetch('/api/physics/solar',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({plant})});if(!r.ok){toast('Could not change plant');return}state.physicsHistory=[];state.physicsSnapshot=await r.json();state.physicsHistory.push(state.physicsSnapshot);renderLegacy()};
  drawLegacyChart();
}
function drawLegacyChart() {
  const canvas = document.querySelector('#chart');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  const w = rect.width;
  const h = rect.height;
  const pad = { l: 43, r: 14, t: 16, b: 28 };
  const data = series().slice(-state.range).map(d => d.value * scenarioFactor());
  if (data.length < 2) return;
  let min = Math.min(...data);
  let max = Math.max(...data);
  if (min === max) { min -= 1; max += 1; }
  const spread = max - min;
  min -= spread * 0.12;
  max += spread * 0.12;
  const px = i => pad.l + (i * (w - pad.l - pad.r)) / (data.length - 1);
  const py = v => pad.t + ((max - v) * (h - pad.t - pad.b)) / (max - min);
  c.beginPath();
  data.forEach((v, i) => (i ? c.lineTo(px(i), py(v)) : c.moveTo(px(i), py(v))));
  c.strokeStyle = '#48d8c4';
  c.lineWidth = 2;
  c.stroke();
}

function multiCtx() {
  return { app, state, esc, fmt, landing, syncOutput, toast };
}

function renderMetroOps() {
  const s = state.metro.summary;
  const ing = state.metro.ingestStats;
  const latest = s?.latest || {};
  const rows = (ing?.rows || []).slice().reverse().slice(0, 25);
  const leakOpen = Boolean(ing?.leak_01_open);
  const score = ing?.last_anomaly_score;
  const health = ing?.health || 'IDLE';
  const healthCls = health === 'OK' ? 'ok' : health === 'IDLE' ? 'muted' : 'crit';
  const scenList = s?.scenarios || catalog.metro.scenarios;
  const activeScenId = s?.active_scenario?.id || 'normal';
  const activeParam = catalog.metro.parameters.includes(state.parameter) ? state.parameter : 'Reservoirs';
  const sigPairs = catalog.metro.parameters.map(k => [k, latest[k]]);

  document.querySelector('#selected-brand').innerHTML = `<span>${catalog.metro.icon}</span>${catalog.metro.name}`;
  document.querySelector('#selected-brand').classList.remove('hidden');

  app.innerHTML = `<div class="workspace pjm-ops-shell">
    <aside class="side">
      <button class="back" id="back">← &nbsp; ALL INSTRUMENTS</button>
      <div class="instrument-label"><span class="emoji">${catalog.metro.icon}</span><div><b>APU-01 Compressor</b><small>MetroPT-3 · 1s/60s avg</small></div></div>
      <div class="side-heading">SIGNAL TRACE</div>
      <div id="metro-params">${catalog.metro.parameters.map(p => `<button class="parameter ${p === activeParam ? 'active' : ''}" data-mparam="${esc(p)}"><span>${esc(p)}</span><i>${latest[p] != null ? fmt(latest[p], 2) : '—'}</i></button>`).join('')}</div>
      <div class="side-heading">EXPORT</div>
      <a class="small-btn" href="/api/metro/export.jsonl?n=1000" download="metro_apu01_generated.jsonl" style="display:block;text-decoration:none;text-align:center;margin-bottom:8px">EXPORT JSONL</a>
      <button class="small-btn" id="metro-step-60" style="width:100%;margin-bottom:8px">ADVANCE +60 MIN</button>
      <button class="small-btn" id="metro-reset" style="width:100%">RESET TWIN</button>
    </aside>
    <section class="workspace-main pjm-ops-main">
      <div class="breadcrumbs">INSTRUMENTS &nbsp; / &nbsp; <span>METROPT-3 COMPRESSOR (APU-01)</span></div>
      <div class="work-title"><div><h1>MetroPT-3 APU-01 Physics Twin</h1><p>15 real signals · COMP/MPG active-low, DV_eletric active-high · offline &amp; WP500 ingest ready.</p></div><span class="status-pill">${esc(latest.operating_state || 'READY')}</span></div>

      ${leakOpen ? `<div class="isa-alarm crit"><b>[ALARM] LEAK-01</b> — Leak score crossed 0.9984 for ${ing?.consecutive_anomalies} consecutive minutes. <span>Action: Check the air circuit and drain valve.</span></div>` : ing?.health === 'INGEST_AUTH_FAIL' ? `<div class="isa-alarm crit"><b>[AUTH] INGEST_AUTH_FAIL</b> — WP500 rejected bearer token (401/403). Stream stopped safely.</div>` : ing?.health === 'INGEST_REJECTED_422' ? `<div class="isa-alarm high"><b>[FEED] INGEST_REJECTED_422</b> — ${esc(ing.last_error || '')}</div>` : `<div class="isa-alarm ok"><b>NORMAL</b> — No active LEAK-01 alert. Alert line: 0.9984 (opens after 3 bad results).</div>`}

      <div class="isa-kpi-grid" style="margin-top:12px">
        <div class="isa-card ${latest.LPS > 0 ? 'crit' : 'ok'}">
          <div class="isa-label">AIR TANK (RESERVOIRS)</div>
          <div class="isa-val">${latest.Reservoirs != null ? fmt(latest.Reservoirs, 2) : '—'} <small>bar</small></div>
          <div class="isa-sub">TP2: ${latest.TP2 != null ? fmt(latest.TP2, 2) : '—'} · H1: ${latest.H1 != null ? fmt(latest.H1, 2) : '—'} · LPS: ${latest.LPS ?? '—'}</div>
        </div>
        <div class="isa-card ${leakOpen ? 'crit' : score != null && score >= 0.9984 ? 'high' : 'ok'}">
          <div class="isa-label">LEAK SCORE (WP500)</div>
          <div class="isa-val">${score != null ? score.toFixed(4) : '—'}</div>
          <div class="isa-sub">Threshold: 0.9984 · Consec: <b>${ing?.consecutive_anomalies ?? 0}</b> · LEAK-01: <b>${leakOpen ? 'OPEN' : 'OK'}</b></div>
        </div>
        <div class="isa-card ${(latest.Oil_temperature ?? 0) > 76.3 ? 'high' : 'ok'}">
          <div class="isa-label">OIL TEMP / CURRENT</div>
          <div class="isa-val">${latest.Oil_temperature != null ? fmt(latest.Oil_temperature, 1) : '—'} <small>°C</small></div>
          <div class="isa-sub">Motor: ${latest.Motor_current != null ? fmt(latest.Motor_current, 2) : '—'} A · Duty: ${Math.round((latest.duty_cycle ?? 0) * 100)}%</div>
        </div>
        <div class="isa-card ${healthCls}">
          <div class="isa-label">WP500 FEED HEALTH</div>
          <div class="isa-val" style="font-size:18px">${esc(health)}</div>
          <div class="isa-sub">OK: <b>${ing?.accepted ?? 0}</b> · 422: <b>${ing?.rejected_422 ?? 0}</b> · Auth: <b>${ing?.auth_errors ?? 0}</b></div>
          <div class="isa-sub">Latency: <b>${ing?.avg_latency_ms != null ? ing.avg_latency_ms + ' ms' : '—'}</b></div>
        </div>
      </div>

      <div class="panel" style="margin-top:14px">
        <div class="panel-head"><h3>APU-01 isometric schematic</h3><span class="panel-note">${leakOpen ? 'LEAK-01 OPEN' : esc(latest.operating_state || 'NORMAL')}</span></div>
        <div class="twin-stage pjm-iso-stage"><span class="twin-object pjm-iso-obj">${instrumentGraphic('metro', latest, { leakOpen })}</span></div>
        <div class="twin-caption">Motor → V-twin compressor → Air cooler → Dual dryer towers → FRL → Air reservoir tank → Control cabinet.</div>
      </div>

      <div class="isa-two-col" style="margin-top:14px">
        <div class="panel">
          <div class="panel-head"><h3>${esc(activeParam)} trace</h3><span class="panel-note">LAST ${state.metro.history.length} SIM MIN</span></div>
          <div class="chart-wrap"><canvas id="chart"></canvas></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Scenarios</h3><span class="panel-note">LEAK ${latest.leak_flow_m3_min ?? '0.02'} m³/min</span></div>
          <div class="scenario-list">${scenList.map(sc => `<button class="scenario ${sc.id === activeScenId ? 'active' : ''}" data-mscen="${esc(sc.id)}"><span>${esc(sc.name)}</span><small>${sc.id === activeScenId ? 'ACTIVE' : 'APPLY'}</small></button>`).join('')}</div>
        </div>
      </div>

      <div class="isa-two-col" style="margin-top:14px">
        <div class="panel">
          <div class="panel-head"><h3>WP500 HTTP Ingest (15 flat signals)</h3><span class="panel-note">BATCH ${state.metro.batchSize} MIN/S</span></div>
          <label class="field-label" for="m-url">Device URL</label>
          <input class="select" id="m-url" value="${esc(state.metro.url)}" placeholder="https://192.168.1.37:8443">
          <label class="field-label" for="m-slot">Slot ID</label>
          <input class="select" id="m-slot" value="${esc(state.metro.slot)}" placeholder="slot_apu_01_air_leak_detector">
          <label class="field-label" for="m-tok">Ingest token ${state.envTokenSet ? '(env set — optional)' : '(in-memory only, never saved)'}</label>
          <input class="select" id="m-tok" type="password" value="${esc(state.metro.token)}" placeholder="Paste bearer token">
          <label class="field-label" for="m-speed">Stream speed: <b id="m-speed-lbl">${state.metro.batchSize}</b> sim min/s</label>
          <input type="range" id="m-speed" min="1" max="20" step="1" value="${state.metro.batchSize}" class="isa-slider">
          <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#94a3b8;margin:8px 0">
            <input type="checkbox" id="m-insecure" ${state.metro.insecure ? 'checked' : ''}> Accept self-signed cert
          </label>
          <div style="display:flex;gap:8px">
            <button class="small-btn" id="m-warmup" style="flex:1">SEND 360-MIN WARM-UP BURST</button>
            <button class="activate" id="m-activate" style="flex:1;margin-top:0">${state.active ? 'STOP STREAM' : 'START LIVE STREAM'}</button>
          </div>
          ${state.metro.lastStatus ? `<div class="notice">${esc(state.metro.lastStatus)}</div>` : ''}
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Live 15-signal readout</h3><span class="panel-note">${esc(latest.timestamp_utc || '—')}</span></div>
          <div class="physics-signals" style="grid-template-columns:repeat(3,minmax(0,1fr))">${sigPairs.map(([k, v]) => `<div><small>${esc(k)}</small><b>${v != null ? fmt(v, 3) : '—'}</b></div>`).join('')}</div>
        </div>
      </div>

      <div class="panel" style="margin-top:14px">
        <div class="panel-head"><h3>Recent Metro ingest log (${ing?.count ?? 0})</h3><div style="display:flex;gap:8px"><a class="small-btn" href="/api/metro/ingest-log.csv" download="metro_wp500_ingest_log.csv" style="text-decoration:none">EXPORT INGEST CSV</a><button class="small-btn" id="m-clear-log">CLEAR</button></div></div>
        <div style="overflow-x:auto">
          <table class="isa-table">
            <thead><tr><th>Timestamp (UTC)</th><th>Scenario</th><th>Leak m³/m</th><th>Res bar</th><th>DV_p</th><th>Oil °C</th><th>I A</th><th>COMP/DV_e</th><th>Score</th><th>Anom</th><th>HTTP</th></tr></thead>
            <tbody>${rows.length ? rows.map(r => `<tr>
              <td>${esc(r.timestamp_utc)}</td><td>${esc(r.scenario)}</td><td>${r.leak_flow_m3_min ?? '—'}</td>
              <td>${r.Reservoirs != null ? fmt(r.Reservoirs, 2) : '—'}</td><td>${r.DV_pressure != null ? fmt(r.DV_pressure, 2) : '—'}</td>
              <td>${r.Oil_temperature != null ? fmt(r.Oil_temperature, 1) : '—'}</td><td>${r.Motor_current != null ? fmt(r.Motor_current, 2) : '—'}</td>
              <td>${r.COMP ?? '—'}/${r.DV_eletric ?? '—'}</td>
              <td>${r.anomaly_score != null ? r.anomaly_score.toFixed(4) : '—'}</td>
              <td class="${r.is_anomaly ? 'bad' : 'good'}">${r.is_anomaly == null ? '—' : r.is_anomaly ? 'YES' : 'no'}</td>
              <td class="${r.http_status >= 400 || r.http_status === 0 ? 'bad' : 'good'}">${r.http_status}</td>
            </tr>`).join('') : '<tr><td colspan="11" style="color:#64748b">No Metro ingest calls recorded yet.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    </section>
  </div>`;

  document.querySelector('#back').onclick = landing;
  document.querySelectorAll('[data-mparam]').forEach(b => (b.onclick = () => { state.parameter = b.dataset.mparam; renderMetroOps(); }));
  document.querySelectorAll('[data-mscen]').forEach(b => (b.onclick = async () => {
    try {
      const r = await fetch('/api/metro/scenario', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenario: b.dataset.mscen }) });
      if (!r.ok) throw Error((await r.json()).error || 'Scenario failed');
      await refreshMetro();
    } catch (e) { toast(e.message); }
  }));
  document.querySelector('#metro-step-60').onclick = async () => {
    await fetch('/api/metro/step', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ count: 60 }) });
    await refreshMetro();
  };
  document.querySelector('#metro-reset').onclick = async () => {
    await fetch('/api/metro/reset', { method: 'POST' });
    await refreshMetro();
  };
  document.querySelector('#m-url').oninput = e => (state.metro.url = e.target.value);
  document.querySelector('#m-slot').oninput = e => (state.metro.slot = e.target.value);
  document.querySelector('#m-tok').oninput = e => (state.metro.token = e.target.value);
  document.querySelector('#m-insecure').onchange = e => (state.metro.insecure = e.target.checked);
  document.querySelector('#m-speed').oninput = e => {
    state.metro.batchSize = Number(e.target.value);
    document.querySelector('#m-speed-lbl').textContent = e.target.value;
  };
  document.querySelector('#m-warmup').onclick = async () => {
    try {
      state.metro.lastStatus = 'Sending 360-min warm-up burst...';
      renderMetroOps();
      const r = await fetch('/api/wp500/send-warmup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ instrument: 'metro', deviceUrl: state.metro.url, slotId: state.metro.slot, token: state.metro.token, insecure: state.metro.insecure, count: 360 }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Warm-up failed');
      state.metro.lastStatus = `Sent ${d.sent} min · HTTP ${d.wp500_status} · ${d.latency_ms ?? '?'} ms`;
      await refreshMetro();
    } catch (e) {
      state.metro.lastStatus = `Error: ${e.message}`;
      renderMetroOps();
      toast(e.message);
    }
  };
  document.querySelector('#m-activate').onclick = async () => {
    try {
      const next = !state.active;
      const r = await fetch('/api/output/metro', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          active: next,
          protocol: 'WP500 Ingest',
          deviceUrl: state.metro.url,
          slotId: state.metro.slot,
          token: state.metro.token,
          insecure: state.metro.insecure,
          batchSize: state.metro.batchSize,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Could not configure Metro output');
      state.active = Boolean(d.active);
      await refreshMetro();
    } catch (e) { toast(e.message); }
  };
  document.querySelector('#m-clear-log').onclick = async () => {
    await fetch('/api/metro/ingest-log/clear', { method: 'POST' });
    await refreshMetro();
  };

  const canvas = document.querySelector('#chart');
  if (canvas && state.metro.history.length >= 2) {
    const rect = canvas.getBoundingClientRect();
    const dpr = devicePixelRatio || 1;
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    const c = canvas.getContext('2d');
    c.scale(dpr, dpr);
    const w = rect.width;
    const h = rect.height;
    const pad = { l: 43, r: 14, t: 16, b: 24 };
    const data = state.metro.history.map(r => Number(r[activeParam])).filter(Number.isFinite);
    if (data.length >= 2) {
      let min = Math.min(...data);
      let max = Math.max(...data);
      if (min === max) { min -= 0.5; max += 0.5; }
      const sp = max - min;
      min -= sp * 0.12;
      max += sp * 0.12;
      const px = i => pad.l + (i * (w - pad.l - pad.r)) / (data.length - 1);
      const py = v => pad.t + ((max - v) * (h - pad.t - pad.b)) / (max - min);
      c.beginPath();
      data.forEach((v, i) => (i ? c.lineTo(px(i), py(v)) : c.moveTo(px(i), py(v))));
      c.strokeStyle = '#48d8c4';
      c.lineWidth = 2;
      c.stroke();
      c.fillStyle = '#64748b';
      c.font = '10px DM Sans';
      c.fillText(fmt(max, 2), 3, pad.t + 6);
      c.fillText(fmt(min, 2), 3, h - pad.b);
    }
  }
}

async function refreshMetro() {
  if (state.id !== 'metro') return;
  try {
    const [sRes, hRes, stRes, logRes] = await Promise.all([
      fetch('/api/metro/twin', { cache: 'no-store' }),
      fetch('/api/metro/history?n=360', { cache: 'no-store' }),
      fetch('/api/output/metro', { cache: 'no-store' }),
      fetch('/api/metro/ingest-log?limit=200', { cache: 'no-store' }),
    ]);
    state.metro.summary = await sRes.json();
    state.metro.history = (await hRes.json()).rows || [];
    const st = await stRes.json();
    state.envTokenSet = Boolean(st.envTokenSet);
    state.active = Boolean(st.active);
    if (st.batchSize) state.metro.batchSize = st.batchSize;
    state.metro.ingestStats = await logRes.json();
    if (st.lastIngest) {
      state.metro.lastStatus = st.lastIngest.error
        ? `Err: ${st.lastIngest.error}`
        : `HTTP ${st.lastIngest.status} · batch ${st.lastIngest.batch ?? 1} · ${st.lastIngest.latencyMs ?? '?'} ms`;
    }
    if (!isUiBusy()) renderMetroOps();
  } catch (e) {
    toast(`Metro twin refresh error: ${e.message}`);
  }
}

function render() {
  if (state.id === 'pjm') return renderPjmOps();
  if (state.id === 'metro') return renderMetroOps();
  if (state.id === 'esp') return renderEspWorkspace(multiCtx());
  if (state.id === 'srp') return renderSrpWorkspace(multiCtx());
  return renderLegacy();
}

async function sendWarmup() {
  try {
    state.wp500LastStatus = 'Sending 25-hr warm-up burst...';
    renderPjmOps();
    const r = await fetch('/api/wp500/send-warmup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deviceUrl: state.wp500Url,
        slotId: state.wp500Slot,
        token: state.wp500Token,
        insecure: state.wp500Insecure,
        count: 25,
      }),
    });
    const d = await r.json();
    if (!r.ok) throw Error(d.error || 'Warm-up failed');
    state.wp500LastStatus = `Sent ${d.sent} rows · HTTP ${d.wp500_status} · ${d.latency_ms ?? '?'} ms · ${d.wp500_reply?.status || ''}`;
    await refreshPjm();
    toast(`Warm-up burst sent (HTTP ${d.wp500_status})`);
  } catch (e) {
    state.wp500LastStatus = `Error: ${e.message}`;
    renderPjmOps();
    toast(e.message);
  }
}

async function syncOutput(active, wellId = null) {
  const meta = catalog[state.id] || multiCatalog[state.id];
  const scenObj = (meta.scenarios || []).find(s => s.name === state.injectedScenario);
  const body = {
    active,
    protocol: state.protocol,
    mode: state.mode,
    wellId: wellId || (state.id === 'esp' ? state.esp.selectedWell : state.id === 'srp' ? state.srp.selectedWell : null),
    parameter: state.parameter,
    unit: state.data ? 'source units' : meta.unit,
    scenario: state.id === 'pjm' ? (state.pjmSummary?.active_scenario?.id || scenObj?.id || 'normal') : scenObj?.id,
    scenarioIndex: (meta.scenarios || []).findIndex(s => s.name === state.injectedScenario),
    values: state.data ? series().map(p => p.value) : [],
    deviceUrl: state.wp500Url,
    slotId: state.wp500Slot,
    token: state.wp500Token,
    insecure: state.wp500Insecure,
  };
  const response = await fetch(`/api/output/${state.id}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'Could not configure output');
  return result;
}

function parseCsv(text, maxRows = 3000) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean);
  function parse(line) {
    const cells = []; let v = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (q && line[i + 1] === '"') { v += '"'; i++; } else q = !q; }
      else if (ch === ',' && !q) { cells.push(v); v = ''; }
      else v += ch;
    }
    cells.push(v); return cells;
  }
  const columns = parse(lines[0]);
  const dataLines = lines.slice(1);
  const start = Math.max(0, dataLines.length - maxRows);
  const rows = [];
  for (let i = start; i < dataLines.length; i++) {
    const vals = parse(dataLines[i]);
    if (vals.length === columns.length) rows.push(Object.fromEntries(columns.map((k, j) => [k, vals[j]])));
  }
  return { columns, rows, totalRows: dataLines.length };
}
function fitModel() {
  state.model = null;
  state.physicsHistory=[];
  state.physicsSnapshot=null;
  if (!state.data || !state.selectedColumn) return;
  const y = series().map(p => p.value);
  if (y.length < 20) return;
  const split = Math.max(10, Math.floor(y.length * 0.8));
  const pairs = y.slice(1, split).map((v, i) => [y[i], v]);
  const mx = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
  const my = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
  const den = pairs.reduce((s, p) => s + (p[0] - mx) ** 2, 0);
  const slope = den ? pairs.reduce((s, p) => s + (p[0] - mx) * (p[1] - my), 0) / den : 0;
  const intercept = my - slope * mx;
  const errors = y.slice(split).map((v, i) => Math.abs(v - (intercept + slope * y[split + i - 1])));
  state.model = { forecast: intercept + slope * y.at(-1), mae: errors.reduce((a, b) => a + b, 0) / errors.length };
}
async function upload(e) {
  const file = e.target.files[0]; if (!file) return;
  try {
    const data = parseCsv(await file.text());
    const cols = numericColumns(data);
    if (!cols.length) { toast('No numeric columns found'); return; }
    state.data = data; state.mode = 'upload'; state.columns = cols; state.parameter = cols[0]; state.selectedColumn = cols[0];
    fitModel(); render();
  } catch (err) { toast(err.message); }
}
async function loadS3() {
  try {
    const r = await fetch(`/api/dataset/${state.id}`);
    const data = await r.json();
    if (!r.ok) throw Error(data.error);
    const cols = numericColumns(data);
    state.data = data; state.mode = 's3'; state.columns = cols; state.parameter = cols[0]; state.selectedColumn = cols[0];
    fitModel(); render();
  } catch (e) { toast(e.message); }
}

async function refreshRegister() {
  try {
    const q = new URLSearchParams({ limit: '50', offset: String(state.registerOffset) });
    if (state.registerScenario) q.set('scenario', state.registerScenario);
    const [rRes, aRes] = await Promise.all([
      fetch(`/api/pjm/register?${q.toString()}`),
      fetch('/api/pjm/register/activity?limit=100'),
    ]);
    state.registerData = await rRes.json();
    state.registerActivity = (await aRes.json()).rows || [];
  } catch (e) {
    toast(`Register refresh error: ${e.message}`);
  }
}

async function refreshPjm() {
  if (state.id !== 'pjm') return;
  try {
    const [sRes, hRes, stRes, logRes] = await Promise.all([
      fetch('/api/pjm/twin'),
      fetch('/api/pjm/history?n=168'),
      fetch('/api/output/pjm'),
      fetch('/api/pjm/ingest-log?limit=200'),
    ]);
    state.pjmSummary = await sRes.json();
    state.pjmHistory = (await hRes.json()).rows || [];
    const st = await stRes.json();
    state.envTokenSet = Boolean(st.envTokenSet);
    state.active = Boolean(st.active);
    state.ingestStats = await logRes.json();
    if (st.lastIngest) {
      state.wp500LastStatus = st.lastIngest.error
        ? `Err: ${st.lastIngest.error}`
        : `HTTP ${st.lastIngest.status} · ${st.lastIngest.latencyMs ?? '?'} ms · ${st.lastIngest.reply?.status || 'OK'}`;
    }
    if (state.pjmSummary?.weather_override) {
      state.tempOffsetC = state.pjmSummary.weather_override.temp_offset_c ?? 0;
      state.cloudCoverPct = state.pjmSummary.weather_override.cloud_cover_pct ?? 0;
      state.largeLoadGrowthPct = state.pjmSummary.weather_override.large_load_growth_pct ?? 0;
    }
    if (state.pjmTab === 'l5') await refreshRegister();
    renderPjmOps();
  } catch (e) {
    toast(`PJM twin refresh error: ${e.message}`);
  }
}

function toast(message) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  document.body.append(el);
  setTimeout(() => el.remove(), 5000);
}

function isUiBusy() {
  if (document.querySelector('dialog[open]')) return true;
  const el = document.activeElement;
  if (!el) return false;
  return ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName);
}

async function openTwin(id) {
  stopPolling();
  state.id = id;
  const meta = catalog[id] || multiCatalog[id];
  state.parameter = meta.parameters[0];
  state.scenario = meta.scenarios[0].name;
  state.range = id === 'pjm' ? 72 : 48;
  state.protocol = id === 'pjm' ? 'WP500 Ingest' : 'REST API';
  state.active = false;
  state.data = null;
  state.mode = id === 'pjm' ? 'calibrated' : 'demo';
  state.columns = [];
  state.selectedColumn = null;
  state.model = null;
  state.pjmTab = 'l1';
  state.injectedScenario = id === 'pjm' ? 'Normal Grid' : null;
  render();
  if (id === 'pjm') {
    await refreshPjm();
    state.pollTimer = setInterval(() => {
      if (state.active && state.id === 'pjm') refreshPjm();
    }, 1500);
  } else if (id === 'metro') {
    await refreshMetro();
    state.pollTimer = setInterval(() => {
      if (state.active && state.id === 'metro') refreshMetro();
    }, 1500);
  } else if (id === 'esp') {
    const refreshEsp = async () => {
      if (state.id !== 'esp') return;
      try {
        const [stRes, detRes, outRes] = await Promise.all([
          fetch('/api/esp/status', { cache: 'no-store' }),
          fetch(`/api/esp/wells/${encodeURIComponent(state.esp.selectedWell)}/detail`, { cache: 'no-store' }),
          fetch('/api/output/esp', { cache: 'no-store' }),
        ]);
        if (stRes.ok) state.esp.status = await stRes.json();
        if (detRes.ok) state.esp.detail = await detRes.json();
        if (outRes.ok) {
          const out = await outRes.json();
          state.active = Boolean(out.active);
          if (out.protocol) state.protocol = out.protocol;
        }
        if (!isUiBusy()) renderEspWorkspace(multiCtx());
      } catch (_) {}
    };
    await refreshEsp();
    state.pollTimer = setInterval(refreshEsp, 1000);
  } else if (id === 'srp') {
    try {
      const [flRes, refRes, outRes] = await Promise.all([
        fetch('/api/srp/fleet', { cache: 'no-store' }),
        fetch('/api/srp/references', { cache: 'no-store' }),
        fetch('/api/output/srp', { cache: 'no-store' }),
      ]);
      if (flRes.ok) state.srp.fleet = await flRes.json();
      if (refRes.ok) state.srp.references = (await refRes.json()).cards || [];
      if (outRes.ok) {
        const out = await outRes.json();
        state.active = Boolean(out.active);
        if (out.protocol) state.protocol = out.protocol;
      }
    } catch (_) {}
    const refreshSrp = async () => {
      if (state.id !== 'srp') return;
      try {
        const detRes = await fetch(`/api/srp/wells/${encodeURIComponent(state.srp.selectedWell)}/detail`, { cache: 'no-store' });
        if (detRes.ok) state.srp.detail = await detRes.json();
        if (!isUiBusy()) renderSrpWorkspace(multiCtx());
      } catch (_) {}
    };
    await refreshSrp();
    state.pollTimer = setInterval(refreshSrp, 350);
  }
  else {const poll=async()=>{if(state.id!==id)return;try{const r=await fetch(`/api/physics/${id}`,{cache:'no-store'});if(!r.ok)return;const snapshot=await r.json();if(state.physicsSnapshot?.timestamp===snapshot.timestamp)return;state.physicsSnapshot=snapshot;state.physicsHistory.push(snapshot);if(state.physicsHistory.length>240)state.physicsHistory.shift();if(state.mode==='demo')renderLegacy()}catch(e){}};await poll();state.pollTimer=setInterval(poll,1000)}
}

window.addEventListener('resize', () => {
  if (state.id === 'pjm' && state.pjmTab === 'l1') drawPjmChart();
  else if (state.id === 'esp') renderEspWorkspace(multiCtx());
  else if (state.id === 'srp') renderSrpWorkspace(multiCtx());
  else if (state.id) drawLegacyChart();
});
landing();
