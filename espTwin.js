import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = path.join(__dirname, 'models');
const HYDRAULIC_POWER_KW_PER_BPD_PSI = 0.00001268;

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round = (x, d = 1) => {
  if (x === null || x === undefined || !Number.isFinite(Number(x))) return null;
  const f = 10 ** d;
  return Math.round(Number(x) * f) / f;
};

function gaussianRandom() {
  let u = 0;
  let v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

// ============================================================================
// Virtual Flow Metering (VFM) Engine — ported faithfully from esp_simulator/vfm.py
// ============================================================================
export function computeVfm({
  pdp,
  pip,
  whp,
  hzAct,
  volts,
  amps,
  stages,
  tvdFt = 4800.0,
  coeffA = -0.00012,
  coeffB = -0.01,
  coeffC = -0.78,
  coeffD = 440.0,
  hzDesign = 50.0,
  sgO = 0.858,
  sgW = 1.072,
  bo = 1.14,
  pf = 0.83,
  effMotor = 0.87,
  effPump = 0.65,
  gorScfBbl = 300.0,
  isRunning = true,
  ratedAmps = 25.0,
}) {
  if (!isRunning || hzAct < 15.0 || volts < 50.0 || amps < 1.0) {
    return {
      grad_mix_psi_ft: 0.0,
      sg_mix: round(sgO, 3),
      water_cut_pct: 0.0,
      oil_pct: 0.0,
      head_per_stage_ft: 0.0,
      head_normalized_ft: 0.0,
      liquid_flow_rate_bpd: 0.0,
      net_oil_rate_bpd: 0.0,
      net_water_rate_bpd: 0.0,
      gas_rate_mscfd: 0.0,
      hydraulic_power_bhp: 0.0,
      electrical_power_bhp: 0.0,
      energy_balance_variance_pct: 0.0,
      energy_balanced: true,
      balance_status: 'HENCE PROVED',
      derived_parameters: {
        DRV_DIFF_PRS_PSI: 0.0,
        DRV_TOTAL_HEAD_FT: 0.0,
        DRV_STAGE_HEAD_FT: 0.0,
        DRV_MIX_GRAD_PSI_FT: 0.0,
        DRV_MIX_SG: round(sgO, 3),
        DRV_FLUID_LEVEL_FT: 0.0,
        DRV_APPARENT_POWER_KVA: 0.0,
        DRV_ACTUAL_POWER_KW: 0.0,
        DRV_V_PER_HZ: 0.0,
        DRV_MOTOR_LOAD_PCT: 0.0,
      },
    };
  }

  const tvd = Math.max(500.0, Number(tvdFt) || 4800.0);
  const pdpVal = Number(pdp) || 0;
  const pipVal = Number(pip) || 0;
  const whpVal = Number(whp) || 0;
  const hz = Math.max(10.0, Number(hzAct) || 50.0);
  const nStages = Math.max(1, Math.round(stages));

  const gradMix = Math.max(0.01, (pdpVal - whpVal) / tvd);
  const sgMix = clamp(gradMix / 0.433, 0.7, 1.25);
  const den = Math.max(0.01, sgW - sgO);
  const waterCut = clamp(((sgMix - sgO) / den) * 100.0, 0.0, 100.0);
  const oilPct = 100.0 - waterCut;

  const deltaP = Math.max(0.0, pdpVal - pipVal);
  const totalHeadAct = deltaP / Math.max(0.433 * sgMix, 0.001);
  const headPerStage = totalHeadAct / nStages;
  const headNormalized = headPerStage * (hzDesign / hz) ** 2;

  const h = headNormalized;
  let qCatalog = coeffA * h ** 3 + coeffB * h ** 2 + coeffC * h + coeffD;
  qCatalog = Math.max(10.0, qCatalog);

  const qDownhole = qCatalog * (hz / hzDesign);
  const qSurfaceLiquid = Math.max(0.0, qDownhole / Math.max(0.5, bo));
  const netOil = qSurfaceLiquid * (oilPct / 100.0);
  const netWater = qSurfaceLiquid * (waterCut / 100.0);
  const gasMscfd = Math.max(0.0, (netOil * gorScfBbl) / 1000.0);

  const bhpHydraulic = (qDownhole * headPerStage * nStages * sgMix) / (135740.0 * Math.max(0.1, effPump));
  const bhpElectrical = (Math.sqrt(3.0) * volts * amps * Math.max(0.1, pf) * Math.max(0.1, effMotor)) / 746.0;
  const variance = bhpElectrical > 0.1 ? (Math.abs(bhpHydraulic - bhpElectrical) / bhpElectrical) * 100.0 : 0.0;
  const energyBalanced = variance < 10.0;

  const fluidLevel = Math.max(0.0, pipVal / Math.max(0.433 * sgMix, 0.001));
  const apparentKva = (Math.sqrt(3.0) * volts * amps) / 1000.0;
  const actualKw = (Math.sqrt(3.0) * volts * amps * Math.max(0.1, pf)) / 1000.0;
  const vPerHz = volts / Math.max(1.0, hz);
  const motorLoadPct = (100.0 * amps) / Math.max(0.1, ratedAmps);

  return {
    grad_mix_psi_ft: round(gradMix, 4),
    sg_mix: round(sgMix, 3),
    water_cut_pct: round(waterCut, 2),
    oil_pct: round(oilPct, 2),
    head_per_stage_ft: round(headPerStage, 2),
    head_normalized_ft: round(headNormalized, 2),
    liquid_flow_rate_bpd: round(qSurfaceLiquid, 1),
    net_oil_rate_bpd: round(netOil, 1),
    net_water_rate_bpd: round(netWater, 1),
    gas_rate_mscfd: round(gasMscfd, 1),
    hydraulic_power_bhp: round(bhpHydraulic, 2),
    electrical_power_bhp: round(bhpElectrical, 2),
    energy_balance_variance_pct: round(variance, 2),
    energy_balanced: energyBalanced,
    balance_status: energyBalanced ? 'HENCE PROVED' : 'DIVERGENT',
    derived_parameters: {
      DRV_DIFF_PRS_PSI: round(deltaP, 1),
      DRV_TOTAL_HEAD_FT: round(totalHeadAct, 1),
      DRV_STAGE_HEAD_FT: round(headPerStage, 2),
      DRV_MIX_GRAD_PSI_FT: round(gradMix, 4),
      DRV_MIX_SG: round(sgMix, 3),
      DRV_FLUID_LEVEL_FT: round(fluidLevel, 1),
      DRV_APPARENT_POWER_KVA: round(apparentKva, 1),
      DRV_ACTUAL_POWER_KW: round(actualKw, 1),
      DRV_V_PER_HZ: round(vPerHz, 2),
      DRV_MOTOR_LOAD_PCT: round(motorLoadPct, 1),
    },
  };
}

// ============================================================================
// Scenario physics — ported from esp_simulator/scenarios.py
// ============================================================================
const mul = (v, k, f) => { if (v[k] != null) v[k] = Number(v[k]) * f; };
const add = (v, k, a) => { if (v[k] != null) v[k] = Number(v[k]) + a; };
const chokeScale = (v, f) => { if (v.choke_size_64ths != null) v.choke_size_64ths = clamp(Number(v.choke_size_64ths) * f, 4, 128); };

const SCENARIOS = {
  normal: () => ({}),
  dry_well_pump_off: (v, s) => {
    const p = s.progress * s.severity;
    mul(v, 'flow_bpd', Math.max(0.04, 1 - 0.94 * p));
    mul(v, 'intake_pressure_psi', Math.max(0.08, 1 - 0.94 * p));
    mul(v, 'motor_current_a', Math.max(0.42, 1 - 0.58 * p));
    mul(v, 'discharge_pressure_psi', Math.max(0.25, 1 - 0.7 * p));
    v.pump_intake_gas_volume_fraction_pct = Math.min(78, 4 + 72 * p);
    v.motor_temperature_c = Number(v.motor_temperature_c) + 28 * p;
    v.vibration_g_rms = Number(v.vibration_g_rms) + 0.45 * p;
    add(v, 'casing_pressure_psi', 180 * p);
    return { tripCause: s.progress >= 0.9 ? 'UNDERLOAD_PUMP_OFF' : null };
  },
  gas_interference_to_lock: (v, s) => {
    const p = s.progress * s.severity;
    const osc = 1 + (0.1 + 0.28 * p) * Math.sin(s.elapsed_s * 0.42);
    mul(v, 'flow_bpd', Math.max(0.03, (1 - 0.88 * p) * osc));
    mul(v, 'motor_current_a', Math.max(0.48, (1 - 0.43 * p) * osc));
    mul(v, 'discharge_pressure_psi', Math.max(0.2, 1 - 0.72 * p));
    v.pump_intake_gas_volume_fraction_pct = Math.min(86, 8 + 78 * p);
    v.vibration_g_rms = Number(v.vibration_g_rms) + 0.7 * p * Math.abs(Math.sin(s.elapsed_s));
    add(v, 'casing_pressure_psi', 260 * p);
    return { tripCause: s.progress >= 0.93 ? 'GAS_LOCK_UNDERLOAD' : null };
  },
  blocked_intake: (v, s) => {
    const p = s.progress * s.severity;
    mul(v, 'flow_bpd', Math.max(0.18, 1 - 0.78 * p));
    mul(v, 'motor_current_a', 1 + 0.25 * p);
    mul(v, 'intake_pressure_psi', 1 + 0.12 * p);
    v.motor_temperature_c = Number(v.motor_temperature_c) + 58 * p;
    v.vibration_g_rms = Number(v.vibration_g_rms) + 0.75 * p;
    return { tripCause: s.progress >= 0.96 ? 'MOTOR_OVERLOAD' : null };
  },
  scale_or_pump_wear: (v, s) => {
    const p = s.progress * s.severity;
    mul(v, 'flow_bpd', Math.max(0.45, 1 - 0.45 * p));
    mul(v, 'discharge_pressure_psi', Math.max(0.55, 1 - 0.35 * p));
    mul(v, 'motor_current_a', 1 + 0.12 * p);
    v.motor_temperature_c = Number(v.motor_temperature_c) + 22 * p;
    v.vibration_g_rms = Number(v.vibration_g_rms) + 0.5 * p;
    return {};
  },
  sand_ingestion: (v, s) => {
    const p = s.progress * s.severity;
    const pulses = Math.abs(Math.sin(s.elapsed_s * 1.7));
    mul(v, 'flow_bpd', Math.max(0.25, 1 - 0.48 * p - 0.18 * pulses * p));
    mul(v, 'motor_current_a', 1 + 0.45 * p + 0.18 * pulses);
    v.vibration_g_rms = Number(v.vibration_g_rms) + 3.1 * p + 0.8 * pulses;
    v.motor_temperature_c = Number(v.motor_temperature_c) + 44 * p;
    return { tripCause: s.progress >= 0.9 ? 'OVERLOAD_SOLIDS' : null };
  },
  bearing_degradation: (v, s) => {
    const p = s.progress * s.severity;
    v.vibration_g_rms = Number(v.vibration_g_rms) + 4.2 * p;
    v.motor_temperature_c = Number(v.motor_temperature_c) + 34 * p;
    mul(v, 'motor_current_a', 1 + 0.2 * p);
    return { tripCause: s.progress >= 0.95 ? 'HIGH_VIBRATION' : null };
  },
  high_viscosity_cold_start: (v, s) => {
    const p = Math.min(1, s.severity * (0.4 + 0.6 * s.progress));
    mul(v, 'flow_bpd', Math.max(0.35, 1 - 0.52 * p));
    mul(v, 'discharge_pressure_psi', Math.max(0.5, 1 - 0.32 * p));
    mul(v, 'motor_current_a', 1 + 0.34 * p);
    v.motor_temperature_c = Number(v.motor_temperature_c) + 46 * p;
    return { tripCause: s.progress >= 0.98 && s.severity > 1.1 ? 'MOTOR_OVERLOAD' : null };
  },
  high_backpressure: (v, s) => {
    const p = s.progress * s.severity;
    mul(v, 'flow_bpd', Math.max(0.25, 1 - 0.62 * p));
    add(v, 'flowline_pressure_psi', 650 * p);
    add(v, 'wellhead_pressure_psi', 950 * p);
    v.discharge_pressure_psi = Number(v.discharge_pressure_psi) + 1050 * p;
    mul(v, 'motor_current_a', Math.max(0.72, 1 - 0.18 * p));
    chokeScale(v, Math.max(0.15, 1 - 0.78 * p));
    return {};
  },
  broken_shaft: (v, s) => {
    const p = Math.min(1, 0.25 + 3.0 * s.progress * s.severity);
    mul(v, 'flow_bpd', Math.max(0.01, 1 - 0.98 * p));
    mul(v, 'motor_current_a', Math.max(0.28, 1 - 0.7 * p));
    mul(v, 'discharge_pressure_psi', Math.max(0.22, 1 - 0.72 * p));
    mul(v, 'intake_pressure_psi', 1 + 0.55 * p);
    v.vibration_g_rms = Number(v.vibration_g_rms) + 1.8 * p;
    return { tripCause: s.progress >= 0.45 ? 'BROKEN_SHAFT_UNDERLOAD' : null };
  },
  formation_inflow_restriction: (v, s) => {
    const p = s.progress * s.severity;
    mul(v, 'flow_bpd', Math.max(0.22, 1 - 0.68 * p));
    mul(v, 'intake_pressure_psi', Math.max(0.38, 1 - 0.52 * p));
    mul(v, 'discharge_pressure_psi', Math.max(0.5, 1 - 0.42 * p));
    mul(v, 'motor_current_a', Math.max(0.62, 1 - 0.28 * p));
    return {};
  },
  open_choke: (v, s) => {
    const p = s.progress * s.severity;
    mul(v, 'flow_bpd', 1 + 0.38 * p);
    mul(v, 'intake_pressure_psi', Math.max(0.5, 1 - 0.38 * p));
    mul(v, 'discharge_pressure_psi', Math.max(0.6, 1 - 0.3 * p));
    mul(v, 'flowline_pressure_psi', Math.max(0.5, 1 - 0.3 * p));
    mul(v, 'wellhead_pressure_psi', Math.max(0.35, 1 - 0.55 * p));
    mul(v, 'casing_pressure_psi', Math.max(0.7, 1 - 0.2 * p));
    chokeScale(v, 1 + 0.8 * p);
    mul(v, 'motor_current_a', 1 + 0.08 * p);
    return {};
  },
  undervoltage: (v, s) => {
    const p = Math.min(1, 0.25 + s.progress * s.severity);
    mul(v, 'motor_voltage_v', 1 - 0.32 * p);
    mul(v, 'motor_current_a', 1 + 0.38 * p);
    v.motor_temperature_c = Number(v.motor_temperature_c) + 35 * p;
    return { tripCause: s.progress >= 0.82 ? 'UNDER_VOLTAGE' : null };
  },
  phase_imbalance: (v, s) => {
    const p = s.progress * s.severity;
    v.voltage_imbalance_pct = 0.8 + 11 * p;
    v.current_imbalance_pct = 1.2 + 18 * p;
    mul(v, 'motor_current_a', 1 + 0.28 * p);
    v.motor_temperature_c = Number(v.motor_temperature_c) + 48 * p;
    return { tripCause: s.progress >= 0.88 ? 'PHASE_IMBALANCE' : null };
  },
  motor_overload: (v, s) => {
    const p = s.progress * s.severity;
    mul(v, 'motor_current_a', 1 + 0.55 * p);
    v.motor_temperature_c = Number(v.motor_temperature_c) + 62 * p;
    return { tripCause: s.progress >= 0.85 ? 'MOTOR_OVERLOAD' : null };
  },
  power_loss: (v, s) => {
    mul(v, 'motor_voltage_v', Math.max(0, 1 - 5 * s.progress));
    mul(v, 'motor_current_a', Math.max(0, 1 - 8 * s.progress));
    mul(v, 'flow_bpd', Math.max(0, 1 - 4 * s.progress));
    return { tripCause: s.progress >= 0.25 ? 'POWER_LOSS' : null };
  },
  sensor_drift: (v, s) => {
    const p = s.progress * s.severity;
    v.intake_pressure_psi = Number(v.intake_pressure_psi) + 650 * p;
    v.sensor_drift_pct = 100 * p;
    return { event: 'SENSOR_QUALITY_DEGRADED' };
  },
};

// ============================================================================
// Behavior Library (CCED Field Patterns)
// ============================================================================
class BehaviorLibrary {
  constructor(artifact = {}) {
    this.artifact = artifact || {};
  }
  get available() {
    return Boolean(this.artifact.families && Object.keys(this.artifact.families).length);
  }
  familyFor(scenario) {
    return this.artifact.scenario_family_map?.[scenario] || null;
  }
  static interpolate(values, progress) {
    if (!values || !values.length) return 1.0;
    const pos = clamp(progress, 0, 1) * (values.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(lo + 1, values.length - 1);
    const frac = pos - lo;
    return Number(values[lo]) * (1 - frac) + Number(values[hi]) * frac;
  }
  ratio(scenario, signal, progress) {
    const fam = this.familyFor(scenario);
    const values = this.artifact.families?.[fam]?.signals?.[signal]?.ratio;
    if (!values || !values.length) return null;
    const raw = BehaviorLibrary.interpolate(values, progress);
    const start = Number(values[0]);
    return Math.max(0.02, raw - start + 1.0);
  }
  missingRate(signal) {
    const map = {
      flow_bpd: 'Liquid_Intake',
      motor_current_a: 'ESP Data - Drive Current',
      motor_voltage_v: 'ESP Data - Drive Voltage',
      frequency_hz: 'ESP Data - Output Frequency',
      intake_pressure_psi: 'ESP Data - Intake Pressure',
      discharge_pressure_psi: 'Discharge_Pressure',
      differential_pressure_psi: 'Pump_Delta_Pressure',
      motor_temperature_c: 'ESP Data - Motor Winding Temperature',
      vibration_g_rms: 'ESP Data - Vibration X',
      pump_intake_gas_volume_fraction_pct: 'Gas_Saturation_at_Intake',
    };
    const col = map[signal];
    return Number(this.artifact.quality?.signal_null_rates?.[col] || 0);
  }
}

// ============================================================================
// Profile Resolution & WellSimulator
// ============================================================================
function resolveProfile(pumpModel, profilesByModel) {
  const upper = String(pumpModel || 'UNKNOWN').toUpperCase().trim();
  let p = profilesByModel.get(upper) ? structuredClone(profilesByModel.get(upper)) : null;
  if (!p) {
    for (const [k, pr] of profilesByModel.entries()) {
      if (k.includes(upper) || upper.includes(k)) {
        p = structuredClone(pr);
        break;
      }
    }
  }
  if (!p) {
    p = {
      model: pumpModel || 'CCED_GENERIC',
      manufacturer: 'Baker Hughes / CCED Asset',
      series_od_in: 4.0,
      hydraulic_type: 'centrifugal',
      bep_flow_bpd_60hz: 1000.0,
      ror_min_bpd_60hz: 300.0,
      ror_max_bpd_60hz: 1800.0,
      head_ft_per_stage_60hz: 30.0,
      efficiency_pct: 62.0,
      bhp_per_stage_60hz: 0.35,
      confidence: 'high',
      source_ids: ['CCED_VFD_SPECS'],
      source_urls: [],
      source_type: 'field_nameplate',
      source_basis: 'CCED Surface Unit Block nameplate specifications',
      match_status: 'exact',
      verification_required: false,
    };
  }
  if (upper.includes('5000')) Object.assign(p, { coeff_a: -0.000008, coeff_b: -0.0012, coeff_c: -0.22, coeff_d: 5350.0 });
  else if (upper.includes('1500') || upper.includes('B538')) Object.assign(p, { coeff_a: -0.00003, coeff_b: -0.004, coeff_c: -0.45, coeff_d: 1680.0 });
  else if (upper.includes('400')) Object.assign(p, { coeff_a: -0.00012, coeff_b: -0.01, coeff_c: -0.78, coeff_d: 440.0 });
  else if (upper.includes('650')) Object.assign(p, { coeff_a: -0.00008, coeff_b: -0.007, coeff_c: -0.62, coeff_d: 720.0 });
  else if (upper.includes('300')) Object.assign(p, { coeff_a: -0.00018, coeff_b: -0.014, coeff_c: -0.92, coeff_d: 335.0 });
  else if (upper.includes('2700')) Object.assign(p, { coeff_a: -0.000015, coeff_b: -0.0025, coeff_c: -0.32, coeff_d: 2980.0 });
  else if (upper.includes('1750')) Object.assign(p, { coeff_a: -0.000025, coeff_b: -0.0035, coeff_c: -0.4, coeff_d: 1920.0 });
  else if (upper.includes('3000')) Object.assign(p, { coeff_a: -0.000012, coeff_b: -0.0021, coeff_c: -0.28, coeff_d: 3300.0 });
  else Object.assign(p, { coeff_a: -0.00005, coeff_b: -0.005, coeff_c: -0.5, coeff_d: 1100.0 });
  return p;
}

function normalizeAsset(raw) {
  return {
    motor_efficiency_pct: 85.0,
    motor_power_factor: 0.86,
    base_frequency_hz: 50.0,
    fluid_specific_gravity: 0.98,
    productivity_index_bpd_psi: 0.0,
    static_reservoir_pressure_psi: 1800.0,
    wellhead_pressure_psi: raw.reference_wellhead_pressure_psi ?? 150.0,
    tvd_ft: raw.raw_specs?.AP_TVD_FT ?? 4800.0,
    oil_sg: raw.raw_specs?.AP_OIL_SG ?? 0.858,
    water_sg: raw.raw_specs?.AP_WATER_SG ?? 1.072,
    bo: raw.raw_specs?.AP_FORMATION_VOL_FACTOR_BO ?? 1.14,
    choke_size_64ths: raw.choke_size_64ths ?? raw.reference_choke_size_64ths ?? 32.0,
    reference_vibration_g_rms: 0.12,
    reference_leak_current_ct: 15.0,
    reference_dhg_current_ma: 20.5,
    enabled: true,
    cluster_wells: [raw.well_id],
    cluster_well_count: 1,
    cluster_total_rated_amp: raw.motor_current_a,
    ...structuredClone(raw),
  };
}

class EspWellSimulator {
  constructor(rawAsset, profile, behaviorLibrary, behaviorSettings) {
    this.asset = normalizeAsset(rawAsset);
    this.profile = structuredClone(profile);
    this._equipmentDefaultAsset = structuredClone(this.asset);
    this._equipmentDefaultProfile = structuredClone(this.profile);
    this._overriddenFields = new Set();

    const refF = this.asset.reference_frequency_hz || this.asset.base_frequency_hz;
    const refFlow = this.profile.bep_flow_bpd_60hz * (refF / 60.0) * 0.92;
    if (this.asset.productivity_index_bpd_psi > 0) {
      this._defaultPi = this.asset.productivity_index_bpd_psi;
    } else if (this.asset.reference_intake_pressure_psi != null && this.asset.static_reservoir_pressure_psi > this.asset.reference_intake_pressure_psi) {
      this._defaultPi = refFlow / (this.asset.static_reservoir_pressure_psi - this.asset.reference_intake_pressure_psi);
    } else {
      this._defaultPi = Math.max(refFlow / 900.0, 0.1);
    }

    this._engineeringDefaults = {
      productivity_index_bpd_psi: this.asset.productivity_index_bpd_psi,
      static_reservoir_pressure_psi: this.asset.static_reservoir_pressure_psi,
      fluid_specific_gravity: this.asset.fluid_specific_gravity,
      reference_flowline_pressure_psi: this.asset.reference_flowline_pressure_psi,
      reference_wellhead_pressure_psi: this.asset.reference_wellhead_pressure_psi,
      reference_casing_pressure_psi: this.asset.reference_casing_pressure_psi,
      choke_size_64ths: this.asset.choke_size_64ths,
      tvd_ft: this.asset.tvd_ft,
      oil_sg: this.asset.oil_sg,
      water_sg: this.asset.water_sg,
      bo: this.asset.bo,
    };
    this._engineeringOverridden = false;

    this.behaviorLibrary = behaviorLibrary;
    this.behaviorSettings = { ...behaviorSettings };
    this.runId = crypto.randomUUID();

    this.state = {
      operating_state: 'running',
      sequence: 0,
      run_hours: 0,
      starts: 1,
      start_elapsed_s: 120.0,
      active_scenario: null,
      measurements: {},
      alarms: [],
      trip_cause: null,
      quality: {},
    };
    this.state.measurements = this._baseline();
    this.history = [];
    this.latestTelemetry = null;
    this.latestVfm = null;
  }

  _baseline() {
    const f = this.asset.base_frequency_hz;
    const refF = this.asset.reference_frequency_hz || 50.0;
    const ratio = f / Math.max(refF, 1.0);
    const choke = this.asset.choke_size_64ths || this.asset.reference_choke_size_64ths || 32.0;

    const pip = this.asset.reference_intake_pressure_psi ?? 350.0;
    const discharge = this.asset.reference_discharge_pressure_psi ?? (pip + 1750.0);
    const refV = this.asset.reference_motor_voltage_v || this.asset.motor_voltage_v_50hz || 1010.0;
    const refI = this.asset.reference_motor_current_a || this.asset.motor_current_a || 22.0;
    const voltage = refV * ratio;
    const current = refI * ratio;

    const whp = (this.asset.reference_wellhead_pressure_psi ?? 0) > 0 ? this.asset.reference_wellhead_pressure_psi : 150.0;
    const flp = (this.asset.reference_flowline_pressure_psi ?? 0) > 0 ? this.asset.reference_flowline_pressure_psi : whp * 0.85;
    const intakeTemp = this.asset.reference_intake_temperature_c ?? 65.0;
    const refMotorTemp = this.asset.reference_motor_temperature_c ?? 85.0;
    const motorTemp = refMotorTemp + 18.0 * (ratio ** 2 - 1.0);
    const vibration = this.asset.reference_vibration_g_rms ?? 0.12;
    const casing = this.asset.reference_casing_pressure_psi ?? 50.0;

    // Parity with ESP-Simulator/src/esp_simulator/engine.py:204 (ratio = f / reference_f)
    const flow = this.profile.bep_flow_bpd_60hz * ratio;
    const pf = this.asset.motor_power_factor || 0.86;
    const fluidLevel = Math.max(0.0, pip / (0.433 * (this.asset.fluid_specific_gravity || 0.98)));
    const inputKw = (Math.sqrt(3.0) * voltage * current * pf) / 1000.0;
    const hydraulicKw = Math.max(0.0, flow * Math.max(0.0, discharge - pip) * HYDRAULIC_POWER_KW_PER_BPD_PSI);

    return {
      frequency_setpoint_hz: f,
      frequency_hz: f,
      speed_rpm: f * 58.5,
      motor_voltage_v: voltage,
      motor_current_a: current,
      motor_load_pct: (100.0 * current) / Math.max(this.asset.motor_current_a || 20, 0.1),
      power_factor: pf,
      voltage_imbalance_pct: 0.8,
      current_imbalance_pct: 1.2,
      intake_pressure_psi: pip,
      discharge_pressure_psi: discharge,
      differential_pressure_psi: Math.max(0.0, discharge - pip),
      flow_bpd: flow,
      flowline_pressure_psi: flp,
      wellhead_pressure_psi: whp,
      casing_pressure_psi: casing,
      choke_size_64ths: choke,
      fluid_level_above_pump_ft: fluidLevel,
      pump_intake_gas_volume_fraction_pct: 4.5,
      input_power_kw: inputKw,
      hydraulic_power_kw: hydraulicKw,
      motor_temperature_c: motorTemp,
      intake_temperature_c: intakeTemp,
      vibration_g_rms: vibration,
    };
  }

  _target() {
    const t = this._baseline();
    if (this.state.operating_state === 'stopped' || this.state.operating_state === 'tripped') {
      for (const k of ['frequency_hz', 'speed_rpm', 'motor_current_a', 'motor_load_pct', 'input_power_kw', 'flow_bpd', 'hydraulic_power_kw']) {
        t[k] = 0.0;
      }
      t.motor_voltage_v = 0.0;
      t.discharge_pressure_psi = t.intake_pressure_psi;
    } else if (this.state.operating_state === 'starting') {
      const ramp = Math.min(1.0, this.state.start_elapsed_s / 30.0);
      for (const k of ['frequency_hz', 'speed_rpm', 'flow_bpd', 'discharge_pressure_psi']) {
        t[k] = Number(t[k]) * ramp;
      }
      t.motor_current_a = Number(t.motor_current_a) * (1.35 - 0.35 * ramp);
    }
    return t;
  }

  _applyBehaviorProfile(values, normal, active) {
    const s = this.behaviorSettings;
    if (s.mode === 'physics' || !this.behaviorLibrary.available) return;
    const strength = s.mode === 'historical' ? 1.0 : s.blend_strength;
    const signals = [
      'flow_bpd', 'motor_current_a', 'motor_voltage_v', 'frequency_hz',
      'intake_pressure_psi', 'discharge_pressure_psi', 'differential_pressure_psi',
      'motor_temperature_c', 'vibration_g_rms', 'pump_intake_gas_volume_fraction_pct',
    ];
    for (const sig of signals) {
      if (values[sig] == null || normal[sig] == null) continue;
      const baseline = Number(normal[sig]);
      if (Math.abs(baseline) < 1e-9) continue;
      let learnedRatio = this.behaviorLibrary.ratio(active.name, sig, active.progress);
      if (learnedRatio == null) continue;
      const physicalRatio = Number(values[sig]) / baseline;
      if (Math.abs(physicalRatio - 1.0) > 0.01 && (physicalRatio - 1.0) * (learnedRatio - 1.0) < 0) {
        learnedRatio = 1.0;
      }
      const combined = (1.0 - strength) * physicalRatio + strength * learnedRatio;
      values[sig] = baseline * Math.max(0.0, combined);
    }
  }

  _reconcileSurface(values, normal) {
    const normalFlow = Math.max(Number(normal.flow_bpd || 0), 0.001);
    const flowRatio = Math.max(0, Number(values.flow_bpd || 0) / normalFlow);
    const pressureFactor = 0.18 + 0.82 * flowRatio ** 0.7;
    for (const f of ['flowline_pressure_psi', 'wellhead_pressure_psi']) {
      if (values[f] === normal[f] && values[f] != null) {
        values[f] = Number(values[f]) * pressureFactor;
      }
    }
  }

  _computeAlarms() {
    if (!this.state.active_scenario && this.state.operating_state === 'running') return [];
    const m = this.state.measurements;
    const alarms = [];
    if (m.intake_pressure_psi != null && m.intake_pressure_psi < 150) alarms.push('LOW_INTAKE_PRESSURE');
    if (m.motor_load_pct != null) {
      if (m.motor_load_pct < 55 && this.state.operating_state === 'running') alarms.push('UNDERLOAD');
      if (m.motor_load_pct > 115) alarms.push('OVERLOAD');
    }
    if (m.motor_temperature_c != null && m.motor_temperature_c > 135) alarms.push('HIGH_MOTOR_TEMPERATURE');
    if (m.vibration_g_rms != null && m.vibration_g_rms > 2.0) alarms.push('HIGH_VIBRATION');
    if (m.voltage_imbalance_pct != null && m.voltage_imbalance_pct > 5.0) alarms.push('VOLTAGE_IMBALANCE');
    if (m.pump_intake_gas_volume_fraction_pct != null && m.pump_intake_gas_volume_fraction_pct > 35) alarms.push('HIGH_GAS_FRACTION');
    if (m.frequency_hz != null && m.flow_bpd != null) {
      const fr = Math.max(m.frequency_hz, 0) / 60.0;
      const rMin = this.profile.ror_min_bpd_60hz * fr;
      const rMax = this.profile.ror_max_bpd_60hz * fr;
      if (fr > 0 && (m.flow_bpd < rMin || m.flow_bpd > rMax)) alarms.push('OUTSIDE_RECOMMENDED_OPERATING_RANGE');
    }
    if (m.hydraulic_power_kw != null) {
      const shaftKw = m.hydraulic_power_kw / Math.max(this.profile.efficiency_pct / 100.0, 0.01);
      if (shaftKw > this.asset.motor_hp * 0.7457 * 1.15) alarms.push('MOTOR_POWER_CAPACITY');
    }
    if (m.motor_voltage_v != null && m.motor_current_a != null) {
      const kva = (Math.sqrt(3) * m.motor_voltage_v * m.motor_current_a) / 1000.0;
      if (this.asset.vsd_kva && kva > this.asset.vsd_kva * 1.05) alarms.push('VSD_CAPACITY');
      if (this.asset.transformer_kva && kva > this.asset.transformer_kva * 1.05) alarms.push('TRANSFORMER_CAPACITY');
    }
    return alarms;
  }

  step(dtS = 1.0) {
    if (this.state.operating_state === 'running' || this.state.operating_state === 'starting') {
      this.state.run_hours += dtS / 3600.0;
    }
    if (this.state.operating_state === 'starting') {
      this.state.start_elapsed_s += dtS;
      if (this.state.start_elapsed_s >= 30.0) this.state.operating_state = 'running';
    }

    const target = this._target();
    let scenarioResult = null;
    if (this.state.active_scenario && (this.state.operating_state === 'running' || this.state.operating_state === 'starting')) {
      const active = this.state.active_scenario;
      active.elapsed_s += dtS;
      active.progress = Math.min(1.0, active.elapsed_s / Math.max(active.duration_s, 0.001));
      active.phase = active.progress < 0.2 ? 'onset' : active.progress < 0.7 ? 'developing' : active.progress < 0.9 ? 'critical' : 'terminal';
      const normalTarget = { ...target };
      const fn = SCENARIOS[active.name] || SCENARIOS.normal;
      scenarioResult = fn(target, active);
      this._applyBehaviorProfile(target, normalTarget, active);
      this._reconcileSurface(target, normalTarget);
      if (active.progress >= 1.0 && !scenarioResult.tripCause) {
        this.state.active_scenario = null;
      }
    }

    const tau = this.state.active_scenario && this.state.active_scenario.duration_s <= 30.0 ? 1.2 : 5.0;
    const alpha = 1.0 - Math.exp(-dtS / tau);
    for (const [key, desired] of Object.entries(target)) {
      if (desired == null) {
        this.state.measurements[key] = null;
        continue;
      }
      const cur = this.state.measurements[key] ?? desired;
      const noiseScale = Math.max(Math.abs(Number(desired)) * 0.002, 0.002);
      this.state.measurements[key] = Number(cur) + alpha * (Number(desired) - Number(cur)) + gaussianRandom() * noiseScale;
    }

    const m = this.state.measurements;
    const nonNeg = [
      'frequency_hz', 'speed_rpm', 'motor_voltage_v', 'motor_current_a', 'motor_load_pct', 'input_power_kw',
      'flow_bpd', 'intake_pressure_psi', 'discharge_pressure_psi', 'flowline_pressure_psi', 'wellhead_pressure_psi',
      'casing_pressure_psi', 'choke_size_64ths', 'fluid_level_above_pump_ft', 'motor_temperature_c',
      'intake_temperature_c', 'vibration_g_rms', 'pump_intake_gas_volume_fraction_pct', 'hydraulic_power_kw',
    ];
    for (const f of nonNeg) if (m[f] != null) m[f] = Math.max(0, Number(m[f]));
    if (m.frequency_hz != null) m.frequency_hz = Math.min(70, m.frequency_hz);
    if (m.pump_intake_gas_volume_fraction_pct != null) m.pump_intake_gas_volume_fraction_pct = Math.min(100, m.pump_intake_gas_volume_fraction_pct);
    if (m.choke_size_64ths != null) m.choke_size_64ths = clamp(m.choke_size_64ths, 4, 128);
    if (m.discharge_pressure_psi != null && m.intake_pressure_psi != null) {
      m.discharge_pressure_psi = Math.max(m.intake_pressure_psi, m.discharge_pressure_psi);
      m.differential_pressure_psi = Math.max(0, m.discharge_pressure_psi - m.intake_pressure_psi);
    }
    m.frequency_setpoint_hz = this.asset.base_frequency_hz;
    if (m.intake_pressure_psi != null) {
      m.fluid_level_above_pump_ft = Math.max(0, m.intake_pressure_psi / (0.433 * (this.asset.fluid_specific_gravity || 0.98)));
    }
    if (m.motor_current_a != null) {
      m.motor_load_pct = (100 * m.motor_current_a) / Math.max(this.asset.motor_current_a || 20, 0.1);
    }
    if (m.motor_voltage_v != null && m.motor_current_a != null && m.power_factor != null) {
      m.input_power_kw = (Math.sqrt(3) * m.motor_voltage_v * m.motor_current_a * m.power_factor) / 1000.0;
    }
    if (m.flow_bpd != null && m.differential_pressure_psi != null) {
      m.hydraulic_power_kw = Math.max(0, m.flow_bpd * m.differential_pressure_psi * HYDRAULIC_POWER_KW_PER_BPD_PSI);
    }

    this.state.alarms = this._computeAlarms();
    if (scenarioResult?.tripCause) {
      this.state.operating_state = 'tripped';
      this.state.trip_cause = scenarioResult.tripCause;
      this.state.alarms.push(`TRIP_${scenarioResult.tripCause}`);
    }

    this.state.quality = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v == null ? 'missing' : 'good']));
    if (this.state.active_scenario?.name === 'sensor_drift') {
      this.state.quality.intake_pressure_psi = 'suspect';
    }

    this.state.sequence += 1;
    const now = new Date().toISOString();
    const active = this.state.active_scenario;
    const isRunning = this.state.operating_state === 'running' || this.state.operating_state === 'starting';

    const measurements = {
      intake_pressure_psi: round(m.intake_pressure_psi, 1),
      discharge_pressure_psi: round(m.discharge_pressure_psi, 1),
      differential_pressure_psi: round(m.differential_pressure_psi, 1),
      motor_current_a: round(m.motor_current_a, 1),
      motor_voltage_v: round(m.motor_voltage_v, 1),
      motor_load_pct: round(m.motor_load_pct, 1),
      frequency_hz: round(m.frequency_hz, 1),
      frequency_setpoint_hz: round(m.frequency_setpoint_hz, 1),
      speed_rpm: round(m.speed_rpm, 0),
      motor_temperature_c: round(m.motor_temperature_c, 1),
      intake_temperature_c: round(m.intake_temperature_c, 1),
      vibration_g_rms: round(m.vibration_g_rms, 2),
      flow_bpd: round(m.flow_bpd, 1),
      wellhead_pressure_psi: round(m.wellhead_pressure_psi, 1),
      flowline_pressure_psi: round(m.flowline_pressure_psi, 1),
      casing_pressure_psi: round(m.casing_pressure_psi, 1),
      choke_size_64ths: round(m.choke_size_64ths, 0),
      fluid_level_above_pump_ft: round(m.fluid_level_above_pump_ft, 1),
      voltage_imbalance_pct: round(m.voltage_imbalance_pct, 1),
      current_imbalance_pct: round(m.current_imbalance_pct, 1),
      pump_intake_gas_volume_fraction_pct: round(m.pump_intake_gas_volume_fraction_pct, 1),
      input_power_kw: round(m.input_power_kw, 2),
      hydraulic_power_kw: round(m.hydraulic_power_kw, 2),
    };

    const vfm = computeVfm({
      pdp: m.discharge_pressure_psi || 0,
      pip: m.intake_pressure_psi || 0,
      whp: m.wellhead_pressure_psi || 0,
      hzAct: m.frequency_hz || 0,
      volts: m.motor_voltage_v || 0,
      amps: m.motor_current_a || 0,
      stages: this.asset.stages,
      tvdFt: this.asset.tvd_ft,
      coeffA: this.profile.coeff_a,
      coeffB: this.profile.coeff_b,
      coeffC: this.profile.coeff_c,
      coeffD: this.profile.coeff_d,
      hzDesign: 50.0,
      sgO: this.asset.oil_sg,
      sgW: this.asset.water_sg,
      bo: this.asset.bo,
      pf: this.asset.motor_power_factor || 0.83,
      effMotor: (this.asset.motor_efficiency_pct || 87.0) / 100.0,
      effPump: (this.profile.efficiency_pct || 65.0) / 100.0,
      isRunning,
      ratedAmps: this.asset.motor_current_a || 25.0,
    });

    this.latestVfm = {
      schema_version: '1.0.0',
      message_type: 'esp_vfm',
      timestamp: now,
      well_id: this.asset.well_id,
      ...vfm,
    };

    this.latestTelemetry = {
      schema_version: '1.0.0',
      message_type: 'esp_telemetry',
      timestamp: now,
      sequence: this.state.sequence,
      well_id: this.asset.well_id,
      pump_model: this.asset.pump_model,
      manufacturer: this.profile.manufacturer,
      vsd_model: this.asset.vsd_model || 'VECTOR VII',
      cluster: this.asset.cluster || '1',
      operating_state: this.state.operating_state,
      trip_cause: this.state.trip_cause,
      alarms: [...this.state.alarms],
      scenario: active ? active.name : 'normal',
      simulation_truth: {
        scenario: active ? active.name : 'normal',
        phase: this.state.operating_state === 'tripped' ? 'tripped' : (active ? active.phase : 'baseline'),
        source: active ? active.source : null,
        severity: active ? active.severity : 0,
        elapsed_s: active ? round(active.elapsed_s, 1) : 0,
        duration_s: active ? round(active.duration_s, 1) : 0,
      },
      measurements,
      quality: this.state.quality,
      vfm: this.latestVfm,
    };

    this.history.push({
      timestamp: now,
      flow_bpd: measurements.flow_bpd,
      intake_pressure_psi: measurements.intake_pressure_psi,
      discharge_pressure_psi: measurements.discharge_pressure_psi,
      motor_current_a: measurements.motor_current_a,
      motor_temperature_c: measurements.motor_temperature_c,
      vibration_g_rms: measurements.vibration_g_rms,
    });
    if (this.history.length > 120) this.history.shift();
    return this.latestTelemetry;
  }

  toV3MqttPayload() {
    const t = this.latestTelemetry;
    if (!t) return null;
    const m = t.measurements || {};
    return {
      schema_version: '1.0.0',
      message_type: 'esp_telemetry',
      timestamp: t.timestamp,
      well_id: t.well_id,
      operating_state: t.operating_state,
      trip_cause: t.trip_cause || null,
      measurements: {
        intake_pressure_psi: m.intake_pressure_psi ?? null,
        discharge_pressure_psi: m.discharge_pressure_psi ?? null,
        motor_current_a: m.motor_current_a ?? null,
        motor_voltage_v: m.motor_voltage_v ?? null,
        frequency_hz: m.frequency_hz ?? null,
        motor_temperature_c: m.motor_temperature_c ?? null,
        intake_temperature_c: m.intake_temperature_c ?? null,
        vibration_g_rms: m.vibration_g_rms ?? null,
        flow_bpd: m.flow_bpd ?? null,
        wellhead_pressure_psi: m.wellhead_pressure_psi ?? null,
        flowline_pressure_psi: m.flowline_pressure_psi ?? null,
        casing_pressure_psi: m.casing_pressure_psi ?? null,
        voltage_imbalance_pct: m.voltage_imbalance_pct ?? null,
        current_imbalance_pct: m.current_imbalance_pct ?? null,
        pump_intake_gas_volume_fraction_pct: m.pump_intake_gas_volume_fraction_pct ?? null,
      },
    };
  }

  startScenario(name, durationS = 180, severity = 1.0, source = 'manual') {
    if (!SCENARIOS[name]) throw Error(`Unknown scenario: ${name}`);
    this.state.active_scenario = {
      name,
      elapsed_s: 0,
      duration_s: Number(durationS) || 180,
      severity: Number(severity) || 1.0,
      progress: 0,
      phase: 'onset',
      source,
    };
  }

  clearScenario() {
    this.state.active_scenario = null;
    this.state.operating_state = 'running';
    this.state.trip_cause = null;
    this.state.alarms = [];
    this.state.start_elapsed_s = 30.0;
    this.state.measurements = this._baseline();
  }

  stop() {
    this.state.operating_state = 'stopped';
    this.state.trip_cause = null;
    this.state.active_scenario = null;
  }

  restart() {
    this.state.operating_state = 'starting';
    this.state.trip_cause = null;
    this.state.alarms = [];
    this.state.start_elapsed_s = 0.0;
    this.state.starts += 1;
    this.state.active_scenario = null;
    this.runId = crypto.randomUUID();
  }

  setFrequency(hz) {
    const f = Number(hz);
    if (!Number.isFinite(f) || f < 30 || f > 70) throw Error('frequency_hz must be between 30 and 70');
    this.asset.base_frequency_hz = f;
  }

  setMakeModel(pumpModel, profilesByModel, vsdModel = null) {
    if (pumpModel) {
      const nextProf = resolveProfile(pumpModel, profilesByModel);
      this.asset.pump_model = nextProf.model;
      this.profile = nextProf;
      this._overriddenFields.add('pump_model');
    }
    if (vsdModel) {
      this.asset.vsd_model = vsdModel;
      this._overriddenFields.add('vsd_model');
    }
  }

  equipmentConfiguration() {
    const f = this.asset.base_frequency_hz;
    const fr = f / 60.0;
    const nominalFlow = this.profile.bep_flow_bpd_60hz * fr * 0.92;
    const rorMin = this.profile.ror_min_bpd_60hz * fr;
    const rorMax = this.profile.ror_max_bpd_60hz * fr;
    const totalHeadFt = this.profile.head_ft_per_stage_60hz * this.asset.stages * fr ** 2;
    const estDp = totalHeadFt * 0.433 * (this.asset.fluid_specific_gravity || 0.98);
    const pumpShaftKw = Math.max(0, nominalFlow * estDp * HYDRAULIC_POWER_KW_PER_BPD_PSI) / Math.max(this.profile.efficiency_pct / 100.0, 0.01);
    const catHp = this.profile.bhp_per_stage_60hz != null ? this.profile.bhp_per_stage_60hz * this.asset.stages * fr ** 3 : null;
    const catKw = catHp != null ? catHp * 0.7457 : null;
    const motorCapKw = this.asset.motor_hp * 0.7457;
    const warnings = [];
    if (this.profile.match_status === 'unresolved') warnings.push('HYDRAULIC_MODEL_UNRESOLVED');
    if (catKw != null && catKw > motorCapKw * 1.15) warnings.push('PUBLISHED_PUMP_POWER_EXCEEDS_MOTOR');

    return {
      asset: {
        well_id: this.asset.well_id,
        pump_model: this.asset.pump_model,
        stages: this.asset.stages,
        motor_hp: this.asset.motor_hp,
        motor_voltage_v_50hz: this.asset.motor_voltage_v_50hz,
        motor_current_a: this.asset.motor_current_a,
        motor_efficiency_pct: this.asset.motor_efficiency_pct,
        motor_power_factor: this.asset.motor_power_factor,
        vsd_model: this.asset.vsd_model,
        vsd_kva: this.asset.vsd_kva,
        transformer_kva: this.asset.transformer_kva,
        cluster: this.asset.cluster,
        installation_date: this.asset.installation_date,
        cluster_wells: this.asset.cluster_wells,
        cluster_well_count: this.asset.cluster_well_count,
      },
      pump: this.profile,
      effective: {
        frequency_hz: round(f, 2),
        nominal_flow_bpd: round(nominalFlow, 1),
        operating_range_min_bpd: round(rorMin, 1),
        operating_range_max_bpd: round(rorMax, 1),
        total_head_ft: round(totalHeadFt, 1),
        estimated_differential_pressure_psi: round(estDp, 1),
        estimated_pump_shaft_kw: round(pumpShaftKw, 2),
        published_curve_shaft_power_kw: catKw != null ? round(catKw, 2) : null,
        motor_capacity_kw: round(motorCapKw, 2),
        estimated_motor_capacity_used_pct: round((100 * pumpShaftKw) / Math.max(motorCapKw, 0.01), 1),
        head_source: this.asset.reference_intake_pressure_psi != null && this.asset.reference_discharge_pressure_psi != null ? 'field_pressure_anchor' : 'pump_curve_and_stages',
      },
      provenance: {
        asset_source: this.profile.source_ids?.includes('runtime_asset_manager') ? 'Runtime asset manager' : 'CCED Surface Unit Block. 3',
        profile_confidence: this.profile.confidence,
        match_status: this.profile.match_status,
        source_basis: this.profile.source_basis,
        session_override: this._overriddenFields.size > 0,
        overridden_fields: [...this._overriddenFields],
      },
      validation: {
        status: warnings.length ? 'review_required' : 'configured',
        warnings,
      },
    };
  }

  updateEquipment(values, profilesByModel) {
    if (values.pump_model || values.vsd_model) {
      this.setMakeModel(values.pump_model, profilesByModel, values.vsd_model);
    }
    const assetFields = ['stages', 'motor_hp', 'motor_voltage_v_50hz', 'motor_current_a', 'motor_efficiency_pct', 'motor_power_factor', 'vsd_kva', 'transformer_kva'];
    const profileFields = ['bep_flow_bpd_60hz', 'ror_min_bpd_60hz', 'ror_max_bpd_60hz', 'head_ft_per_stage_60hz', 'efficiency_pct'];
    const rMin = Number(values.ror_min_bpd_60hz ?? this.profile.ror_min_bpd_60hz);
    const bep = Number(values.bep_flow_bpd_60hz ?? this.profile.bep_flow_bpd_60hz);
    const rMax = Number(values.ror_max_bpd_60hz ?? this.profile.ror_max_bpd_60hz);
    if (!(rMin <= bep && bep <= rMax)) throw Error('Pump capacity must satisfy ROR min <= BEP <= ROR max');

    for (const k of assetFields) {
      if (values[k] != null && Number.isFinite(Number(values[k]))) {
        this.asset[k] = k === 'stages' ? Math.round(Number(values[k])) : Number(values[k]);
        this._overriddenFields.add(k);
      }
    }
    for (const k of profileFields) {
      if (values[k] != null && Number.isFinite(Number(values[k]))) {
        this.profile[k] = Number(values[k]);
        this._overriddenFields.add(k);
      }
    }
    return this.equipmentConfiguration();
  }

  resetEquipment() {
    this.asset = structuredClone(this._equipmentDefaultAsset);
    this.profile = structuredClone(this._equipmentDefaultProfile);
    this._overriddenFields.clear();
    return this.equipmentConfiguration();
  }

  engineeringInputs() {
    return {
      productivity_index_bpd_psi: round(this.asset.productivity_index_bpd_psi || this._defaultPi, 2),
      static_reservoir_pressure_psi: this.asset.static_reservoir_pressure_psi,
      fluid_specific_gravity: this.asset.fluid_specific_gravity,
      flowline_pressure_psi: this.asset.reference_flowline_pressure_psi ?? this.asset.wellhead_pressure_psi * 0.85,
      wellhead_pressure_psi: this.asset.reference_wellhead_pressure_psi ?? this.asset.wellhead_pressure_psi,
      casing_pressure_psi: this.asset.reference_casing_pressure_psi ?? 90.0,
      choke_size_64ths: this.asset.choke_size_64ths ?? 32.0,
      tvd_ft: this.asset.tvd_ft ?? 4800.0,
      oil_sg: this.asset.oil_sg ?? 0.858,
      water_sg: this.asset.water_sg ?? 1.072,
      bo: this.asset.bo ?? 1.14,
      overridden: this._engineeringOverridden,
    };
  }

  updateEngineering(values) {
    const map = {
      productivity_index_bpd_psi: 'productivity_index_bpd_psi',
      static_reservoir_pressure_psi: 'static_reservoir_pressure_psi',
      fluid_specific_gravity: 'fluid_specific_gravity',
      flowline_pressure_psi: 'reference_flowline_pressure_psi',
      wellhead_pressure_psi: 'reference_wellhead_pressure_psi',
      casing_pressure_psi: 'reference_casing_pressure_psi',
      choke_size_64ths: 'choke_size_64ths',
      tvd_ft: 'tvd_ft',
      oil_sg: 'oil_sg',
      water_sg: 'water_sg',
      bo: 'bo',
    };
    for (const [k, targetKey] of Object.entries(map)) {
      if (values[k] != null && Number.isFinite(Number(values[k]))) {
        this.asset[targetKey] = Number(values[k]);
      }
    }
    if (values.wellhead_pressure_psi != null) this.asset.wellhead_pressure_psi = Number(values.wellhead_pressure_psi);
    this._engineeringOverridden = true;
    return this.engineeringInputs();
  }

  resetEngineering() {
    Object.assign(this.asset, structuredClone(this._engineeringDefaults));
    this.asset.wellhead_pressure_psi = this.asset.reference_wellhead_pressure_psi ?? 150.0;
    this._engineeringOverridden = false;
    return this.engineeringInputs();
  }
}

