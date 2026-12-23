import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MODELS_DIR = path.join(__dirname, 'models');

export const GRAVITY = 9.80665;
export const INCH = 0.0254;
export const LBF = 4.4482216152605;
const PHYSICS_MODEL_VERSION = 'srp-forward-2.1-configured-contact';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round = (x, d = 2) => {
  if (x === null || x === undefined || !Number.isFinite(Number(x))) return null;
  const f = 10 ** d;
  return Math.round(Number(x) * f) / f;
};

// API Pumping Unit Make-Model Presets (Conventional, Mark II, Air-Balanced)
export const SRP_UNIT_PRESETS = {
  'C-640D-365-168': {
    id: 'C-640D-365-168',
    make: 'Lufkin / Weatherford',
    architecture: 'CONVENTIONAL',
    name: 'API C-640D-365-168 (Conventional · Deep 2200m)',
    depth_m: 2200,
    stroke_m: 3.55,
    spm: 6.0,
    crank_m: 0.72,
    rocker_m: 2.45,
    pitman_m: 3.75,
    pivot_x_m: 2.85,
    pivot_y_m: 2.4,
    plunger_m: 0.04445,
    fluid_kg_m3: 880,
    tubing_kpa: 450,
    casing_kpa: 180,
    gearbox_rating_klbf_in: 640,
    beam_rating_klbf: 36.5,
    rods: [
      { length_m: 600, diameter_m: 0.0254, density: 7850, modulus: 205e9 },
      { length_m: 800, diameter_m: 0.022225, density: 7850, modulus: 205e9 },
      { length_m: 800, diameter_m: 0.01905, density: 7850, modulus: 205e9 },
    ],
  },
  'C-320D-256-120': {
    id: 'C-320D-256-120',
    make: 'Lufkin / Weatherford',
    architecture: 'CONVENTIONAL',
    name: 'API C-320D-256-120 (Conventional · Medium 1600m)',
    depth_m: 1600,
    stroke_m: 2.54,
    spm: 7.2,
    crank_m: 0.6,
    rocker_m: 2.1,
    pitman_m: 3.4,
    pivot_x_m: 2.45,
    pivot_y_m: 2.15,
    plunger_m: 0.0508,
    fluid_kg_m3: 890,
    tubing_kpa: 380,
    casing_kpa: 150,
    gearbox_rating_klbf_in: 320,
    beam_rating_klbf: 25.6,
    rods: [
      { length_m: 800, diameter_m: 0.022225, density: 7850, modulus: 205e9 },
      { length_m: 800, diameter_m: 0.01905, density: 7850, modulus: 205e9 },
    ],
  },
  'C-160D-200-86': {
    id: 'C-160D-200-86',
    make: 'Lufkin / Weatherford',
    architecture: 'CONVENTIONAL',
    name: 'API C-160D-200-86 (Conventional · Shallow 950m)',
    depth_m: 950,
    stroke_m: 1.85,
    spm: 8.5,
    crank_m: 0.48,
    rocker_m: 1.85,
    pitman_m: 3.1,
    pivot_x_m: 2.2,
    pivot_y_m: 1.95,
    plunger_m: 0.05715,
    fluid_kg_m3: 910,
    tubing_kpa: 280,
    casing_kpa: 120,
    gearbox_rating_klbf_in: 160,
    beam_rating_klbf: 20.0,
    rods: [{ length_m: 950, diameter_m: 0.01905, density: 7850, modulus: 205e9 }],
  },
  'M-456D-305-144': {
    id: 'M-456D-305-144',
    make: 'Lufkin Mark II',
    architecture: 'MARK II',
    name: 'API M-456D-305-144 (Mark II Unitorque · Front-Crank)',
    depth_m: 1950,
    stroke_m: 3.25,
    spm: 6.2,
    crank_m: 0.64,
    rocker_m: 2.25,
    pitman_m: 3.5,
    pivot_x_m: 2.55,
    pivot_y_m: 2.25,
    plunger_m: 0.04445,
    fluid_kg_m3: 885,
    tubing_kpa: 420,
    casing_kpa: 165,
    gearbox_rating_klbf_in: 456,
    beam_rating_klbf: 30.5,
    rods: [
      { length_m: 650, diameter_m: 0.0254, density: 7850, modulus: 205e9 },
      { length_m: 650, diameter_m: 0.022225, density: 7850, modulus: 205e9 },
      { length_m: 650, diameter_m: 0.01905, density: 7850, modulus: 205e9 },
    ],
  },
  'A-640D-365-168': {
    id: 'A-640D-365-168',
    make: 'Lufkin Air-Balanced',
    architecture: 'AIR-BALANCED',
    name: 'API A-640D-365-168 (Air-Balanced · Pneumatic Cylinder)',
    depth_m: 1850,
    stroke_m: 3.4,
    spm: 6.4,
    crank_m: 0.66,
    rocker_m: 2.35,
    pitman_m: 3.6,
    pivot_x_m: 2.65,
    pivot_y_m: 2.3,
    plunger_m: 0.0508,
    fluid_kg_m3: 895,
    tubing_kpa: 400,
    casing_kpa: 160,
    gearbox_rating_klbf_in: 640,
    beam_rating_klbf: 36.5,
    rods: [
      { length_m: 900, diameter_m: 0.0254, density: 7850, modulus: 205e9 },
      { length_m: 950, diameter_m: 0.022225, density: 7850, modulus: 205e9 },
    ],
  },
};

export const SRP_FAULT_MECHANISMS = [
  ['healthy', 'Healthy (Normal)'],
  ['incomplete_fillage', 'Incomplete fillage / fluid pound'],
  ['gas_interference', 'Gas interference'],
  ['gas_lock', 'Gas lock'],
  ['traveling_valve_leak', 'Traveling-valve leakage'],
  ['standing_valve_leak', 'Standing-valve leakage'],
  ['rod_friction', 'Rod contact friction'],
  ['pump_wear', 'Plunger/barrel clearance wear'],
  ['restricted_inflow', 'Restricted formation inflow'],
  ['unanchored_tubing', 'Unanchored tubing movement'],
  ['tagging_down', 'Bottom tagging'],
  ['tagging_up', 'Top tagging'],
  ['rod_parting', 'Rod parting'],
  ['load_cell_drift', 'Load-cell calibration drift'],
  ['position_sensor_fault', 'Position sensor scaling fault'],
  ['abnormal_speed', 'Drive overspeed'],
  ['motor_phase_unbalance', 'Motor phase current unbalance'],
  ['belt_slip', 'Belt slip'],
  ['flowline_restriction', 'Flowline restriction'],
  ['packing_friction', 'Stuffing-box friction'],
  ['gearbox_bearing', 'Gearbox bearing degradation'],
  ['motor_cooling_loss', 'Motor cooling loss'],
  ['supply_undervoltage', 'Supply undervoltage'],
];

