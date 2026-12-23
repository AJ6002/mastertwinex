import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODEL_V2_PATH = path.join(__dirname, 'models', 'pjm_twin_model_v2.json');
const MODEL_V1_PATH = path.join(__dirname, 'models', 'pjm_twin_model.json');

const etFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  month: 'numeric',
  weekday: 'short',
  hour: 'numeric',
  hour12: false,
});

function easternBucket(date) {
  const parts = Object.fromEntries(etFormatter.formatToParts(date).map(p => [p.type, p.value]));
  const month = Number(parts.month); // 1..12
  const hour = Number(parts.hour) % 24; // 0..23
  const isWeekend = parts.weekday === 'Sat' || parts.weekday === 'Sun' ? 1 : 0;
  return { month, isWeekend, hour, key: `${month}:${isWeekend}:${hour}` };
}

function gaussianRandom() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function toIsoSeconds(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function round(v, d = 2) {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

const DEFAULT_ZONES = [
  { id: 'PSEG', name: 'PSE&G (NJ)', share: 0.21 },
  { id: 'PECO', name: 'PECO (SE PA)', share: 0.19 },
  { id: 'BGE', name: 'BGE (Baltimore)', share: 0.15 },
  { id: 'PEPCO', name: 'PEPCO (DC/MD)', share: 0.14 },
  { id: 'PPL', name: 'PPL (E/C PA)', share: 0.13 },
  { id: 'JCPL', name: 'JCP&L (N/Coast NJ)', share: 0.09 },
  { id: 'DPL', name: 'DPL (DE/Delmarva)', share: 0.05 },
  { id: 'AECO', name: 'AECO (South NJ)', share: 0.04 },
];

const DEFAULT_FUEL_CAP = {
  nuclear: 14500,
  gas: 26000,
  coal: 14000,
  hydro: 2800,
  wind: 3200,
  solar: 4500,
};

const DEFAULT_THRESHOLDS = {
  warning_load_mw: 48000,
  critical_load_mw: 55000,
  warning_ramp_mw_h: 3500,
  reserve_warn_mw: 12000,
  reserve_crit_mw: 6000,
};

function computeWeatherTerms(weather, wm) {
  if (!wm) return { cdd: 0, hdd: 0, hum_cdd: 0, weather_load_mw: 0 };
  const tBase = Number(wm.t_base_c ?? 18.0);
  const cdd = Math.max(0, weather.temp_c - tBase);
  const hdd = Math.max(0, tBase - weather.temp_c);
  const humCdd = cdd * Math.max(0, (weather.rh_pct - 50) / 50);
  const weatherLoad =
    Number(wm.beta_cdd || 0) * cdd +
    Number(wm.beta_cdd_sq || 0) * cdd * cdd +
    Number(wm.beta_hdd || 0) * hdd +
    Number(wm.beta_hdd_sq || 0) * hdd * hdd +
    Number(wm.beta_humidity_cdd || 0) * humCdd +
    Number(wm.beta_solar || 0) * weather.solar_wm2;
  return {
    cdd: round(cdd, 2),
    hdd: round(hdd, 2),
    hum_cdd: round(humCdd, 2),
    weather_load_mw: round(weatherLoad, 2),
  };
}

function legacyScenarioDelta(scenarioSpec, localHour, hoursSinceStart, baseline) {
  if (!scenarioSpec || scenarioSpec.id === 'normal') return 0;
  if (scenarioSpec.id === 'heatwave') {
    const peak = Number(scenarioSpec.peak_delta_mw ?? 17500);
    const diff = ((localHour - 16 + 36) % 24) - 12;
    const bell = Math.exp(-0.5 * (diff / 4.2) ** 2);
    const rampIn = Math.min(1, (hoursSinceStart + 1) / 3);
    const seasonalLift = Math.max(0, 41000 - baseline) * 0.55;
    return (seasonalLift + peak * (0.45 + 0.55 * bell)) * rampIn;
  }
  if (scenarioSpec.id === 'cold_snap') {
    const dM = ((localHour - 8 + 36) % 24) - 12;
    const dE = ((localHour - 19 + 36) % 24) - 12;
    const wave = 11000 * Math.exp(-0.5 * (dM / 2.8) ** 2) + 13500 * Math.exp(-0.5 * (dE / 3.2) ** 2);
    return (3500 + wave) * Math.min(1, (hoursSinceStart + 1) / 2);
  }
  if (scenarioSpec.id === 'holiday') {
    return Number(scenarioSpec.delta_mw ?? -6200) * Math.min(1, (hoursSinceStart + 1) / 3);
  }
  if (scenarioSpec.id === 'grid_drop') {
    const drop = Number(scenarioSpec.drop_mw ?? -9500);
    const tau = Number(scenarioSpec.recovery_tau_hours ?? 6.0);
    return drop * Math.exp(-hoursSinceStart / tau);
  }
  return 0;
}

class PjmCalibratedTwin {
  constructor(modelPath = null, hooks = {}) {
    const chosen = modelPath || (fs.existsSync(MODEL_V2_PATH) ? MODEL_V2_PATH : MODEL_V1_PATH);
    this.modelPath = chosen;
    this.model = JSON.parse(fs.readFileSync(chosen, 'utf-8'));
    this.isV2 = this.model.schema === 'mastertwinex.pjm_twin_model.v2';
    this.zonesSpec = this.model.zones || DEFAULT_ZONES;
    this.fuelCap = this.model.fuel_mix_capacity_mw || DEFAULT_FUEL_CAP;
    this.thresholds = this.model.alarm_thresholds || DEFAULT_THRESHOLDS;
    this.scenariosById = new Map(this.model.scenarios.map(s => [s.id, s]));
    this.hooks = { onRow: hooks.onRow || null, onActivity: hooks.onActivity || null };
    this.controls = {
      temp_offset_c: 0,
      rh_override_pct: null,
      cloud_cover_pct: 0,
      wind_kmh_override: null,
      large_load_growth_pct: 0,
    };
    this.alarmSince = new Map();
    this.reset();
  }

  setHooks(hooks = {}) {
    this.hooks = {
      onRow: hooks.onRow !== undefined ? hooks.onRow : this.hooks.onRow,
      onActivity: hooks.onActivity !== undefined ? hooks.onActivity : this.hooks.onActivity,
    };
  }

  _emitRow(entry, sourceEvent) {
    if (typeof this.hooks?.onRow === 'function') {
      try {
        this.hooks.onRow(entry, { sourceEvent, controls: { ...this.controls } });
      } catch {
        // Never break simulation on logging hook failure
      }
    }
  }

  getModelVersion() {
    return this.isV2 ? 2 : 1;
  }

  computeZones(loadMw) {
    const out = this.zonesSpec.map((z, i) => ({
      id: z.id,
      name: z.name,
      share: z.share,
      load_mw: round(loadMw * z.share, 2),
      _idx: i,
    }));
    // Keep exact sum equality on the largest zone
    const sumOthers = out.slice(1).reduce((a, z) => a + z.load_mw, 0);
    if (out.length) out[0].load_mw = round(loadMw - sumOthers, 2);
    return out.map(({ _idx, ...rest }) => rest);
  }

  computeFuelMix(loadMw, weather) {
    const cap = this.fuelCap;
    const solarAvail = cap.solar * clamp((weather?.solar_wm2 ?? 0) / 850, 0, 1);
    const windAvail = cap.wind * clamp(((weather?.wind_kmh ?? 15) - 10) / 35, 0, 1);
    const nuclearAvail = cap.nuclear * 0.92;
    const hydroAvail = cap.hydro * (0.35 + 0.55 * Math.min(1, loadMw / 55000));
    const totalAvailCap = solarAvail + windAvail + nuclearAvail + hydroAvail + cap.gas + cap.coal;

    let rem = loadMw;
    const take = avail => {
      const used = Math.min(rem, avail);
      rem -= used;
      return round(used, 2);
    };
    const solar = take(solarAvail);
    const wind = take(windAvail);
    const nuclear = take(nuclearAvail);
    const hydro = take(hydroAvail);
    const gas = take(cap.gas);
    const coal = take(cap.coal);
    const imports_mw = round(Math.max(0, rem), 2);
    const reserve_margin_mw = round(Math.max(0, totalAvailCap - loadMw), 2);

    return {
      mix: { nuclear, gas, coal, hydro, wind, solar, imports: imports_mw },
      total_avail_cap_mw: round(totalAvailCap, 2),
      reserve_margin_mw,
    };
  }

  evaluateAlarms(entry, prevEntry) {
    const th = this.thresholds;
    const nowIso = entry.timestamp_utc;
    const raw = [];

    const track = (id, active, priority, value, limit, unit, cause, consequence, action) => {
      if (active) {
        if (!this.alarmSince.has(id)) this.alarmSince.set(id, nowIso);
        raw.push({
          id,
          priority,
          active: true,
          value: round(value, 1),
          limit: round(limit, 1),
          unit,
          cause,
          consequence,
          action,
          since_utc: this.alarmSince.get(id),
        });
      } else {
        this.alarmSince.delete(id);
      }
    };

    const critLoad = entry.load_mw >= th.critical_load_mw;
    track(
      'LOAD_CRITICAL_55K',
      critLoad,
      'CRITICAL',
      entry.load_mw,
      th.critical_load_mw,
      'MW',
      'Extreme regional peak demand exceeding 55,000 MW limit.',
      'Tight operating reserve margin and potential voltage reduction.',
      'Verify demand-response dispatch and monitor tie-line headroom.'
    );

    // Suppress HIGH load alarm when CRITICAL is already active (ISA-18.2 anti-flooding)
    track(
      'LOAD_HIGH_48K',
      !critLoad && entry.load_mw >= th.warning_load_mw,
      'HIGH',
      entry.load_mw,
      th.warning_load_mw,
      'MW',
      'Elevated PJM East demand approaching peak alert limit.',
      'Reduced reserve cushion during upcoming peak hours.',
      'Prepare peaking gas units and monitor weather ramp rate.'
    );

    const ramp = prevEntry ? Math.abs(entry.load_mw - prevEntry.load_mw) : 0;
    track(
      'RAMP_RATE_HIGH',
      ramp >= th.warning_ramp_mw_h,
      'HIGH',
      ramp,
      th.warning_ramp_mw_h,
      'MW/h',
      prevEntry && entry.load_mw < prevEntry.load_mw
        ? 'Rapid load drop (possible feeder outage or data-center switchover).'
        : 'Rapid upward load ramp exceeding normal hourly slew.',
      'Frequency excursion or fast reserve depletion risk.',
      'Check fast-ramping gas reserve and zone disturbance logs.'
    );

    const reserve = entry.reserve_margin_mw ?? 99999;
    if (reserve < th.reserve_crit_mw) {
      track(
        'RESERVE_LOW',
        true,
        'CRITICAL',
        reserve,
        th.reserve_crit_mw,
        'MW',
        'Available regional generation minus load dropped below critical reserve.',
        'High risk of emergency imports or load curtailment.',
        'Initiate emergency import schedule and alert control room supervisor.'
      );
    } else if (reserve < th.reserve_warn_mw) {
      track(
        'RESERVE_LOW',
        true,
        'HIGH',
        reserve,
        th.reserve_warn_mw,
        'MW',
        'Operating reserve margin dipped below 12,000 MW warning buffer.',
        'Limited buffer for unexpected generator or transmission trip.',
        'Stage standby thermal capacity and review interchange limits.'
      );
    } else {
      track('RESERVE_LOW', false, 'HIGH', reserve, th.reserve_warn_mw, 'MW', '', '', '');
    }

    return raw;
  }

  getWeatherForBucket(key, hour, scen, scenTicks) {
    const clim = this.isV2 ? this.model.weather_climatology?.[key] : null;
    let tempC = clim ? Number(clim[0]) : 16 + 7 * Math.sin(((hour - 9) / 24) * Math.PI * 2);
    let rhPct = clim ? Number(clim[1]) : 60;
    let windKmh = clim ? Number(clim[2]) : 15;
    let solarWm2 = clim ? Number(clim[3]) : Math.max(0, 620 * Math.sin(((hour - 6) / 12) * Math.PI));

    // Weather-driven scenario profiles (instead of crude multipliers)
    if (scen?.id === 'heatwave') {
      const rampIn = Math.min(1, (scenTicks + 1) / 3);
      const diff = ((hour - 15 + 36) % 24) - 12;
      const bell = Math.exp(-0.5 * (diff / 4.2) ** 2);
      const targetTemp = Number(scen.target_temp_c ?? 37.5) - 6.5 * (1 - bell);
      tempC = tempC + (targetTemp - tempC) * rampIn;
      const targetRh = Number(scen.target_rh_pct ?? 72);
      rhPct = rhPct + (targetRh - rhPct) * rampIn;
      if (hour >= 7 && hour <= 19) {
        const daylight = Math.sin(((hour - 6) / 13) * Math.PI);
        solarWm2 = Math.max(solarWm2, Number(scen.target_solar_wm2 ?? 880) * daylight);
      }
      windKmh = windKmh + (Number(scen.target_wind_kmh ?? 11) - windKmh) * rampIn;
    } else if (scen?.id === 'cold_snap') {
      const rampIn = Math.min(1, (scenTicks + 1) / 3);
      const diffMorning = ((hour - 7 + 36) % 24) - 12;
      const bellCold = Math.exp(-0.5 * (diffMorning / 5.0) ** 2);
      const targetTemp = Number(scen.target_temp_c ?? -14.0) + 4.5 * (1 - bellCold);
      tempC = tempC + (targetTemp - tempC) * rampIn;
      rhPct = rhPct + (Number(scen.target_rh_pct ?? 45) - rhPct) * rampIn;
      windKmh = windKmh + (Number(scen.target_wind_kmh ?? 28) - windKmh) * rampIn;
    }

    // Apply operator manual weather overrides
    tempC += Number(this.controls.temp_offset_c || 0);
    if (this.controls.rh_override_pct !== null && this.controls.rh_override_pct !== undefined) {
      rhPct = Number(this.controls.rh_override_pct);
    }
    if (this.controls.wind_kmh_override !== null && this.controls.wind_kmh_override !== undefined) {
      windKmh = Number(this.controls.wind_kmh_override);
    }
    const cloudFrac = clamp(Number(this.controls.cloud_cover_pct || 0) / 100, 0, 1);
    solarWm2 = Math.max(0, solarWm2 * (1 - 0.85 * cloudFrac));

    return {
      temp_c: round(clamp(tempC, -30, 48), 2),
      rh_pct: round(clamp(rhPct, 10, 100), 1),
      wind_kmh: round(clamp(windKmh, 0, 100), 1),
      solar_wm2: round(solarWm2, 1),
    };
  }

  setControls(patch = {}) {
    const num = (v, lo, hi, label) => {
      if (v === undefined) return undefined;
      if (v === null || v === '') return null;
      const n = Number(v);
      if (!Number.isFinite(n) || n < lo || n > hi) {
        throw Error(`${label} must be between ${lo} and ${hi}.`);
      }
      return n;
    };
    const next = { ...this.controls };
    const tOff = num(patch.temp_offset_c, -25, 25, 'temp_offset_c');
    if (tOff !== undefined) next.temp_offset_c = tOff ?? 0;
    const rh = num(patch.rh_override_pct, 10, 100, 'rh_override_pct');
    if (rh !== undefined) next.rh_override_pct = rh;
    const cloud = num(patch.cloud_cover_pct, 0, 100, 'cloud_cover_pct');
    if (cloud !== undefined) next.cloud_cover_pct = cloud ?? 0;
    const wind = num(patch.wind_kmh_override, 0, 80, 'wind_kmh_override');
    if (wind !== undefined) next.wind_kmh_override = wind;
    const growth = num(patch.large_load_growth_pct, 0, 30, 'large_load_growth_pct');
    if (growth !== undefined) next.large_load_growth_pct = growth ?? 0;

    this.controls = next;
    // Immediately advance 1 tick so UI reflects override right away
    const latest = this.step('override');
    return { controls: { ...this.controls }, latest };
  }

  reset(startTimeUtc = null) {
    const seed = this.model.seed_history;
    this.residuals = seed.map(r => Number(r.residual));
    this.sequence = 0;
    this.scenarioId = 'normal';
    this.scenarioTicks = 0;
    this.alarmSince.clear();
    this.controls = {
      temp_offset_c: 0,
      rh_override_pct: null,
      cloud_cover_pct: 0,
      wind_kmh_override: null,
      large_load_growth_pct: 0,
    };

    const base = startTimeUtc ? new Date(startTimeUtc) : new Date();
    base.setUTCMinutes(0, 0, 0);
    this.cursor = new Date(base.getTime() - seed.length * 3600_000);
    this.history = [];
    for (const r of seed) {
      this.cursor = new Date(this.cursor.getTime() + 3600_000);
      const bkKey = `${r.month}:${r.is_weekend}:${r.local_hour}`;
      const baseLoad = this.isV2
        ? Number(this.model.buckets_base_load?.[bkKey] ?? this.model.stats.mean)
        : Number(this.model.buckets_mean?.[bkKey] ?? this.model.stats.mean);
      const weather = {
        temp_c: Number(r.temp_c ?? 15.0),
        rh_pct: Number(r.rh_pct ?? 60.0),
        wind_kmh: Number(r.wind_kmh ?? 15.0),
        solar_wm2: Number(r.solar_wm2 ?? 0.0),
      };
      const terms = computeWeatherTerms(weather, this.model.weather_model);
      const loadMw = Number(r.load_mw);
      const dispatch = this.computeFuelMix(loadMw, weather);
      const entry = {
        timestamp_utc: toIsoSeconds(this.cursor),
        asset_id: this.model.asset_id,
        load_mw: loadMw,
        baseline_mw: round(baseLoad, 2),
        weather_load_mw: terms.weather_load_mw,
        scenario: 'normal',
        scenario_name: 'Normal Grid',
        scenario_delta_mw: 0,
        month: r.month,
        is_weekend: Boolean(r.is_weekend),
        local_hour_et: r.local_hour,
        weather: { ...weather, cdd: terms.cdd, hdd: terms.hdd, hum_cdd: terms.hum_cdd },
        zones: this.computeZones(loadMw),
        fuel_mix: dispatch.mix,
        total_avail_cap_mw: dispatch.total_avail_cap_mw,
        reserve_margin_mw: dispatch.reserve_margin_mw,
        sequence: this.sequence++,
      };
      const prev = this.history.at(-1) || null;
      entry.alarms = this.evaluateAlarms(entry, prev);
      this.history.push(entry);
      this._emitRow(entry, 'seed');
    }
    this.gridFrequencyHz=60;
    this.gridGenerationMw=this.history.at(-1)?.load_mw||this.model.stats.mean;
  }

  setScenario(idOrName) {
    const raw = String(idOrName ?? 'normal').trim().toLowerCase();
    let found = this.scenariosById.get(raw);
    if (!found) found = this.model.scenarios.find(s => s.name.toLowerCase() === raw);
    if (!found) {
      const aliases = {
        'normal demand': 'normal',
        'normal grid': 'normal',
        'peak demand': 'heatwave',
        'summer heatwave': 'heatwave',
        'winter cold snap': 'cold_snap',
        'low demand': 'holiday',
        'low demand / holiday': 'holiday',
        'grid stress': 'cold_snap',
        'grid drop': 'grid_drop',
        'grid drop / outage': 'grid_drop',
      };
      found = this.scenariosById.get(aliases[raw] || 'normal');
    }
    this.scenarioId = found ? found.id : 'normal';
    this.scenarioTicks = 0;
    return this.getScenario();
  }

  getScenario() {
    return this.scenariosById.get(this.scenarioId) || this.model.scenarios[0];
  }

  step(sourceEvent = 'step') {
    this.cursor = new Date(this.cursor.getTime() + 3600_000);
    const { month, isWeekend, hour, key } = easternBucket(this.cursor);
    const scen = this.getScenario();

    // For holiday scenario, use weekend seasonal base bucket
    const lookupKey = scen?.id === 'holiday' ? `${month}:1:${hour}` : key;
    const baseLoad = this.isV2
      ? Number(this.model.buckets_base_load?.[lookupKey] ?? this.model.stats.mean)
      : Number(this.model.buckets_mean?.[lookupKey] ?? this.model.stats.mean);

    const { phi1, phi24, sigma_mw, residual_p1_mw, residual_p99_mw } = this.model.ar_model;
    const rPrev1 = this.residuals.at(-1) ?? 0;
    const rPrev24 = this.residuals.length >= 24 ? this.residuals[this.residuals.length - 24] : rPrev1;
    const nextResid = clamp(
      phi1 * rPrev1 + phi24 * rPrev24 + sigma_mw * gaussianRandom(),
      residual_p1_mw,
      residual_p99_mw
    );
    this.residuals.push(nextResid);
    if (this.residuals.length > 96) this.residuals.shift();

    const weather = this.getWeatherForBucket(key, hour, scen, this.scenarioTicks);
    const terms = computeWeatherTerms(weather, this.model.weather_model);

    let eventDelta = 0;
    if (this.isV2) {
      if (scen?.id === 'holiday') {
        eventDelta = Number(scen.delta_mw ?? -4500) * Math.min(1, (this.scenarioTicks + 1) / 3);
      } else if (scen?.id === 'grid_drop') {
        const drop = Number(scen.drop_mw ?? -9500);
        const tau = Number(scen.recovery_tau_hours ?? 6.0);
        eventDelta = drop * Math.exp(-this.scenarioTicks / tau);
      }
    } else {
      eventDelta = legacyScenarioDelta(scen, hour, this.scenarioTicks, baseLoad);
    }
    this.scenarioTicks += 1;

    const growthFactor = 1 + Number(this.controls.large_load_growth_pct || 0) / 100;
    const rawTotal = (baseLoad + terms.weather_load_mw + nextResid + eventDelta) * growthFactor;
    const { contract_min_mw, contract_max_mw } = this.model.stats;
    const loadMw = round(clamp(rawTotal, contract_min_mw, contract_max_mw), 2);
    const dispatch = this.computeFuelMix(loadMw, weather);

    const prev = this.history.at(-1) || null;
    // Single-area swing equation with assumed inertia, droop and governor lag.
    // The PJME dataset has demand only; this is an aggregate response proxy.
    const priorLoad=prev?.load_mw||loadMw;
    let maxFrequencyDeviation=0;
    for(let second=1;second<=3600;second++){
      const demand=scen?.id==='grid_drop'?loadMw:priorLoad+(loadMw-priorLoad)*second/3600;
      const command=demand+2000*(60-this.gridFrequencyHz);
      this.gridGenerationMw+=(command-this.gridGenerationMw)/45;
      const imbalance=this.gridGenerationMw-demand;
      this.gridFrequencyHz=clamp(this.gridFrequencyHz+60/(2*5)*(imbalance/60000-1.0*(this.gridFrequencyHz-60)/60),57,63);
      maxFrequencyDeviation=Math.max(maxFrequencyDeviation,Math.abs(this.gridFrequencyHz-60));
    }
    const entry = {
      timestamp_utc: toIsoSeconds(this.cursor),
      asset_id: this.model.asset_id,
      load_mw: loadMw,
      baseline_mw: round(baseLoad, 2),
      weather_load_mw: terms.weather_load_mw,
      scenario: scen.id,
      scenario_name: scen.name,
      scenario_delta_mw: round(eventDelta, 2),
      month,
      is_weekend: Boolean(isWeekend),
      local_hour_et: hour,
      weather: { ...weather, cdd: terms.cdd, hdd: terms.hdd, hum_cdd: terms.hum_cdd },
      zones: this.computeZones(loadMw),
      fuel_mix: dispatch.mix,
      total_avail_cap_mw: dispatch.total_avail_cap_mw,
      reserve_margin_mw: dispatch.reserve_margin_mw,
      grid_frequency_hz: round(this.gridFrequencyHz,3),
      generation_mw: round(this.gridGenerationMw,2),
      power_imbalance_mw: round(this.gridGenerationMw-loadMw,2),
      max_frequency_deviation_hz: round(maxFrequencyDeviation,3),
      sequence: this.sequence++,
    };
    entry.alarms = this.evaluateAlarms(entry, prev);
    this.history.push(entry);
    if (this.history.length > 240) this.history.shift();
    this._emitRow(entry, sourceEvent);
    return entry;
  }

  generateBurst(count = 25, sourceEvent = 'burst') {
    const n = clamp(Number(count) || 25, 1, 200);
    const out = [];
    for (let i = 0; i < n; i++) out.push(this.step(sourceEvent));
    return out;
  }

  // Lane A strict contract payload for WP500 PJM v3
  toIngestSample(entry, includeAssetId = false) {
    const s = { timestamp_utc: entry.timestamp_utc, load_mw: entry.load_mw };
    if (includeAssetId) s.asset_id = entry.asset_id || 'PJME';
    return s;
  }

  getHistory(limit = 96) {
    const n = clamp(Number(limit) || 96, 1, 240);
    return this.history.slice(-n);
  }

  getSummary() {
    const latest = this.history.at(-1) || null;
    const prev = this.history.length >= 2 ? this.history[this.history.length - 2] : null;
    const scen = this.getScenario();
    const bucketCount = this.isV2
      ? Object.keys(this.model.buckets_base_load || {}).length
      : Object.keys(this.model.buckets_mean || {}).length;
    return {
      version: this.getModelVersion(),
      schema: this.model.schema,
      provenance: this.model.provenance || 'PJME_hourly (2002-2018)',
      asset_id: this.model.asset_id,
      timezone: this.model.timezone,
      calibrated_at: this.model.calibrated_at,
      weather_hubs: this.model.weather_hubs || [],
      weather_model: this.model.weather_model || null,
      alarm_thresholds: this.thresholds,
      stats: this.model.stats,
      ar_model: this.model.ar_model,
      buckets: bucketCount,
      diurnal_mean_mw: this.model.diurnal_mean_mw,
      scenarios: this.model.scenarios,
      active_scenario: scen,
      weather_override: { ...this.controls },
      large_load_growth_pct: this.controls.large_load_growth_pct,
      latest,
      prev_load_mw: prev ? prev.load_mw : null,
      latest_weather: latest?.weather || null,
      latest_zones: latest?.zones || [],
      latest_fuel_mix: latest?.fuel_mix || null,
      reserve_margin_mw: latest?.reserve_margin_mw ?? null,
      total_avail_cap_mw: latest?.total_avail_cap_mw ?? null,
      active_alarms: latest?.alarms || [],
      history_count: this.history.length,
    };
  }
}

export { PjmCalibratedTwin };
