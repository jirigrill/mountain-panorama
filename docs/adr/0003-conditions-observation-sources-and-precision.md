# Per-metric ObservationSources, measured-only readings, and honest omission for Conditions

We replace the ČHMÚ-only two-station model (`weatherStationId` / `snowStationId`) with **per-metric ordered `ObservationSource` bindings** (`temperature`, `wind`, `snowDepth`) per `Spot`. Each metric binds a verified primary source and optional backups across any eligible measured provider — official open data (ČHMÚ, DWD, IMGW), mountain/resort JSON feeds (e.g. Horská služba, resort APIs), or open unkeyed PWS feeds — strictly excluding HTML scraping and paid or rate-limited APIs. At runtime the Worker deduplicates fetches when metrics share a source and falls back sequentially only if the primary fails, is stale, or lacks the metric; multi-source comparison happens offline during curation rather than via live averaging or voting.

All `Conditions` values must be **measured observations** (no lapse-rate adjustments, interpolation, or NWP model forecasts). Because the `Overlay` displays numbers without station attribution, a metric is **deliberately omitted** whenever no measured source meets curation proximity guardrails (≤ 15 km / ±150 m elevation for temperature, ≤ 15 km / ±150–200 m for snow depth, ≤ 20 km / ±250 m on the same massif for wind). Freshness windows are asymmetric: **≤ 2 hours** for temperature and wind, and **≤ 24 hours** for snow depth so once-daily 07:00 CET measurements can cover peaks without ultrasonic sensors. Natural snow is preferred; resort piste snow is permitted on ski-resort Spots only when no qualifying natural snow source exists.

## Considered Options

- **Keep ČHMÚ-only with nearest station regardless of elevation:** Rejected because several Spots had 300–600 m elevation mismatches (e.g. showing 0 cm valley snow at Klínovec or valley temperatures paired with ridge snow), breaking viewer trust.
- **Lapse-rate correction or NWP model data (e.g. Open-Meteo / ALADIN):** Rejected because `Conditions` must stay measured observations rather than computed or modelled estimates.
- **Live multi-source consensus/averaging per metric:** Rejected because two real sensors rarely match exactly, averaging produces computed numbers, and fanning out per metric increases Worker latency and failure surface.

## Consequences

- Each `Spot` in `Catalog` stores `coordinates: { lat, lon }` alongside `elevationMeters` so horizontal distance and elevation delta against every `ObservationSource` are machine-verifiable.
- ČHMÚ `10m` parsing takes the latest **non-empty** reading within the metric's freshness window rather than letting trailing empty-string padding mask recent valid readings.
- Some Spots will intentionally display fewer metrics on the `Overlay` (for example, omitting wind or snow depth) when no nearby measured station qualifies.