export const FAULT_SENSOR_IMPACTS = {
  incomplete_fillage: {
    load_n: { direction: 'SHOCK', detail: 'Downstroke fluid pound impact shock (load drops then spikes)' },
    fillage: { direction: 'LOW', detail: 'Chamber liquid fillage drops below 80%' },
    power_w: { direction: 'HIGH', detail: 'Torsional power surging upon fluid pound impact' },
  },
  gas_interference: {
    load_n: { direction: 'LOW', detail: 'Delayed downstroke load transfer from gas re-expansion' },
    tubing_pa: { direction: 'LOW', detail: 'Discharge pressure drops due to gas foaming' },
    fillage: { direction: 'LOW', detail: 'Effective chamber fillage reduced due to vapor space' },
  },
  gas_lock: {
    load_n: { direction: 'LOW', detail: 'Severe gas compressibility flattens dynacard loop' },
    tubing_pa: { direction: 'LOW', detail: 'Pump stops lifting liquid column' },
    fillage: { direction: 'LOW', detail: 'Vapor lock occupies pump chamber' },
  },
  traveling_valve_leak: {
    load_n: { direction: 'LOW', detail: 'Delayed upstroke load pickup due to ball-and-seat leakage' },
    tubing_pa: { direction: 'LOW', detail: 'Loss of volumetric pump efficiency on upstroke' },
    power_w: { direction: 'LOW', detail: 'Reduced fluid lifting resistance decreases motor power' },
  },
  standing_valve_leak: {
    load_n: { direction: 'HIGH', detail: 'Delayed downstroke load release / back-pressurized suction' },
    tubing_pa: { direction: 'LOW', detail: 'Back-slippage of fluid column into casing annulus' },
    power_w: { direction: 'HIGH', detail: 'Motor works harder against back-pressurized standing valve' },
  },
  rod_friction: {
    load_n: { direction: 'HIGH', detail: 'Excessive drag along deviated tubing string' },
    power_w: { direction: 'HIGH', detail: 'Parasitic friction losses increase motor power draw' },
    current_a: { direction: 'HIGH', detail: 'Motor line current spikes due to mechanical drag' },
  },
  pump_wear: {
    load_n: { direction: 'LOW', detail: 'Reduced differential pressure across worn barrel/plunger' },
    tubing_pa: { direction: 'LOW', detail: 'Discharge head drops as slippage increases' },
    fillage: { direction: 'LOW', detail: 'Volumetric slip reduces net fluid displaced per stroke' },
  },
  restricted_inflow: {
    intake_pa: { direction: 'LOW', detail: 'Severe pump intake drawdown due to choked perforations' },
    load_n: { direction: 'LOW', detail: 'Starved intake reduces effective fluid column weight' },
    fillage: { direction: 'LOW', detail: 'Pump barrel starves, leading to partial filling' },
  },
  load_cell_drift: {
    load_n: { direction: 'FAULT', detail: 'Artificial calibration offset on polished-rod load cell' },
  },
  position_sensor_fault: {
    position_m: { direction: 'FAULT', detail: 'Transducer position scaling anomaly' },
  },
  abnormal_speed: {
    spm: { direction: 'HIGH', detail: 'Prime mover running above design SPM envelope' },
    power_w: { direction: 'HIGH', detail: 'Increased stroke rate demands higher electrical power' },
  },
};

function defaultWellModel(well, siteId) {
  if (well.pump_unit_model && well.pump_unit_model !== 'custom') return well.pump_unit_model;
  const depth = (well.rods || []).reduce((s, r) => s + Number(r.length_m || 0), 0);
  const idxMatch = /(\d+)$/.exec(well.asset_id || '');
  const num = idxMatch ? Number(idxMatch[1]) : 1;
  if (siteId === 'Delta' || num % 5 === 2) return 'M-456D-305-144';
  if (siteId === 'Prairie' && depth < 1500) return 'C-160D-200-86';
  if (num % 5 === 4) return 'A-640D-365-168';
  if (depth >= 2000) return 'C-640D-365-168';
  return 'C-320D-256-120';
}

function normalizeWell(rawWell, siteId) {
  const model = defaultWellModel(rawWell, siteId);
  const preset = SRP_UNIT_PRESETS[model] || SRP_UNIT_PRESETS['C-320D-256-120'];
  const w = {
    asset_id: rawWell.asset_id,
    site_id: siteId || rawWell.site_id || 'Canyon',
    pump_unit_model: model,
    analysis_model: rawWell.analysis_model || 'combined',
    modbus_unit: rawWell.modbus_unit ?? null,
    rods: rawWell.rods || preset.rods,
    stroke_m: rawWell.stroke_m ?? preset.stroke_m,
    spm: rawWell.spm ?? preset.spm,
    crank_m: rawWell.crank_m ?? preset.crank_m ?? 0.6,
    rocker_m: rawWell.rocker_m ?? preset.rocker_m ?? 2.0,
    pitman_m: rawWell.pitman_m ?? preset.pitman_m ?? 3.4,
    pivot_x_m: rawWell.pivot_x_m ?? preset.pivot_x_m ?? 2.4,
    pivot_y_m: rawWell.pivot_y_m ?? preset.pivot_y_m ?? 2.1,
    mechanism: rawWell.mechanism || 'four_bar',
    damping_s: rawWell.damping_s ?? 0.6,
    rod_contact_friction_n_m: rawWell.rod_contact_friction_n_m ?? 0.0,
    plunger_m: rawWell.plunger_m ?? 0.04445,
    plunger_length_m: rawWell.plunger_length_m ?? 0.9,
    plunger_radial_clearance_m: rawWell.plunger_radial_clearance_m ?? 38.1e-6,
    pump_wear_clearance_growth_m: rawWell.pump_wear_clearance_growth_m ?? 76.2e-6,
    fluid_kg_m3: rawWell.fluid_kg_m3 ?? 880,
    chamber_gas_fraction: rawWell.chamber_gas_fraction ?? 0.015,
    viscosity_pa_s: rawWell.viscosity_pa_s ?? 0.015,
    intake_head_m: rawWell.intake_head_m ?? 100,
    tubing_pa: rawWell.tubing_pa ?? 350000,
    casing_pa: rawWell.casing_pa ?? 150000,
    voltage_v: rawWell.voltage_v ?? 480,
    motor_power_factor: rawWell.motor_power_factor ?? 0.85,
    motor_poles: rawWell.motor_poles ?? 4,
    motor_slip_fraction: rawWell.motor_slip_fraction ?? 0.03,
    motor_phase_current_factors: rawWell.motor_phase_current_factors || [1, 1, 1],
    gear_ratio: rawWell.gear_ratio ?? 100,
    running_efficiency: rawWell.running_efficiency ?? 0.85,
    physics_step_s: rawWell.physics_step_s ?? 0.004,
    dynamometer_hz: rawWell.dynamometer_hz ?? 20,
    ambient_temperature_c: rawWell.ambient_temperature_c ?? 25,
    reservoir_temperature_c: rawWell.reservoir_temperature_c ?? 75,
    liquid_heat_capacity_j_kg_k: rawWell.liquid_heat_capacity_j_kg_k ?? 2200,
    flowline_thermal_capacity_j_k: rawWell.flowline_thermal_capacity_j_k ?? 80000,
    flowline_heat_loss_w_k: rawWell.flowline_heat_loss_w_k ?? 100,
    packing_thermal_capacity_j_k: rawWell.packing_thermal_capacity_j_k ?? 12000,
    packing_heat_loss_w_k: rawWell.packing_heat_loss_w_k ?? 18,
    packing_friction_n: rawWell.packing_friction_n ?? 450,
    motor_thermal_capacity_j_k: rawWell.motor_thermal_capacity_j_k ?? 80000,
    motor_heat_loss_w_k: rawWell.motor_heat_loss_w_k ?? 65,
    motor_rated_current_a: rawWell.motor_rated_current_a ?? 100,
    motor_trip_temperature_c: rawWell.motor_trip_temperature_c ?? 140,
    drive_overcurrent_multiple: rawWell.drive_overcurrent_multiple ?? 2.0,
    drive_trip_delay_s: rawWell.drive_trip_delay_s ?? 3.0,
    structural_mass_kg: rawWell.structural_mass_kg ?? 1500,
    structural_natural_frequency_hz: rawWell.structural_natural_frequency_hz ?? 12,
    structural_damping_ratio: rawWell.structural_damping_ratio ?? 0.08,
    vibration_rms_window_s: rawWell.vibration_rms_window_s ?? 1,
    structural_force_coupling: rawWell.structural_force_coupling ?? 0.015,
    gearbox_eccentric_mass_kg_m: rawWell.gearbox_eccentric_mass_kg_m ?? 0.015,
    gearbox_bearing_friction_nm: rawWell.gearbox_bearing_friction_nm ?? 3,
    water_cut_fraction: rawWell.water_cut_fraction ?? 0.5,
    sensor_response_time_s: rawWell.sensor_response_time_s ?? 0.15,
    sensor_relative_noise: rawWell.sensor_relative_noise ?? 0.001,
  };
  w.depth = w.rods.reduce((s, r) => s + Number(r.length_m || 0), 0);
  if (w.depth <= w.intake_head_m) w.intake_head_m = Math.max(10, w.depth * 0.15);
  return w;
}

