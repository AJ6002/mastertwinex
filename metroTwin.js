// Physics-based MetroPT-3 (APU-01) train air compressor digital twin.
// Runs a 1-second internal ODE loop and averages every 60 ticks into 1-minute
// historian samples matching the real APU-01 replay polarity:
//   COMP = 1.0 idle / 0.0 loaded (active-low)
//   MPG  = 1.0 idle / 0.0 loaded (active-low)
//   DV_eletric = 0.0 idle / 1.0 loaded (active-high)
//   TP2  ~ -0.016 bar idle / ~9.7 bar loaded
//   H1   ~ Reservoirs idle / ~-0.014 bar loaded

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 4) => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

function toIsoSeconds(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function jitter(amp) {
  return (Math.random() - 0.5) * 2 * amp;
}

export const METRO_SIGNALS = [
  'TP2',
  'TP3',
  'H1',
  'DV_pressure',
  'Reservoirs',
  'Oil_temperature',
  'Motor_current',
  'COMP',
  'DV_eletric',
  'Towers',
  'MPG',
  'LPS',
  'Pressure_switch',
  'Oil_level',
  'Caudal_impulses',
];

export const METRO_SCENARIOS = [
  {
    id: 'normal',
    name: 'Normal operation',
    description: 'Healthy APU-01 load/unload hysteresis (8.2–9.8 bar), nominal tiny leak (0.02 m³/min), LPS = 0.',
  },
  {
    id: 'air_leak_gradual',
    name: 'Gradual air leak',
    description: 'Smooth leak ramp (0.02 → 1.24 m³/min over 180 min) driving sustained loaded duty, DV_pressure bleed, and warmer oil.',
  },
  {
    id: 'air_leak_severe',
    name: 'Severe air leak',
    description: 'Fast leak ramp exceeding compressor capacity (0.02 → 1.45 m³/min), sagging tank pressure below 7.0 bar (LPS = 1).',
  },
  {
    id: 'overheating',
    name: 'Overheating',
    description: 'Oil cooler efficiency degrades (1.0 → 0.25 over 120 min), pushing Oil_temperature past 76 °C.',
  },
  {
    id: 'compressor_fault',
    name: 'Compressor fault',
    description: 'Reduced volumetric output (1.30 → 0.35 m³/min over 60 min), causing long loaded intervals and slow recovery.',
  },
];

const SCENARIO_ALIASES = {
  normal: 'normal',
  'normal operation': 'normal',
  air_leak_gradual: 'air_leak_gradual',
  'gradual air leak': 'air_leak_gradual',
  'air leak': 'air_leak_gradual',
  leak: 'air_leak_gradual',
  air_leak_severe: 'air_leak_severe',
  'severe air leak': 'air_leak_severe',
  overheating: 'overheating',
  heat: 'overheating',
  compressor_fault: 'compressor_fault',
  'compressor fault': 'compressor_fault',
  fault: 'compressor_fault',
};

const DEFAULT_SPEC = {
  tankVolumeM3: 1.5,
  pAtmBar: 1.01325,
  cutInBar: 8.2,
  cutOutBar: 9.8,
  reliefBar: 10.05,
  lpsBar: 7.0,
  compCapacityM3Min: 1.30,
  baseDemandM3Min: 0.08,
  nominalLeakM3Min: 0.02,
  ambientC: 49.0,
  spinDownSec: 360,
  towerToggleSec: 60,
};

export class MetroPhysicsTwin {
  constructor(spec = {}) {
    this.spec = { ...DEFAULT_SPEC, ...spec };
    this.scenarios = METRO_SCENARIOS;
    this.scenariosById = new Map(METRO_SCENARIOS.map(s => [s.id, s]));
    this.reset();
  }

  reset(startTimeUtc = null) {
    this.scenarioId = 'normal';
    this.scenarioMinutes = 0;
    this.sequence = 0;
    this.totalSec = 0;

    // Physical state calibrated to normal APU-01 replay (lines 1-45)
    this.reservoirBar = 8.93;
    this.oilC = 54.0;
    this.loaded = false;
    this.spinDownRemainingSec = 0;
    this.towerPhase = 1; // flips 1 <-> 0 during loaded dryer purge cycles
    this.history = [];

    const base = startTimeUtc ? new Date(startTimeUtc) : new Date();
    base.setUTCSeconds(0, 0);
    // Pre-generate 60 baseline normal minutes ending at base so charts render immediately
    this.cursor = new Date(base.getTime() - 60 * 60_000);
    for (let i = 0; i < 60; i++) {
      this.step();
    }
  }

  getScenario() {
    return this.scenariosById.get(this.scenarioId) || METRO_SCENARIOS[0];
  }

  setScenario(idOrName) {
    const raw = String(idOrName ?? '').trim().toLowerCase();
    const mapped = SCENARIO_ALIASES[raw];
    if (!mapped || !this.scenariosById.has(mapped)) {
      throw Error(`Unknown Metro scenario: ${idOrName}`);
    }
    this.scenarioId = mapped;
    this.scenarioMinutes = 0;
    return this.getScenario();
  }

  _scenarioParams() {
    const s = this.spec;
    const m = this.scenarioMinutes;
    let qComp = s.compCapacityM3Min;
    let qLeak = s.nominalLeakM3Min;
    let coolerFactor = 1.0;
    let leakProgress = 0;

    if (this.scenarioId === 'air_leak_gradual') {
      leakProgress = clamp(m / 180, 0, 1);
      qLeak = s.nominalLeakM3Min + 1.22 * leakProgress;
    } else if (this.scenarioId === 'air_leak_severe') {
      leakProgress = clamp(m / 60, 0, 1);
      qLeak = s.nominalLeakM3Min + 1.43 * leakProgress;
    } else if (this.scenarioId === 'overheating') {
      const p = clamp(m / 120, 0, 1);
      coolerFactor = 1.0 - 0.75 * p;
    } else if (this.scenarioId === 'compressor_fault') {
      const p = clamp(m / 60, 0, 1);
      qComp = s.compCapacityM3Min - 0.95 * p;
    }

    return { qComp, qLeak, coolerFactor, leakProgress };
  }

  step() {
    const s = this.spec;
    const { qComp, qLeak, coolerFactor, leakProgress } = this._scenarioParams();

    const sums = {};
    for (const k of METRO_SIGNALS) sums[k] = 0;
    let loadedTicks = 0;
    let spinDownActive = false;

    for (let t = 0; t < 60; t++) {
      this.totalSec += 1;

      // Hysteresis load/unload controller
      if (this.reservoirBar <= s.cutInBar && !this.loaded) {
        this.loaded = true;
        this.spinDownRemainingSec = 0;
      } else if (this.reservoirBar >= s.cutOutBar && this.loaded) {
        this.loaded = false;
        this.spinDownRemainingSec = s.spinDownSec;
      }

      if (!this.loaded && this.spinDownRemainingSec > 0) {
        this.spinDownRemainingSec -= 1;
        spinDownActive = true;
      }

      // Dryer tower purge alternation while loaded (30 s / 30 s → ~0.50 avg per loaded min, matching real APU-01)
      if (this.loaded) {
        this.towerPhase = Math.floor(this.totalSec / 30) % 2;
      } else {
        this.towerPhase = 1;
      }

      // Smooth passenger-door/brake air demand fluctuation
      const qDemand = s.baseDemandM3Min + 0.015 * Math.sin(this.totalSec / 1800) + 0.006 * Math.sin(this.totalSec / 240);
      const qSupply = this.loaded ? qComp : 0;
      const qPurge = this.loaded && this.towerPhase === 0 ? 0.02 : 0;
      const qRelief = this.reservoirBar >= s.reliefBar ? Math.max(0, qSupply - qDemand - qLeak) : 0;
      const netFlowM3Min = qSupply - qDemand - qLeak - qPurge - qRelief;

      // Isothermal tank mass balance (dt = 1 s = 1/60 min)
      this.reservoirBar = clamp(
        this.reservoirBar + (s.pAtmBar * netFlowM3Min) / (s.tankVolumeM3 * 60),
        0,
        s.reliefBar
      );

      // First-order oil thermal ODE
      const heatRate = this.loaded ? 0.095 : this.spinDownRemainingSec > 0 ? 0.008 : 0.0;
      const cooling = coolerFactor * 0.0012 * (this.oilC - s.ambientC);
      this.oilC = clamp(this.oilC + heatRate - cooling, 30.0, 110.0);

      // Signal polarity matching real MetroPT-3 APU-01 JSONL
      const compVal = this.loaded ? 0.0 : 1.0; // active-low
      const mpgVal = this.loaded ? 0.0 : 1.0; // active-low
      const dvEletricVal = this.loaded ? 1.0 : 0.0; // active-high

      const tp3Val = clamp(this.reservoirBar + 0.001 + jitter(0.001), 0, 10.085);
      const tp2Val = this.loaded
        ? clamp(tp3Val + 0.20 - 0.85 * leakProgress + jitter(0.02), -0.019, 9.878)
        : -0.016 + jitter(0.0015);
      const h1Val = this.loaded
        ? -0.013 + 0.005 * leakProgress + jitter(0.002)
        : clamp(this.reservoirBar - 0.011 + jitter(0.001), -0.017, 10.025);

      // Drain valve pressure bleed rises smoothly with orifice leak flow when loaded
      const dvPressureVal = this.loaded
        ? clamp(-0.025 + 1.98 * leakProgress + jitter(0.008), -0.026, 2.071)
        : -0.025 + jitter(0.001);

      const motorCurrentVal = this.loaded
        ? clamp(6.0 - 0.28 * leakProgress + jitter(0.025), 0.035, 6.065)
        : this.spinDownRemainingSec > 0
        ? clamp(3.85 + jitter(0.02), 0.035, 6.065)
        : 0.041 + jitter(0.001);

      const lpsVal = this.reservoirBar < s.lpsBar ? 1.0 : 0.0;
      const towersVal = this.loaded ? (this.towerPhase === 1 ? 1.0 : 0.0) : 1.0;

      // In normal operation keep healthy flags at 1.0 (avoid mimicking parked-train polling dropout)
      const pressureSwitchVal = 1.0;
      const oilLevelVal = 1.0;
      const caudalVal = 1.0;

      if (this.loaded) loadedTicks += 1;

      sums.TP2 += tp2Val;
      sums.TP3 += tp3Val;
      sums.H1 += h1Val;
      sums.DV_pressure += dvPressureVal;
      sums.Reservoirs += this.reservoirBar;
      sums.Oil_temperature += this.oilC;
      sums.Motor_current += motorCurrentVal;
      sums.COMP += compVal;
      sums.DV_eletric += dvEletricVal;
      sums.Towers += towersVal;
      sums.MPG += mpgVal;
      sums.LPS += lpsVal;
      sums.Pressure_switch += pressureSwitchVal;
      sums.Oil_level += oilLevelVal;
      sums.Caudal_impulses += caudalVal;
    }

    this.cursor = new Date(this.cursor.getTime() + 60_000);
    this.scenarioMinutes += 1;

    const avg = k => round(sums[k] / 60, 4);
    const dutyCycle = round(loadedTicks / 60, 4);
    const scen = this.getScenario();
    const reservoirsAvg = avg('Reservoirs');
    const oilAvg = avg('Oil_temperature');

    let operating_state = 'IDLE';
    if (reservoirsAvg < s.lpsBar) operating_state = 'LOW_PRESSURE';
    else if (oilAvg > 76.3) operating_state = 'OVERHEATING';
    else if (loadedTicks > 0) operating_state = 'LOADED';
    else if (spinDownActive) operating_state = 'SPIN_DOWN';

    const entry = {
      timestamp_utc: toIsoSeconds(this.cursor),
      asset_id: 'APU-01',
      sequence: this.sequence++,
      scenario: scen.id,
      scenario_name: scen.name,
      operating_state,
      leak_flow_m3_min: round(qLeak, 4),
      duty_cycle: dutyCycle,
      TP2: avg('TP2'),
      TP3: avg('TP3'),
      H1: avg('H1'),
      DV_pressure: avg('DV_pressure'),
      Reservoirs: reservoirsAvg,
      Oil_temperature: oilAvg,
      Motor_current: avg('Motor_current'),
      COMP: avg('COMP'),
      DV_eletric: avg('DV_eletric'),
      Towers: avg('Towers'),
      MPG: avg('MPG'),
      LPS: avg('LPS'),
      Pressure_switch: avg('Pressure_switch'),
      Oil_level: avg('Oil_level'),
      Caudal_impulses: avg('Caudal_impulses'),
    };

    this.history.push(entry);
    if (this.history.length > 1440) this.history.shift();
    return entry;
  }

  generateBurst(count = 360) {
    const n = clamp(Math.floor(Number(count) || 360), 1, 1000);
    const out = [];
    for (let i = 0; i < n; i++) out.push(this.step());
    return out;
  }

  toIngestSample(entry, includeAssetId = false) {
    const sample = { timestamp_utc: entry.timestamp_utc };
    if (includeAssetId) sample.asset_id = entry.asset_id || 'APU-01';
    for (const k of METRO_SIGNALS) sample[k] = entry[k];
    return sample;
  }

  getHistory(limit = 360) {
    const n = clamp(Math.floor(Number(limit) || 360), 1, 1440);
    return this.history.slice(-n);
  }

  toJsonl(limit = 1000) {
    const rows = this.getHistory(limit);
    return (
      rows
        .map(r =>
          JSON.stringify({
            ...this.toIngestSample(r, true),
            _scenario: r.scenario,
            _leak_flow_m3_min: r.leak_flow_m3_min,
            _expected_anomaly: r.scenario === 'air_leak_gradual' || r.scenario === 'air_leak_severe' ? 1 : 0,
          })
        )
        .join('\n') + (rows.length ? '\n' : '')
    );
  }

  getSummary() {
    const latest = this.history.at(-1) || null;
    return {
      asset_id: 'APU-01',
      model_basis: 'physics_1s_60s_avg_metropt3',
      signals: METRO_SIGNALS,
      alert_threshold: 0.9984,
      scenarios: this.scenarios,
      active_scenario: this.getScenario(),
      scenario_minutes: this.scenarioMinutes,
      history_count: this.history.length,
      latest,
    };
  }
}

export const metroTwin = new MetroPhysicsTwin();
