# Master Twinex model basis

The application now distinguishes a **calibrated demand model** from **engineering simulations with assumed equipment ratings**. A historical dataset is not a live plant connection. These simulations are suitable for workflow and scenario testing; commissioning or operational decisions require site specifications and validation against held-out measurements.

## PJM East: regional demand and aggregate response

The PJM model uses the repository's calibrated hourly load and weather coefficients. Cooling and heating degree terms, humidity, solar input, hourly seasonality, and lagged residuals produce regional demand. A proxy fuel mix then dispatches available generation to that demand. A new single-area swing-equation proxy integrates generation lag and droop over each simulated hour:

`df/dt = f0/(2H) × [(Pgen − Pload)/Sbase − D × (f − f0)/f0]`

Assumptions: `f0=60 Hz`, `H=5 s`, `Sbase=60,000 MW`, governor lag `45 s`, droop response `2,000 MW/Hz`. These values are *not* estimated from PJME, which contains aggregate load rather than generator telemetry or a transmission network. The dashboard reports frequency, generation, imbalance, and maximum frequency deviation as model outputs, not measured grid values.

## Solar array: heat and electrical conversion

The model evolves module temperature toward a heat-balance equilibrium using plane-of-array irradiance, ambient temperature, absorption, module efficiency, and heat transfer. DC power uses irradiance and a temperature coefficient; AC power applies inverter efficiency and clipping:

`Tcell,eq = Tamb + G × α(1 − ηmodule)/U`

`Pdc = Pdc,rated × (G/1000) × [1 + γ(Tcell − 25)]`

`Pac = min(Pac,rated, max(0, Pdc × ηinverter))`

The two plant choices use estimated values in `models/solar_calibration.json`, fitted from [public copies of the original generation and weather files](https://github.com/SrihariMadhavan/Solar_Power_generation_forecasting). The effective DC rating is fit by least squares on the first 80% of joined daylight observations; the AC limit is the 99.5th percentile. Plant 1 per-inverter DC/AC values are approximately **1,477/1,317 kW**, `U=25.68 W/m²K`, and inverter efficiency `0.979`. On a final 20% daylight holdout, the simplified AC model has **MAE 43 kW, R² 0.909**. Plant 2 is approximately **1,089/1,292 kW**, `U=31 W/m²K`, and efficiency `0.9793`, but its holdout is poor (**MAE 215 kW, R² 0.003**). Plant 2 should not be represented as validated. These are effective fit coefficients, not measured nameplate ratings. Plant 1 `DC_POWER` values are divided by ten before comparison with AC power because the raw DC/AC ratio is about ten; this correction is documented in the artifact. `IRRADIATION` is interpreted as kW/m², then converted to W/m². The DC temperature coefficient (`γ = −0.004 /°C`), absorption and module efficiency remain *assumptions* because the data lacks a module datasheet. Cloud cover lowers irradiance; heat raises cell temperature and reduces DC output; inverter loss derates AC output. Model equations follow [Sandia PVPMC's PVsyst cell temperature model](https://pvpmc.sandia.gov/modeling-guide/2-dc-module-iv/cell-temperature/pvsyst-cell-temperature-model/) and [PVWatts power model](https://pvpmc.sandia.gov/modeling-guide/2-dc-module-iv/point-value-models/pvwatts/). Dataset fields are described by the [original dataset publisher](https://www.kaggle.com/anikannal/solar-power-generation-data).

## MetroPT-3: receiver, controls, motor, oil

The receiver pressure follows an isothermal mass balance using free-air supply, demand, leaks and receiver volume:

`Δp(bar) = Patm(bar) × (Qsupply − Qdemand − Qleak − Qrelief) × Δt / Vreceiver`

A load/unload controller starts compression below cut-in pressure and stops above cut-out pressure. A compressor fault reduces supply capacity; an air leak increases outflow. Motor current is estimated from ideal-gas compression work and three-phase electrical power. Oil temperature follows a first-order heating/cooling balance, with overheating adding heat. The outputs include `Reservoirs`, `TP3`, `Motor_current`, `Oil_temperature`, `Flowmeter`, `COMP`, and leak flow.

Default *assumptions*: 1.5 m³ receiver, 8.2/9.8 bar cut-in/cut-out, 10.2 bar relief, 0.75 m³/min free-air capacity, 0.32 m³/min demand, 400 V three-phase motor. These are not claimed as Metro do Porto's equipment specifications. The [UCI MetroPT-3 record](https://archive.ics.uci.edu/dataset/791/metropt%203%20dataset) documents the measured sensor fields and air-leak failures. The receiver pressure relation and load/unload practice follow the [US DOE compressed-air sourcebook](https://www.energy.gov/sites/prod/files/2016/03/f30/Improving%20Compressed%20Air%20Sourcebook%20version%203.pdf#page=48).

## Calibration work still required

1. Obtain the prepared Solar and Metro datasets or exported CSV, including units and timestamps. The current S3 guide has object paths but no credentials.
2. Validate the fitted solar ratings and thermal transfer against held-out dates; obtain module and inverter datasheets to estimate the temperature coefficient, detailed inverter curve, and plant-specific losses.
3. Fit Metro receiver volume, compressor flow curve, pressure switch setpoints, electrical efficiency, demand and leak flow from normal and labeled failure periods.
4. Obtain generator inertia, governor response and actual dispatch/topology data before treating PJM frequency or network outputs as a site twin.
5. Validate on time-separated holdout periods and publish errors and operating envelopes per parameter and scenario.
