#!/usr/bin/env python3
"""Tier 2 offline calibration for Master Twinex PJM East Digital Twin.

Joins ALL 145,391 contiguous hourly rows from pjme_hourly_prepared.parquet with
Open-Meteo ERA5 historical hourly weather for 3 PJM East hubs:
  - Philadelphia, PA (PECO): 39.9526, -75.1652 (weight 0.40)
  - Newark, NJ (PSE&G):      40.7357, -74.1724 (weight 0.35)
  - Washington, D.C.(PEPCO): 38.9072, -77.0369 (weight 0.25)

Fits causal structural load model:
  load(t) = S(month, is_weekend, local_hour_ET)
          + b1*CDD + b2*CDD^2 + b3*HDD + b4*HDD^2 + b5*hum_CDD + b6*solar_wm2
          + r(t)
where r(t) = phi1*r(t-1) + phi24*r(t-24) + eps_t.

Outputs models/pjm_twin_model_v2.json (~65-90 KB), pure JSON for Node.js & Python.
"""
from __future__ import annotations

import argparse
import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

ET = ZoneInfo("America/New_York")
CONTRACT_MIN_MW = 14544.0
CONTRACT_MAX_MW = 62009.0
T_BASE_C = 18.0

WEATHER_HUBS = [
    {"id": "PHL", "name": "Philadelphia, PA", "lat": 39.9526, "lon": -75.1652, "weight": 0.40},
    {"id": "EWR", "name": "Newark, NJ", "lat": 40.7357, "lon": -74.1724, "weight": 0.35},
    {"id": "DCA", "name": "Washington, D.C.", "lat": 38.9072, "lon": -77.0369, "weight": 0.25},
]

ZONES = [
    {"id": "PSEG", "name": "PSE&G (NJ)", "share": 0.21},
    {"id": "PECO", "name": "PECO (SE PA)", "share": 0.19},
    {"id": "BGE", "name": "BGE (Baltimore)", "share": 0.15},
    {"id": "PEPCO", "name": "PEPCO (DC/MD)", "share": 0.14},
    {"id": "PPL", "name": "PPL (E/C PA)", "share": 0.13},
    {"id": "JCPL", "name": "JCP&L (N/Coast NJ)", "share": 0.09},
    {"id": "DPL", "name": "DPL (DE/Delmarva)", "share": 0.05},
    {"id": "AECO", "name": "AECO (South NJ)", "share": 0.04},
]

FUEL_MIX_CAPACITY_MW = {
    "nuclear": 14500,
    "gas": 26000,
    "coal": 14000,
    "hydro": 2800,
    "wind": 3200,
    "solar": 4500,
}

ALARM_THRESHOLDS = {
    "warning_load_mw": 48000,
    "critical_load_mw": 55000,
    "warning_ramp_mw_h": 3500,
    "reserve_warn_mw": 12000,
    "reserve_crit_mw": 6000,
}


def load_pjm(path: Path) -> pd.DataFrame:
    df = pd.read_parquet(path) if path.suffix.lower() == ".parquet" else pd.read_csv(path)
    ts_col = next((c for c in ("timestamp_utc", "Datetime", "datetime", "timestamp", "time") if c in df.columns), None)
    val_col = next((c for c in ("load_mw", "PJME_MW", "value", "load") if c in df.columns), None)
    if not ts_col or not val_col:
        raise SystemExit(f"Could not find timestamp/load columns in {list(df.columns)}")
    out = pd.DataFrame({
        "ts_utc": pd.to_datetime(df[ts_col], utc=True, errors="coerce"),
        "load_mw": pd.to_numeric(df[val_col], errors="coerce"),
    }).dropna().sort_values("ts_utc").drop_duplicates(subset=["ts_utc"], keep="last").reset_index(drop=True)
    return out


