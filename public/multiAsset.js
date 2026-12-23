import { buildEspGgl, buildSrpGgl } from './graphics.js';

const ESP_SIGNALS = {
  flow_bpd: { label: 'Liquid rate', tab: 'Rate', unit: 'BPD', color: '#49d4c5' },
  intake_pressure_psi: { label: 'Intake pressure', tab: 'PIP', unit: 'psi', color: '#5aa7ff' },
  discharge_pressure_psi: { label: 'Discharge pressure', tab: 'PDP', unit: 'psi', color: '#a58cff' },
  motor_current_a: { label: 'Motor current', tab: 'Current', unit: 'A', color: '#ffbe62' },
  motor_temperature_c: { label: 'Motor temperature', tab: 'Temp', unit: '°C', color: '#ff7d75' },
  vibration_g_rms: { label: 'Vibration', tab: 'Vib', unit: 'g RMS', color: '#f472b6' },
};

function outputProtocolSidebar({ id, assetId, state, esc, parameters, defaultUnit, onProtocolChange, onToggleOutput }) {
  const host = location.hostname;
  const protoRows = {
    'REST API': [
      ['Endpoint', `${location.origin}/api/telemetry/${id}`],
      ['Target Asset', assetId || 'Selected well'],
      ['Method', 'GET · JSON · 1 Hz'],
    ],
    'TCP/IP': [
      ['Host', host],
      ['Port', '4174'],
      ['Format', 'NDJSON · 1 Hz'],
    ],
    MQTT: [
      ['Broker', `mqtt://${host}:1883`],
      ['Fleet Topic', `mastertwinex/${id}/telemetry`],
      ['Asset Topic', `mastertwinex/${id}/${assetId || 'well'}/telemetry`],
    ],
    WebSocket: [
      ['URL', `${location.protocol === 'https:' ? 'wss' : 'ws'}://${host}${location.port ? ':' + location.port : ''}/ws/${id}`],
      ['Target Asset', assetId || 'Selected well'],
      ['Format', 'JSON stream · 1 Hz'],
    ],
    'WP500 Ingest': [
      ['Endpoint', `${state.wp500Url}/api/aiconnex/v1/telemetry/ingest`],
      ['Slot ID', state.wp500Slot],
      ['Target Asset', assetId || 'Selected well'],
    ],
  };

  return `
    <aside class="side right">
      <div class="side-heading">OUTPUT PROTOCOL</div>
      <label class="field-label" style="margin-top:4px">Protocol</label>
      <select class="select" id="ma-protocol">
        ${['REST API', 'TCP/IP', 'MQTT', 'WebSocket', 'WP500 Ingest'].map(p => `<option ${p === state.protocol ? 'selected' : ''}>${p}</option>`).join('')}
      </select>
      <label class="field-label">Stream Parameter</label>
      <select class="select" id="ma-out-param">
        ${parameters.map(p => `<option value="${esc(p)}" ${p === state.parameter ? 'selected' : ''}>${esc(p)}</option>`).join('')}
      </select>
      ${state.protocol === 'WP500 Ingest' ? `
        <label class="field-label">Device URL</label>
        <input class="input" id="ma-wp-url" value="${esc(state.wp500Url)}">
        <label class="field-label">Slot ID</label>
        <input class="input" id="ma-wp-slot" value="${esc(state.wp500Slot)}">
        <label class="field-label">Bearer Token</label>
        <input class="input" id="ma-wp-tok" type="password" value="${esc(state.wp500Token)}" placeholder="In-memory token">
      ` : ''}
      <button class="activate" id="ma-activate">${state.active ? 'DEACTIVATE OUTPUT' : 'ACTIVATE OUTPUT'}</button>
      ${state.active ? `
        <div class="detail-box">
          <h4>${esc(state.protocol)} TELEMETRY</h4>
          ${(protoRows[state.protocol] || []).map(([k, v]) => `<div class="detail-row">${esc(k.toUpperCase())}<strong>${esc(v)}</strong></div>`).join('')}
        </div>
      ` : `<div class="notice">Select any protocol above and click Activate Output to stream <b>${esc(assetId)}</b> live telemetry (${esc(defaultUnit)}).</div>`}
    </aside>`;
}

function wireOutputSidebar({ id, assetId, state, syncOutput, renderFn, toast }) {
  document.querySelector('#ma-protocol')?.addEventListener('change', async e => {
    if (state.active) await syncOutput(false, assetId).catch(() => {});
    state.protocol = e.target.value;
    state.active = false;
    renderFn();
  });
  document.querySelector('#ma-out-param')?.addEventListener('change', e => {
    state.parameter = e.target.value;
  });
  document.querySelector('#ma-wp-url')?.addEventListener('input', e => (state.wp500Url = e.target.value));
  document.querySelector('#ma-wp-slot')?.addEventListener('input', e => (state.wp500Slot = e.target.value));
  document.querySelector('#ma-wp-tok')?.addEventListener('input', e => (state.wp500Token = e.target.value));
  document.querySelector('#ma-activate')?.addEventListener('click', async () => {
    try {
      await syncOutput(!state.active, assetId);
      state.active = !state.active;
      toast(state.active ? `${state.protocol} output activated for ${assetId}` : 'Output deactivated');
      renderFn();
    } catch (err) {
      toast(err.message);
    }
  });
}

