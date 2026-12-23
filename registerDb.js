import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_DIR = path.join(__dirname, 'data');
const DEFAULT_DB_PATH = process.env.MT_REGISTER_DB || path.join(DEFAULT_DATA_DIR, 'twin_register.db');

const ZONE_IDS = ['PSEG', 'PECO', 'BGE', 'PEPCO', 'PPL', 'JCPL', 'DPL', 'AECO'];
const FUEL_KEYS = ['nuclear', 'gas', 'coal', 'hydro', 'wind', 'solar', 'imports'];

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

class TwinRegisterDb {
  constructor(dbPath = DEFAULT_DB_PATH) {
    this.dbPath = dbPath;
    ensureDir(dbPath);
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this._initSchema();
    this._prepare();
  }

  _initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pjm_generated_log (
        id                    INTEGER PRIMARY KEY AUTOINCREMENT,
        recorded_at_utc       TEXT NOT NULL,
        timestamp_utc         TEXT NOT NULL,
        sequence              INTEGER,
        source_event          TEXT NOT NULL,
        scenario_id           TEXT NOT NULL,
        scenario_name         TEXT,
        load_mw               REAL NOT NULL,
        baseline_mw           REAL,
        weather_load_mw       REAL,
        scenario_delta_mw     REAL,
        large_load_growth_pct REAL,
        reserve_margin_mw     REAL,
        total_avail_cap_mw    REAL,
        month                 INTEGER,
        is_weekend            INTEGER,
        local_hour_et         INTEGER,
        temp_c                REAL,
        rh_pct                REAL,
        wind_kmh              REAL,
        solar_wm2             REAL,
        cdd                   REAL,
        hdd                   REAL,
        hum_cdd               REAL,
        temp_offset_c         REAL,
        cloud_cover_pct       REAL,
        zones_json            TEXT,
        fuel_mix_json         TEXT,
        alarms_json           TEXT,
        full_payload_json     TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pjm_gen_ts ON pjm_generated_log (timestamp_utc);
      CREATE INDEX IF NOT EXISTS idx_pjm_gen_rec ON pjm_generated_log (recorded_at_utc);
      CREATE INDEX IF NOT EXISTS idx_pjm_gen_scen ON pjm_generated_log (scenario_id);

      CREATE TABLE IF NOT EXISTS activity_log (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        recorded_at_utc TEXT NOT NULL,
        event_type      TEXT NOT NULL,
        summary         TEXT NOT NULL,
        details_json    TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_activity_rec ON activity_log (recorded_at_utc);
    `);
  }

  _prepare() {
    this.stmtInsertRow = this.db.prepare(`
      INSERT INTO pjm_generated_log (
        recorded_at_utc, timestamp_utc, sequence, source_event, scenario_id, scenario_name,
        load_mw, baseline_mw, weather_load_mw, scenario_delta_mw, large_load_growth_pct,
        reserve_margin_mw, total_avail_cap_mw, month, is_weekend, local_hour_et,
        temp_c, rh_pct, wind_kmh, solar_wm2, cdd, hdd, hum_cdd,
        temp_offset_c, cloud_cover_pct, zones_json, fuel_mix_json, alarms_json, full_payload_json
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?
      )
    `);
    this.stmtInsertActivity = this.db.prepare(`
      INSERT INTO activity_log (recorded_at_utc, event_type, summary, details_json)
      VALUES (?, ?, ?, ?)
    `);
  }

  logGeneratedRow(entry, { sourceEvent = 'step', controls = null } = {}) {
    if (!entry || typeof entry.load_mw !== 'number') return null;
    const nowIso = new Date().toISOString();
    const wx = entry.weather || {};
    const ctl = controls || {};
    const res = this.stmtInsertRow.run(
      nowIso,
      String(entry.timestamp_utc || nowIso),
      Number.isFinite(entry.sequence) ? entry.sequence : null,
      String(sourceEvent || 'step'),
      String(entry.scenario || 'normal'),
      entry.scenario_name ? String(entry.scenario_name) : null,
      entry.load_mw,
      entry.baseline_mw ?? null,
      entry.weather_load_mw ?? null,
      entry.scenario_delta_mw ?? null,
      ctl.large_load_growth_pct ?? null,
      entry.reserve_margin_mw ?? null,
      entry.total_avail_cap_mw ?? null,
      entry.month ?? null,
      entry.is_weekend ? 1 : 0,
      entry.local_hour_et ?? null,
      wx.temp_c ?? null,
      wx.rh_pct ?? null,
      wx.wind_kmh ?? null,
      wx.solar_wm2 ?? null,
      wx.cdd ?? null,
      wx.hdd ?? null,
      wx.hum_cdd ?? null,
      ctl.temp_offset_c ?? null,
      ctl.cloud_cover_pct ?? null,
      JSON.stringify(entry.zones || []),
      JSON.stringify(entry.fuel_mix || {}),
      JSON.stringify(entry.alarms || []),
      JSON.stringify(entry)
    );
    return Number(res.lastInsertRowid);
  }

  logActivity(eventType, summary, details = null) {
    const nowIso = new Date().toISOString();
    const safeDetails = details ? JSON.stringify(details) : null;
    const res = this.stmtInsertActivity.run(nowIso, String(eventType), String(summary), safeDetails);
    return Number(res.lastInsertRowid);
  }

  _buildWhere({ scenario = '', from = '', to = '' } = {}) {
    const clauses = [];
    const params = [];
    if (scenario && scenario.trim()) {
      clauses.push('scenario_id = ?');
      params.push(scenario.trim().toLowerCase());
    }
    if (from && from.trim()) {
      clauses.push('timestamp_utc >= ?');
      params.push(from.trim());
    }
    if (to && to.trim()) {
      clauses.push('timestamp_utc <= ?');
      params.push(to.trim());
    }
    return {
      whereSql: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '',
      params,
    };
  }

  getSummary({ scenario = '', from = '', to = '' } = {}) {
    const { whereSql, params } = this._buildWhere({ scenario, from, to });
    const row = this.db.prepare(`
      SELECT COUNT(*) AS total, MIN(timestamp_utc) AS first_ts, MAX(timestamp_utc) AS last_ts
      FROM pjm_generated_log ${whereSql}
    `).get(...params);
    const allTotal = this.db.prepare('SELECT COUNT(*) AS total FROM pjm_generated_log').get().total;
    const actTotal = this.db.prepare('SELECT COUNT(*) AS total FROM activity_log').get().total;
    const scenarios = this.db.prepare('SELECT scenario_id, COUNT(*) AS cnt FROM pjm_generated_log GROUP BY scenario_id ORDER BY cnt DESC').all();
    let dbSizeBytes = 0;
    try {
      dbSizeBytes = fs.statSync(this.dbPath).size;
      const wal = this.dbPath + '-wal';
      if (fs.existsSync(wal)) dbSizeBytes += fs.statSync(wal).size;
    } catch {
      dbSizeBytes = 0;
    }
    return {
      db_path: this.dbPath,
      db_size_bytes: dbSizeBytes,
      total_rows: Number(allTotal),
      filtered_rows: Number(row?.total || 0),
      activity_rows: Number(actTotal),
      first_timestamp_utc: row?.first_ts || null,
      last_timestamp_utc: row?.last_ts || null,
      scenarios: scenarios.map(s => ({ scenario_id: s.scenario_id, count: Number(s.cnt) })),
    };
  }

  queryRows({ limit = 100, offset = 0, scenario = '', from = '', to = '' } = {}) {
    const safeLimit = Math.min(1000, Math.max(1, Number(limit) || 100));
    const safeOffset = Math.max(0, Number(offset) || 0);
    const { whereSql, params } = this._buildWhere({ scenario, from, to });
    const rows = this.db.prepare(`
      SELECT
        id, recorded_at_utc, timestamp_utc, sequence, source_event, scenario_id, scenario_name,
        load_mw, baseline_mw, weather_load_mw, scenario_delta_mw, large_load_growth_pct,
        reserve_margin_mw, total_avail_cap_mw, month, is_weekend, local_hour_et,
        temp_c, rh_pct, wind_kmh, solar_wm2, cdd, hdd, hum_cdd,
        temp_offset_c, cloud_cover_pct, zones_json, fuel_mix_json, alarms_json
      FROM pjm_generated_log
      ${whereSql}
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `).all(...params, safeLimit, safeOffset);

    return {
      ...this.getSummary({ scenario, from, to }),
      limit: safeLimit,
      offset: safeOffset,
      rows: rows.map(r => ({
        ...r,
        is_weekend: Boolean(r.is_weekend),
        zones: JSON.parse(r.zones_json || '[]'),
        fuel_mix: JSON.parse(r.fuel_mix_json || '{}'),
        alarms: JSON.parse(r.alarms_json || '[]'),
      })),
    };
  }

  queryActivity({ limit = 100 } = {}) {
    const safeLimit = Math.min(500, Math.max(1, Number(limit) || 100));
    const rows = this.db.prepare(`
      SELECT id, recorded_at_utc, event_type, summary, details_json
      FROM activity_log
      ORDER BY id DESC
      LIMIT ?
    `).all(safeLimit);
    return rows.map(r => ({
      id: r.id,
      recorded_at_utc: r.recorded_at_utc,
      event_type: r.event_type,
      summary: r.summary,
      details: r.details_json ? JSON.parse(r.details_json) : null,
    }));
  }

  exportCsv({ scenario = '', from = '', to = '' } = {}) {
    const { whereSql, params } = this._buildWhere({ scenario, from, to });
    const cols = [
      'id', 'recorded_at_utc', 'timestamp_utc', 'sequence', 'source_event', 'scenario_id', 'scenario_name',
      'load_mw', 'baseline_mw', 'weather_load_mw', 'scenario_delta_mw', 'large_load_growth_pct',
      'reserve_margin_mw', 'total_avail_cap_mw', 'month', 'is_weekend', 'local_hour_et',
      'temp_c', 'rh_pct', 'wind_kmh', 'solar_wm2', 'cdd', 'hdd', 'hum_cdd',
      'temp_offset_c', 'cloud_cover_pct',
      ...ZONE_IDS.map(z => `zone_${z}_mw`),
      ...FUEL_KEYS.map(f => `fuel_${f}_mw`),
      'active_alarm_ids',
    ];
    const rows = this.db.prepare(`
      SELECT * FROM pjm_generated_log ${whereSql} ORDER BY id ASC
    `).all(...params);
    const lines = [cols.join(',')];
    for (const r of rows) {
      const zMap = {};
      for (const z of JSON.parse(r.zones_json || '[]')) zMap[z.id] = z.load_mw;
      const fMap = JSON.parse(r.fuel_mix_json || '{}');
      const alarms = JSON.parse(r.alarms_json || '[]').map(a => a.id).join('|');
      const values = [
        r.id, r.recorded_at_utc, r.timestamp_utc, r.sequence, r.source_event, r.scenario_id, r.scenario_name,
        r.load_mw, r.baseline_mw, r.weather_load_mw, r.scenario_delta_mw, r.large_load_growth_pct,
        r.reserve_margin_mw, r.total_avail_cap_mw, r.month, r.is_weekend, r.local_hour_et,
        r.temp_c, r.rh_pct, r.wind_kmh, r.solar_wm2, r.cdd, r.hdd, r.hum_cdd,
        r.temp_offset_c, r.cloud_cover_pct,
        ...ZONE_IDS.map(z => zMap[z] ?? ''),
        ...FUEL_KEYS.map(f => fMap[f] ?? ''),
        alarms,
      ];
      lines.push(values.map(csvCell).join(','));
    }
    return lines.join('\n') + '\n';
  }

  exportJsonl({ scenario = '', from = '', to = '' } = {}) {
    const { whereSql, params } = this._buildWhere({ scenario, from, to });
    const rows = this.db.prepare(`
      SELECT id, recorded_at_utc, source_event, scenario_id, temp_offset_c, cloud_cover_pct, large_load_growth_pct, full_payload_json
      FROM pjm_generated_log ${whereSql} ORDER BY id ASC
    `).all(...params);
    const lines = [];
    for (const r of rows) {
      const payload = JSON.parse(r.full_payload_json || '{}');
      lines.push(JSON.stringify({
        register_id: r.id,
        recorded_at_utc: r.recorded_at_utc,
        source_event: r.source_event,
        controls: {
          temp_offset_c: r.temp_offset_c,
          cloud_cover_pct: r.cloud_cover_pct,
          large_load_growth_pct: r.large_load_growth_pct,
        },
        ...payload,
      }));
    }
    return lines.join('\n') + (lines.length ? '\n' : '');
  }

  clearAll() {
    const prev = this.db.prepare('SELECT COUNT(*) AS cnt FROM pjm_generated_log').get().cnt;
    this.db.exec('DELETE FROM pjm_generated_log;');
    this.db.exec("DELETE FROM sqlite_sequence WHERE name='pjm_generated_log';");
    this.logActivity('LOG_CLEARED', `Cleared ${prev} generated rows from local register`, { deleted_rows: Number(prev) });
    return { cleared: true, deleted_rows: Number(prev) };
  }

  close() {
    this.db.close();
  }
}

export { TwinRegisterDb, DEFAULT_DB_PATH };
