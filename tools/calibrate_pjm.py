#!/usr/bin/env python3
"""One-time offline calibration for the Master Twinex PJM East digital twin.

Fits a lightweight structural time-series model from ALL contiguous hourly rows:
  load(t) = S(month, is_weekend, local_hour_ET) + r(t) + delta_scenario(t)
where r(t) = phi1 * r(t-1) + phi24 * r(t-24) + eps_t (eps_t ~ N(0, sigma)).

Outputs models/pjm_twin_model.json (~30-45 KB), portable across Node.js & Python.
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

ET = ZoneInfo("America/New_York")
CONTRACT_MIN_MW = 14544.0
CONTRACT_MAX_MW = 62009.0
ALERT_LINE_MW = 55000.0


def load_dataframe(path: Path) -> pd.DataFrame:
    if path.suffix.lower() == ".parquet":
        df = pd.read_parquet(path)
    else:
        df = pd.read_csv(path)

    # Identify timestamp & load columns flexibly
    ts_col = next((c for c in ("timestamp_utc", "Datetime", "datetime", "timestamp", "time") if c in df.columns), None)
    val_col = next((c for c in ("load_mw", "PJME_MW", "value", "load") if c in df.columns), None)
    if not ts_col or not val_col:
        raise SystemExit(f"Could not find timestamp/load columns in {list(df.columns)}")

    out = pd.DataFrame({
        "ts_utc": pd.to_datetime(df[ts_col], utc=True, errors="coerce"),
        "load_mw": pd.to_numeric(df[val_col], errors="coerce"),
    }).dropna().sort_values("ts_utc").drop_duplicates(subset=["ts_utc"], keep="last").reset_index(drop=True)
    return out


def calibrate(df: pd.DataFrame) -> dict:
    # Convert to US Eastern (DST-aware)
    ts_et = df["ts_utc"].dt.tz_convert(ET)
    df = df.copy()
    df["month"] = ts_et.dt.month.astype(int)          # 1..12
    df["is_weekend"] = (ts_et.dt.dayofweek >= 5).astype(int)  # 0 or 1
    df["local_hour"] = ts_et.dt.hour.astype(int)      # 0..23

    # Check contiguity stats
    diffs_h = df["ts_utc"].diff().dt.total_seconds().div(3600.0).dropna()
    exact_1h_pct = float((diffs_h == 1.0).mean() * 100.0)

    # Empirical overall stats
    vals = df["load_mw"].to_numpy(dtype=np.float64)
    stats = {
        "rows": int(len(df)),
        "start_utc": df["ts_utc"].iloc[0].strftime("%Y-%m-%dT%H:%M:%SZ"),
        "end_utc": df["ts_utc"].iloc[-1].strftime("%Y-%m-%dT%H:%M:%SZ"),
        "exact_1h_step_pct": round(exact_1h_pct, 3),
        "mean": round(float(np.mean(vals)), 2),
        "std": round(float(np.std(vals)), 2),
        "min": round(float(np.min(vals)), 2),
        "p1": round(float(np.percentile(vals, 1)), 2),
        "p5": round(float(np.percentile(vals, 5)), 2),
        "p50": round(float(np.percentile(vals, 50)), 2),
        "p95": round(float(np.percentile(vals, 95)), 2),
        "p99": round(float(np.percentile(vals, 99)), 2),
        "max": round(float(np.max(vals)), 2),
        "alert_line_mw": ALERT_LINE_MW,
        "contract_min_mw": CONTRACT_MIN_MW,
        "contract_max_mw": CONTRACT_MAX_MW,
    }

    # Global fallback table (is_weekend x local_hour) and full 12 x 2 x 24 table
    wh_mean = df.groupby(["is_weekend", "local_hour"])["load_mw"].mean().to_dict()
    wh_std = df.groupby(["is_weekend", "local_hour"])["load_mw"].std().fillna(stats["std"]).to_dict()
    grp = df.groupby(["month", "is_weekend", "local_hour"])["load_mw"]
    mwh_mean = grp.mean().to_dict()
    mwh_std = grp.std().fillna(0.0).to_dict()

    buckets_mean: dict[str, float] = {}
    buckets_std: dict[str, float] = {}
    for m in range(1, 13):
        for w in (0, 1):
            for h in range(24):
                key = f"{m}:{w}:{h}"
                mu = mwh_mean.get((m, w, h), wh_mean[(w, h)])
                sd = mwh_std.get((m, w, h), wh_std[(w, h)])
                if not np.isfinite(sd) or sd <= 0:
                    sd = wh_std[(w, h)]
                buckets_mean[key] = round(float(mu), 2)
                buckets_std[key] = round(float(sd), 2)

    # Hourly diurnal profile for validation
    diurnal_mean = [round(float(df.loc[df["local_hour"] == h, "load_mw"].mean()), 2) for h in range(24)]

    # Compute residuals r(t) = load(t) - S(m, w, h)
    baseline = np.array([buckets_mean[f"{m}:{w}:{h}"] for m, w, h in zip(df["month"], df["is_weekend"], df["local_hour"])], dtype=np.float64)
    resid = vals - baseline

    # Fit AR(1) + AR(24) strictly on contiguous 1-hour triples (t, t-1, t-24)
    is_1h = (df["ts_utc"].diff().dt.total_seconds() == 3600.0).to_numpy()
    is_24h = (df["ts_utc"].diff(24).dt.total_seconds() == 24 * 3600.0).to_numpy()
    valid = is_1h & is_24h
    valid[:24] = False

    y = resid[valid]
    r1 = resid[np.where(valid)[0] - 1]
    r24 = resid[np.where(valid)[0] - 24]
    X = np.column_stack([r1, r24])
    coef, _, _, _ = np.linalg.lstsq(X, y, rcond=None)
    phi1, phi24 = float(coef[0]), float(coef[1])

    # Keep AR(1)+AR(24) strictly stationary with safe damping margin
    if not (np.isfinite(phi1) and np.isfinite(phi24)):
        phi1, phi24 = 0.90, 0.05
    # Enforce |phi1| + |phi24| <= 0.985 so long runs never diverge
    total_phi = abs(phi1) + abs(phi24)
    if total_phi > 0.985:
        scale_f = 0.985 / total_phi
        phi1 *= scale_f
        phi24 *= scale_f

    eps = y - (phi1 * r1 + phi24 * r24)
    sigma = float(np.std(eps))
    # Empirical residual bounds to prevent rare extreme spikes outside contract
    r_p1 = float(np.percentile(resid, 1))
    r_p99 = float(np.percentile(resid, 99))

    # Realistic 25-hour seed tail (contiguous real 25 hours from dataset, last 25 contiguous rows)
    seed_rows = []
    tail = df.iloc[-25:]
    tail_resid = resid[-25:]
    for (_, row), r_val in zip(tail.iterrows(), tail_resid):
        seed_rows.append({
            "timestamp_utc": row["ts_utc"].strftime("%Y-%m-%dT%H:%M:%SZ"),
            "month": int(row["month"]),
            "is_weekend": int(row["is_weekend"]),
            "local_hour": int(row["local_hour"]),
            "load_mw": round(float(row["load_mw"]), 2),
            "residual": round(float(r_val), 2),
        })

    # Real seasonal scenario specs (used identically by Node.js and Python)
    scenarios = [
        {
            "id": "normal",
            "name": "Normal Grid",
            "description": "Calibrated US Eastern seasonal profile + smooth AR(1)/AR(24) residual.",
        },
        {
            "id": "heatwave",
            "name": "Summer Heatwave",
            "description": "Multi-hour afternoon A/C ramp pushing peak demand past the 55,000 MW alert line.",
            "target_month": 7,
            "peak_delta_mw": 17500.0,
            "peak_hour_et": 16,
            "width_hours": 4.2,
        },
        {
            "id": "cold_snap",
            "name": "Winter Cold Snap",
            "description": "Distinct dual-peak winter heating surge (08:00 & 19:00 ET).",
            "target_month": 1,
            "morning_peak_mw": 11000.0,
            "evening_peak_mw": 13500.0,
        },
        {
            "id": "holiday",
            "name": "Low Demand / Holiday",
            "description": "Flattened weekend-like industrial shutdown curve.",
            "delta_mw": -6200.0,
        },
        {
            "id": "grid_drop",
            "name": "Grid Drop / Outage",
            "description": "Sudden -9,500 MW feeder loss with exponential recovery (tau = 6 h).",
            "drop_mw": -9500.0,
            "recovery_tau_hours": 6.0,
        },
    ]

    return {
        "schema": "mastertwinex.pjm_twin_model.v1",
        "asset_id": "PJME",
        "timezone": "America/New_York",
        "calibrated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "stats": stats,
        "diurnal_mean_mw": diurnal_mean,
        "ar_model": {
            "phi1": round(phi1, 6),
            "phi24": round(phi24, 6),
            "sigma_mw": round(sigma, 2),
            "residual_p1_mw": round(r_p1, 2),
            "residual_p99_mw": round(r_p99, 2),
            "contiguous_triples": int(valid.sum()),
            "one_step_rmse_mw": round(float(np.sqrt(np.mean(eps ** 2))), 2),
        },
        "buckets_mean": buckets_mean,
        "buckets_std": buckets_std,
        "seed_history": seed_rows,
        "scenarios": scenarios,
    }


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--input", required=True, help="Path to pjme_hourly_prepared.parquet or CSV")
    ap.add_argument(
        "--output",
        default=str(Path(__file__).resolve().parents[1] / "models" / "pjm_twin_model.json"),
        help="Output JSON path",
    )
    args = ap.parse_args()
    df = load_dataframe(Path(args.input))
    artifact = calibrate(df)
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(artifact, indent=2), encoding="utf-8")
    print(f"CALIBRATED: {out} ({out.stat().st_size:,} bytes)")
    print("STATS:", json.dumps(artifact["stats"]))
    print("AR_MODEL:", json.dumps(artifact["ar_model"]))
    print("BUCKETS:", len(artifact["buckets_mean"]), "SEED_ROWS:", len(artifact["seed_history"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