def fetch_open_meteo_chunk(hub: dict, start_date: str, end_date: str, cache_dir: Path) -> pd.DataFrame:
    cache_dir.mkdir(parents=True, exist_ok=True)
    cache_file = cache_dir / f"{hub['id']}_{start_date}_{end_date}.json"
    if cache_file.exists():
        data = json.loads(cache_file.read_text(encoding="utf-8"))
    else:
        params = urllib.parse.urlencode({
            "latitude": hub["lat"],
            "longitude": hub["lon"],
            "start_date": start_date,
            "end_date": end_date,
            "hourly": "temperature_2m,relative_humidity_2m,wind_speed_10m,shortwave_radiation",
            "timezone": "UTC",
        })
        url = f"https://archive-api.open-meteo.com/v1/archive?{params}"
        last_err = None
        data = None
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": "MasterTwinexCalibrator/2.0"})
                with urllib.request.urlopen(req, timeout=60) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                break
            except Exception as exc:
                last_err = exc
                wait = 2 ** attempt
                print(f"  retry {hub['id']} {start_date}..{end_date} ({exc}); sleeping {wait}s", flush=True)
                time.sleep(wait)
        if data is None:
            raise SystemExit(f"Failed Open-Meteo fetch for {hub['id']} {start_date}..{end_date}: {last_err}")
        cache_file.write_text(json.dumps(data), encoding="utf-8")
        time.sleep(0.4)

    h = data["hourly"]
    return pd.DataFrame({
        "ts_utc": pd.to_datetime(h["time"], utc=True),
        "temp_c": pd.to_numeric(h["temperature_2m"], errors="coerce"),
        "rh_pct": pd.to_numeric(h["relative_humidity_2m"], errors="coerce"),
        "wind_kmh": pd.to_numeric(h["wind_speed_10m"], errors="coerce"),
        "solar_wm2": pd.to_numeric(h["shortwave_radiation"], errors="coerce"),
    })


def load_composite_weather(cache_dir: Path, weather_csv: Path | None) -> pd.DataFrame:
    if weather_csv is not None:
        w = pd.read_csv(weather_csv)
        w["ts_utc"] = pd.to_datetime(w["ts_utc"] if "ts_utc" in w.columns else w["timestamp_utc"], utc=True)
        return w[["ts_utc", "temp_c", "rh_pct", "wind_kmh", "solar_wm2"]].sort_values("ts_utc").drop_duplicates("ts_utc")

    chunks = [
        ("2002-01-01", "2005-12-31"),
        ("2006-01-01", "2009-12-31"),
        ("2010-01-01", "2013-12-31"),
        ("2014-01-01", "2017-12-31"),
        ("2018-01-01", "2018-08-03"),
    ]
    hub_frames = []
    for hub in WEATHER_HUBS:
        print(f"Fetching/loading ERA5 weather for {hub['id']} ({hub['name']})...", flush=True)
        parts = [fetch_open_meteo_chunk(hub, s, e, cache_dir) for s, e in chunks]
        hdf = pd.concat(parts, ignore_index=True).sort_values("ts_utc").drop_duplicates("ts_utc")
        for col in ("temp_c", "rh_pct", "wind_kmh", "solar_wm2"):
            hdf[col] = hdf[col].interpolate(limit_direction="both")
        hub_frames.append((hub["weight"], hdf.set_index("ts_utc")))

    # Weighted composite across PHL / EWR / DCA
    idx = hub_frames[0][1].index
    comp = pd.DataFrame(0.0, index=idx, columns=["temp_c", "rh_pct", "wind_kmh", "solar_wm2"])
    total_w = 0.0
    for w, hdf in hub_frames:
        comp = comp.add(hdf.reindex(idx).interpolate(limit_direction="both") * w, fill_value=0.0)
        total_w += w
    comp = comp / total_w
    comp = comp.reset_index().rename(columns={"index": "ts_utc"})
    return comp


