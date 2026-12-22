# Holidayinfo camera metadata fixtures

These fixtures are excerpts of the real public Holidayinfo camera page
`https://holidayinfo.cz/cs/camera/ldsnezka` recorded on 2026-12-22 (CET).
`ldsnezka-20261222.html` preserves the exact `$pws.hol3_cams.setupCamDiv({...})`
payload embedded by the page, including camera `2187` (`Sněžka - horní stanice`)
and its real `lastdt` capture timestamp `20261222110819`. The surrounding page
markup and scripts are omitted to keep the fixture small.

| Fixture | Purpose |
| --- | --- |
| `ldsnezka-20261222.html` | Fresh recorded metadata with a real Prague-local `lastdt` |
| `malformed.html` | Truncated excerpt of the same real response for malformed-payload tests |