// ============================================================================
// ESP MULTI-ASSET DIGITAL TWIN WORKSPACE
// ============================================================================
export function renderEspWorkspace(ctx) {
  const { app, state, esc, fmt, landing, syncOutput, toast } = ctx;
  const esp = state.esp;
  const status = esp.status;
  const detail = esp.detail;
  if (!status || !detail) {
    app.innerHTML = `<div class="landing"><p>Loading ESP Digital Twin fleet…</p></div>`;
    return;
  }

  const wells = Object.values(status.wells || {});
  const query = (esp.search || '').trim().toLowerCase();
  const filteredWells = wells.filter(w => {
    if (query && !`${w.well_id} ${w.pump_model} ${w.vsd_model} ${w.cluster}`.toLowerCase().includes(query)) return false;
    if (esp.filter === 'alarm' && !(w.alarms && w.alarms.length)) return false;
    if (esp.filter === 'tripped' && w.operating_state !== 'tripped') return false;
    return true;
  });

  const runningCnt = wells.filter(w => w.operating_state === 'running').length;
  const activeScenCnt = wells.filter(w => w.scenario && w.scenario !== 'normal').length;
  const alarmCnt = wells.filter(w => w.alarms && w.alarms.length).length;
  const tripCnt = wells.filter(w => w.operating_state === 'tripped').length;

  const tel = detail.telemetry || {};
  const m = tel.measurements || {};
  const vfm = detail.vfm || {};
  const eq = detail.equipment || {};
  const eng = detail.engineering || {};
  const beh = detail.behavior || {};
  const asset = eq.asset || {};
  const pump = eq.pump || {};
  const eff = eq.effective || {};

  document.querySelector('#selected-brand').innerHTML = `<span>🛢️</span>ESP Digital Twin · ${esc(detail.well_id)}`;
  document.querySelector('#selected-brand').classList.remove('hidden');

  const modelOptions = (status.profiles || [])
    .map(p => `<option value="${esc(p.model)}" ${p.model === asset.pump_model ? 'selected' : ''}>${esc(p.model)} (${esc(p.manufacturer)} · ${p.series_od_in}" ${esc(p.hydraulic_type)})</option>`)
    .join('');
  const vsdOptions = ['VECTOR PLUS', 'VECTOR VII', 'TRIOL AK-06', 'Borets-15-250']
    .map(v => `<option value="${esc(v)}" ${v === asset.vsd_model ? 'selected' : ''}>${esc(v)}</option>`)
    .join('');
  const scenOptions = Object.entries(status.scenarios || {})
    .filter(([k]) => k !== 'normal')
    .map(([k, v]) => `<option value="${esc(k)}" ${k === esp.scenario ? 'selected' : ''}>${esc(k.replaceAll('_', ' '))}</option>`)
    .join('');

  const tabHtml = esp.tab === 'l1' ? `
    <div class="multi-kpi-grid">
      <div class="kpi-tile"><div class="k-head"><span>Liquid Rate</span><span>BPD</span></div><b>${fmt(m.flow_bpd, 0)}</b><small>Net oil: ${fmt(vfm.net_oil_rate_bpd, 0)} BOPD</small></div>
      <div class="kpi-tile"><div class="k-head"><span>Intake / Disch P</span><span>psi</span></div><b>${fmt(m.intake_pressure_psi, 0)} / ${fmt(m.discharge_pressure_psi, 0)}</b><small>ΔP: ${fmt(m.differential_pressure_psi, 0)} psi</small></div>
      <div class="kpi-tile"><div class="k-head"><span>Motor Current / Load</span><span>A / %</span></div><b>${fmt(m.motor_current_a, 1)} A</b><small>Load: ${fmt(m.motor_load_pct, 0)}% · ${fmt(m.motor_voltage_v, 0)} V</small></div>
      <div class="kpi-tile"><div class="k-head"><span>Motor Temp / Vib</span><span>°C / g</span></div><b>${fmt(m.motor_temperature_c, 1)} °C</b><small>Vib: ${fmt(m.vibration_g_rms, 2)} g RMS</small></div>
      <div class="kpi-tile"><div class="k-head"><span>VFM Balance</span><span>${esc(vfm.balance_status || 'OK')}</span></div><b>${fmt(vfm.water_cut_pct, 1)}% WC</b><small>Var: ${fmt(vfm.energy_balance_variance_pct, 1)}% · ${fmt(m.frequency_hz, 1)} Hz</small></div>
    </div>

    <div class="panel" style="margin-bottom:14px">
      <div class="panel-head">
        <div>
          <h3>Live Make-Model Equipment GGL · ${esc(detail.well_id)} (${esc(asset.pump_model)} / ${esc(asset.vsd_model)})</h3>
          <div class="panel-note">${esc(pump.manufacturer || 'CCED')} · ${asset.stages} stages · ${asset.motor_hp} HP · Cluster ${esc(asset.cluster)}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          <select class="select" id="esp-quick-model" style="width:auto;padding:5px 8px;font-size:11px" title="Switch Pump Make-Model">${modelOptions}</select>
          <select class="select" id="esp-quick-vsd" style="width:auto;padding:5px 8px;font-size:11px" title="Switch VSD Make-Model">${vsdOptions}</select>
        </div>
      </div>
      <div class="ggl-stage">${buildEspGgl(detail)}</div>
    </div>

    <div class="main-grid">
      <div class="panel">
        <div class="panel-head">
          <div><h3>Live signal trend</h3><div class="panel-note">120-sec rolling telemetry</div></div>
          <div class="chart-controls">
            ${Object.entries(ESP_SIGNALS).map(([sig, meta]) => `<button data-esp-sig="${sig}" class="${esp.chartSignal === sig ? 'active' : ''}">${esc(meta.tab)}</button>`).join('')}
          </div>
        </div>
        <div class="chart-wrap" style="height:205px"><canvas id="esp-chart"></canvas></div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Scenario injection &amp; VSD control</h3><span class="panel-note">${esc(tel.simulation_truth?.phase || 'baseline').toUpperCase()}</span></div>
        <div class="form-grid" style="grid-template-columns:1.5fr .7fr .8fr">
          <label>Scenario<select id="esp-scen">${scenOptions}</select></label>
          <label>Duration (s)<input id="esp-dur" type="number" min="5" max="3600" value="${esp.durationS}"></label>
          <label>Severity<input id="esp-sev" type="number" min="0.2" max="2" step="0.1" value="${esp.severity}"></label>
        </div>
        <p class="notice" style="margin:8px 0">${esc(status.scenarios?.[esp.scenario]?.expected || '')}</p>
        <div style="display:flex;gap:8px;margin-bottom:10px">
          <button class="activate" id="esp-start-scen" style="margin-top:0;flex:1">INJECT SCENARIO</button>
          <button class="small-btn" id="esp-clear-scen">RETURN NORMAL</button>
        </div>
        <label class="field-label" style="margin:6px 0 4px">VSD Frequency Setpoint: <b id="esp-hz-lbl">${fmt(m.frequency_setpoint_hz ?? 50, 1)} Hz</b> (Measured ${fmt(m.frequency_hz, 1)} Hz)</label>
        <div style="display:flex;gap:8px;align-items:center">
          <input type="range" id="esp-hz" min="30" max="70" step="0.5" value="${m.frequency_setpoint_hz ?? 50}" class="isa-slider" style="flex:1">
          <button class="small-btn" id="esp-apply-hz">APPLY HZ</button>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px">
          <button class="small-btn" id="esp-restart" style="flex:1">RESTART ESP</button>
          <button class="small-btn" id="esp-stop" style="flex:1;border-color:#7f2929;color:#fca5a5">STOP ESP</button>
          <button class="small-btn" id="esp-demo" style="flex:1">PUMP-OFF DEMO</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Active alarms (${(tel.alarms || []).length})</h3><span class="panel-note">${esc(tel.trip_cause || 'NO TRIP')}</span></div>
        ${(tel.alarms || []).length
          ? (tel.alarms || []).map(a => `<div class="isa-alarm ${a.startsWith('TRIP') ? 'crit' : 'high'}" style="margin-bottom:6px"><b>${esc(a.replaceAll('_', ' '))}</b></div>`).join('')
          : `<div class="isa-alarm ok"><b>NORMAL</b> — Operating within frequency-adjusted ROR envelope.</div>`}
        <div class="panel-head" style="margin-top:14px"><h3>Recent state events</h3><span class="panel-note">FLEET LOG</span></div>
        <div style="max-height:130px;overflow-y:auto">
          ${(detail.events || []).length
            ? (detail.events || []).slice(0, 6).map(ev => `<div class="detail-row" style="border-bottom:1px solid #1e2f42;padding-bottom:4px"><b>${esc(ev.trip_cause || ev.scenario)}</b> · ${esc(ev.operating_state)} (${esc(ev.phase)})</div>`).join('')
            : '<div class="notice">No recent transitions on this well.</div>'}
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Virtual Flow Meter (VFM) &amp; surface</h3><span class="panel-note">${esc(vfm.balance_status)}</span></div>
        <div class="physics-signals" style="grid-template-columns:repeat(2,1fr)">
          <div><small>LIQUID / OIL / WATER</small><b>${fmt(vfm.liquid_flow_rate_bpd, 0)} / ${fmt(vfm.net_oil_rate_bpd, 0)} / ${fmt(vfm.net_water_rate_bpd, 0)} bpd</b></div>
          <div><small>HYDRAULIC vs ELEC BHP</small><b>${fmt(vfm.hydraulic_power_bhp, 1)} vs ${fmt(vfm.electrical_power_bhp, 1)} HP</b></div>
          <div><small>WHP / FLP / CASING</small><b>${fmt(m.wellhead_pressure_psi, 0)} / ${fmt(m.flowline_pressure_psi, 0)} / ${fmt(m.casing_pressure_psi, 0)} psi</b></div>
          <div><small>HEAD / FLUID LVL / CHOKE</small><b>${fmt(vfm.derived_parameters?.DRV_TOTAL_HEAD_FT, 0)} ft · ${fmt(m.fluid_level_above_pump_ft, 0)} ft · ${fmt(m.choke_size_64ths, 0)}/64</b></div>
        </div>
      </div>
    </div>` : esp.tab === 'l2' ? `
    <div class="isa-two-col">
      <div class="panel">
        <div class="panel-head"><h3>Equipment &amp; Make-Model configuration</h3><span class="panel-note">${eq.provenance?.session_override ? 'SESSION OVERRIDE' : 'CCED CONFIGURED'}</span></div>
        <div class="form-grid">
          <label>Pump Make-Model<select id="eq-model">${modelOptions}</select></label>
          <label>VSD Make-Model<select id="eq-vsd">${vsdOptions}</select></label>
          <label>Stages<input id="eq-stages" type="number" value="${asset.stages}"></label>
          <label>BEP @ 60Hz (BPD)<input id="eq-bep" type="number" value="${pump.bep_flow_bpd_60hz}"></label>
          <label>ROR Min (BPD)<input id="eq-rmin" type="number" value="${pump.ror_min_bpd_60hz}"></label>
          <label>ROR Max (BPD)<input id="eq-rmax" type="number" value="${pump.ror_max_bpd_60hz}"></label>
          <label>Head/Stage (ft)<input id="eq-head" type="number" step="0.1" value="${pump.head_ft_per_stage_60hz}"></label>
          <label>Pump Eff (%)<input id="eq-peff" type="number" step="0.1" value="${pump.efficiency_pct}"></label>
          <label>Motor HP<input id="eq-hp" type="number" step="0.5" value="${asset.motor_hp}"></label>
          <label>Motor Rated V<input id="eq-volt" type="number" value="${asset.motor_voltage_v_50hz}"></label>
          <label>Motor Rated A<input id="eq-amp" type="number" step="0.1" value="${asset.motor_current_a}"></label>
          <label>VSD / XFMR kVA<input id="eq-vkva" type="number" value="${asset.vsd_kva || 104}"></label>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="activate" id="esp-apply-eq" style="margin-top:0;flex:1">APPLY EQUIPMENT</button>
          <button class="small-btn" id="esp-reset-eq">RESTORE DEFAULTS</button>
        </div>
        <div class="physics-signals" style="margin-top:12px;grid-template-columns:repeat(3,1fr)">
          <div><small>NOMINAL FLOW</small><b>${fmt(eff.nominal_flow_bpd, 0)} BPD</b></div>
          <div><small>TOTAL HEAD</small><b>${fmt(eff.total_head_ft, 0)} ft</b></div>
          <div><small>MOTOR USED</small><b>${fmt(eff.estimated_motor_capacity_used_pct, 1)}%</b></div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Engineering inputs &amp; Behavior realism</h3><span class="panel-note">${eng.overridden ? 'OPERATOR OVERRIDE' : 'CCED REFERENCE'}</span></div>
        <div class="form-grid">
          <label>PI (BPD/psi)<input id="eng-pi" type="number" step="0.01" value="${eng.productivity_index_bpd_psi}"></label>
          <label>Static Res P (psi)<input id="eng-pres" type="number" value="${eng.static_reservoir_pressure_psi}"></label>
          <label>Fluid SG<input id="eng-sg" type="number" step="0.01" value="${eng.fluid_specific_gravity}"></label>
          <label>Flowline P (psi)<input id="eng-flp" type="number" value="${eng.flowline_pressure_psi}"></label>
          <label>Wellhead P (psi)<input id="eng-whp" type="number" value="${eng.wellhead_pressure_psi}"></label>
          <label>Casing P (psi)<input id="eng-chp" type="number" value="${eng.casing_pressure_psi}"></label>
          <label>Choke (/64 in)<input id="eng-choke" type="number" value="${eng.choke_size_64ths}"></label>
          <label>TVD (ft)<input id="eng-tvd" type="number" value="${eng.tvd_ft}"></label>
          <label>Bo Factor<input id="eng-bo" type="number" step="0.01" value="${eng.bo}"></label>
        </div>
        <div style="display:flex;gap:8px;margin-top:12px">
          <button class="activate" id="esp-apply-eng" style="margin-top:0;flex:1">APPLY ENGINEERING</button>
          <button class="small-btn" id="esp-reset-eng">RESTORE REF</button>
        </div>
        <hr style="border:0;border-top:1px solid #22374b;margin:14px 0">
        <div class="form-grid">
          <label>Behavior Mode<select id="beh-mode">
            <option value="physics" ${beh.mode === 'physics' ? 'selected' : ''}>Physics only</option>
            <option value="hybrid" ${beh.mode === 'hybrid' ? 'selected' : ''}>Hybrid (Physics + CCED)</option>
            <option value="historical" ${beh.mode === 'historical' ? 'selected' : ''}>Historical emphasis</option>
          </select></label>
          <label>Blend Strength (${Math.round((beh.blend_strength || 0) * 100)}%)<input id="beh-blend" type="range" min="0" max="1" step="0.05" value="${beh.blend_strength || 0.3}"></label>
          <label>Quality Flags<select id="beh-qual">
            <option value="off" ${beh.quality_mode === 'off' ? 'selected' : ''}>Off</option>
            <option value="flags_only" ${beh.quality_mode === 'flags_only' ? 'selected' : ''}>Flags only</option>
            <option value="reference" ${beh.quality_mode === 'reference' ? 'selected' : ''}>Reference nulls</option>
          </select></label>
        </div>
        <button class="small-btn" id="esp-apply-beh" style="margin-top:10px;width:100%">APPLY BEHAVIOR MODEL</button>
      </div>
    </div>` : `
    <div class="panel">
      <div class="panel-head">
        <div><h3>Fleet Asset Inventory &amp; Diagnostics</h3><div class="panel-note">${wells.length} active ESP twins · CCED empirical calibration</div></div>
        <div style="display:flex;gap:8px">
          <button class="small-btn" id="esp-open-add">+ ADD ESP ASSET</button>
          <button class="small-btn" id="esp-del-well" style="border-color:#7f2929;color:#fca5a5">DELETE ${esc(detail.well_id)}</button>
        </div>
      </div>
      <div style="overflow-x:auto">
        <table class="isa-table">
          <thead><tr><th>Well ID</th><th>Make &amp; Model</th><th>VSD</th><th>Stages</th><th>Motor HP</th><th>Cluster</th><th>State</th><th>Scenario</th><th>Flow BPD</th><th>PIP psi</th><th>Current A</th></tr></thead>
          <tbody>
            ${wells.map(w => `<tr style="cursor:pointer;${w.well_id === detail.well_id ? 'background:#163840' : ''}" data-esp-pick="${esc(w.well_id)}">
              <td><b>${esc(w.well_id)}</b></td>
              <td>${esc(w.pump_model)}</td>
              <td>${esc(w.vsd_model)}</td>
              <td>${w.stages}</td>
              <td>${w.motor_hp} HP</td>
              <td>${esc(w.cluster)}</td>
              <td class="${w.operating_state === 'tripped' ? 'bad' : 'good'}">${esc(w.operating_state.toUpperCase())}</td>
              <td>${esc(w.scenario)}</td>
              <td>${fmt(w.flow_bpd, 0)}</td>
              <td>${fmt(w.intake_pressure_psi, 0)}</td>
              <td>${fmt(w.motor_current_a, 1)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;

  app.innerHTML = `<div class="workspace">
    <aside class="side">
      <button class="back" id="back">← &nbsp; ALL INSTRUMENTS</button>
      <div class="instrument-label"><span class="emoji">🛢️</span><div><b>ESP Digital Twin</b><small>Multi-Asset · ${wells.length} Wells</small></div></div>
      <div class="side-heading">CONSOLE VIEWS</div>
      <button class="parameter ${esp.tab === 'l1' ? 'active' : ''}" data-esp-tab="l1"><span>L1 · Operations &amp; GGL</span><i>›</i></button>
      <button class="parameter ${esp.tab === 'l2' ? 'active' : ''}" data-esp-tab="l2"><span>L2 · Make-Model &amp; Physics</span><i>›</i></button>
      <button class="parameter ${esp.tab === 'l3' ? 'active' : ''}" data-esp-tab="l3"><span>L3 · Fleet &amp; Assets</span><i>›</i></button>
      <div class="side-heading">ASSET FLEET (${filteredWells.length}/${wells.length})</div>
      <input class="input" id="esp-search" value="${esc(esp.search || '')}" placeholder="Search well or model..." style="padding:7px 9px;font-size:11px">
      <div class="chart-controls" style="margin-top:7px">
        ${[['all', 'All'], ['alarm', 'Alarm'], ['tripped', 'Trip']].map(([f, lbl]) => `<button data-esp-filter="${f}" class="${esp.filter === f ? 'active' : ''}" style="flex:1">${lbl}</button>`).join('')}
      </div>
      <div class="fleet-scroll">
        ${filteredWells.map(w => {
          const dotCls = w.operating_state === 'tripped' ? 'tripped' : w.operating_state === 'stopped' ? 'stopped' : (w.alarms?.length ? 'alarm' : '');
          return `<button class="fleet-item ${w.well_id === detail.well_id ? 'active' : ''}" data-esp-well="${esc(w.well_id)}">
            <span><b>${esc(w.well_id)}</b><small>${esc(w.pump_model)} · ${esc(w.vsd_model)}</small></span>
            <span class="fleet-dot ${dotCls}" title="${esc(w.operating_state)}"></span>
          </button>`;
        }).join('')}
      </div>
      <label style="display:flex;align-items:center;gap:6px;font-size:11px;color:#94a3b8;margin-top:12px">
        <input type="checkbox" id="esp-auto" ${status.auto_enabled ? 'checked' : ''}> Auto fleet scenarios
      </label>
    </aside>

    <section class="workspace-main">
      <div class="breadcrumbs">MULTI-ASSET TWINS &nbsp; / &nbsp; <span>ESP DIGITAL TWIN</span> &nbsp; / &nbsp; <span>${esc(detail.well_id)}</span></div>
      <div class="work-title">
        <div>
          <h1>${esc(detail.well_id)} · ${esc(asset.pump_model)}</h1>
          <p>${esc(pump.manufacturer)} · ${asset.stages} stages · ${asset.motor_hp} HP · VSD ${esc(asset.vsd_model)} · Fleet: ${runningCnt} running, ${activeScenCnt} scenarios, ${alarmCnt} alarms, ${tripCnt} tripped</p>
        </div>
        <span class="status-pill ${tel.operating_state === 'tripped' ? 'demo' : ''}">● ${esc((tel.operating_state || 'running').toUpperCase())}</span>
      </div>
      ${tabHtml}
    </section>

    ${outputProtocolSidebar({
      id: 'esp',
      assetId: detail.well_id,
      state,
      esc,
      parameters: Object.keys(ESP_SIGNALS),
      defaultUnit: 'BPD',
    })}
  </div>

  <dialog class="mt-dialog" id="esp-add-dialog">
    <h3 style="margin:0 0 12px">Add New ESP Well Asset</h3>
    <div class="form-grid">
      <label>Well ID<input id="new-esp-id" placeholder="AF-301" value="AF-301"></label>
      <label>Pump Model<select id="new-esp-model">${modelOptions}</select></label>
      <label>VSD Model<select id="new-esp-vsd">${vsdOptions}</select></label>
      <label>Stages<input id="new-esp-stages" type="number" value="180"></label>
      <label>Motor HP<input id="new-esp-hp" type="number" value="75"></label>
      <label>Rated Voltage (V)<input id="new-esp-v" type="number" value="1800"></label>
      <label>Rated Current (A)<input id="new-esp-a" type="number" value="32"></label>
      <label>Base Freq (Hz)<input id="new-esp-hz" type="number" value="50"></label>
      <label>Cluster<input id="new-esp-cluster" value="SB247"></label>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
      <button class="small-btn" id="esp-cancel-add">CANCEL</button>
      <button class="activate" id="esp-confirm-add" style="width:auto;margin-top:0;padding:8px 16px">CREATE ESP ASSET</button>
    </div>
  </dialog>`;

  // Navigation & Fleet Wiring
  document.querySelector('#back').onclick = landing;
  document.querySelectorAll('[data-esp-tab]').forEach(b => (b.onclick = () => { esp.tab = b.dataset.espTab; renderEspWorkspace(ctx); }));
  document.querySelector('#esp-search')?.addEventListener('input', e => { esp.search = e.target.value; renderEspWorkspace(ctx); });
  document.querySelectorAll('[data-esp-filter]').forEach(b => (b.onclick = () => { esp.filter = b.dataset.espFilter; renderEspWorkspace(ctx); }));

  const selectWell = async wid => {
    esp.selectedWell = wid;
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(wid)}/detail`);
    if (r.ok) {
      esp.detail = await r.json();
      if (state.active) await syncOutput(true, wid).catch(() => {});
      renderEspWorkspace(ctx);
    }
  };
  document.querySelectorAll('[data-esp-well],[data-esp-pick]').forEach(el => {
    el.onclick = () => selectWell(el.dataset.espWell || el.dataset.espPick);
  });

  document.querySelector('#esp-auto')?.addEventListener('change', async e => {
    await fetch(`/api/esp/auto/${e.target.checked}`, { method: 'POST' });
    toast(`Auto fleet scenarios ${e.target.checked ? 'enabled' : 'disabled'}`);
  });

  // L1 Controls
  document.querySelectorAll('[data-esp-sig]').forEach(b => (b.onclick = () => {
    esp.chartSignal = b.dataset.espSig;
    drawEspChart(esp.detail?.history || [], esp.chartSignal);
    renderEspWorkspace(ctx);
  }));
  document.querySelector('#esp-quick-model')?.addEventListener('change', async e => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/control`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'set_model', pump_model: e.target.value }),
    });
    if (r.ok) {
      esp.detail = await r.json();
      if (esp.status?.wells?.[detail.well_id]) esp.status.wells[detail.well_id].pump_model = esp.detail.equipment.asset.pump_model;
      toast(`Switched ${detail.well_id} to ${e.target.value}`);
      renderEspWorkspace(ctx);
    }
  });
  document.querySelector('#esp-quick-vsd')?.addEventListener('change', async e => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/control`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'set_model', vsd_model: e.target.value }),
    });
    if (r.ok) {
      esp.detail = await r.json();
      if (esp.status?.wells?.[detail.well_id]) esp.status.wells[detail.well_id].vsd_model = esp.detail.equipment.asset.vsd_model;
      toast(`Switched VSD to ${e.target.value}`);
      renderEspWorkspace(ctx);
    }
  });

  document.querySelector('#esp-scen')?.addEventListener('change', e => { esp.scenario = e.target.value; renderEspWorkspace(ctx); });
  document.querySelector('#esp-dur')?.addEventListener('input', e => { esp.durationS = Number(e.target.value) || 30; });
  document.querySelector('#esp-sev')?.addEventListener('input', e => { esp.severity = Number(e.target.value) || 1; });

  document.querySelector('#esp-start-scen')?.addEventListener('click', async () => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/scenario`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario: esp.scenario, duration_s: esp.durationS, severity: esp.severity }),
    });
    if (r.ok) { esp.detail = await r.json(); toast(`Started ${esp.scenario} on ${detail.well_id}`); renderEspWorkspace(ctx); }
  });
  document.querySelector('#esp-clear-scen')?.addEventListener('click', async () => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/scenario`, { method: 'DELETE' });
    if (r.ok) { esp.detail = await r.json(); toast(`${detail.well_id} returned to normal`); renderEspWorkspace(ctx); }
  });
  document.querySelector('#esp-demo')?.addEventListener('click', async () => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/scenario`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scenario: 'dry_well_pump_off', duration_s: 45, severity: 1 }),
    });
    if (r.ok) { esp.detail = await r.json(); toast(`Running pump-off demo on ${detail.well_id}`); renderEspWorkspace(ctx); }
  });
  document.querySelector('#esp-hz')?.addEventListener('input', e => {
    document.querySelector('#esp-hz-lbl').textContent = `${Number(e.target.value).toFixed(1)} Hz`;
  });
  document.querySelector('#esp-apply-hz')?.addEventListener('click', async () => {
    const hz = Number(document.querySelector('#esp-hz').value);
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/control`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'set_frequency', frequency_hz: hz }),
    });
    if (r.ok) { esp.detail = await r.json(); toast(`VSD setpoint set to ${hz} Hz`); renderEspWorkspace(ctx); }
  });
  document.querySelector('#esp-restart')?.addEventListener('click', async () => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/control`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'restart' }),
    });
    if (r.ok) { esp.detail = await r.json(); toast(`Restarting ${detail.well_id}`); renderEspWorkspace(ctx); }
  });
  document.querySelector('#esp-stop')?.addEventListener('click', async () => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/control`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stop' }),
    });
    if (r.ok) { esp.detail = await r.json(); toast(`Stopped ${detail.well_id}`); renderEspWorkspace(ctx); }
  });

  // L2 Equipment, Engineering & Behavior
  document.querySelector('#esp-apply-eq')?.addEventListener('click', async () => {
    const payload = {
      pump_model: document.querySelector('#eq-model').value,
      vsd_model: document.querySelector('#eq-vsd').value,
      stages: Number(document.querySelector('#eq-stages').value),
      bep_flow_bpd_60hz: Number(document.querySelector('#eq-bep').value),
      ror_min_bpd_60hz: Number(document.querySelector('#eq-rmin').value),
      ror_max_bpd_60hz: Number(document.querySelector('#eq-rmax').value),
      head_ft_per_stage_60hz: Number(document.querySelector('#eq-head').value),
      efficiency_pct: Number(document.querySelector('#eq-peff').value),
      motor_hp: Number(document.querySelector('#eq-hp').value),
      motor_voltage_v_50hz: Number(document.querySelector('#eq-volt').value),
      motor_current_a: Number(document.querySelector('#eq-amp').value),
      vsd_kva: Number(document.querySelector('#eq-vkva').value),
    };
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/equipment`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Equipment error');
    esp.detail = d.detail; toast(`Equipment updated for ${detail.well_id}`); renderEspWorkspace(ctx);
  });
  document.querySelector('#esp-reset-eq')?.addEventListener('click', async () => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/equipment`, { method: 'DELETE' });
    if (r.ok) { esp.detail = (await r.json()).detail; toast('Equipment restored'); renderEspWorkspace(ctx); }
  });
  document.querySelector('#esp-apply-eng')?.addEventListener('click', async () => {
    const payload = {
      productivity_index_bpd_psi: Number(document.querySelector('#eng-pi').value),
      static_reservoir_pressure_psi: Number(document.querySelector('#eng-pres').value),
      fluid_specific_gravity: Number(document.querySelector('#eng-sg').value),
      flowline_pressure_psi: Number(document.querySelector('#eng-flp').value),
      wellhead_pressure_psi: Number(document.querySelector('#eng-whp').value),
      casing_pressure_psi: Number(document.querySelector('#eng-chp').value),
      choke_size_64ths: Number(document.querySelector('#eng-choke').value),
      tvd_ft: Number(document.querySelector('#eng-tvd').value),
      bo: Number(document.querySelector('#eng-bo').value),
    };
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/engineering`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    if (r.ok) { esp.detail = (await r.json()).detail; toast('Engineering inputs applied'); renderEspWorkspace(ctx); }
  });
  document.querySelector('#esp-reset-eng')?.addEventListener('click', async () => {
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/engineering`, { method: 'DELETE' });
    if (r.ok) { esp.detail = (await r.json()).detail; toast('Engineering inputs restored'); renderEspWorkspace(ctx); }
  });
  document.querySelector('#esp-apply-beh')?.addEventListener('click', async () => {
    const payload = {
      mode: document.querySelector('#beh-mode').value,
      blend_strength: Number(document.querySelector('#beh-blend').value),
      quality_mode: document.querySelector('#beh-qual').value,
    };
    const r = await fetch(`/api/esp/wells/${encodeURIComponent(detail.well_id)}/behavior`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    if (r.ok) { esp.detail = await r.json(); toast('Behavior settings applied'); renderEspWorkspace(ctx); }
  });

  // L3 Add/Delete Asset
  const dlg = document.querySelector('#esp-add-dialog');
  document.querySelector('#esp-open-add')?.addEventListener('click', () => dlg?.showModal());
  document.querySelector('#esp-cancel-add')?.addEventListener('click', () => dlg?.close());
  document.querySelector('#esp-confirm-add')?.addEventListener('click', async () => {
    const payload = {
      well_id: document.querySelector('#new-esp-id').value.trim(),
      pump_model: document.querySelector('#new-esp-model').value,
      vsd_model: document.querySelector('#new-esp-vsd').value,
      stages: Number(document.querySelector('#new-esp-stages').value),
      motor_hp: Number(document.querySelector('#new-esp-hp').value),
      motor_voltage_v_50hz: Number(document.querySelector('#new-esp-v').value),
      motor_current_a: Number(document.querySelector('#new-esp-a').value),
      base_frequency_hz: Number(document.querySelector('#new-esp-hz').value),
      cluster: document.querySelector('#new-esp-cluster').value.trim(),
    };
    const r = await fetch('/api/esp/assets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Could not add asset');
    dlg?.close();
    esp.detail = d;
    esp.selectedWell = d.well_id;
    esp.status = await (await fetch('/api/esp/status')).json();
    toast(`Created ESP well ${d.well_id}`);
    renderEspWorkspace(ctx);
  });
  document.querySelector('#esp-del-well')?.addEventListener('click', async () => {
    if (!confirm(`Delete ESP asset ${detail.well_id}?`)) return;
    const r = await fetch(`/api/esp/assets/${encodeURIComponent(detail.well_id)}`, { method: 'DELETE' });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Delete failed');
    esp.selectedWell = d.selected_well;
    esp.status = await (await fetch('/api/esp/status')).json();
    esp.detail = await (await fetch(`/api/esp/wells/${encodeURIComponent(d.selected_well)}/detail`)).json();
    toast(`Deleted well ${d.deleted}`);
    renderEspWorkspace(ctx);
  });

  wireOutputSidebar({ id: 'esp', assetId: detail.well_id, state, syncOutput, renderFn: () => renderEspWorkspace(ctx), toast });
  if (esp.tab === 'l1') drawEspChart(detail.history || [], esp.chartSignal);
}

function drawEspChart(samples, signal) {
  const canvas = document.querySelector('#esp-chart');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  const w = rect.width, h = rect.height;
  const pad = { l: 44, r: 12, t: 14, b: 22 };
  const meta = ESP_SIGNALS[signal] || ESP_SIGNALS.flow_bpd;
  const vals = samples.map(s => Number(s[signal])).filter(Number.isFinite);
  c.strokeStyle = '#1e2f44';
  for (let i = 0; i <= 3; i++) {
    const y = pad.t + ((h - pad.t - pad.b) * i) / 3;
    c.beginPath(); c.moveTo(pad.l, y); c.lineTo(w - pad.r, y); c.stroke();
  }
  if (vals.length < 2) return;
  let min = Math.min(...vals), max = Math.max(...vals);
  const sp = Math.max((max - min) * 0.15, Math.max(Math.abs(max), 1) * 0.02);
  min -= sp; max += sp;
  const px = i => pad.l + (i * (w - pad.l - pad.r)) / (vals.length - 1);
  const py = v => pad.t + ((max - v) * (h - pad.t - pad.b)) / (max - min);
  c.fillStyle = '#7891a5';
  c.font = '10px DM Sans';
  c.fillText(max.toFixed(1), 4, pad.t + 6);
  c.fillText(min.toFixed(1), 4, h - pad.b);
  c.beginPath();
  vals.forEach((v, i) => (i ? c.lineTo(px(i), py(v)) : c.moveTo(px(i), py(v))));
  c.strokeStyle = meta.color;
  c.lineWidth = 2;
  c.stroke();
}

// ============================================================================
// SRP MULTI-ASSET DIGITAL TWIN WORKSPACE
// ============================================================================
export function renderSrpWorkspace(ctx) {
  const { app, state, esc, fmt, landing, syncOutput, toast } = ctx;
  const srp = state.srp;
  const fleet = srp.fleet;
  const detail = srp.detail;
  if (!fleet || !detail) {
    app.innerHTML = `<div class="landing"><p>Loading SRP 120-well Digital Twin fleet…</p></div>`;
    return;
  }

  const wells = fleet.wells || [];
  const q = (srp.search || '').trim().toLowerCase();
  const visible = wells.filter(w => {
    if (srp.field !== 'ALL' && w.site_id !== srp.field) return false;
    if (srp.stateFilter === 'fault' && w.condition === 'healthy') return false;
    if (srp.stateFilter === 'paused' && w.mode === 'running') return false;
    if (q && !`${w.asset_id} ${w.site_id} ${w.pump_unit_model} ${w.condition}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const st = detail.state || {};
  const cfg = detail.configuration || {};
  const impacts = detail.fault?.impacts || {};
  const presets = fleet.presets || {};
  const mechanisms = fleet.mechanisms || [];
  const runningCnt = wells.filter(w => w.mode === 'running').length;
  const faultedCnt = wells.filter(w => w.condition && w.condition !== 'healthy').length;

  document.querySelector('#selected-brand').innerHTML = `<span>🛢️</span>SRP Digital Twin · ${esc(detail.asset_id)}`;
  document.querySelector('#selected-brand').classList.remove('hidden');

  const impactPill = key => {
    const imp = impacts[key];
    if (!imp) return '';
    const txt = imp.direction === 'HIGH' ? '▲ HIGH' : imp.direction === 'LOW' ? '▼ LOW' : imp.direction === 'SHOCK' ? '⚡ SHOCK' : '⚠ FAULT';
    return `<span class="impact-pill ${imp.direction.toLowerCase()}" title="${esc(imp.detail)}">${txt}</span>`;
  };

  const presetOptions = Object.values(presets)
    .map(p => `<option value="${esc(p.id)}" ${p.id === cfg.pump_unit_model ? 'selected' : ''}>${esc(p.name)}</option>`)
    .join('');

  const mechOptions = mechanisms
    .map(([k, lbl]) => `<option value="${esc(k)}" ${k === (srp.faultKind || detail.fault?.kind) ? 'selected' : ''}>${esc(lbl)}</option>`)
    .join('');

  const phyOptions = (fleet.qualified_scenarios || [])
    .map(s => `<option value="${esc(s.state_id)}">${esc(s.state_id)} · ${esc(s.label || s.name || (s.mechanisms || []).join(' + '))}</option>`)
    .join('');

  const tabHtml = srp.tab === 'l1' ? `
    <div class="multi-kpi-grid">
      <div class="kpi-tile"><div class="k-head"><span>Polished Rod Load</span>${impactPill('load_n')}</div><b>${fmt((st.load_n || 0) / 1000, 1)} kN</b><small>${fmt(st.polished_rod_load_lbf, 0)} lbf · Pos ${fmt(st.polished_rod_position_in, 1)} in</small></div>
      <div class="kpi-tile"><div class="k-head"><span>Stroke Rate</span>${impactPill('spm')}</div><b>${fmt(st.spm, 2)} SPM</b><small>Crank ${fmt(st.crank_angle_deg, 0)}° · ${fmt(st.motor_rpm, 0)} RPM</small></div>
      <div class="kpi-tile"><div class="k-head"><span>Tubing / Casing P</span>${impactPill('tubing_pa')}</div><b>${fmt((st.tubing_pa || 0) / 1000, 0)} / ${fmt((st.casing_pa || 0) / 1000, 0)} kPa</b><small>Intake: ${fmt((st.intake_pa || 0) / 1000, 0)} kPa</small></div>
      <div class="kpi-tile"><div class="k-head"><span>Liquid / Fillage</span>${impactPill('fillage')}</div><b>${fmt(st.liquid_rate_bpd, 1)} bbl/d</b><small>Fillage ${fmt(st.fillage_pct, 0)}% · Oil ${fmt(st.oil_rate_bpd, 1)} bpd</small></div>
      <div class="kpi-tile"><div class="k-head"><span>Motor Power / Current</span>${impactPill('power_w')}</div><b>${fmt(st.motor_active_power_kw, 1)} kW</b><small>${fmt(st.current_a, 1)} A · Temp ${fmt(st.motor_temperature_c, 1)} °C</small></div>
    </div>

    <div class="panel" style="margin-bottom:14px">
      <div class="panel-head">
        <div>
          <h3>Live Make-Model Equipment GGL · ${esc(detail.asset_id)} (${esc(detail.architecture)} · ${esc(cfg.pump_unit_model)})</h3>
          <div class="panel-note">Field: ${esc(detail.site_id)} · ${(cfg.rods || []).length}-Taper String (${fmt(cfg.depth, 0)} m) · Stroke ${fmt(cfg.stroke_m, 2)} m · Plunger ${fmt((cfg.plunger_m || 0) / 0.0254, 2)} in</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          <select class="select" id="srp-quick-model" style="width:auto;padding:5px 8px;font-size:11px" title="Switch Pump Unit Make-Model">${presetOptions}</select>
        </div>
      </div>
      <div class="ggl-stage">${buildSrpGgl(detail)}</div>
    </div>

    <div class="panel" style="margin-bottom:14px">
      <div class="panel-head">
        <div><h3>Surface &amp; Downhole Dynacards (Closed Stroke Loop)</h3><div class="panel-note">Live 4-bar + elastic rod-wave kinematics · optional Echometer reference overlay</div></div>
        <select class="select" id="srp-echo-ref" style="width:auto;padding:5px 8px;font-size:11px">
          <option value="">No Echometer Overlay</option>
          ${(srp.references || []).map(c => `<option value="${esc(c.id)}" ${srp.echoRefId === c.id ? 'selected' : ''}>Ref: ${esc(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="dyna-grid">
        <div class="dyna-box"><div class="dyna-title"><span>Surface Dynacard</span><span>Load (kN) vs Position (m)</span></div><canvas id="srp-surf-card"></canvas></div>
        <div class="dyna-box"><div class="dyna-title"><span>Downhole Pump Card</span><span>Plunger Load (kN) vs Travel (m)</span></div><canvas id="srp-dh-card"></canvas></div>
      </div>
    </div>

    <div class="main-grid">
      <div class="panel">
        <div class="panel-head"><h3>Fault &amp; Physics Scenario Injection</h3><span class="panel-note">ACTIVE: ${esc((detail.fault?.kind || 'healthy').toUpperCase())}</span></div>
        <div class="form-grid" style="grid-template-columns:1.4fr .8fr">
          <label>Individual Mechanism<select id="srp-fault-kind">${mechOptions}</select></label>
          <label>Severity (${Math.round((srp.faultSeverity ?? 0.8) * 100)}%)<input id="srp-fault-sev" type="range" min="0.1" max="1" step="0.05" value="${srp.faultSeverity ?? 0.8}"></label>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px">
          <button class="activate" id="srp-inject-fault" style="margin-top:0;flex:1">INJECT FAULT</button>
          <button class="small-btn" id="srp-clear-fault">CLEAR FAULT</button>
        </div>
        <div style="display:flex;gap:8px;margin-top:10px;align-items:end">
          <label style="flex:1;font-size:10px;color:#8ba4b7">Qualified Compound State (PHY-000..095)
            <select class="select" id="srp-phy-select" style="margin-top:4px;padding:7px;font-size:11px">${phyOptions}</select>
          </label>
          <button class="small-btn" id="srp-inject-phy" style="height:32px">APPLY STATE</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Well &amp; Fleet Simulation Controls</h3><span class="panel-note">SPEED ${fmt(detail.speed, 1)}×</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="small-btn" id="srp-start" style="flex:1">START / RESUME</button>
          <button class="small-btn" id="srp-pause" style="flex:1">PAUSE</button>
          <button class="small-btn" id="srp-reset" style="flex:1">RESET WELL</button>
        </div>
        <label class="field-label" style="margin-top:12px">Simulation Speed Multiplier: <b id="srp-spd-lbl">${fmt(detail.speed, 1)}×</b></label>
        <div style="display:flex;gap:8px;align-items:center">
          <input type="range" id="srp-spd" min="0.5" max="10" step="0.5" value="${detail.speed || 1}" class="isa-slider" style="flex:1">
          <button class="small-btn" id="srp-apply-spd">SET SPEED</button>
        </div>
        <div class="physics-signals" style="margin-top:12px;grid-template-columns:repeat(3,1fr)">
          <div><small>STUFFING BOX °C</small><b>${fmt(st.stuffing_box_temperature_c, 1)} °C</b></div>
          <div><small>FLOWLINE °C</small><b>${fmt(st.flowline_temperature_c, 1)} °C</b></div>
          <div><small>GEARBOX VIB</small><b>${fmt(st.gearbox_vibration_rms_m_s2, 2)} m/s²</b></div>
        </div>
      </div>
    </div>` : srp.tab === 'l2' ? `
    <div class="isa-two-col">
      <div class="panel">
        <div class="panel-head"><h3>Make-Model &amp; 4-Bar Linkage Tuning (${esc(detail.asset_id)})</h3><span class="panel-note">${esc(detail.architecture)}</span></div>
        <div class="form-grid">
          <label style="grid-column:1/-1">Pump Unit Make-Model Preset<select id="srp-cfg-model">${presetOptions}</select></label>
          <label>Stroke Length (m)<input id="srp-cfg-stroke" type="number" step="0.05" value="${cfg.stroke_m}"></label>
          <label>Speed (SPM)<input id="srp-cfg-spm" type="number" step="0.1" value="${cfg.spm}"></label>
          <label>Plunger Dia (in)<input id="srp-cfg-plunger" type="number" step="0.05" value="${fmt((cfg.plunger_m || 0.04445) / 0.0254, 2)}"></label>
          <label>Crank Arm (m)<input id="srp-cfg-crank" type="number" step="0.02" value="${cfg.crank_m}"></label>
          <label>Rocker Arm (m)<input id="srp-cfg-rocker" type="number" step="0.05" value="${cfg.rocker_m}"></label>
          <label>Pitman Arm (m)<input id="srp-cfg-pitman" type="number" step="0.05" value="${cfg.pitman_m}"></label>
          <label>Tubing P (kPa)<input id="srp-cfg-tubing" type="number" step="10" value="${Math.round((cfg.tubing_pa || 350000) / 1000)}"></label>
          <label>Casing P (kPa)<input id="srp-cfg-casing" type="number" step="10" value="${Math.round((cfg.casing_pa || 150000) / 1000)}"></label>
          <label>Water Cut (%)<input id="srp-cfg-wc" type="number" step="1" value="${Math.round((cfg.water_cut_fraction || 0.5) * 100)}"></label>
        </div>
        <button class="activate" id="srp-save-cfg" style="margin-top:12px">APPLY MAKE-MODEL &amp; GEOMETRY</button>
      </div>

      <div class="panel">
        <div class="panel-head"><h3>Calibration Provenance &amp; Rod String</h3><span class="panel-note">${detail.calibration?.accepted ? 'ACCEPTED' : 'CONFIGURED'}</span></div>
        <div class="detail-row">SOURCE CONDITION<strong>${esc(detail.calibration?.source_condition || 'Calibrated Field Profile')}</strong></div>
        <div class="detail-row">TRAIN / HOLDOUT RMSE<strong>${fmt(detail.calibration?.train_rmse_lbf, 1)} / ${fmt(detail.calibration?.holdout_rmse_lbf, 1)} lbf (Norm: ${fmt(detail.calibration?.holdout_range_normalized_rmse, 4)})</strong></div>
        <div class="detail-row">ROD STRING TAPERS (${(cfg.rods || []).length})<strong>${(cfg.rods || []).map((r, i) => `Taper ${i + 1}: ${Math.round(r.length_m)} m @ ${(r.diameter_m / 0.0254).toFixed(3)}"`).join(' · ')}</strong></div>
        <button class="small-btn" id="srp-open-comm" style="margin-top:14px;width:100%">+ COMMISSION NEW SRP WELL</button>
      </div>
    </div>` : `
    <div class="panel">
      <div class="panel-head">
        <div><h3>120-Well Fleet Overview &amp; Modbus Register Map</h3><div class="panel-note">${wells.length} calibrated wells across ${(fleet.site_ids || []).length} fields · ${runningCnt} running · ${faultedCnt} faulted</div></div>
        <div style="display:flex;gap:8px">
          <button class="small-btn" id="srp-fleet-start">START ALL</button>
          <button class="small-btn" id="srp-fleet-pause">PAUSE ALL</button>
          <button class="small-btn" id="srp-fleet-reset">RESET ALL</button>
        </div>
      </div>
      <div class="isa-two-col" style="margin-bottom:14px">
        <div class="detail-box" style="margin-top:0">
          <h4>MODBUS TCP LIVE REGISTERS (${esc(detail.asset_id)})</h4>
          <div class="detail-row">HR 00..01 · Polished-Rod Position<strong>${fmt(st.position_m, 3)} m (${fmt(st.polished_rod_position_in, 2)} in)</strong></div>
          <div class="detail-row">HR 02..03 · Polished-Rod Load<strong>${fmt((st.load_n || 0) / 1000, 2)} kN (${fmt(st.polished_rod_load_lbf, 0)} lbf)</strong></div>
          <div class="detail-row">HR 04..07 · Crank Angle / SPM<strong>${fmt(st.crank_angle_deg, 1)}° · ${fmt(st.spm, 2)} SPM</strong></div>
          <div class="detail-row">HR 12..15 · Motor RPM / Active Power<strong>${fmt(st.motor_rpm, 0)} RPM · ${fmt(st.motor_active_power_kw, 2)} kW</strong></div>
          <div class="detail-row">HR 16..21 · Tubing / Casing / Intake<strong>${fmt((st.tubing_pa || 0) / 1000, 1)} / ${fmt((st.casing_pa || 0) / 1000, 1)} / ${fmt((st.intake_pa || 0) / 1000, 1)} kPa</strong></div>
        </div>
        <div class="detail-box" style="margin-top:0">
          <h4>3-PHASE ELECTRICAL &amp; DRIVE TELEMETRY</h4>
          <div class="detail-row">Phase Currents L1 / L2 / L3<strong>${fmt(st.motor_current_l1, 1)} / ${fmt(st.motor_current_l2, 1)} / ${fmt(st.motor_current_l3, 1)} A (Unbal: ${fmt(st.motor_current_unbalance, 1)}%)</strong></div>
          <div class="detail-row">VFD Output Freq / Motor Torque<strong>${fmt(st.vfd_output_frequency_hz, 2)} Hz · ${fmt(st.gearbox_torque_nm, 0)} N·m</strong></div>
          <div class="detail-row">Fluid Over Pump / Depth<strong>${fmt(st.fluid_over_pump_m, 1)} m · Depth ${fmt(cfg.depth, 0)} m</strong></div>
          <div class="detail-row">Energy Consumed / Drive State<strong>${fmt(st.energy_consumed_kwh, 2)} kWh · ${esc(st.drive_state)} (code ${st.drive_fault_code ?? 0})</strong></div>
        </div>
      </div>
      <div style="max-height:310px;overflow:auto">
        <table class="isa-table">
          <thead><tr><th>Well ID</th><th>Field</th><th>Make-Model</th><th>Architecture</th><th>Condition</th><th>SPM</th><th>Depth m</th><th>Rate bpd</th><th>Fillage</th></tr></thead>
          <tbody>
            ${visible.slice(0, 60).map(w => `<tr style="cursor:pointer;${w.asset_id === detail.asset_id ? 'background:#163840' : ''}" data-srp-pick="${esc(w.asset_id)}">
              <td><b>${esc(w.asset_id)}</b></td>
              <td>${esc(w.site_id)}</td>
              <td>${esc(w.pump_unit_model)}</td>
              <td>${esc(w.architecture)}</td>
              <td class="${w.condition !== 'healthy' ? 'bad' : 'good'}">${esc(w.condition.replaceAll('_', ' '))}</td>
              <td>${fmt(w.spm, 1)}</td>
              <td>${fmt(w.depth_m, 0)}</td>
              <td>${fmt(w.liquid_rate_bpd, 1)}</td>
              <td>${fmt(w.fillage_pct, 0)}%</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>`;

  app.innerHTML = `<div class="workspace">
    <aside class="side">
      <button class="back" id="back">← &nbsp; ALL INSTRUMENTS</button>
      <div class="instrument-label"><span class="emoji">⚙️</span><div><b>SRP Digital Twin</b><small>Multi-Asset · ${wells.length} Wells</small></div></div>
      <div class="side-heading">CONSOLE VIEWS</div>
      <button class="parameter ${srp.tab === 'l1' ? 'active' : ''}" data-srp-tab="l1"><span>L1 · Live GGL &amp; Dynacard</span><i>›</i></button>
      <button class="parameter ${srp.tab === 'l2' ? 'active' : ''}" data-srp-tab="l2"><span>L2 · Make-Model &amp; Setup</span><i>›</i></button>
      <button class="parameter ${srp.tab === 'l3' ? 'active' : ''}" data-srp-tab="l3"><span>L3 · Fleet &amp; Modbus Map</span><i>›</i></button>
      <div class="side-heading">FLEET DIRECTORY (${visible.length}/${wells.length})</div>
      <input class="input" id="srp-search" value="${esc(srp.search || '')}" placeholder="Search well or condition..." style="padding:7px 9px;font-size:11px">
      <select class="select" id="srp-field" style="margin-top:6px;padding:6px 8px;font-size:11px">
        <option value="ALL">All Fields (${(fleet.site_ids || []).length})</option>
        ${(fleet.site_ids || []).map(f => `<option value="${esc(f)}" ${srp.field === f ? 'selected' : ''}>${esc(f)}</option>`).join('')}
      </select>
      <div class="chart-controls" style="margin-top:6px">
        ${[['ALL', 'All'], ['fault', 'Faulted'], ['paused', 'Paused']].map(([f, lbl]) => `<button data-srp-sf="${f}" class="${srp.stateFilter === f ? 'active' : ''}" style="flex:1">${lbl}</button>`).join('')}
      </div>
      <div class="fleet-scroll">
        ${visible.slice(0, 80).map(w => {
          const dotCls = w.mode !== 'running' ? 'stopped' : w.condition !== 'healthy' ? 'alarm' : '';
          return `<button class="fleet-item ${w.asset_id === detail.asset_id ? 'active' : ''}" data-srp-well="${esc(w.asset_id)}">
            <span><b>${esc(w.asset_id)}</b><small>${esc(w.site_id)} · ${esc(w.architecture)}</small></span>
            <span class="fleet-dot ${dotCls}"></span>
          </button>`;
        }).join('')}
      </div>
    </aside>

    <section class="workspace-main">
      <div class="breadcrumbs">MULTI-ASSET TWINS &nbsp; / &nbsp; <span>SRP DIGITAL TWIN</span> &nbsp; / &nbsp; <span>${esc(detail.site_id)} · ${esc(detail.asset_id)}</span></div>
      <div class="work-title">
        <div>
          <h1>${esc(detail.asset_id)} · ${esc(detail.architecture)}</h1>
          <p>${esc(cfg.pump_unit_model)} · ${esc(detail.site_id)} Field · ${wells.length} calibrated wells (${runningCnt} running, ${faultedCnt} active faults)</p>
        </div>
        <span class="status-pill ${detail.fault?.kind !== 'healthy' ? 'demo' : ''}">● ${esc(st.drive_state || 'RUN')} · ${esc((detail.fault?.kind || 'healthy').replaceAll('_', ' ').toUpperCase())}</span>
      </div>
      ${tabHtml}
    </section>

    ${outputProtocolSidebar({
      id: 'srp',
      assetId: detail.asset_id,
      state,
      esc,
      parameters: ['polished_rod_load_lbf', 'polished_rod_position_in', 'spm', 'tubing_pa', 'casing_pa', 'liquid_rate_bpd', 'fillage_pct', 'motor_active_power_kw'],
      defaultUnit: 'lbf / kN',
    })}
  </div>

  <dialog class="mt-dialog" id="srp-comm-dialog">
    <h3 style="margin:0 0 12px">Commission New SRP Well</h3>
    <div class="form-grid">
      <label>Well ID<input id="comm-id" value="canyon-031"></label>
      <label>Field<select id="comm-field">${(fleet.site_ids || ['Canyon']).map(f => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select></label>
      <label>Make-Model Preset<select id="comm-model">${presetOptions}</select></label>
      <label>Stroke (m)<input id="comm-stroke" type="number" step="0.05" value="3.55"></label>
      <label>SPM<input id="comm-spm" type="number" step="0.1" value="6.0"></label>
      <label>Plunger (in)<input id="comm-plunger" type="number" step="0.05" value="1.75"></label>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px">
      <button class="small-btn" id="srp-comm-cancel">CANCEL</button>
      <button class="activate" id="srp-comm-save" style="width:auto;margin-top:0;padding:8px 16px">COMMISSION WELL</button>
    </div>
  </dialog>`;

  // Wire Navigation & Fleet
  document.querySelector('#back').onclick = landing;
  document.querySelectorAll('[data-srp-tab]').forEach(b => (b.onclick = () => { srp.tab = b.dataset.srpTab; renderSrpWorkspace(ctx); }));
  document.querySelector('#srp-search')?.addEventListener('input', e => { srp.search = e.target.value; renderSrpWorkspace(ctx); });
  document.querySelector('#srp-field')?.addEventListener('change', e => { srp.field = e.target.value; renderSrpWorkspace(ctx); });
  document.querySelectorAll('[data-srp-sf]').forEach(b => (b.onclick = () => { srp.stateFilter = b.dataset.srpSf; renderSrpWorkspace(ctx); }));

  const selectWell = async wid => {
    srp.selectedWell = wid;
    const r = await fetch(`/api/srp/wells/${encodeURIComponent(wid)}/detail`);
    if (r.ok) {
      srp.detail = await r.json();
      if (state.active) await syncOutput(true, wid).catch(() => {});
      renderSrpWorkspace(ctx);
    }
  };
  document.querySelectorAll('[data-srp-well],[data-srp-pick]').forEach(el => {
    el.onclick = () => selectWell(el.dataset.srpWell || el.dataset.srpPick);
  });

  // L1 Controls
  document.querySelector('#srp-quick-model')?.addEventListener('change', async e => {
    const r = await fetch(`/api/srp/wells/${encodeURIComponent(detail.asset_id)}/config`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pump_unit_model: e.target.value, apply_preset: true }),
    });
    if (r.ok) {
      srp.detail = await r.json();
      const fw = (srp.fleet?.wells || []).find(x => x.asset_id === detail.asset_id);
      if (fw) { fw.pump_unit_model = srp.detail.configuration.pump_unit_model; fw.architecture = srp.detail.architecture; }
      toast(`Switched ${detail.asset_id} to ${e.target.value}`);
      renderSrpWorkspace(ctx);
    }
  });
  document.querySelector('#srp-echo-ref')?.addEventListener('change', e => { srp.echoRefId = e.target.value; renderSrpWorkspace(ctx); });
  document.querySelector('#srp-fault-kind')?.addEventListener('change', e => { srp.faultKind = e.target.value; });
  document.querySelector('#srp-fault-sev')?.addEventListener('input', e => { srp.faultSeverity = Number(e.target.value); });
  document.querySelector('#srp-inject-fault')?.addEventListener('click', async () => {
    const kind = document.querySelector('#srp-fault-kind').value;
    const sev = Number(document.querySelector('#srp-fault-sev').value);
    const r = await fetch(`/api/srp/wells/${encodeURIComponent(detail.asset_id)}/fault`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind, severity: sev }),
    });
    if (r.ok) { srp.detail = await r.json(); toast(`Injected ${kind} on ${detail.asset_id}`); renderSrpWorkspace(ctx); }
  });
  document.querySelector('#srp-clear-fault')?.addEventListener('click', async () => {
    const r = await fetch(`/api/srp/wells/${encodeURIComponent(detail.asset_id)}/fault`, { method: 'DELETE' });
    if (r.ok) { srp.detail = await r.json(); toast(`Cleared fault on ${detail.asset_id}`); renderSrpWorkspace(ctx); }
  });
  document.querySelector('#srp-inject-phy')?.addEventListener('click', async () => {
    const sid = document.querySelector('#srp-phy-select').value;
    const r = await fetch(`/api/srp/wells/${encodeURIComponent(detail.asset_id)}/fault`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ scenario_id: sid, severity: srp.faultSeverity ?? 0.8 }),
    });
    if (r.ok) { srp.detail = await r.json(); toast(`Applied ${sid} on ${detail.asset_id}`); renderSrpWorkspace(ctx); }
  });

  for (const [id, act] of [['#srp-start', 'start'], ['#srp-pause', 'pause'], ['#srp-reset', 'reset']]) {
    document.querySelector(id)?.addEventListener('click', async () => {
      const r = await fetch(`/api/srp/wells/${encodeURIComponent(detail.asset_id)}/control`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: act }),
      });
      if (r.ok) { srp.detail = await r.json(); toast(`${detail.asset_id}: ${act}`); renderSrpWorkspace(ctx); }
    });
  }
  document.querySelector('#srp-spd')?.addEventListener('input', e => {
    document.querySelector('#srp-spd-lbl').textContent = `${Number(e.target.value).toFixed(1)}×`;
  });
  document.querySelector('#srp-apply-spd')?.addEventListener('click', async () => {
    const spd = Number(document.querySelector('#srp-spd').value);
    const r = await fetch(`/api/srp/wells/${encodeURIComponent(detail.asset_id)}/control`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'set_speed', speed: spd }),
    });
    if (r.ok) { srp.detail = await r.json(); toast(`Speed set to ${spd}×`); renderSrpWorkspace(ctx); }
  });

  // L2 Setup & Commissioning
  document.querySelector('#srp-save-cfg')?.addEventListener('click', async () => {
    const payload = {
      pump_unit_model: document.querySelector('#srp-cfg-model').value,
      apply_preset: document.querySelector('#srp-cfg-model').value !== cfg.pump_unit_model,
      stroke_m: Number(document.querySelector('#srp-cfg-stroke').value),
      spm: Number(document.querySelector('#srp-cfg-spm').value),
      plunger_m: Number(document.querySelector('#srp-cfg-plunger').value) * 0.0254,
      crank_m: Number(document.querySelector('#srp-cfg-crank').value),
      rocker_m: Number(document.querySelector('#srp-cfg-rocker').value),
      pitman_m: Number(document.querySelector('#srp-cfg-pitman').value),
      tubing_pa: Number(document.querySelector('#srp-cfg-tubing').value) * 1000,
      casing_pa: Number(document.querySelector('#srp-cfg-casing').value) * 1000,
      water_cut_fraction: Number(document.querySelector('#srp-cfg-wc').value) / 100,
    };
    const r = await fetch(`/api/srp/wells/${encodeURIComponent(detail.asset_id)}/config`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    });
    if (r.ok) {
      srp.detail = await r.json();
      const fw = (srp.fleet?.wells || []).find(x => x.asset_id === detail.asset_id);
      if (fw) { fw.pump_unit_model = srp.detail.configuration.pump_unit_model; fw.architecture = srp.detail.architecture; }
      toast(`Updated Make-Model & geometry for ${detail.asset_id}`);
      renderSrpWorkspace(ctx);
    }
  });

  const dlg = document.querySelector('#srp-comm-dialog');
  document.querySelector('#srp-open-comm')?.addEventListener('click', () => dlg?.showModal());
  document.querySelector('#srp-comm-cancel')?.addEventListener('click', () => dlg?.close());
  document.querySelector('#srp-comm-save')?.addEventListener('click', async () => {
    const payload = {
      asset_id: document.querySelector('#comm-id').value.trim(),
      site_id: document.querySelector('#comm-field').value,
      pump_unit_model: document.querySelector('#comm-model').value,
      stroke_m: Number(document.querySelector('#comm-stroke').value),
      spm: Number(document.querySelector('#comm-spm').value),
      plunger_m: Number(document.querySelector('#comm-plunger').value) * 0.0254,
    };
    const r = await fetch('/api/srp/commission', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const d = await r.json();
    if (!r.ok) return toast(d.error || 'Commissioning failed');
    dlg?.close();
    srp.detail = d;
    srp.selectedWell = d.asset_id;
    srp.fleet = await (await fetch('/api/srp/fleet')).json();
    toast(`Commissioned well ${d.asset_id}`);
    renderSrpWorkspace(ctx);
  });

  // L3 Fleet Actions
  for (const [id, act] of [['#srp-fleet-start', 'start_all'], ['#srp-fleet-pause', 'pause_all'], ['#srp-fleet-reset', 'reset_all']]) {
    document.querySelector(id)?.addEventListener('click', async () => {
      const r = await fetch('/api/srp/fleet/action', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: act }),
      });
      if (r.ok) {
        srp.fleet = await r.json();
        srp.detail = await (await fetch(`/api/srp/wells/${encodeURIComponent(detail.asset_id)}/detail`)).json();
        toast(`Fleet action: ${act}`);
        renderSrpWorkspace(ctx);
      }
    });
  }

  wireOutputSidebar({ id: 'srp', assetId: detail.asset_id, state, syncOutput, renderFn: () => renderSrpWorkspace(ctx), toast });

  if (srp.tab === 'l1') {
    const echoCard = (srp.references || []).find(c => c.id === srp.echoRefId);
    drawDynacard('#srp-surf-card', detail.history || [], st, false, echoCard);
    drawDynacard('#srp-dh-card', detail.history || [], st, true, null);
  }
}