def calibrate(df: pd.DataFrame) -> dict:
    ts_et = df["ts_utc"].dt.tz_convert(ET)
    df = df.copy()
    df["month"] = ts_et.dt.month.astype(int)
    df["is_weekend"] = (ts_et.dt.dayofweek >= 5).astype(int)
    df["local_hour"] = ts_et.dt.hour.astype(int)

    vals = df["load_mw"].to_numpy(dtype=np.float64)
    temp = df["temp_c"].to_numpy(dtype=np.float64)
    rh = df["rh_pct"].to_numpy(dtype=np.float64)
    wind = df["wind_kmh"].to_numpy(dtype=np.float64)
    solar = df["solar_wm2"].to_numpy(dtype=np.float64)

    # Weather feature engineering
    cdd = np.maximum(0.0, temp - T_BASE_C)
    hdd = np.maximum(0.0, T_BASE_C - temp)
    hum_cdd = cdd * np.maximum(0.0, (rh - 50.0) / 50.0)

    # 1. Baseline-only seasonal shape S_0(m, w, h) for comparison
    grp_load = df.groupby(["month", "is_weekend", "local_hour"])["load_mw"].mean().to_dict()
    wh_load = df.groupby(["is_weekend", "local_hour"])["load_mw"].mean().to_dict()
    s0 = np.array([grp_load.get((m, w, h), wh_load[(w, h)]) for m, w, h in zip(df["month"], df["is_weekend"], df["local_hour"])])
    baseline_only_rmse = float(np.sqrt(np.mean((vals - s0) ** 2)))

    # 2. Joint fixed-effects OLS: bucket dummies (576) + weather features (6)
    # Using Frisch-Waugh-Lovell (exact demeaning by bucket!) for exact, fast OLS
    bucket_keys = [f"{m}:{w}:{h}" for m, w, h in zip(df["month"], df["is_weekend"], df["local_hour"])]
    df["_bk"] = bucket_keys
    W_cols = pd.DataFrame({
        "cdd": cdd,
        "cdd_sq": cdd * cdd,
        "hdd": hdd,
        "hdd_sq": hdd * hdd,
        "hum_cdd": hum_cdd,
        "solar_wm2": solar,
        "_bk": bucket_keys,
        "_y": vals,
    })
    bk_means = W_cols.groupby("_bk").mean()
    y_dm = vals - df["_bk"].map(bk_means["_y"]).to_numpy()
    feat_names = ["cdd", "cdd_sq", "hdd", "hdd_sq", "hum_cdd", "solar_wm2"]
    X_dm = np.column_stack([W_cols[c].to_numpy() - df["_bk"].map(bk_means[c]).to_numpy() for c in feat_names])

    beta, _, _, _ = np.linalg.lstsq(X_dm, y_dm, rcond=None)
    b_map = {c: float(v) for c, v in zip(feat_names, beta)}

    # Recover exact bucket base loads (load with weather terms removed)
    weather_term = (
        b_map["cdd"] * cdd
        + b_map["cdd_sq"] * cdd * cdd
        + b_map["hdd"] * hdd
        + b_map["hdd_sq"] * hdd * hdd
        + b_map["hum_cdd"] * hum_cdd
        + b_map["solar_wm2"] * solar
    )
    df["_base"] = vals - weather_term
    grp_base = df.groupby(["month", "is_weekend", "local_hour"])["_base"].mean().to_dict()
    wh_base = df.groupby(["is_weekend", "local_hour"])["_base"].mean().to_dict()

    buckets_base_load: dict[str, float] = {}
    weather_climatology: dict[str, list[float]] = {}
    grp_t = df.groupby(["month", "is_weekend", "local_hour"])["temp_c"].mean().to_dict()
    grp_rh = df.groupby(["month", "is_weekend", "local_hour"])["rh_pct"].mean().to_dict()
    grp_ws = df.groupby(["month", "is_weekend", "local_hour"])["wind_kmh"].mean().to_dict()
    grp_sr = df.groupby(["month", "is_weekend", "local_hour"])["solar_wm2"].mean().to_dict()
    wh_t = df.groupby(["is_weekend", "local_hour"])["temp_c"].mean().to_dict()
    wh_rh = df.groupby(["is_weekend", "local_hour"])["rh_pct"].mean().to_dict()
    wh_ws = df.groupby(["is_weekend", "local_hour"])["wind_kmh"].mean().to_dict()
    wh_sr = df.groupby(["is_weekend", "local_hour"])["solar_wm2"].mean().to_dict()

    for m in range(1, 13):
        for w in (0, 1):
            for h in range(24):
                k = f"{m}:{w}:{h}"
                buckets_base_load[k] = round(float(grp_base.get((m, w, h), wh_base[(w, h)])), 2)
                weather_climatology[k] = [
                    round(float(grp_t.get((m, w, h), wh_t[(w, h)])), 2),
                    round(float(grp_rh.get((m, w, h), wh_rh[(w, h)])), 1),
                    round(float(grp_ws.get((m, w, h), wh_ws[(w, h)])), 1),
                    round(float(grp_sr.get((m, w, h), wh_sr[(w, h)])), 1),
                ]

    base_vec = np.array([buckets_base_load[k] for k in bucket_keys], dtype=np.float64)
    pred_weather = base_vec + weather_term
    resid = vals - pred_weather
    weather_rmse = float(np.sqrt(np.mean(resid ** 2)))
    ss_tot = float(np.sum((vals - np.mean(vals)) ** 2))
    r2_weather = float(1.0 - np.sum(resid ** 2) / ss_tot)

    # 3. Fit stationary AR(1) + AR(24) strictly on contiguous 1-hour triples
    is_1h = (df["ts_utc"].diff().dt.total_seconds() == 3600.0).to_numpy()
    is_24h = (df["ts_utc"].diff(24).dt.total_seconds() == 24 * 3600.0).to_numpy()
    valid = is_1h & is_24h
    valid[:24] = False

    y_ar = resid[valid]
    r1 = resid[np.where(valid)[0] - 1]
    r24 = resid[np.where(valid)[0] - 24]
    coef, _, _, _ = np.linalg.lstsq(np.column_stack([r1, r24]), y_ar, rcond=None)
    phi1, phi24 = float(coef[0]), float(coef[1])
    total_phi = abs(phi1) + abs(phi24)
    if total_phi > 0.985:
        s = 0.985 / total_phi
        phi1 *= s
        phi24 *= s
    eps = y_ar - (phi1 * r1 + phi24 * r24)
    sigma = float(np.std(eps))
    r_p1 = float(np.percentile(resid, 1))
    r_p99 = float(np.percentile(resid, 99))

    # 4. Contiguous 25-hour seed history (with real weather!)
    seed_history = []
    for idx in range(len(df) - 25, len(df)):
        row = df.iloc[idx]
        seed_history.append({
            "timestamp_utc": row["ts_utc"].strftime("%Y-%m-%dT%H:%M:%SZ"),
            "month": int(row["month"]),
            "is_weekend": int(row["is_weekend"]),
            "local_hour": int(row["local_hour"]),
            "load_mw": round(float(row["load_mw"]), 2),
            "residual": round(float(resid[idx]), 2),
            "temp_c": round(float(row["temp_c"]), 2),
            "rh_pct": round(float(row["rh_pct"]), 1),
            "wind_kmh": round(float(row["wind_kmh"]), 1),
            "solar_wm2": round(float(row["solar_wm2"]), 1),
        })

    stats = {
        "rows": int(len(df)),
        "start_utc": df["ts_utc"].iloc[0].strftime("%Y-%m-%dT%H:%M:%SZ"),
        "end_utc": df["ts_utc"].iloc[-1].strftime("%Y-%m-%dT%H:%M:%SZ"),
        "mean": round(float(np.mean(vals)), 2),
        "std": round(float(np.std(vals)), 2),
        "min": round(float(np.min(vals)), 2),
        "p1": round(float(np.percentile(vals, 1)), 2),
        "p5": round(float(np.percentile(vals, 5)), 2),
        "p50": round(float(np.percentile(vals, 50)), 2),
        "p95": round(float(np.percentile(vals, 95)), 2),
        "p99": round(float(np.percentile(vals, 99)), 2),
        "max": round(float(np.max(vals)), 2),
        "contract_min_mw": CONTRACT_MIN_MW,
        "contract_max_mw": CONTRACT_MAX_MW,
        "alert_line_mw": float(ALARM_THRESHOLDS["critical_load_mw"]),
    }

    scenarios = [
        {
            "id": "normal",
            "name": "Normal Grid",
            "description": "Open-Meteo seasonal climatology for current US-ET hour + AR(1)/AR(24) residual.",
        },
        {
            "id": "heatwave",
            "name": "Summer Heatwave",
            "description": "Drives temp to 37.5 C peak, 72% humidity, high solar -> CDD elasticity pushes load past 55,000 MW.",
            "target_temp_c": 37.5,
            "target_rh_pct": 72.0,
            "target_solar_wm2": 880.0,
            "target_wind_kmh": 11.0,
        },
        {
            "id": "cold_snap",
            "name": "Winter Cold Snap",
            "description": "Arctic air mass (-14 C) driving sustained HDD electric heating demand.",
            "target_temp_c": -14.0,
            "target_rh_pct": 45.0,
            "target_wind_kmh": 28.0,
        },
        {
            "id": "holiday",
            "name": "Low Demand / Holiday",
            "description": "Weekend-like commercial profile with -4,500 MW industrial shutdown.",
            "delta_mw": -4500.0,
        },
        {
            "id": "grid_drop",
            "name": "Grid Drop / Outage",
            "description": "Sudden -9,500 MW feeder / data-center loss with tau = 6 h exponential recovery.",
            "drop_mw": -9500.0,
            "recovery_tau_hours": 6.0,
        },
    ]

    diurnal_mean = [round(float(df.loc[df["local_hour"] == h, "load_mw"].mean()), 2) for h in range(24)]

    return {
        "schema": "mastertwinex.pjm_twin_model.v2",
        "asset_id": "PJME",
        "timezone": "America/New_York",
        "provenance": "PJME_hourly (2002-2018) + Open-Meteo ERA5 (PHL/EWR/DCA)",
        "calibrated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "weather_hubs": WEATHER_HUBS,
        "weather_model": {
            "t_base_c": T_BASE_C,
            "beta_cdd": round(b_map["cdd"], 4),
            "beta_cdd_sq": round(b_map["cdd_sq"], 4),
            "beta_hdd": round(b_map["hdd"], 4),
            "beta_hdd_sq": round(b_map["hdd_sq"], 4),
            "beta_humidity_cdd": round(b_map["hum_cdd"], 4),
            "beta_solar": round(b_map["solar_wm2"], 4),
            "r2_weather_vs_total": round(r2_weather, 4),
            "weather_rmse_mw": round(weather_rmse, 2),
            "baseline_only_rmse_mw": round(baseline_only_rmse, 2),
        },
        "weather_climatology": weather_climatology,
        "zones": ZONES,
        "fuel_mix_capacity_mw": FUEL_MIX_CAPACITY_MW,
        "alarm_thresholds": ALARM_THRESHOLDS,
        "ar_model": {
            "phi1": round(phi1, 6),
            "phi24": round(phi24, 6),
            "sigma_mw": round(sigma, 2),
            "residual_p1_mw": round(r_p1, 2),
            "residual_p99_mw": round(r_p99, 2),
            "contiguous_triples": int(valid.sum()),
            "one_step_rmse_mw": round(float(np.sqrt(np.mean(eps ** 2))), 2),
        },
        "stats": stats,
        "diurnal_mean_mw": diurnal_mean,
        "buckets_base_load": buckets_base_load,
        "seed_history": seed_history,
        "scenarios": scenarios,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--input", required=True, help="Path to pjme_hourly_prepared.parquet or CSV")
    ap.add_argument("--weather-cache", default=str(Path(__file__).resolve().parents[1] / "models" / "open_meteo_cache"))
    ap.add_argument("--weather-csv", default=None, help="Optional pre-downloaded composite weather CSV")
    ap.add_argument("--output", default=str(Path(__file__).resolve().parents[1] / "models" / "pjm_twin_model_v2.json"))
    args = ap.parse_args()

    pjm = load_pjm(Path(args.input))
    wx = load_composite_weather(Path(args.weather_cache), Path(args.weather_csv) if args.weather_csv else None)
    merged = pjm.merge(wx, on="ts_utc", how="inner").sort_values("ts_utc").reset_index(drop=True)
    missing = int(merged[["temp_c", "rh_pct", "wind_kmh", "solar_wm2"]].isna().sum().sum())
    print(f"MERGED: {len(merged)} rows (pjm={len(pjm)}, wx={len(wx)}, missing_wx_cells={missing})", flush=True)
    if len(merged) < 140000 or missing > 0:
        raise SystemExit(f"Unexpected alignment: rows={len(merged)}, missing={missing}")

    artifact = calibrate(merged)
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(artifact, separators=(",", ":")), encoding="utf-8")
    print(f"CALIBRATED_V2: {out} ({out.stat().st_size:,} bytes)")
    print("WEATHER_MODEL:", json.dumps(artifact["weather_model"]))
    print("AR_MODEL:", json.dumps(artifact["ar_model"]))
    print("STATS:", json.dumps(artifact["stats"]))
    assert artifact["weather_model"]["weather_rmse_mw"] < artifact["weather_model"]["baseline_only_rmse_mw"], (
        "Weather model did not beat baseline-only RMSE!"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