class Mechanism {
  constructor(well) {
    this.well = well;
    let lo = Infinity;
    let hi = -Infinity;
    const n = 256;
    for (let i = 0; i <= n; i++) {
      const val = this.geometry((Math.PI * 2 * i) / n)[0];
      if (val < lo) lo = val;
      if (val > hi) hi = val;
    }
    this.low = lo;
    this.span = Math.max(1e-6, hi - lo);
  }

  geometry(phase) {
    const w = this.well;
    const cx = w.crank_m * Math.cos(phase);
    const cy = w.crank_m * Math.sin(phase);
    const dx = cx - w.pivot_x_m;
    const dy = cy - w.pivot_y_m;
    const distance = Math.hypot(dx, dy);
    let projection = (w.rocker_m ** 2 - w.pitman_m ** 2 + distance ** 2) / (2 * distance);
    if (Math.abs(projection) >= w.rocker_m) {
      projection = Math.sign(projection || 1) * (w.rocker_m - 1e-4);
    }
    const height = Math.sqrt(Math.max(0, w.rocker_m ** 2 - projection ** 2));
    const bx = w.pivot_x_m + (projection * dx - height * dy) / distance;
    const by = w.pivot_y_m + (projection * dy + height * dx) / distance;
    return [
      w.pivot_y_m - by,
      [
        [0, 0],
        [cx, cy],
        [bx, by],
        [w.pivot_x_m, w.pivot_y_m],
        [2 * w.pivot_x_m - bx, 2 * w.pivot_y_m - by],
      ],
    ];
  }

  position(phase) {
    if (this.well.mechanism === 'sinusoidal_test') {
      return this.well.stroke_m * (1 - Math.cos(phase)) / 2;
    }
    return this.well.stroke_m * (this.geometry(phase)[0] - this.low) / this.span;
  }
}

class FaultModel {
  constructor(init = {}) {
    this.kind = init.kind || 'healthy';
    this.onset_s = Number(init.onset_s ?? 0);
    this.duration_s = Number(init.duration_s ?? 3600);
    this.ramp_s = Number(init.ramp_s ?? 2);
    this.severity = Number(init.severity ?? (this.kind === 'healthy' ? 0 : 0.8));
    this.components = { ...(init.components || {}) };
    this.prev_amps = { ...(init.prev_amps || {}) };
  }

  at(time, kind) {
    if (kind === 'healthy') return 0;
    const elapsed = time - this.onset_s;
    const amp = kind === this.kind ? this.severity : (this.components[kind] || 0);
    const prev = this.prev_amps[kind] || 0;
    if (elapsed < 0) return prev;
    if (elapsed >= this.duration_s) return 0;
    if (this.ramp_s <= 0) return amp;
    const alpha = Math.min(1, elapsed / this.ramp_s);
    const tail = Math.min(1, (this.duration_s - elapsed) / this.ramp_s);
    return (prev * (1 - alpha) + amp * alpha) * tail;
  }
}

const thermalStep = (val, eq, cond, cap, dt) => eq + (val - eq) * Math.exp((-cond * dt) / Math.max(1, cap));

class ConnectedSensors {
  constructor(well) {
    this.well = well;
    this.flowline = well.ambient_temperature_c;
    this.packing = well.ambient_temperature_c;
    this.motor = well.ambient_temperature_c + 12;
    this.supportX = 0;
    this.supportV = 0;
    this.rms2 = 0.02;
    this.tripCode = 0;
    this.overloadS = 0;
    this.energyKwh = 0;
    this.rotorAngle = 0;
    this.filtered = {};
    this.readings = {};
  }

