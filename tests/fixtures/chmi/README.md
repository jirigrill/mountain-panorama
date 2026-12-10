# ČHMÚ Open Data fixtures

These fixtures are excerpts of real ČHMÚ Open Data responses recorded on
2026-12-10 from
https://opendata.chmi.cz/meteorology/climate/now/data/ (CC BY 4.0,
Český hydrometeorologický ústav). Each JSON fixture keeps the exact upstream
envelope (data.data.header + data.data.values) and real recorded rows; the
values arrays are trimmed to the handful of observations needed by the offline
/api/conditions tests.

| Fixture | Source station | Purpose |
| --- | --- | --- |
| `10m-0-203-0-11640-20261210.json` | Labská bouda (`0-203-0-11640`) | 10-minute temperature, wind (`F`), and `SCEa` snow depth |
| `10m-0-203-0-10501021001-20261210.json` | Černá hora (`0-203-0-10501021001`) | snow-station `SCEa` snow depth |
| `10m-0-203-0-11735-20261210.json` | Praděd (`0-203-0-11735`) | 10-minute temperature and strong mountain wind |
| `10m-0-203-0-20201004002-20261210.json` | Malý Děd (`0-203-0-20201004002`) | recorded missing `SCEa`/`T` values |
| `1h-0-203-0-11735-20261210.json` | Praděd (`0-203-0-11735`) | synoptic `ww` weather-condition codes |
| `1h-0-203-0-11640-20261210.json` | Labská bouda (`0-203-0-11640`) | 1-hour file without a `ww` condition |
| `upstream-404.html` | ČHMÚ nginx | recorded upstream failure body |
| `malformed-response.json` | — | truncated JSON failure fixture |