function drawDynacard(selector, history, currentState, downhole, echoCard) {
  const canvas = document.querySelector(selector);
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  const c = canvas.getContext('2d');
  c.scale(dpr, dpr);
  const w = rect.width, h = rect.height;
  const pad = { l: 42, r: 12, t: 12, b: 24 };

  const pts = (history || []).slice(-65).map(p => ({
    x: downhole ? Number(p.pump_position_m) : Number(p.position_m),
    y: (downhole ? Number(p.pump_load_n) : Number(p.load_n)) / 1000,
  })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));

  c.strokeStyle = '#1b2d42';
  for (let i = 0; i <= 3; i++) {
    const gy = pad.t + ((h - pad.t - pad.b) * i) / 3;
    const gx = pad.l + ((w - pad.l - pad.r) * i) / 3;
    c.beginPath(); c.moveTo(pad.l, gy); c.lineTo(w - pad.r, gy); c.moveTo(gx, pad.t); c.lineTo(gx, h - pad.b); c.stroke();
  }
  if (pts.length < 3) return;

  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  if (echoCard) {
    echoCard.position_in.forEach(v => xs.push(v * 0.0254));
    echoCard.load_lbf.forEach(v => ys.push((v * 4.44822) / 1000));
  }
  let minX = Math.min(...xs), maxX = Math.max(...xs);
  let minY = Math.min(...ys), maxY = Math.max(...ys);
  if (minX === maxX) { minX -= 0.1; maxX += 0.1; }
  if (minY === maxY) { minY -= 5; maxY += 5; }
  const sx = (maxX - minX) * 0.08, sy = (maxY - minY) * 0.12;
  minX -= sx; maxX += sx; minY -= sy; maxY += sy;

  const px = v => pad.l + ((v - minX) * (w - pad.l - pad.r)) / (maxX - minX);
  const py = v => h - pad.b - ((v - minY) * (h - pad.t - pad.b)) / (maxY - minY);

  c.fillStyle = '#7891a5';
  c.font = '10px DM Sans';
  c.fillText(`${maxY.toFixed(0)}`, 4, pad.t + 8);
  c.fillText(`${minY.toFixed(0)}`, 4, h - pad.b);
  c.fillText(`${minX.toFixed(1)}m`, pad.l, h - 6);
  c.fillText(`${maxX.toFixed(1)}m`, w - pad.r - 28, h - 6);

  if (echoCard) {
    c.save();
    c.setLineDash([4, 4]);
    c.strokeStyle = '#64748b';
    c.lineWidth = 1.4;
    c.beginPath();
    echoCard.position_in.forEach((xi, i) => {
      const xm = xi * 0.0254;
      const ykn = (echoCard.load_lbf[i] * 4.44822) / 1000;
      i ? c.lineTo(px(xm), py(ykn)) : c.moveTo(px(xm), py(ykn));
    });
    c.stroke();
    c.restore();
  }

  c.beginPath();
  pts.forEach((p, i) => (i ? c.lineTo(px(p.x), py(p.y)) : c.moveTo(px(p.x), py(p.y))));
  c.strokeStyle = downhole ? '#38bdf8' : '#31d2bf';
  c.lineWidth = 2.2;
  c.stroke();

  const last = pts.at(-1);
  if (last) {
    c.beginPath();
    c.arc(px(last.x), py(last.y), 4, 0, Math.PI * 2);
    c.fillStyle = '#fde68a';
    c.fill();
  }
}