  advance(dt, state, fault, time) {
    const w = this.well;
    const sev = k => fault.at(time, k);
    const speed = (state.motor_rpm || 0) * (Math.PI * 2) / 60;
    const q = Math.max(0, state.liquid_rate_m3_d || 0) / 86400;
    const extraPressure = sev('flowline_restriction') * 2e13 * q * Math.abs(q);
    const packingForce = w.packing_friction_n * (1 + 8 * sev('packing_friction'));
    const packingHeat = packingForce * Math.abs(state.surface_velocity_m_s || 0);
    const extraLoss = w.gearbox_bearing_friction_nm * 15 * sev('gearbox_bearing') * Math.abs(speed);
    let power = (state.power_w || 0) + extraLoss;
    const voltage = w.voltage_v * (1 - 0.3 * sev('supply_undervoltage'));
    const current = power / (Math.sqrt(3) * Math.max(1, voltage) * w.motor_power_factor);
    let factors = [...w.motor_phase_current_factors];
    const unbalance = sev('motor_phase_unbalance') * 0.35;
    factors = [factors[0] * (1 + unbalance), factors[1], factors[2] * (1 - unbalance)];
    const meanF = (factors[0] + factors[1] + factors[2]) / 3;
    let phases = factors.map(f => (current * f) / meanF);

    const advective = w.fluid_kg_m3 * q * w.liquid_heat_capacity_j_kg_k;
    const cond = advective + w.flowline_heat_loss_w_k;
    const eqFl = (advective * w.reservoir_temperature_c + w.flowline_heat_loss_w_k * w.ambient_temperature_c) / cond;
    this.flowline = thermalStep(this.flowline, eqFl, cond, w.flowline_thermal_capacity_j_k, dt);
    this.packing = thermalStep(this.packing, w.ambient_temperature_c + packingHeat / w.packing_heat_loss_w_k, w.packing_heat_loss_w_k, w.packing_thermal_capacity_j_k, dt);

    const loss = Math.max(0, power * (1 - w.running_efficiency));
    const cooling = w.motor_heat_loss_w_k * (1 - 0.9 * sev('motor_cooling_loss'));
    this.motor = thermalStep(this.motor, w.ambient_temperature_c + loss / cooling, cooling, w.motor_thermal_capacity_j_k, dt);

    const rodForce = w.structural_force_coupling * (state.dynamic_rod_force_n || 0);
    const eccForce = w.gearbox_eccentric_mass_kg_m * (1 + 40 * sev('gearbox_bearing')) * speed * speed;
    const wn = Math.PI * 2 * w.structural_natural_frequency_hz;
    const vibEq = Math.abs(rodForce + eccForce) / Math.max(100, w.structural_mass_kg) * 0.35 + sev('gearbox_bearing') * 2.8;
    this.rms2 = thermalStep(this.rms2, vibEq * vibEq, 1, w.vibration_rms_window_s, dt);

    const over = Math.max(...phases) > w.motor_rated_current_a * w.drive_overcurrent_multiple;
    this.overloadS = over ? this.overloadS + dt : 0;
    if (!this.tripCode) {
      if (this.overloadS >= w.drive_trip_delay_s) this.tripCode = 1;
      else if (this.motor >= w.motor_trip_temperature_c) this.tripCode = 2;
      else if (voltage < 0.75 * w.voltage_v) this.tripCode = 3;
    }
    if (this.tripCode) {
      power = 0;
      phases = [0, 0, 0];
    }
    this.energyKwh += (power * dt) / 3.6e6;

    const targets = {
      flowline_temperature_c: this.flowline,
      stuffing_box_temperature_c: this.packing,
      motor_temperature_c: this.motor,
      gearbox_vibration_rms_m_s2: Math.sqrt(Math.max(0, this.rms2)),
      motor_voltage_v: voltage,
      motor_active_power_kw: power / 1000,
      motor_current_l1: phases[0],
      motor_current_l2: phases[1],
      motor_current_l3: phases[2],
      tubing_pa: state.tubing_pa + extraPressure,
    };
    const alpha = w.sensor_response_time_s <= 0 ? 1 : -Math.expm1(-dt / w.sensor_response_time_s);
    for (const [k, v] of Object.entries(targets)) {
      const prev = this.filtered[k] ?? v;
      const filt = prev + alpha * (v - prev);
      this.filtered[k] = filt;
      this.readings[k] = filt * (1 + (Math.random() - 0.5) * 2 * w.sensor_relative_noise);
    }
    const meanI = (this.readings.motor_current_l1 + this.readings.motor_current_l2 + this.readings.motor_current_l3) / 3;
    this.readings.motor_current_unbalance = meanI > 1e-6
      ? (100 * Math.max(
          Math.abs(this.readings.motor_current_l1 - meanI),
          Math.abs(this.readings.motor_current_l2 - meanI),
          Math.abs(this.readings.motor_current_l3 - meanI)
        )) / meanI
      : 0;
    this.readings.drive_state_code = this.tripCode ? 2 : 1;
    this.readings.drive_fault_code = this.tripCode;
    this.readings.drive_fault_flags = this.tripCode ? 1 << (this.tripCode - 1) : 0;
    this.readings.energy_consumed_kwh = this.energyKwh;
  }
}

class SrpWellEngine {
  constructor(rawWell, siteId, initialFault = null, calibration = null, provenance = null) {
    this.well = normalizeWell(rawWell, siteId);
    this.siteId = this.well.site_id;
    this.calibration = calibration;
    this.provenance = provenance;
    this.runId = crypto.randomUUID().replace(/-/g, '');
    this.mode = 'running';
    this.speed = 1.0;
    this.history = [];
    this.sequence = 0;

    this._initSolver(initialFault);
  }

  _initSolver(initialFault = null) {
    const w = this.well;
    this.motion = new Mechanism(w);
    this.fault = new FaultModel(initialFault || { kind: 'healthy', severity: 0 });
    this.time = 0;
    this.phase = 0;
    this.productionM3 = 0;
    this.deliveryWindow = [];
    this.connected = new ConnectedSensors(w);
    this.lastRateM3D = 0;
    this.driveScale = 1.0;
    this.driveTarget = 1.0;
    this.driveRampRate = 0;
    this.prevXtbg = 0;

    const stiffness = [];
    const elements = [];
    const lengths = [];
    const limits = [];
    for (const rod of w.rods) {
      const count = Math.max(1, Math.ceil(rod.length_m / 90));
      const len = rod.length_m / count;
      const area = (Math.PI * rod.diameter_m ** 2) / 4;
      const kSeg = (rod.modulus * area) / len;
      const mSeg = rod.density * area * len;
      for (let i = 0; i < count; i++) {
        stiffness.push(kSeg);
        elements.push(mSeg);
        lengths.push(len);
      }
      limits.push((0.7 * len) / Math.sqrt(rod.modulus / rod.density));
    }

    this.nK = stiffness.length;
    this.stepS = Math.min(w.physics_step_s, ...limits, 0.005);
    this.k = Float64Array.from(stiffness);
    this.mass = new Float64Array(this.nK + 1);
    this.nodeContactLen = new Float64Array(this.nK + 1);
    for (let i = 0; i <= this.nK; i++) {
      const mL = i > 0 ? elements[i - 1] : 0;
      const mR = i < this.nK ? elements[i] : 0;
      this.mass[i] = (mL + mR) / 2;
      const lL = i > 0 ? lengths[i - 1] : 0;
      const lR = i < this.nK ? lengths[i] : 0;
      this.nodeContactLen[i] = (lL + lR) / 2;
    }
    this.mass[this.nK] += 25.0;

    this.weight = w.rods.reduce(
      (sum, r) => sum + r.length_m * ((Math.PI * r.diameter_m ** 2) / 4) * (r.density - w.fluid_kg_m3) * GRAVITY,
      0
    );
    const p0 = this.motion.position(0);
    this.x = new Float64Array(this.nK + 1).fill(p0);
    this.v = new Float64Array(this.nK + 1);
    this.tension = new Float64Array(this.nK);
    this.forces = new Float64Array(this.nK);
    this.cInternal = new Float64Array(this.nK);
    for (let i = 0; i < this.nK; i++) {
      this.cInternal[i] = 0.85 * 2.0 * Math.sqrt(this.k[i] * this.mass[i]);
    }
    this.area = (Math.PI * w.plunger_m ** 2) / 4;
    this.discharge = w.tubing_pa + w.fluid_kg_m3 * GRAVITY * w.depth;
    this.reservoir = w.casing_pa + w.fluid_kg_m3 * GRAVITY * w.intake_head_m;
    if (this.discharge <= this.reservoir) {
      this.discharge = this.reservoir + 500000;
    }
    this.intake = this.reservoir;
    this.chamber = this.reservoir;
    this.pumpLoad = 0;
    this.surfaceVelocity = 0;
    this.plungerSlippageM3S = 0;
    this.plungerLeakCond = 0;
    this.pumpClearanceM = w.plunger_radial_clearance_m;
    this.spm = w.spm;
    this.latestState = null;
  }

  warmup(cycles = 2) {
    const period = 60 / Math.max(1, this.well.spm);
    const dt = 0.1;
    const steps = Math.max(5, Math.round((cycles * period) / dt));
    for (let i = 0; i < steps; i++) this.advance(dt, i >= steps - 40);
  }