// ============================================================================
// EspFleetTwin — manages all 10 CCED wells + runtime asset management
// ============================================================================
export class EspFleetTwin {
  constructor() {
    const fleetJson = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'esp_fleet.json'), 'utf8'));
    const profilesJson = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'esp_profiles.json'), 'utf8'));
    const scenariosJson = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'esp_scenarios.json'), 'utf8'));
    const behaviorJson = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'esp_behavior.json'), 'utf8'));

    this.profilesList = profilesJson.profiles || [];
    this.profilesByModel = new Map(this.profilesList.map(p => [String(p.model).toUpperCase(), p]));
    this.scenarioCatalog = scenariosJson.scenarios || {};
    this.behaviorLibrary = new BehaviorLibrary(behaviorJson);
    this.behaviorSettings = { mode: 'hybrid', blend_strength: 0.3, quality_mode: 'flags_only' };
    this.wells = new Map();
    this.eventLog = [];
    this._lastSummary = new Map();
    this.autoEnabled = false;
    this.nextAutoAt = Date.now() + 20000;

    for (const raw of fleetJson.assets || []) {
      if (raw.enabled === false) continue;
      const profile = resolveProfile(raw.pump_model, this.profilesByModel);
      const sim = new EspWellSimulator(raw, profile, this.behaviorLibrary, this.behaviorSettings);
      if (raw.well_id === 'AF-123') {
        sim.state.operating_state = 'tripped';
        sim.state.trip_cause = 'LOW_INTAKE_PRESSURE';
        sim.state.alarms = ['LOW_INTAKE_PRESSURE', 'TRIP_LOW_INTAKE_PRESSURE'];
      }
      this.wells.set(raw.well_id, sim);
    }
    this.selectedWellId = 'AF-201';
    this.stepAll();
  }

  getWell(wellId) {
    return this.wells.get(wellId) || this.wells.get(this.selectedWellId) || [...this.wells.values()][0];
  }

  stepAll(dtS = 1.0) {
    if (this.autoEnabled && Date.now() >= this.nextAutoAt) {
      const candidates = [...this.wells.values()].filter(w => !w.state.active_scenario && w.state.operating_state === 'running');
      const scenKeys = Object.keys(SCENARIOS).filter(s => !['normal', 'power_loss', 'sensor_drift'].includes(s));
      if (candidates.length && scenKeys.length) {
        const w = candidates[Math.floor(Math.random() * candidates.length)];
        const sc = scenKeys[Math.floor(Math.random() * scenKeys.length)];
        w.startScenario(sc, 60, 1.0, 'auto');
      }
      this.nextAutoAt = Date.now() + 30000;
    }

    for (const well of this.wells.values()) {
      const payload = well.step(dtS);
      const summary = `${payload.operating_state}|${payload.scenario}|${payload.simulation_truth.phase}|${payload.trip_cause || ''}|${payload.alarms.join(',')}`;
      const prev = this._lastSummary.get(payload.well_id);
      if (prev && prev !== summary) {
        this.eventLog.unshift({
          timestamp: payload.timestamp,
          well_id: payload.well_id,
          operating_state: payload.operating_state,
          scenario: payload.scenario,
          trip_cause: payload.trip_cause,
          phase: payload.simulation_truth.phase,
          alarms: payload.alarms,
          sequence: payload.sequence,
        });
        if (this.eventLog.length > 250) this.eventLog.pop();
      }
      this._lastSummary.set(payload.well_id, summary);
    }
  }

  getStatus() {
    const wellsSummary = {};
    for (const [id, w] of this.wells.entries()) {
      wellsSummary[id] = {
        well_id: id,
        pump_model: w.asset.pump_model,
        manufacturer: w.profile.manufacturer,
        vsd_model: w.asset.vsd_model,
        stages: w.asset.stages,
        motor_hp: w.asset.motor_hp,
        cluster: w.asset.cluster,
        operating_state: w.state.operating_state,
        scenario: w.state.active_scenario?.name || 'normal',
        scenario_progress_pct: w.state.active_scenario ? round(w.state.active_scenario.progress * 100, 1) : 0,
        trip_cause: w.state.trip_cause,
        alarms: w.state.alarms,
        flow_bpd: w.latestTelemetry?.measurements?.flow_bpd ?? null,
        intake_pressure_psi: w.latestTelemetry?.measurements?.intake_pressure_psi ?? null,
        motor_current_a: w.latestTelemetry?.measurements?.motor_current_a ?? null,
        frequency_hz: w.latestTelemetry?.measurements?.frequency_hz ?? null,
      };
    }
    return {
      running: true,
      auto_enabled: this.autoEnabled,
      well_count: this.wells.size,
      selected_well: this.selectedWellId,
      wells: wellsSummary,
      profiles: this.profilesList,
      scenarios: this.scenarioCatalog,
      behavior: {
        available: this.behaviorLibrary.available,
        ...this.behaviorSettings,
        source: this.behaviorLibrary.artifact.source || {},
        quality: this.behaviorLibrary.artifact.quality || {},
        family_count: Object.keys(this.behaviorLibrary.artifact.families || {}).length,
      },
    };
  }

  getWellDetail(wellId) {
    const w = this.getWell(wellId);
    if (!w) throw Error('Unknown ESP well');
    this.selectedWellId = w.asset.well_id;
    return {
      well_id: w.asset.well_id,
      telemetry: w.latestTelemetry,
      telemetry_v3: w.toV3MqttPayload(),
      vfm: w.latestVfm,
      equipment: w.equipmentConfiguration(),
      engineering: w.engineeringInputs(),
      behavior: {
        available: this.behaviorLibrary.available,
        ...w.behaviorSettings,
        source: this.behaviorLibrary.artifact.source || {},
        quality: this.behaviorLibrary.artifact.quality || {},
        family_count: Object.keys(this.behaviorLibrary.artifact.families || {}).length,
      },
      history: w.history,
      events: this.eventLog.filter(e => e.well_id === w.asset.well_id).slice(0, 15),
    };
  }

  addAsset(body) {
    const wellId = String(body.well_id || '').trim().toUpperCase();
    if (!wellId || wellId.length < 2) throw Error('Valid well_id is required');
    if (this.wells.has(wellId)) throw Error(`Asset ${wellId} already exists`);
    const baseProf = resolveProfile(body.pump_model, this.profilesByModel);
    const profile = {
      ...baseProf,
      model: String(body.pump_model || baseProf.model),
      manufacturer: String(body.pump_manufacturer || baseProf.manufacturer),
      bep_flow_bpd_60hz: Number(body.bep_flow_bpd_60hz || baseProf.bep_flow_bpd_60hz),
      ror_min_bpd_60hz: Number(body.ror_min_bpd_60hz || baseProf.ror_min_bpd_60hz),
      ror_max_bpd_60hz: Number(body.ror_max_bpd_60hz || baseProf.ror_max_bpd_60hz),
      head_ft_per_stage_60hz: Number(body.head_ft_per_stage_60hz || baseProf.head_ft_per_stage_60hz),
      efficiency_pct: Number(body.pump_efficiency_pct || baseProf.efficiency_pct),
      source_ids: ['runtime_asset_manager'],
      confidence: 'site_configured',
    };
    const rawAsset = {
      well_id: wellId,
      pump_model: profile.model,
      stages: Number(body.stages || 150),
      motor_hp: Number(body.motor_hp || 75),
      motor_voltage_v_50hz: Number(body.motor_voltage_v_50hz || 1800),
      motor_current_a: Number(body.motor_current_a || 32),
      motor_efficiency_pct: Number(body.motor_efficiency_pct || 88),
      motor_power_factor: Number(body.motor_power_factor || 0.9),
      vsd_model: String(body.vsd_model || 'VECTOR PLUS'),
      vsd_kva: Number(body.vsd_kva || 150),
      transformer_kva: Number(body.transformer_kva || 200),
      base_frequency_hz: Number(body.base_frequency_hz || 50),
      cluster: String(body.cluster || 'CUSTOM'),
    };
    const sim = new EspWellSimulator(rawAsset, profile, this.behaviorLibrary, this.behaviorSettings);
    sim.step(1.0);
    this.wells.set(wellId, sim);
    this.selectedWellId = wellId;
    return this.getWellDetail(wellId);
  }

  deleteAsset(wellId) {
    if (!this.wells.has(wellId)) throw Error('Unknown well');
    if (this.wells.size <= 1) throw Error('Cannot delete the final ESP asset');
    this.wells.delete(wellId);
    if (this.selectedWellId === wellId) this.selectedWellId = [...this.wells.keys()][0];
    return { deleted: wellId, selected_well: this.selectedWellId };
  }

  getTelemetrySample(wellId = null) {
    const w = this.getWell(wellId || this.selectedWellId);
    return w?.latestTelemetry || null;
  }

  getV3TelemetrySample(wellId = null) {
    const w = this.getWell(wellId || this.selectedWellId);
    return w?.toV3MqttPayload() || null;
  }

  getAllV3TelemetrySamples() {
    const samples = [];
    for (const w of this.wells.values()) {
      const p = w.toV3MqttPayload();
      if (p) samples.push(p);
    }
    return samples;
  }
}

export const espTwin = new EspFleetTwin();
