# Research on Live Weather and Snow Depth Data Sources for Czech Mountains

**Issue:** [#3](https://github.com/jirigrill/mountain-panorama/issues/3)  
**Blocks:** [#6 v1 Architecture: Pure Client-Side App vs. Lightweight Backend/Proxy](https://github.com/jirigrill/mountain-panorama/issues/6)  
**Live endpoint verification date:** 2026-12-02

---

## Summary and Recommendations for v1

1. **For a pure client-side v1 (no backend / proxy)**, the only reliable, legally clean source callable directly from the browser is **Open-Meteo** (`/v1/forecast` or `/v1/dwd-icon`). It is the only one that provides **CORS (`*`)**, requires no API key, covers arbitrary Czech mountain coordinates at a 15-minute step, and returns temperature, apparent temperature, wind speed and gusts, cloud cover, weather condition (WMO code), pressure, visibility, freezing level, fresh snow (`snowfall`), and **total snow depth (`snow_depth`)** in a single request. Limitations of the free tier are **non-commercial use only** (no ads or subscriptions) and the fact that these are model data (DWD ICON-D2 2.2 km), not physical station sensors.
2. **For maximum accuracy and real physical measurements in the Czech mountains** (including potential commercial use), the best source is **ČHMÚ Open Data (`opendata.chmi.cz`)** under the **CC BY 4.0** license. It provides **10-minute measurements from 39 mountain stations (≥ 900 m ASL)**, of which **92 stations across the Czech Republic (including Luční bouda, Labská bouda, Černá hora, Malý Děd, Červenohorské sedlo, Dolní Morava, and Velká Deštná) automatically measure snow depth (`SCEa`) every 10 minutes**. Key architectural finding for [#6](https://github.com/jirigrill/mountain-panorama/issues/6): **`opendata.chmi.cz` does not send an `Access-Control-Allow-Origin` header**, so it **cannot be called directly from the browser** — it requires a lightweight proxy (e.g. a Cloudflare Worker with a short cache).
3. **Lift and slope status** is not available in the Czech Republic via any official open API. **HolidayInfo / Sitour CZ** provides XML exports only to contractual partners; neither **Horská služba ČR** nor individual ski resorts offer a public API. As an optional supplement with `CORS: *`, there is a community aggregator **LiftRadar** (42 Czech resorts), but for Czech data it scrapes third-party websites (`kudyznudy.cz`, `horskasluzba.cz`) without clear licensing coverage — making it unsuitable as a critical dependency.

---

## Source Comparison Matrix

| Source | Temperature, wind, weather condition | Snow depth | Lifts / slopes | Update frequency | API key | CORS (direct browser `fetch`) | License / terms |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Open-Meteo** (`api.open-meteo.com`) | Yes (all + apparent temp, pressure, visibility, WMO) | Yes (`snow_depth`, `snowfall` — ICON-D2 model) | No | 15 min (`current`), model 3 h | No (free tier) | **Yes (`*`)** | CC BY 4.0; free tier **non-commercial only** |
| **ČHMÚ Open Data** (`opendata.chmi.cz`) | Yes (physical stations; cloud cover/visibility on synoptic 1h) | Yes (`SCEa` every 10 min at 92 stations) | No | 10 min (latency ~10–20 min) | No | **No** (proxy required) | **CC BY 4.0** (commercial allowed, attribute ČHMÚ) |
| **MET Norway** (`api.met.no`) | Yes (no gusts in `/compact`, no visibility) | **No** (precipitation `symbol_code` only) | No | 1–6 h (ToS: cache ≥ 3 h outside Scandinavia) | No (custom `User-Agent` required) | Header `*`, but **incompatible with ToS in browser** | CC BY 4.0 (proxy required for `User-Agent`) |
| **HolidayInfo / Sitour CZ** (`exports.holidayinfo.cz`) | Yes (resort report) | Yes (slope/summit/valley, fresh snow) | Yes | ~5 min | **Yes** (contractual `account=user:pass`) | **No** (B2B XML export) | Proprietary contract with Sitour CZ |
| **Horská služba ČR** (`horskasluzba.cz`) | Web HTML only | Web HTML only (+ avalanche) | No | Daily / ad hoc | — (no public API) | **No** (`no-store`, `<iframe>` map only) | Non-commercial website, no open-data license |
| **LiftRadar** (`liftradar.eu`) | No | Partial (`mountain_cm`, `valley_cm`, `fresh_cm`; often `null`) | Yes (42 Czech resorts) | ~1–2× daily | No | **Yes (`*`)** | ODbL for geometries; Czech data lack verified upstream license |
| **Individual ski resorts** (`skiareal.cz`, `skiresort.cz`, `klinovec.cz`) | Private widgets | Private widgets | Private widgets | Varies | — (undocumented) | No / unguaranteed | No public API license |

---

## Detailed Analysis of Individual Sources

### 1. Open-Meteo (`api.open-meteo.com`)

- **Primary sources:**
  - Weather Forecast API documentation: https://open-meteo.com/en/docs
  - DWD ICON API documentation: https://open-meteo.com/en/docs/dwd-api
  - Terms of use and limits: https://open-meteo.com/en/terms
  - Pricing and licensing: https://open-meteo.com/en/pricing
- **Available metrics (verified via live request on 2026-12-02):**
  - `current` parameter (`900` s = 15 min interval): `temperature_2m` (°C), `apparent_temperature` (°C), `weather_code` (WMO weather condition code), `cloud_cover` (%), `surface_pressure` (hPa), `wind_speed_10m` (km/h), `wind_direction_10m` (°), `wind_gusts_10m` (km/h), `snowfall` (cm), **`snow_depth` (m)**.
  - `hourly` parameter: `snow_depth` (m), `visibility` (m), `freezing_level_height` (m).
  - Live test for Sněžka (`latitude=50.7360&longitude=15.7397&elevation=1603`) on `/v1/dwd-icon` returned `temperature_2m: -1.0`, `apparent_temperature: -6.3`, `wind_speed_10m: 9.7`, `wind_gusts_10m: 19.4`, `cloud_cover: 0`, `surface_pressure: 844.3`, `snow_depth: 0.35` (35 cm — comparable to the real ČHMÚ sensor at Luční bouda at 38 cm).
- **Coverage and frequency:** 100% of the Czech Republic based on coordinates and an optional `elevation` parameter (altitude temperature downscaling). Over the Czech Republic it uses the high-resolution **DWD ICON-D2** model (~2.2 km resolution, updated every 3 h); `current` values have a 15-minute step.
- **Authentication and rate limits:** No API key on the free tier. Limits per Terms of Use and live headers: **600 calls/min**, **5,000/hour**, **10,000/day** per IP address (weighted by number of locations and variables — live headers returned `X-RateLimit-Cost: 1.2` for 1 location and `5.0` for 5 locations in a single batch query).
- **CORS:** Verified live with `Origin: https://example.com`:
  - `access-control-allow-origin: *`
  - `access-control-allow-methods: GET, POST, OPTIONS`
  - `access-control-expose-headers: x-ratelimit-cost, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-ratelimit-window, retry-after`
- **License and terms:** Data under **CC BY 4.0** (attribution to *Open-Meteo.com* required). The Free API is strictly for **non-commercial use** (personal, hobby, open-source, and non-profit projects without ads or subscriptions). Commercial operation requires a paid plan (`customer-api.open-meteo.com`).
- **Limitations:** Numerical weather prediction (NWP) model rather than direct measurement — does not capture artificial snowmaking on ski slopes or extreme localized snowdrifts.

### 2. ČHMÚ Open Data (`opendata.chmi.cz`)

- **Primary sources:**
  - Open data portal (operational 10-min and 1-h data): https://opendata.chmi.cz/meteorology/climate/now/data/
  - Station and element metadata: https://opendata.chmi.cz/meteorology/climate/now/metadata/ (`meta1-YYYYMMDD.json`, `meta2-YYYYMMDD.json`)
  - Climatological data documentation: https://opendata.chmi.cz/meteorology/climate/Klimatologicka_data_popis.pdf
  - Licensing framework: National Hydrometeorological Database under Act No. 262/2024 Coll. (zákon č. 262/2024 Sb.), **CC BY 4.0** license (https://www.chmi.cz).
- **Available metrics (verified via live inspection of `meta2-20261202.json` and `10m-*.json`):**
  - 10-minute files (`10m-<WSI>-<YYYYMMDD>.json`): temperature (`T`, `TMA`, `TMI`), wind (`F`, `Fmax`, `Fprum`, `D`, `Dmax` in m/s and °), humidity (`H`), pressure (`P`), precipitation (`SRA10M`), sunshine duration (`SSV10M`), and **automatic snow depth `SCEa` (cm)**.
  - 1-hour files (`1h-<WSI>-<YYYYMMDD>.json`) at synoptic stations (Praděd, Lysá hora, Churáňov): cloud cover (`N` in oktas), horizontal visibility (`VV`), weather condition (`ww`), dew point (`Td`), pressure (`P`).
  - Live test for Luční bouda (`10m-0-203-0-11633-20261202.json` at 06:37 UTC): latest record `2026-12-02T05:50:00Z` contained `T = -1.2 °C`, `F = 0.8 m/s`, `Fmax = 1.5 m/s`, **`SCEa = 38.0 cm`**.
- **Czech mountain coverage (verified in `meta1-20261202.json`):**
  - 758 stations in total, including **39 stations at elevation ≥ 900 m** across all Czech mountain ranges.
  - **92 stations in the Czech Republic report automatic snow depth `SCEa` every 10 minutes**, including in the mountains:
    - Krkonoše: Luční bouda (1413 m, `0-203-0-11633`), Labská bouda (1320 m, `0-203-0-11640`), Černá hora (1297 m, `0-203-0-10102004001`), Richtrovy Boudy (1222 m), Dvoračky (1115 m), Obří důl (950 m).
    - Jeseníky & Králický Sněžník: Malý Děd (1367 m, `0-203-0-20201004002`), Jelení studánka (1238 m), Dolní Morava – Slaměnka (1105 m), Červenohorské sedlo (1010 m), Paprsek (999 m).
    - Šumava: Zlatý stoleček (1197 m), Větřín (1157 m), Rokytská slať (1098 m), Horská Kvilda (1052 m), Kubova Huť (997 m).
    - Orlické hory, Jizerské hory, Beskydy, Krušné hory: Velká Deštná (1105 m), Rozmezí (993 m), Velká Čantoryje (952 m), Přebuz (904 m), Bílý Kříž (892 m).
  - *Important nuance:* Summit stations often do not have all sensors co-located — e.g. **Sněžka, Poštovna (`0-20000-0-11653`, 1602 m)** measures 10-min temperature, wind, and humidity, but lacks `SCEa` (must be paired with nearby Luční bouda); **Praděd (`0-203-0-11735`, 1490 m)** has 10-min wind/temperature and 1-h cloud cover/visibility/weather condition, while `SCEa` is measured at neighboring Malý Děd.
- **Authentication, rate limits, and CORS:**
  - No API key (static JSON files served by `nginx/1.22.1`, ~45 KB/station/day).
  - **CORS is NOT enabled** (verified live on both the directory listing and `10m-0-20000-0-11406-20261202.json` with `Origin: https://example.com` — responses contain no `Access-Control-Allow-*` header). A direct `fetch()` from a web app fails on CORS; a lightweight proxy is required.
- **License:** **CC BY 4.0** — free for both non-commercial and commercial use with mandatory attribution (*Český hydrometeorologický ústav / ČHMÚ*).

### 3. MET Norway Locationforecast 2.0 (`api.met.no`)

- **Primary sources:**
  - API documentation: https://api.met.no/weatherapi/locationforecast/2.0/documentation
  - Terms of Service: https://api.met.no/doc/TermsOfService
- **Available metrics (verified live on `/compact` for Sněžka):** `air_temperature`, `wind_speed`, `wind_from_direction`, `cloud_area_fraction`, `air_pressure_at_sea_level`, `relative_humidity`, `precipitation_amount`, and qualitative `symbol_code`. **Does not provide snow depth (`snow_depth`)**, visibility, or ski slope status.
- **CORS and identification:** Although the server returned `Access-Control-Allow-Origin: *` in live testing, the **Terms of Service (ToS) strictly require a unique `User-Agent` header** identifying the application and contact info, and prohibit generic browser `User-Agent` strings (risking IP bans). Because browsers forbid overriding the `User-Agent` header per the Fetch specification, **the API cannot be called directly from the browser in compliance with the ToS** (requires a backend proxy). Outside Scandinavia, the ToS also require at least 3-hour caching.
- **License:** CC BY 4.0. For a Czech mountain application, Open-Meteo is strictly superior in every respect (it adds `snow_depth`, wind gusts, visibility, and legal direct browser access).

### 4. HolidayInfo / Sitour CZ (`holidayinfo.cz`)

- **Primary sources:**
  - Export portal: https://exports.holidayinfo.cz / https://www.holidayinfo.cz
- **Available metrics:** Most comprehensive ski-resort data in the Czech Republic — snow depth (slope/summit/valley, fresh snow, snow type), number of open lifts and slopes, resort temperature and weather. Exports update roughly every 5 minutes.
- **Access, CORS, and license:** **Not a public open API.** XML exports require contractual/partner access with Sitour CZ (`account=user:pass`, contact `exports@holidayinfo.cz`), mandatory attribution *"Zdroj dat: www.holidayinfo.cz, (c) Sitour CZ"*, and unauthorized web scraping is contractually prohibited. No CORS.

### 5. Horská služba ČR (`horskasluzba.cz`)

- **Primary sources:**
  - Mountain weather and snow webpage: https://www.horskasluzba.cz/cz/pocasi-na-horach
- **Available metrics:** Ridge weather, snow depth, avalanche danger — all in human-readable HTML only (plus an official embeddable map `<iframe>`).
- **Access, CORS, and license:** **No public JSON/XML/RSS API exists.** Live inspection of HTTP headers confirmed a Cloudflare proxy, `cache-control: no-store`, `content-security-policy: frame-ancestors 'self' http://127.0.0.1`, and no CORS. Data carry no open license for automated harvesting.

### 6. LiftRadar (`liftradar.eu`) — Community Ski Resort Aggregator

- **Primary sources:**
  - API documentation: https://liftradar.eu/api
  - Resort index: https://liftradar.eu/json/index.json (OpenAPI 3.1 + JSON Schema)
  - Sources overview: https://liftradar.eu/json/sources.json
- **Available metrics (verified live on `index.json` and `cz/cerna-hora.json`):**
  - Covers **42 Czech resorts** (Špindlerův Mlýn, Černá hora, Pec pod Sněžkou, Klínovec, Praděd, Červenohorské sedlo, Zadov, Lipno, Bílá, Ještěd, Harrachov, etc.).
  - Returns `status` (`open`/`closed`), `snow` (`mountain_cm`, `valley_cm`, `fresh_cm`, `condition`), `lifts` (`open`/`total` + breakdown by type), `slopes` (`open`/`total`, `open_km`/`total_km` + breakdown by difficulty), and avalanche danger (`avalanche`). **Does not include current weather** (temperature, wind, cloud cover).
- **CORS and updates:** Verified live `access-control-allow-origin: *` (static JSON via Cloudflare, no API key). Updated roughly 1–2× daily; for closed resorts `snow` is typically empty (`null`).
- **Risks and license:** Independent single-maintainer community project (`miron@liftradar.eu`). For Czech resorts, the `source_details` field lists `kudyznudy.cz` and `horskasluzba.cz` with `"attribution_required": null` (unverified upstream licensing terms). Suitable at most as an optional non-critical layer for slopes/lifts with graceful fallback, not as a primary dependency.

### 7. Individual Czech Ski Resort Websites (`skiareal.cz`, `skiresort.cz`, `klinovec.cz`, `dolnimorava.cz`)

- None of the major Czech ski resorts publish an officially documented, openly licensed public JSON API. Their websites call internal CMS/widget endpoints under the hood (often backed by HolidayInfo/Sitour) with no SLA, no CORS, and no stability guarantee.

---

## Impact on Architecture Decision (#6)

- **Option A — Pure client-side v1 (zero-backend):**
  - Use **Open-Meteo (`/v1/dwd-icon` or `/v1/forecast`)** directly from the browser (CORS `*`, batch query for all webcams at once, 15-min data including `snow_depth`).
  - Must remain non-commercial and display attribution to *Open-Meteo.com* (CC BY 4.0).
- **Option B — Lightweight backend / edge proxy (e.g. Cloudflare Worker + 5–10 min cache):**
  - Unlocks access to **ČHMÚ Open Data (`opendata.chmi.cz`)** — real 10-minute measurements of temperature, wind, and snow depth (`SCEa`) under **CC BY 4.0** (no non-commercial restriction).
  - Ideal hybrid combination in the backend: **ČHMÚ** for real temperature, wind, and snow depth (`SCEa`) from the nearest mountain station + **Open-Meteo** for `weather_code`, cloud cover, apparent temperature, and fallback for locations without a snow sensor.