  step(dt) {
    const w = this.well;
    const f = this.fault;
    const t = this.time;

    if (this.connected.tripCode) {
      this.driveScale = 0;
      this.driveTarget = 0;
    } else if (this.driveScale < this.driveTarget) {
      this.driveScale = Math.min(this.driveTarget, this.driveScale + (this.driveRampRate || 1) * dt);
    } else if (this.driveScale > this.driveTarget) {
      this.driveScale = Math.max(this.driveTarget, this.driveScale - (this.driveRampRate || 1) * dt);
    }

    this.spm = this.connected.tripCode
      ? 0
      : w.spm * this.driveScale * (1 + 0.35 * f.at(t, 'abnormal_speed')) * (1 - 0.35 * f.at(t, 'belt_slip'));
    this.phase += ((Math.PI * 2) * this.spm) / 60 * dt;
    this.time += dt;

    const q = Math.max(0, this.lastRateM3D) / 86400;
    this.discharge = w.tubing_pa + w.fluid_kg_m3 * GRAVITY * w.depth + f.at(t, 'flowline_restriction') * 2e13 * q * q;
    const position = this.motion.position(this.phase);
    this.surfaceVelocity = (position - this.x[0]) / dt;

    const x = this.x[this.nK];
    const v = this.v[this.nK];
    const restriction = f.at(t, 'restricted_inflow');
    const sv = f.at(t, 'standing_valve_leak');

    const suctionDrawdown = 35000 * Math.min(1, Math.max(v, 0) / 0.4);
    const intakeRipple = 14000 * Math.sin(this.phase) + 4000 * Math.sin(2 * this.phase);
    const downstrokeSurge = sv > 0 ? sv * 0.38 * Math.max(0, this.chamber - this.reservoir) : 0;
    const starvation = restriction > 0 ? (this.reservoir - w.casing_pa) * restriction * (0.8 + 0.15 * Math.min(1, Math.max(v, 0) / 0.4)) : 0;
    this.intake = Math.max(w.casing_pa * 0.5, this.reservoir - suctionDrawdown + intakeRipple - starvation + downstrokeSurge);

    const underfill = f.at(t, 'incomplete_fillage');
    const supply = (1 - 0.95 * underfill) * (1 - 0.92 * restriction);
    const unanchored = f.at(t, 'unanchored_tubing');
    const xTubing = unanchored > 0 ? (unanchored * (this.chamber - this.intake) * this.area) / (4.2e6 * 0.002) : 0;
    const relX = x - xTubing;

    const aeration = w.chamber_gas_fraction + 0.48 * f.at(t, 'gas_interference') + 0.85 * f.at(t, 'gas_lock');
    const gas = Math.min(0.99, aeration + (1 - aeration) * underfill);
    const svLeak = 2e-11 * sv;
    const tvLeak = 2e-11 * f.at(t, 'traveling_valve_leak');
    const wear = f.at(t, 'pump_wear');
    const clearance = w.plunger_radial_clearance_m + w.pump_wear_clearance_growth_m * wear;
    const plungerLeak = (Math.PI * w.plunger_m * clearance ** 3) / (12 * w.viscosity_pa_s * w.plunger_length_m);
    const viscosity = 0.015 / w.viscosity_pa_s;
    const volume = this.area * (w.stroke_m + Math.max(-0.8 * w.stroke_m, relX));
    const compliance = volume * ((1 - gas) / 1.4e9 + gas / Math.max(this.chamber, 1e5));
    const vTbg = unanchored > 0 ? (xTubing - this.prevXtbg) / dt : 0;
    this.prevXtbg = xTubing;

    const pInput = compliance * this.chamber - dt * this.area * (v - vTbg);
    const resIn = compliance * this.intake - pInput - dt * tvLeak * viscosity * (this.discharge - this.intake);
    const resOut = compliance * this.discharge - pInput + dt * svLeak * viscosity * (this.discharge - this.intake);
    const gIn = (resIn > 0 ? 2.4e-8 * supply : svLeak) * viscosity;
    const gOut = (resOut < 0 ? 2.4e-8 : tvLeak) * viscosity;
    const pNum = pInput + dt * (gIn * this.intake + (gOut + plungerLeak) * this.discharge);
    this.chamber = Math.max(6e4, pNum / (compliance + dt * (gIn + gOut + plungerLeak)));

    this.plungerSlippageM3S = plungerLeak * (this.discharge - this.chamber);
    this.plungerLeakCond = plungerLeak;
    this.pumpClearanceM = clearance;
    this.productionM3 += dt * (gOut * (this.chamber - this.discharge) - this.plungerSlippageM3S);
    this.deliveryWindow.push([this.time, this.productionM3]);
    while (this.deliveryWindow.length > 1 && this.deliveryWindow[1][0] <= this.time - 60 / w.spm) {
      this.deliveryWindow.shift();
    }
    this.pumpLoad = this.area * (this.discharge - this.chamber);

    const tagDown = f.at(t, 'tagging_down');
    if (tagDown > 0 && x < 0.015 * w.stroke_m) {
      this.pumpLoad -= tagDown * (8e6 * (0.015 * w.stroke_m - x) + 8e4 * Math.max(0, -v));
    }
    const tagUp = f.at(t, 'tagging_up');
    if (tagUp > 0 && x > 0.68 * w.stroke_m) {
      this.pumpLoad += tagUp * (8e6 * (x - 0.68 * w.stroke_m) + 8e4 * Math.max(0, v));
    }

    for (let i = 0; i < this.nK; i++) {
      this.tension[i] = this.k[i] * (this.x[i] - this.x[i + 1]) + this.cInternal[i] * (this.v[i] - this.v[i + 1]);
    }
    const parting = f.at(t, 'rod_parting');
    if (parting > 0) {
      const partIdx = Math.max(1, Math.floor((1 - 0.75 * parting) * this.nK));
      for (let i = partIdx; i < this.nK; i++) this.tension[i] = 0;
    }
    for (let i = 0; i < this.nK - 1; i++) {
      this.forces[i] = this.tension[i] - this.tension[i + 1];
    }
    this.forces[this.nK - 1] = this.tension[this.nK - 1] - this.pumpLoad;

    const rf = f.at(t, 'rod_friction');
    for (let i = 1; i <= this.nK; i++) {
      let fric = 2.5 * rf * this.mass[i] * Math.tanh(this.v[i] / 0.03);
      if (w.rod_contact_friction_n_m > 0) {
        fric += w.rod_contact_friction_n_m * this.nodeContactLen[i] * Math.tanh(this.v[i] / 0.01);
      }
      this.v[i] += dt * ((this.forces[i - 1] - fric) / this.mass[i] - w.damping_s * this.v[i]);
      this.x[i] += dt * this.v[i];
    }
    this.x[0] = position;
    this.v[0] = this.surfaceVelocity;
  }

  advance(intervalS, recordHistory = true) {
    if (this.mode === 'paused') return this.latestState || this.computeState(true);
    const effInterval = intervalS * this.speed;
    const count = Math.max(1, Math.ceil(effInterval / this.stepS));
    const dt = effInterval / count;
    for (let i = 0; i < count; i++) this.step(dt);
    const raw = this.computeState(false);
    this.lastRateM3D = raw.liquid_rate_m3_d || 0;
    this.connected.advance(effInterval, raw, this.fault, this.time);
    const full = this.computeState(true);
    this.latestState = full;
    if (recordHistory) {
      this.history.push({
        simulation_time_s: full.simulation_time_s,
        position_m: full.position_m,
        load_n: full.load_n,
        pump_position_m: full.pump_position_m,
        pump_load_n: full.pump_load_n,
        crank_angle_deg: full.crank_angle_deg,
      });
      if (this.history.length > 220) this.history.shift();
    }
    return full;
  }

