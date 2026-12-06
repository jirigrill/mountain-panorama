# Direct HLS and IPCamLive Live Streams in Czech Mountains

**Issue:** [jirigrill/mountain-panorama#12](https://github.com/jirigrill/mountain-panorama/issues/12)  
**Scope:** True live video streams in Czech mountain ranges using only v1-scoped adapters:
- `hls` — direct `.m3u8` live stream played in-browser via `hls.js`
- `iframe` — IPCamLive live stream embedded via `<iframe>`

YouTube Live and periodically recorded MP4/WebM clips (e.g., HolidayInfo / Sitour, Feratel) are explicitly excluded.  
**Live verification date:** 2026-12-06 (UTC 14:51–14:58)  
**Methodology:** Every candidate stream was discovered by inspecting primary Czech resort, mountain hut, ISP, and regional webcam pages, then verified directly via HTTP (`curl` / Python `urllib`) for status codes, CORS headers (`Origin: https://example.com`) on playlists and `.ts` segments, live sliding-window advancement (two passes ~13 s apart checking `#EXT-X-MEDIA-SEQUENCE` and absence of `#EXT-X-ENDLIST`), and iframe embed headers (`Referer: https://example.com/`). All ČHMÚ station WSI IDs were verified directly against `meta1-20261206.json` and `meta2-20261206.json` at `opendata.chmi.cz`.

---

## Executive Summary (TL;DR)

1. **Direct HLS (`.m3u8`) is far more viable than previously assumed.** Direct inspection uncovered **17 actively advancing, token-free, `Access-Control-Allow-Origin: *` direct HLS live streams** across five independent Czech streaming hosts (`cams-1.netair.net`, `media.webcamlive.cz`, `stream.mycrony.cz`, `cdn.rete.cz`, and `kliny.e.smartcams.cz`), including 4K Krkonoše panoramas and the highest peak of Moravia (Praděd, 1491 m).
2. **IPCamLive is rare in Czech mountains.** Across all seven ranges, only **1 verified, currently live, non-domain-locked IPCamLive embed** was confirmed: Lipno nad Vltavou (`alias=5afd345fa07a3`, `domainlockenabled = 0`, no `X-Frame-Options` or restrictive CSP). Other discovered IPCamLive mountain aliases (e.g., Dolní Morava – Větrný vrch) did not serve an active player stream.
3. **Range coverage (5 of 7 ranges covered):**
   - **Strong direct HLS coverage (3 ranges):** Krkonoše, Jeseníky, Krušné hory.
   - **Moderate direct HLS coverage (1 range):** Beskydy / Javorníky (Karolinka PTZ and Bílá quad view advancing; Severka Dolní Lomná was stalled during verification).
   - **Minimal IPCamLive-only coverage (1 range):** Šumava (Lipno at 730 m only; high-altitude Šumava resorts use HolidayInfo MP4 clips, YouTube Live, or static JPEGs).
   - **Uncovered (2 ranges):** **Orlické hory** (0 spots) and **Jizerské hory** (0 spots inside Jizerské hory proper, though NetAir's Paseky nad Jizerou sits directly on the Krkonoše/Jizerské boundary).
4. **Recommendation for v1 (Question #3):** **Yes — direct HLS + IPCamLive alone is viable for a satisfying v1 Czech mountain tour** of ~10–14 curated `Spot`s. Direct HLS delivers a much cleaner ČT Sport Panorama experience than YouTube (zero player chrome/ads, reliable `<video>` control, and `ACAO: *` even permits client-side `<canvas>` brightness sampling). The trade-off is accepting that **Orlické hory and Jizerské hory are omitted in v1** (and Šumava is limited to Lipno) until a future release adds additional adapters or licensed feeds, and noting polite-use/attribution considerations for third-party HLS hosts.

---

## Verified `Spot` Candidates

All streams below were verified live on 2026-12-06 between 14:52 and 14:58 UTC. Every `hls` stream returned HTTP `200`, `Access-Control-Allow-Origin: *` on master playlist, variant playlist (where adaptive), and `.ts` media segments, contained **no `#EXT-X-ENDLIST`**, and **advanced its `#EXT-X-MEDIA-SEQUENCE` / media segments** across a 13-second interval.

### Recommended Curated Set (15 Primary Spots)

| # | Spot Name | Region | Adapter | Stream URL | Operator / Host | Coordinates (lat, lon) | Elev. (m) | CORS / Embed Status | ČHMÚ `weatherStationId` | ČHMÚ `snowStationId` (`SCEa`) |
| :- | :--- | :--- | :--- | :--- | :--- | :--- | :-: | :--- | :--- | :--- |
| 1 | **Lysá hora (Rokytnice n. J.)** | Krkonoše | `hls` | `https://cams-1.netair.net/nhr-rokytnice-nad-jizerou-lysa-hora/index.m3u8` | NETAIR, s.r.o. (`krkonose-online.com`) | `50.7536, 15.5097` | 1312 | `ACAO: *` (master/variant/seg), 4K (`3840x2160`), no token | `0-203-0-11640` (Labská bouda, 1320 m, 3.1 km, T+F+SCEa) | `0-203-0-11640` (Labská bouda) or `0-203-0-10501021001` (Dvoračky, 1115 m, 0.7 km) |
| 2 | **Dvoračky Panorama** | Krkonoše | `hls` | `https://cams-1.netair.net/dvoracky-panorama/index.m3u8` | NETAIR, s.r.o. (`krkonose-online.com`) | `50.7489, 15.5247` | 1140 | `ACAO: *` (master/variant/seg), 4K (`3840x2160`), no token | `0-203-0-11640` (Labská bouda, 1320 m, 2.7 km, T+F+SCEa) | `0-203-0-10501021001` (Dvoračky, 1115 m, 0.7 km) |
| 3 | **Černý Důl – Lanovka** | Krkonoše | `hls` | `https://cams-1.netair.net/cerny-dul-lanovka/index.m3u8` | NETAIR, s.r.o. (`krkonose-online.com`) | `50.6386, 15.7069` | 680 | `ACAO: *` (master/variant/seg), 1080p (`1920x1080`), no token | `0-203-0-11637` (Vrchlabí, 482 m, 4.6 km, T+F+SCEa) | `0-203-0-10102004001` (Černá hora, 1297 m, 2.9 km) or `0-203-0-11637` |
| 4 | **Paseky nad Jizerou – Lanovka** | Krkonoše *(Jizerské border)* | `hls` | `https://cams-1.netair.net/paseky-nad-jizerou-vlek-lanovka/index.m3u8` | NETAIR, s.r.o. (`krkonose-online.com`) | `50.7206, 15.4017` | 740 | `ACAO: *` (master/variant/seg), 1440p (`2560x1440`), no token | `0-203-0-11606` (Harrachov, 675 m, 6.9 km, T+F+SCEa) | `0-203-0-10501066001` (Příchovice, 830 m, 4.4 km) |
| 5 | **Vysoké n. J. – Skiareál Šachty** | Krkonoše | `hls` | `https://cams-1.netair.net/skiareal-sachty-petruskovy-vrchy/index.m3u8` | NETAIR, s.r.o. (`krkonose-online.com`) | `50.6928, 15.4008` | 660 | `ACAO: *` (master/variant/seg), 4K (`3840x2160`), no token | `0-203-0-11606` (Harrachov, 675 m, 10.0 km, T+F+SCEa) | `0-203-0-10501078001` (Vysoké n. J., 695 m, 1.2 km) |
| 6 | **Klínovec – PTZ Jáchymovská** | Krušné hory | `hls` | `https://stream.mycrony.cz/webcam/klinovec_ptz4_jach.m3u8` | Skiareál Klínovec / MyCrony (`klinovec.cz`) | `50.3964, 12.9678` | 1244 | `ACAO: *` (playlist & seg), no token | `0-203-0-11420` (Klínovec, 1236 m, 0.2 km, T+F) | `0-203-0-11430` (Měděnec, 828 m, 12.2 km) |
| 7 | **Klínovec – Přemostěná** | Krušné hory | `hls` | `https://stream.mycrony.cz/webcam/premostena.m3u8` | Skiareál Klínovec / MyCrony (`klinovec.cz`) | `50.3964, 12.9678` | 1200 | `ACAO: *` (playlist & seg), no token | `0-203-0-11420` (Klínovec, 1236 m, 0.2 km, T+F) | `0-203-0-11430` (Měděnec, 828 m, 12.2 km) |
| 8 | **Boží Dar – Skiareál Novako** | Krušné hory | `hls` | `https://cdn.rete.cz/novakoSKI-bozak-areal.m3u8` | Skiareál Novako / RETE internet (`novako-ski.cz`) | `50.4097, 12.9236` | 1028 | `ACAO: *` (playlist & seg), no token | `0-203-0-11420` (Klínovec, 1236 m, 3.6 km, T+F) | `0-203-0-11302058001` (Pernink, 842 m, 11.5 km) |
| 9 | **Sport areál Klíny** | Krušné hory | `hls` | `https://kliny.e.smartcams.cz/smartcam-kliny/2.smil/playlist.m3u8` | Sport areál Klíny / SmartCams (`kliny.cz`) | `50.6303, 13.5653` | 750 | HTTP 302 → 200, `ACAO: *` on redirect/master/variant/seg, 720p adaptive | `0-203-0-11432` (Nová Ves v Horách, 725 m, 7.0 km, T+F) | `0-203-0-11401020001` (Klíny, 807 m, 1.4 km) |
| 10 | **Praděd – Vysílač** | Jeseníky | `hls` | `https://media.webcamlive.cz/webcamlive/streams/cam547.m3u8` | WebCamLive.cz (`webcamlive.cz`) | `50.0831, 17.2308` | 1491 | `ACAO: *` (playlist & seg), no token | `0-203-0-11735` (Praděd, 1490 m, 0.1 km, T+F, 1h synop) | `0-203-0-20201004002` (Malý Děd, 1367 m, 2.3 km) |
| 11 | **Červenohorské sedlo – Modrá sjezdovka** | Jeseníky | `hls` | `https://media.webcamlive.cz/webcamlive/streams/cam815.m3u8` | WebCamLive.cz (`webcamlive.cz`) | `50.1244, 17.1525` | 1013 | `ACAO: *` (playlist & seg), no token | `0-203-0-11735` (Praděd, 1490 m, 7.2 km, T+F) or `0-203-0-20201004002` (Malý Děd, 1367 m, 5.4 km, T) | `0-203-0-20404066002` (Bělá pod Pradědem, Červenohorské sedlo, 1010 m, 0.1 km) |
| 12 | **Ramzová – Horní sjezdovka** | Jeseníky | `hls` | `https://media.webcamlive.cz/webcamlive/streams/cam131.m3u8` | WebCamLive.cz (`webcamlive.cz`) | `50.1931, 17.0669` | 850 | `ACAO: *` (playlist & seg), no token | `0-20000-0-11730` (Šerák, 1328 m, 3.0 km, T) or `0-203-0-41001017002` (Paprsek, 999 m, 5.8 km, T+SCEa) | `0-203-0-41001017002` (Staré Město p. S., Paprsek, 999 m, 5.8 km) |
| 13 | **Skipark Filipovice – Horní stanice** | Jeseníky | `hls` | `https://media.webcamlive.cz/webcamlive/streams/cam911.m3u8` | WebCamLive.cz (`webcamlive.cz`) | `50.1597, 17.1636` | 840 | `ACAO: *` (playlist & seg), no token | `0-203-0-11731` (Jeseník, 502 m, 8.1 km, T+F) or `0-20000-0-11730` (Šerák, 1328 m, 5.0 km, T) | `0-203-0-20404066002` (Červenohorské sedlo, 1010 m, 3.9 km) |
| 14 | **Skiareál Karolinka – PTZ** | Beskydy *(Javorníky)* | `hls` | `https://media.webcamlive.cz/webcamlive/streams/cam48.m3u8` | WebCamLive.cz (`webcamlive.cz`) | `49.3428, 18.2419` | 550 | `ACAO: *` (playlist & seg), no token | `0-203-0-11794` (Horní Bečva, 565 m, 10.7 km, T+F+SCEa) or `0-203-0-41101014001` (Velké Karlovice, 518 m, 3.8 km, T+SCEa) | `0-203-0-41101014001` (Velké Karlovice, 518 m, 3.8 km) |
| 15 | **Lipno nad Vltavou** | Šumava | `iframe` | `https://g0.ipcamlive.com/player/player.php?alias=5afd345fa07a3` | Lipno Servis / IPCamLive (`lipno.info`) | `48.6367, 14.2194` | 730 | HTTP `200`, no `X-Frame-Options`, no CSP, `domainlockenabled = 0` | `0-203-0-11547` (Černá v Pošumaví, 740 m, 13.7 km, T+F) or `0-203-0-11549` (Vyšší Brod, 559 m, 7.3 km, T+F+SCEa) | `0-203-0-11549` (Vyšší Brod, 559 m, 7.3 km) |

### Additional Verified Live HLS Backup / Secondary Streams

These streams also passed full two-pass live verification (`HTTP 200`, `ACAO: *` on playlist + segments, advancing sequence, no `#EXT-X-ENDLIST`) and can serve as backups or extra views:

- **Jeseníky – Ski areál Branná:** `https://media.webcamlive.cz/webcamlive/streams/cam512.m3u8` (`50.1536, 17.0117`, 650 m; ČHMÚ weather `0-203-0-41001017002` Paprsek, snow `0-203-0-41001034001` Branná, Františkov 548 m).
- **Jeseníky – Rejvíz běžecké stopy:** `https://media.webcamlive.cz/webcamlive/streams/cam800.m3u8` (`50.2286, 17.2994`, 780 m; ČHMÚ weather `0-203-0-11731` Jeseník, snow `0-203-0-20402025002` Zlaté Hory).
- **Beskydy – Skiareál Bílá (quad split-screen):** `https://media.webcamlive.cz/webcamlive/streams/cam224.m3u8` (`49.4422, 18.4528`, 600 m; ČHMÚ weather `0-203-0-11793` Bílá, Salajka 725 m [T+F], snow `0-203-0-20301004002` Bílá, Kavalčanky 711 m). *Note: multi-camera composite ("sdružený snímek"), less scenic than a single full-frame camera.*
- **Krušné hory – Sport areál Klíny (Camera 1):** `https://kliny.e.smartcams.cz/smartcam-kliny/1.smil/playlist.m3u8` (same SmartCams/Livebox setup as Camera 2).
- **Krušné hory – Klínovec (Hugo Park & Miniareál):** `https://stream.mycrony.cz/webcam/hugopark.m3u8` and `https://stream.mycrony.cz/webcam/miniareal.m3u8`.
- **Krkonoše – Additional NETAIR cameras (`krkonose-online.com`):** `nhr-rokytnice-nad-jizerou-zalomeny`, `nhr-rokytnice-nad-jizerou-kaprun`, `svadlenka-ptz-rokytnice-nad-jizerou`, `paseky-nad-jizerou-pizar-bosna`, `skiareal-sachty-vlek`, `jablonec-nad-jizerou-kamenec-1`, `knezice` (all served at `https://cams-1.netair.net/<slug>/index.m3u8`).
- **Jeseníky – Additional WebCamLive cameras (`media.webcamlive.cz`):** `cam913` (Praděd – main entrance), `cam559` / `cam564` (Červenohorské sedlo), `cam417` (Ramzová), `cam552` / `cam553` (Skicentrum Miroslav, Lipová-lázně).

---

## Primary-Source HTTP & Playlist Evidence

### 1. NETAIR Flussonic (`cams-1.netair.net`) — Krkonoše

Observed response for `https://cams-1.netair.net/nhr-rokytnice-nad-jizerou-lysa-hora/index.m3u8` with `Origin: https://example.com`:

```http
HTTP/2 200
access-control-allow-origin: *
cache-control: no-cache
content-type: application/vnd.apple.mpegurl
server: Streamer 26.11
```

```m3u8
#EXTM3U
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=1270000,BANDWIDTH=1590000,RESOLUTION=3840x2160,FRAME-RATE=20.000,CODECS="avc1.4d0033",CLOSED-CAPTIONS=NONE
tracks-v1/mono.ts.m3u8
```

- **Two-pass live check (13 s apart):**
  - Lysá hora: `#EXT-X-MEDIA-SEQUENCE` `50749 → 50751`, segment `2026/12/06/14/57/39-07988.ts → 2026/12/06/14/57/55-07989.ts`, segment HTTP `200`, `ACAO: *`.
  - Dvoračky panorama: `52768 → 52770` (`3840x2160`), `ACAO: *`.
  - Černý Důl: `54269 → 54271` (`1920x1080`), `ACAO: *`.
  - Paseky nad Jizerou: `61292 → 61295` (`2560x1440`), `ACAO: *`.
  - Šachty: `52769 → 52772` (`3840x2160`), `ACAO: *`.
- **Tokens:** None. Static, human-readable URLs.

### 2. WebCamLive.cz Ant Media Server (`media.webcamlive.cz`) — Jeseníky & Beskydy

Observed response for `https://media.webcamlive.cz/webcamlive/streams/cam512.m3u8` with `Origin: https://example.com`:

```http
HTTP/2 200
access-control-allow-origin: *
cache-control: max-age=0
content-type: application/vnd.apple.mpegurl
server: Caddy
```

```m3u8
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:3717
#EXTINF:1.800000,
#EXT-X-PROGRAM-DATE-TIME:2026-12-06T14:51:38.926+0000
cam512000003717.ts
```

- **Two-pass live check (13 s apart):**
  - Praděd (`cam547`): `215048 → 215057`, segment HTTP `200`, `ACAO: *`.
  - Červenohorské sedlo (`cam815`): `157267 → 157275`, segment HTTP `200`, `ACAO: *`.
  - Ramzová (`cam131`): `39687 → 39692`, segment HTTP `200`, `ACAO: *`.
  - Filipovice (`cam911`): `47118 → 47123`, segment HTTP `200`, `ACAO: *`.
  - Branná (`cam512`): `3889 → 3898`, segment HTTP `200`, `ACAO: *`.
  - Rejvíz (`cam800`): `130706 → 130712`, segment HTTP `200`, `ACAO: *`.
  - Bílá (`cam224`): `437288 → 437295`, segment HTTP `200`, `ACAO: *`.
  - Karolinka (`cam48`): `14573 → 14577`, segment HTTP `200`, `ACAO: *`.
- **Tokens:** None. Note that out of 146 mountain cameras listed on `www.webcamlive.cz`, only ~20 have live Ant Media HLS streams on `media.webcamlive.cz`; the rest (including all listed Orlické hory, Jizerské hory, Šumava, and Krušné hory cameras on `webcamlive.cz`) return `404` and are snapshot-only.

### 3. MyCrony (`stream.mycrony.cz`) — Krušné hory (Klínovec)

Observed response for `https://stream.mycrony.cz/webcam/klinovec_ptz4_jach.m3u8` with `Origin: https://example.com`:

```http
HTTP/1.1 200 OK
Server: Apache/2.4.54 (Debian)
Access-Control-Allow-Origin: *
Content-Type: application/vnd.apple.mpegurl
```

```m3u8
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA-SEQUENCE:319
#EXT-X-TARGETDURATION:13
#EXTINF:8.324333,
https://stream.mycrony.cz/webcam/klinovec_ptz4_jach_009.ts
```

- **Two-pass live check (13 s apart):**
  - `klinovec_ptz4_jach.m3u8`: `339 → 341`, segment `_008.ts → _000.ts`, segment HTTP `200`, `ACAO: *`.
  - `premostena.m3u8`: `339 → 341`, segment `_008.ts → _000.ts`, segment HTTP `200`, `ACAO: *`.
- **Tokens:** None. Ring-buffered `.ts` segment filenames (`000`–`009`) with advancing `#EXT-X-MEDIA-SEQUENCE`.

### 4. RETE CDN (`cdn.rete.cz`) — Krušné hory (Boží Dar – Novako)

Observed response for `https://cdn.rete.cz/novakoSKI-bozak-areal.m3u8` with `Origin: https://example.com`:

```http
HTTP/1.1 200 OK
Server: nginx/1.28.3 (Ubuntu)
Content-Type: application/vnd.apple.mpegurl
Access-Control-Allow-Origin: *
```

```m3u8
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:57534
#EXTINF:6.000000,
novakoSKI-bozak-areal-20261206-1796568805.ts
```

- **Two-pass live check (13 s apart):** `57568 → 57571`, segment HTTP `200`, `ACAO: *`.
- **Tokens:** None.

### 5. SmartCams / Livebox (`kliny.e.smartcams.cz`) — Krušné hory (Klíny)

Observed response for `https://kliny.e.smartcams.cz/smartcam-kliny/2.smil/playlist.m3u8` with `Origin: https://example.com`:

```http
HTTP/1.1 302 Moved Temporarily
Server: openresty/1.31.9.1
Location: https://kliny.e.smartcams.cz/smartcam-kliny/8a0ec2d5f42c70f9a8e7410203dc65f1/2.smil/playlist.m3u8
Access-Control-Allow-Origin: *

HTTP/1.1 200 OK
Content-Type: application/vnd.apple.mpegurl
Access-Control-Allow-Origin: *
```

```m3u8
#EXTM3U
#EXT-X-VERSION:3
#EXT-X-STREAM-INF:BANDWIDTH=1568768,CODECS="avc1.4d001e",RESOLUTION=854x480
chunklist_b1568768.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2592768,CODECS="avc1.4d001f",RESOLUTION=1280x720
chunklist_b2592768.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=851968,CODECS="avc1.42001e",RESOLUTION=640x360
chunklist_b851968.m3u8
```

- **Two-pass live check (13 s apart):**
  - Camera 2 (`2.smil`): `299428175 → 299428178`, segment HTTP `200`, `ACAO: *`.
  - Camera 1 (`1.smil`): `299428173 → 299428176`, segment HTTP `200`, `ACAO: *`.
- **Token / redirect behavior:** The stable URL redirects via HTTP `302` (with `ACAO: *`) to a per-request session hash path. `hls.js` follows `302` redirects and resolves relative variant/segment URLs against the post-redirect URL automatically.

### 6. IPCamLive (`g0.ipcamlive.com`) — Šumava (Lipno)

Observed response for `https://g0.ipcamlive.com/player/player.php?alias=5afd345fa07a3` with `Referer: https://example.com/`:

```http
HTTP/2 200
content-type: text/html; charset=UTF-8
server: cloudflare
cache-control: no-store, no-cache, must-revalidate
```

- **Headers:** No `X-Frame-Options` header; no `Content-Security-Policy` header.
- **Embedded player JS state:** `var domainlockenabled = 0;`, `var address = 'http://s110.ipcamlive.com/';`, `var streamid = '6eavudhnfey1bztrr';` + per-session `token`.
- **Underlying stream liveness check (6 s apart):** `https://s110.ipcamlive.com/streams/6eavudhnfey1bztrr/stream.m3u8?token=...` advanced `#EXT-X-MEDIA-SEQUENCE` `445781 → 445788` with no `#EXT-X-ENDLIST`. Because the session token rotates per page load, this spot must use the `iframe` adapter rather than a static `.m3u8`.

---

## Excluded, Offline, or Uncovered Candidates (Documented Evidence)

To avoid re-investigating dead ends, the following inspected mountain sources were explicitly ruled out:

| Range | Location / Portal | Observed Technology / Failure Mode | Reason Excluded |
| :--- | :--- | :--- | :--- |
| **Orlické hory** | Ski centrum Deštné (`skicentrumdestne.cz/webcams`) | 4× YouTube Live embeds (`youtube.com/embed/...`) | YouTube excluded in v1 |
| **Orlické hory** | Skicentrum Říčky (`skiricky.cz/online-kamery`) | HolidayInfo MP4 clip + static JPEGs (`kamery.ttnet.cz`) | Recorded clips / snapshots |
| **Orlické hory** | Horský resort Buková hora (`skibukovka.cz/cz/novinky/kamery`) | Hidden `<div style="display: none">` with 8 SmartCams UUIDs; `json2.smartcams.cz` returns `Active: false, "Player doesn't exists!"` | Decommissioned |
| **Orlické hory** | Ski Čenkovice (`skicenkovice.cz/webkamery`) | `rtsp.me/embed/43hB88Eb/` and `Y22Kt2KD/` | Third-party RTSP.ME iframe (not direct HLS or IPCamLive) |
| **Orlické hory** | WebCamLive.cz (8 cameras: Říčky, Buková hora, Suchý vrch, etc.) | HTTP `404` on `media.webcamlive.cz/webcamlive/streams/cam*.m3u8` | Snapshot-only |
| **Jizerské hory** | Skiaréna Jizerky (`skijizerky.cz` — Tanvaldský Špičák, Severák) | HolidayInfo MP4 clips (`/cams_video/2102.mp4`, etc.) | Recorded clips |
| **Jizerské hory** | Skiareál Ještěd (`skijested.cz/skiareal/areal/webkamery`) | HolidayInfo MP4 clip (`camid=2101`) + TMR JPEGs | Recorded clips / snapshots |
| **Jizerské hory** | Skiareál Černá Říčka (`cerna-ricka.cz`) | YouTube Live embed (`youtube.com/embed/1NkhE_HeT94`) | YouTube excluded in v1 |
| **Jizerské hory** | WebCamLive.cz (6 cameras: Bedřichov, Smědava, Jizerka, Rejdice) | HTTP `404` on `media.webcamlive.cz` | Snapshot-only |
| **Šumava** | Lipno Ski (`lipno.info`), Zadov (`lazadov.cz`), Šumava.eu | HolidayInfo MP4 clips (`exports.holidayinfo.cz`), YouTube Live, or static JPEGs (`camdata.sumava.eu`) | Recorded clips / YouTube / snapshots |
| **Beskydy** | Ski areál Severka Dolní Lomná (`media.webcamlive.cz/.../cam699.m3u8`) | HTTP `200`, `ACAO: *`, but `#EXT-X-MEDIA-SEQUENCE` stalled at `11338 → 11338` over 13 s (timestamp 8 min behind) | Stalled / intermittent during verification |
| **Beskydy** | Pustevny (`pustevny.cz/webkamery/`), Kohútka (`kohutka.cz/kamery/`) | HolidayInfo MP4 clips + `streaming.hvfree.net` JPEGs | Recorded clips / snapshots |
| **Beskydy** | Ski areál Mosty u Jablunkova (`skimosty.cz`) | Legacy `58fb4d0e87234.streamlock.net/.../cam227.stream/playlist.m3u8` | Connection timed out / unreachable |
| **Králický Sněžník / Jeseníky** | Dolní Morava – Větrný vrch (`dolnimorava-apartmany.cz`) | IPCamLive aliases `arealvetrnyvrch`, `avvsjezdovka` | Landing page has `X-Frame-Options: SAMEORIGIN`; `g0.ipcamlive.com/player/player.php?alias=...` returned generic landing title without `streamid`/`token` |

---

## Coverage Assessment & Recommendation for v1 (Question #3)

### Range-by-Range Coverage Scorecard

| Mountain Range | Verified `hls` Spots | Verified `iframe` (IPCamLive) Spots | Assessment |
| :--- | :-: | :-: | :--- |
| **Krkonoše** | 5 primary (+7 extra on NetAir) | 0 | **Excellent** — up to 4K (`3840x2160`) panoramas (Lysá hora, Dvoračky, Černý Důl, Paseky, Šachty). |
| **Jeseníky** | 4 primary (+6 extra on WebCamLive) | 0 | **Excellent** — Praděd summit (1491 m), Červenohorské sedlo, Ramzová, Filipovice, Branná, Rejvíz. |
| **Krušné hory** | 4 primary (+3 extra) | 0 | **Strong** — 3 independent operators covering Klínovec summit (1244 m), Boží Dar (1028 m), and Klíny. |
| **Beskydy** *(incl. Javorníky)* | 1 single-cam (Karolinka) + 1 quad (Bílá) | 0 | **Fair / Thin** — working live HLS exists, but lacks high-ridge views like Lysá hora or Pustevny. |
| **Šumava** | 0 | 1 (Lipno) | **Minimal** — only Lipno (730 m) via IPCamLive; no high-altitude Šumava ridge streams. |
| **Orlické hory** | 0 | 0 | **Uncovered** — dominated by YouTube Live (Deštné) and HolidayInfo MP4 (Říčky). |
| **Jizerské hory** | 0 *(Paseky sits on the Krkonoše/Jizerské border)* | 0 | **Uncovered** — dominated by HolidayInfo MP4 (Skiaréna Jizerky, Ještěd) and YouTube Live (Černá Říčka). |

### Honest Caveats & Risks

1. **No explicit open redistribution license on third-party HLS hosts:** Although NETAIR, WebCamLive.cz, MyCrony, RETE, and SmartCams all serve `Access-Control-Allow-Origin: *` without authentication, none publish an open-data license explicitly granting third-party redistribution. For a personal or low-traffic showcase app, attribution + backlink to the operator is good citizenship; before any public launch with meaningful traffic, operators (especially NETAIR and WebCamLive.cz, which supply the bulk of the catalog) should be contacted for permission, and the client must handle `403`/`404`/stalled playlists gracefully by skipping to the next `Spot`.
2. **IPCamLive fragility:** Lipno (`5afd345fa07a3`) works today (`domainlockenabled = 0`), but the camera owner can enable Domain Lock at any time without notice. In addition, cross-origin `<iframe>` playback blocks `<canvas>` pixel inspection, so night-mode skipping for IPCamLive spots must rely on solar-elevation calculations from GPS coordinates.
3. **Seasonal / operational uptime:** Ski-resort cameras occasionally stall (as observed with Severka `cam699`) or go offline outside winter season. The player loop should detect stalled HLS playback (e.g., unchanged media sequence / buffer stall timeout) and advance automatically.

### Recommendation for v1

**Direct HLS + IPCamLive IS viable for a satisfying v1 Czech mountain tour**, and is arguably a **better user experience** than YouTube Live for the ČT Sport Panorama format:
- **14 verified direct HLS spots + 1 IPCamLive spot** span 5 of the 7 Czech mountain ranges, including iconic high-altitude viewpoints (Praděd 1491 m, Lysá hora Krkonoše 1312 m, Klínovec 1244 m, Dvoračky 1140 m, Boží Dar 1028 m, Červenohorské sedlo 1013 m).
- All 14 direct HLS spots play cleanly in a chromeless `<video>` element via `hls.js` with `Access-Control-Allow-Origin: *`, avoiding YouTube's overlays, ads, and rotating `videoId`s, and even allowing `<canvas>` brightness sampling for dark-frame detection.
- **Accept the v1 geographic gap transparently:** Omit Orlické hory and Jizerské hory in v1 (or note Paseky nad Jizerou as Western Krkonoše / Jizerské border). If full 7-range coverage becomes a hard requirement later, adding YouTube Live in v2 immediately unlocks Deštné (Orlické hory) and Černá Říčka (Jizerské hory).

---

## Primary Sources

1. **NETAIR, s.r.o. (`krkonose-online.com` / `cams-1.netair.net`)** — Homepage `https://krkonose-online.com/` and live Flussonic HLS manifests (`nhr-rokytnice-nad-jizerou-lysa-hora`, `dvoracky-panorama`, `cerny-dul-lanovka`, `paseky-nad-jizerou-vlek-lanovka`, `skiareal-sachty-petruskovy-vrchy`).
2. **WebCamLive.cz (`www.webcamlive.cz` / `media.webcamlive.cz`)** — Regional directories (`beskydy/14`, `javorniky/24`, `jeseniky/13`, `jeseniky-ms/79`, `jizerske-hory/56`, `krkonose/11`, `krusne-hory/54`, `orlicke-hory/57`, `sumava/16`) and live Ant Media Server HLS manifests (`cam547`, `cam815`, `cam131`, `cam911`, `cam512`, `cam800`, `cam48`, `cam224`, `cam699`).
3. **Skiareál Klínovec / MyCrony (`klinovec.cz` / `stream.mycrony.cz`)** — `https://klinovec.cz/zive-vysilani-webkamer/` and live HLS manifests (`klinovec_ptz4_jach.m3u8`, `premostena.m3u8`, `hugopark.m3u8`, `miniareal.m3u8`).
4. **Skiareál Novako Boží Dar / RETE internet (`novako-ski.cz` / `cdn.rete.cz`)** — `https://www.novako-ski.cz/zima/info/#web-kamera` and `https://cdn.rete.cz/novakoSKI-bozak-areal.m3u8`.
5. **Sport areál Klíny / SmartCams (`kliny.cz` / `json2.smartcams.cz` / `kliny.e.smartcams.cz`)** — `https://kliny.cz/webkamery/`, player configs (`955ea144-9de9-4d4d-88f6-9f7ee2f7fd30`, `e5d25e9e-3690-49c8-b251-6aad142beaa6`), and adaptive HLS manifests (`1.smil/playlist.m3u8`, `2.smil/playlist.m3u8`).
6. **Lipno Servis / IPCamLive (`lipno.info` / `g0.ipcamlive.com`)** — `https://www.lipno.info/webkamery-na-lipne.html` and `https://g0.ipcamlive.com/player/player.php?alias=5afd345fa07a3`.
7. **ČHMÚ Open Data (`opendata.chmi.cz`)** — Station and element metadata `https://opendata.chmi.cz/meteorology/climate/now/metadata/meta1-20261206.json` and `meta2-20261206.json` (CC BY 4.0).
8. **Inspected excluded resort pages** — `skicentrumdestne.cz/webcams`, `skiricky.cz/online-kamery`, `skibukovka.cz/cz/novinky/kamery`, `skicenkovice.cz/webkamery`, `skijizerky.cz/cs/zima/webkamery`, `skijested.cz/skiareal/areal/webkamery`, `cerna-ricka.cz`, `pustevny.cz/webkamery/`, `kohutka.cz/kamery/`, `skimosty.cz`, `dolnimorava-apartmany.cz`.
