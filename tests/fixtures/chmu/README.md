# ČHMÚ Open Data fixtures

Recorded on 2026-12-07 (UTC) from the real ČHMÚ Open Data now archive:

`https://opendata.chmi.cz/meteorology/climate/now/data/<interval>-<WSI>-<YYYYMMDD>.json`

Each file is an unmodified excerpt of the recorded JSON payload: the original
metadata wrapper, header, station WSI, timestamps, values, flags, and quality
codes are preserved. Only unrelated elements and timestamps were removed so the
offline suite stays small and fast.

| Fixture | Station | Purpose |
| --- | --- | --- |
| `10m-0-203-0-11640-20261207.json` | Labská bouda (`0-203-0-11640`) | 10-minute temperature, wind, and `SCEa` snow depth |
| `10m-0-203-0-10501021001-20261207.json` | Labská bouda snow station (`0-203-0-10501021001`) | Dedicated `SCEa` snow depth |
| `10m-0-203-0-11735-20261207.json` | Praděd (`0-203-0-11735`) | 10-minute temperature and wind |
| `10m-0-203-0-20201004002-20261207.json` | Malý Děd (`0-203-0-20201004002`) | Missing `SCEa` values at the latest observations |
| `1h-0-203-0-11735-20261207.json` | Praděd (`0-203-0-11735`) | Synoptic `ww` weather condition and `N` cloud cover |

Source data: Český hydrometeorologický ústav (ČHMÚ), CC BY 4.0.