  computeState(includeConnected = true) {
    const w = this.well;
    const f = this.fault;
    const t = this.time;
    const omega = (Math.PI * 2 * this.spm) / 60;

    const sv = f.at(t, 'standing_valve_leak');
    const tv = f.at(t, 'traveling_valve_leak');
    const gas = f.at(t, 'gas_interference');
    const wear = f.at(t, 'pump_wear');
    const restr = f.at(t, 'restricted_inflow');
    const parting = f.at(t, 'rod_parting');
    const uf = f.at(t, 'incomplete_fillage');
    const rf = f.at(t, 'rod_friction');
    const drift = f.at(t, 'load_cell_drift');
    const posFault = f.at(t, 'position_sensor_fault');
    const tagDown = f.at(t, 'tagging_down');
    const tagUp = f.at(t, 'tagging_up');

    let load = this.weight + this.tension[0] + 8 * w.packing_friction_n * f.at(t, 'packing_friction') * Math.tanh(this.surfaceVelocity / 0.01);
    if (drift > 0) load += 28000 * drift;

    const deriv = (this.motion.position(this.phase + 1e-4) - this.motion.position(this.phase - 1e-4)) / 2e-4;
    const torque = load * deriv;

    const plungerV = this.v[this.nK];
    let fluidPoundShock = 0;
    if (uf > 0 && plungerV < -0.05 && this.chamber > 1.5e6) {
      fluidPoundShock = 4200 * uf * Math.min(1, Math.abs(plungerV) / 0.35);
    }
    const frictionPower = 3200 * rf;
    let strikePower = 0;
    if (tagDown > 0 && this.x[this.nK] < 0.03 * w.stroke_m) strikePower += 4500 * tagDown;
    if (tagUp > 0 && this.x[this.nK] > 0.68 * w.stroke_m) strikePower += 14000 * tagUp;

    const noLoadPower = 3200 * this.driveScale;
    const netTorque = (load - 0.65 * this.weight) * deriv;
    const basePower = Math.abs(netTorque * omega) / w.running_efficiency + noLoadPower;
    const liftRed = Math.min(0.65, 0.32 * tv + 0.28 * wear);
    let effPower = noLoadPower + (basePower - noLoadPower) * (1 - liftRed);
    if (parting > 0) effPower = noLoadPower + (effPower - noLoadPower) * (1 - 0.85 * parting);

    const power = this.driveScale <= 0 || this.connected.tripCode
      ? 0
      : Math.max(200 * this.driveScale, effPower + (fluidPoundShock + frictionPower + strikePower) * this.driveScale);
    const current = power / (Math.sqrt(3) * w.voltage_v * w.motor_power_factor);
    const slip = 0.03 * (torque / Math.max(8000, Math.abs(torque) + 12000));
    const instantSpm = Math.max(0, this.spm * (1 - slip));
    const deliveryLoss = Math.min(0.92, 0.45 * sv + 0.45 * tv + 0.4 * gas + 0.38 * wear + 0.38 * restr + 0.88 * parting);

    const dischargeActive = (this.chamber >= this.discharge || plungerV > 0 ? 1 : 0.15) * (1 - 0.9 * parting);
    const tubingSurge = Math.max(0, plungerV) * 48000 * dischargeActive * (1 - deliveryLoss);
    const tubingRipple = (14000 * Math.sin(this.phase) + 5000 * Math.sin(2 * this.phase)) * (1 - 0.6 * deliveryLoss);
    const dynamicTubingPa = Math.max(10000, w.tubing_pa * (1 - 0.45 * deliveryLoss) + tubingSurge + tubingRipple);

    const baseCasing = w.casing_pa * (1 - 0.5 * restr);
    const dynamicCasingPa = Math.max(5000, baseCasing + 6500 * Math.cos(this.phase) * (1 - 0.35 * restr));

    let posVal = this.x[0];
    if (posFault > 0) posVal += 0.35 * posFault * Math.sin(2 * this.phase);

    const elapsed = this.deliveryWindow.length ? this.time - this.deliveryWindow[0][0] : 0;
    const rateM3D = elapsed >= (60 / w.spm) * 0.5
      ? ((this.productionM3 - this.deliveryWindow[0][1]) / Math.max(0.1, elapsed)) * 86400
      : Math.max(0, (this.area * w.stroke_m * this.spm * 1440) * (1 - deliveryLoss) * 0.82);

    const head = Math.max(0, (this.intake - dynamicCasingPa) / (w.fluid_kg_m3 * GRAVITY));
    const fillagePct = clamp((1 - 0.72 * uf - 0.55 * gas - 0.65 * f.at(t, 'gas_lock') - 0.45 * restr) * 100, 5, 100);
    const [, linkage] = this.motion.geometry(this.phase);

    const st = {
      asset_id: w.asset_id,
      site_id: this.siteId,
      pump_unit_model: w.pump_unit_model,
      physics_model_version: PHYSICS_MODEL_VERSION,
      timestamp: new Date().toISOString(),
      sequence: ++this.sequence,
      position_m: round(posVal, 4),
      polished_rod_position_in: round(posVal / INCH, 2),
      load_n: round(load, 1),
      polished_rod_load_lbf: round(load / LBF, 1),
      surface_velocity_m_s: round(this.surfaceVelocity, 3),
      dynamic_rod_force_n: round(this.tension[0], 1),
      pump_position_m: round(this.x[this.nK], 4),
      pump_load_n: round(this.pumpLoad, 1),
      crank_angle_deg: round((((this.phase % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) * (180 / Math.PI), 1),
      spm: round(instantSpm, 2),
      linkage,
      motor_rpm: round(instantSpm * w.gear_ratio, 1),
      voltage_v: w.voltage_v,
      current_a: round(current, 2),
      power_w: round(power, 1),
      gearbox_torque_nm: round(torque, 1),
      tubing_pa: round(dynamicTubingPa, 1),
      casing_pa: round(dynamicCasingPa, 1),
      intake_pa: round(this.intake, 1),
      chamber_pa: round(this.chamber, 1),
      fluid_over_pump_m: round(head, 1),
      fluid_level_depth_m: round(Math.max(0, w.depth - head), 1),
      pump_differential_pressure_pa: round(this.discharge - this.intake, 1),
      liquid_rate_m3_d: round(rateM3D, 2),
      liquid_rate_bpd: round(rateM3D / 0.158987294928, 1),
      oil_rate_bpd: round((rateM3D / 0.158987294928) * (1 - w.water_cut_fraction), 1),
      fillage_pct: round(fillagePct, 1),
      simulation_time_s: round(this.time, 3),
      active_fault: this.fault.kind,
      fault_severity: round(this.fault.at(t, this.fault.kind), 2),
      gas_fraction: round(Math.min(0.99, w.chamber_gas_fraction + 0.48 * gas + 0.85 * f.at(t, 'gas_lock')), 3),
      rod_parting: round(parting, 2),
      tagging_down: round(tagDown, 2),
      tagging_up: round(tagUp, 2),
    };

    if (includeConnected && Object.keys(this.connected.readings).length) {
      Object.assign(st, {
        flowline_temperature_c: round(this.connected.readings.flowline_temperature_c, 1),
        stuffing_box_temperature_c: round(this.connected.readings.stuffing_box_temperature_c, 1),
        motor_temperature_c: round(this.connected.readings.motor_temperature_c, 1),
        gearbox_vibration_rms_m_s2: round(this.connected.readings.gearbox_vibration_rms_m_s2, 2),
        motor_voltage_v: round(this.connected.readings.motor_voltage_v, 1),
        motor_active_power_kw: round(this.connected.readings.motor_active_power_kw, 2),
        motor_current_l1: round(this.connected.readings.motor_current_l1, 1),
        motor_current_l2: round(this.connected.readings.motor_current_l2, 1),
        motor_current_l3: round(this.connected.readings.motor_current_l3, 1),
        motor_current_unbalance: round(this.connected.readings.motor_current_unbalance, 1),
        energy_consumed_kwh: round(this.connected.readings.energy_consumed_kwh, 2),
        drive_state: this.connected.tripCode ? 'TRIP' : this.driveScale <= 0 ? 'STOP' : 'RUN',
        drive_state_code: this.connected.tripCode ? 2 : this.driveScale <= 0 ? 0 : 1,
        drive_fault_code: this.connected.tripCode,
        drive_fault_flags: this.connected.readings.drive_fault_flags,
        vfd_output_frequency_hz: this.connected.tripCode ? 0 : round((w.spm * this.driveScale * w.gear_ratio * w.motor_poles) / (120 * (1 - w.motor_slip_fraction)), 2),
      });
      st.current_a = round((st.motor_current_l1 + st.motor_current_l2 + st.motor_current_l3) / 3, 2);
      st.power_w = round(st.motor_active_power_kw * 1000, 1);
    } else {
      st.drive_state = this.mode === 'stopped' ? 'STOP' : 'RUN';
      st.drive_state_code = this.mode === 'stopped' ? 0 : 1;
      st.motor_active_power_kw = round(power / 1000, 2);
      st.motor_voltage_v = w.voltage_v;
      st.motor_temperature_c = w.ambient_temperature_c + 15;
      st.flowline_temperature_c = w.reservoir_temperature_c - 18;
      st.stuffing_box_temperature_c = w.ambient_temperature_c + 10;
      st.gearbox_vibration_rms_m_s2 = 0.25;
      st.vfd_output_frequency_hz = round((instantSpm * w.gear_ratio * w.motor_poles) / (120 * (1 - w.motor_slip_fraction)), 2);
    }

    return st;
  }

  injectFault({ kind = 'healthy', severity = 0.8, components = {}, durationS = 3600, rampS = 2 }) {
    this.fault = new FaultModel({
      kind,
      severity: kind === 'healthy' ? 0 : clamp(Number(severity), 0, 1),
      components,
      onset_s: this.time,
      duration_s: Number(durationS) || 3600,
      ramp_s: Number(rampS) || 2,
    });
  }

  setMakeModel(modelId) {
    const preset = SRP_UNIT_PRESETS[modelId];
    if (!preset) throw Error(`Unknown pumping unit preset: ${modelId}`);
    this.well.pump_unit_model = preset.id;
    this.well.crank_m = preset.crank_m;
    this.well.rocker_m = preset.rocker_m;
    this.well.pitman_m = preset.pitman_m;
    this.well.pivot_x_m = preset.pivot_x_m;
    this.well.pivot_y_m = preset.pivot_y_m;
    this.well.stroke_m = preset.stroke_m;
    this.well.spm = preset.spm;
    this.motion = new Mechanism(this.well);
    this.advance(0.15, true);
  }
}

// ============================================================================
// SrpFleetTwin — manages 120 calibrated SRP wells across 4 fields + presets
// ============================================================================
export class SrpFleetTwin {
  constructor() {
    const fleetJson = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'srp_fleet.json'), 'utf8'));
    const scenJson = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'srp_scenarios.json'), 'utf8'));
    const echoJson = JSON.parse(fs.readFileSync(path.join(MODELS_DIR, 'srp_echometer.json'), 'utf8'));

    this.qualifiedScenarios = scenJson.states || [];
    this.echometerCards = echoJson || [];
    this.wells = new Map();
    this.eventLog = [];
    this.selectedWellId = 'canyon-001';
    this._bgCursor = 0;

    for (const entry of fleetJson.wells || []) {
      const w = entry.well;
      const eng = new SrpWellEngine(w, entry.site_id, entry.initial_fault, entry.calibration_result, entry.provenance);
      if (entry.initial_fault && entry.initial_fault.kind !== 'healthy') {
        this.eventLog.push({
          id: `EVT-INIT-${w.asset_id}`,
          timestamp: new Date().toISOString(),
          asset_id: w.asset_id,
          site_id: entry.site_id,
          kind: entry.initial_fault.kind,
          severity: entry.initial_fault.severity ?? 0.8,
          status: 'Active',
          source: 'Calibrated Fleet Baseline',
        });
      }
      this.wells.set(w.asset_id, eng);
    }

    // Warm up the first well immediately; lazily initialize others on first advance/select
    const first = this.wells.get(this.selectedWellId);
    if (first) first.warmup(2);
    // Compute initial single-step state for all wells so fleet overview has live numbers immediately
    for (const eng of this.wells.values()) {
      if (!eng.latestState) eng.advance(0.15, true);
    }
  }

  getWell(assetId) {
    return this.wells.get(assetId) || this.wells.get(this.selectedWellId) || [...this.wells.values()][0];
  }

  tick(dtS = 0.2) {
    // Advance selected well smoothly at high rate for live GGL + dynacard
    const active = this.getWell(this.selectedWellId);
    if (active && active.mode === 'running') {
      active.advance(dtS, true);
    }
    // Round-robin advance 12 background wells per tick
    const all = [...this.wells.values()];
    const batch = 12;
    for (let i = 0; i < batch && all.length; i++) {
      const eng = all[(this._bgCursor + i) % all.length];
      if (eng !== active && eng.mode === 'running') {
        eng.advance(0.5, false);
      }
    }
    this._bgCursor = (this._bgCursor + batch) % Math.max(1, all.length);
  }

  getFleetOverview() {
    const wells = [];
    const siteSet = new Set();
    for (const eng of this.wells.values()) {
      siteSet.add(eng.siteId);
      const st = eng.latestState || eng.computeState(true);
      wells.push({
        asset_id: eng.well.asset_id,
        site_id: eng.siteId,
        pump_unit_model: eng.well.pump_unit_model,
        architecture: (SRP_UNIT_PRESETS[eng.well.pump_unit_model]?.architecture) || 'CONVENTIONAL',
        mode: eng.mode,
        drive_state: st.drive_state,
        condition: eng.fault.kind,
        severity: eng.fault.severity,
        spm: st.spm,
        stroke_m: eng.well.stroke_m,
        depth_m: round(eng.well.depth, 1),
        liquid_rate_bpd: st.liquid_rate_bpd,
        fillage_pct: st.fillage_pct,
        calibration: eng.calibration,
      });
    }
    return {
      total_wells: wells.length,
      site_ids: [...siteSet].sort(),
      selected_well: this.selectedWellId,
      wells,
      presets: SRP_UNIT_PRESETS,
      mechanisms: SRP_FAULT_MECHANISMS,
      qualified_scenarios: this.qualifiedScenarios,
    };
  }

  getWellDetail(assetId) {
    const eng = this.getWell(assetId);
    if (!eng) throw Error('Unknown SRP well');
    this.selectedWellId = eng.well.asset_id;
    if (eng.history.length < 25) eng.warmup(2);
    const st = eng.latestState || eng.advance(0.15, true);
    return {
      asset_id: eng.well.asset_id,
      site_id: eng.siteId,
      mode: eng.mode,
      speed: eng.speed,
      configuration: eng.well,
      architecture: (SRP_UNIT_PRESETS[eng.well.pump_unit_model]?.architecture) || 'CONVENTIONAL',
      state: st,
      history: eng.history,
      fault: {
        kind: eng.fault.kind,
        severity: eng.fault.severity,
        components: eng.fault.components,
        impacts: FAULT_SENSOR_IMPACTS[eng.fault.kind] || {},
      },
      calibration: eng.calibration,
      provenance: eng.provenance,
    };
  }

  injectFault(assetId, body) {
    const eng = this.getWell(assetId);
    if (!eng) throw Error('Unknown SRP well');
    let kind = body.kind || 'healthy';
    let components = body.components || {};
    let severity = body.severity ?? 0.8;
    if (body.scenario_id) {
      const q = this.qualifiedScenarios.find(s => s.state_id === body.scenario_id || s.scenario_id === body.scenario_id);
      if (q) {
        const mechs = q.mechanisms || [];
        kind = mechs[0] || 'healthy';
        components = Object.fromEntries(mechs.slice(1).map(m => [m, severity]));
      }
    }
    eng.injectFault({ kind, severity, components, durationS: body.duration_s || 3600, rampS: body.ramp_s ?? 0.2 });
    eng.advance(0.3, true);
    this.eventLog.unshift({
      id: `EVT-${Date.now().toString(36)}`,
      timestamp: new Date().toISOString(),
      asset_id: eng.well.asset_id,
      site_id: eng.siteId,
      kind,
      severity: round(severity, 2),
      status: kind === 'healthy' ? 'Cleared' : 'Active',
      source: 'Master Twinex Console',
    });
    if (this.eventLog.length > 200) this.eventLog.pop();
    return this.getWellDetail(eng.well.asset_id);
  }

  controlWell(assetId, action, body = {}) {
    const eng = this.getWell(assetId);
    if (!eng) throw Error('Unknown SRP well');
    if (action === 'stop') {
      eng.mode = 'stopped';
      eng.driveTarget = 0;
      eng.driveScale = 0;
    } else if (action === 'pause') {
      eng.mode = 'paused';
    } else if (action === 'start' || action === 'resume') {
      eng.connected.tripCode = 0;
      eng.connected.overloadS = 0;
      eng.mode = 'running';
      eng.driveTarget = 1.0;
      eng.driveScale = 1.0;
    } else if (action === 'reset') {
      eng.connected.tripCode = 0;
      eng.connected.overloadS = 0;
      eng.fault = new FaultModel({ kind: 'healthy', severity: 0 });
      eng.mode = 'running';
      eng.driveTarget = 1.0;
      eng.driveScale = 1.0;
      eng.warmup(1);
    } else if (action === 'set_speed') {
      eng.speed = clamp(Number(body.speed) || 1, 0.1, 20);
    } else {
      throw Error(`Unsupported SRP action: ${action}`);
    }
    eng.advance(0.15, true);
    return this.getWellDetail(eng.well.asset_id);
  }

  updateWellConfig(assetId, body) {
    const eng = this.getWell(assetId);
    if (!eng) throw Error('Unknown SRP well');
    if (body.pump_unit_model && SRP_UNIT_PRESETS[body.pump_unit_model] && body.apply_preset !== false) {
      eng.setMakeModel(body.pump_unit_model);
    }
    const numericFields = ['stroke_m', 'spm', 'crank_m', 'rocker_m', 'pitman_m', 'pivot_x_m', 'pivot_y_m', 'plunger_m', 'fluid_kg_m3', 'tubing_pa', 'casing_pa', 'water_cut_fraction'];
    for (const k of numericFields) {
      if (body[k] != null && Number.isFinite(Number(body[k]))) {
        eng.well[k] = Number(body[k]);
      }
    }
    if (Array.isArray(body.rods) && body.rods.length) {
      eng.well.rods = body.rods;
      eng.well.depth = body.rods.reduce((s, r) => s + Number(r.length_m || 0), 0);
    }
    eng.motion = new Mechanism(eng.well);
    eng.advance(0.15, true);
    return this.getWellDetail(eng.well.asset_id);
  }

  commissionWell(body) {
    const assetId = String(body.asset_id || '').trim();
    if (!assetId) throw Error('asset_id is required');
    const siteId = String(body.site_id || 'Canyon').trim();
    const preset = SRP_UNIT_PRESETS[body.pump_unit_model] || SRP_UNIT_PRESETS['C-640D-365-168'];
    const rawWell = {
      ...preset,
      ...body,
      asset_id: assetId,
      pump_unit_model: body.pump_unit_model || preset.id,
    };
    const eng = new SrpWellEngine(rawWell, siteId, null, { accepted: true, source_condition: 'Commissioned Twin' }, { source: 'Runtime Commissioning' });
    eng.warmup(2);
    eng.advance(0.15, true);
    this.wells.set(assetId, eng);
    this.selectedWellId = assetId;
    return this.getWellDetail(assetId);
  }

  fleetAction(action, speed = 1) {
    for (const eng of this.wells.values()) {
      if (action === 'start_all') {
        eng.connected.tripCode = 0;
        eng.mode = 'running';
        eng.driveTarget = 1;
        eng.driveScale = 1;
      } else if (action === 'pause_all') {
        eng.mode = 'paused';
      } else if (action === 'reset_all') {
        eng.connected.tripCode = 0;
        eng.fault = new FaultModel({ kind: 'healthy', severity: 0 });
        eng.mode = 'running';
        eng.driveTarget = 1;
        eng.driveScale = 1;
      } else if (action === 'speed') {
        eng.speed = clamp(Number(speed) || 1, 0.1, 20);
      }
    }
    return this.getFleetOverview();
  }

  getTelemetrySample(assetId = null) {
    const eng = this.getWell(assetId || this.selectedWellId);
    if (!eng) return null;
    const st = eng.latestState || eng.advance(0.15, true);
    return {
      schema_version: '1.0',
      asset_id: eng.well.asset_id,
      site_id: eng.siteId,
      pump_unit_model: eng.well.pump_unit_model,
      architecture: (SRP_UNIT_PRESETS[eng.well.pump_unit_model]?.architecture) || 'CONVENTIONAL',
      source: 'SIMULATOR',
      timestamp: st.timestamp,
      sequence: st.sequence,
      polished_rod_position_in: st.polished_rod_position_in,
      polished_rod_load_lbf: st.polished_rod_load_lbf,
      crank_angle_deg: st.crank_angle_deg,
      spm: st.spm,
      tubing_pa: st.tubing_pa,
      casing_pa: st.casing_pa,
      intake_pa: st.intake_pa,
      liquid_rate_bpd: st.liquid_rate_bpd,
      oil_rate_bpd: st.oil_rate_bpd,
      fillage_pct: st.fillage_pct,
      motor_active_power_kw: st.motor_active_power_kw,
      current_a: st.current_a,
      motor_temperature_c: st.motor_temperature_c,
      gearbox_vibration_rms_m_s2: st.gearbox_vibration_rms_m_s2,
      drive_state: st.drive_state,
      active_fault: st.active_fault,
    };
  }
}

export const srpTwin = new SrpFleetTwin();
