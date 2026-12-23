# Master Twinex

See [PHYSICS.md](PHYSICS.md) for the equations, assumptions, source datasets, and calibration gaps across all three twins.

Digital twin studio for three industrial/energy datasets:
- **PJM East Grid (Tier 2)** — Weather-driven structural twin calibrated on all `145,391` contiguous hourly rows (`2002-01-01` → `2018-08-03`) joined with **Open-Meteo ERA5** hourly weather (`PHL`, `EWR`, `DCA`). Includes 8 Mid-Atlantic proxy zones, merit-order fuel-mix dispatch proxy, **ISA-101 / ISA-18.2** 4-level operations console (`L1`–`L4`), **L5 persistent SQLite generated-data register & CSV/JSONL export**, and **WP500 HTTP Ingest** output with paired Prediction-vs-Actual logging and rolling MAE.
- **Solar Array Twin** — Solar generation and weather (CSV upload).
- **MetroPT-3 Compressor** — Train air compressor telemetry (CSV upload or S3 prepared CSV).

## Run

Requires **Node.js 22.5+ / 24** (uses built-in `node:sqlite` for the local generated-data register; zero npm dependencies).

```powershell
npm start
```

Open `http://localhost:4173`.

## PJM East Grid (Tier 2)

- **Calibration artifact:** `models/pjm_twin_model_v2.json` (`R² = 0.9371`, `RMSE = 1,621 MW` vs `3,395 MW` baseline-only). Re-generate offline with `tools/calibrate_pjm_v2.py`.
- **Operations Console (`L1`–`L5`):**
  - `L1 · Overview` — ISA-101 KPIs, 48k/55k MW limit bars, rationalized ISA-18.2 alarms, live isometric schematic (`Generation → Substation → Transmission → Load Center`), and 5 causal weather scenarios.
  - `L2 · Physics & Zones` — Live `Temp Offset °C`, `Cloud Cover %`, and `Post-2018 Large Load Growth %` sliders; 8 Mid-Atlantic proxy zones; merit-order fuel-mix bar.
  - `L3 · Ingest & Log` — Contract-safe **WP500 HTTP Ingest** (`{timestamp_utc, load_mw}`), 25-hr warm-up burst, exponential backoff, hard-stop on `401/403`, paired Prediction-vs-Actual table, rolling MAE, and CSV export.
  - `L4 · Diagnostics` — Calibration provenance, regression coefficients, AR(1)/AR(24), and raw Lane A JSON payload.
  - `L5 · Register & DB` — Persistent local SQLite register (`data/twin_register.db`) recording every generated tick and activity event, with scenario filtering and full **CSV** / **JSONL** exports.

## Telemetry Outputs

- **REST API:** `GET /api/telemetry/{instrument}` on port `4173`
- **TCP/IP:** port `4174` (newline-delimited JSON)
- **WebSocket:** `ws://{host}:4173/ws/{instrument}`
- **MQTT:** `mastertwinex/{instrument}/telemetry` on `MQTT_HOST:MQTT_PORT` (default `127.0.0.1:1883`)
- **WP500 HTTP Ingest (PJM):** `POST <deviceUrl>/api/aiconnex/v1/telemetry/ingest` (`Authorization: Bearer` — supply via `AIC_INGEST_TOKEN` env var or in-memory UI field; never stored or logged)

## Optional S3 Access (PJM / Metro CSV Compare)

Set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (and optional `AWS_SESSION_TOKEN`) in the server environment to enable **Load from S3** for bucket `ai-cx-data-833423911271` (`ap-southeast-2`). Keep all credentials out of the repository.
