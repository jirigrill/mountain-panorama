# ČT Panorama: Broadcast Roster, Video Sources, and Cross-Reference with `src/catalog.ts`

- **Verification date:** 2026-12-21
- **Scope:** Primary-source investigation of Česká televize's *Panorama* broadcast (including the 2026-12-21 morning episode), Sitour / Holidayinfo's winter camera roster and video delivery formats, first-party Czech webcam operators, and cross-reference against [src/catalog.ts](../../src/catalog.ts).

---

## Executive Summary

1. **Today's morning ČT Panorama broadcast (2026-12-21) is published on iVysílání, but without a spot list.**
   - Episode `226471290280709` ("21. prosince 08:00") aired live (`L`, `HD`) on **ČT sport** at **08:00 CET** (`2026-12-21T07:00:00.000Z`), ran **23 min 26 s** (`1406 s`, listed as `24 minut` in the TV schedule), and was published to iVysílání at `2026-12-21T07:27:35.000Z` (`isPlayable: true`, `expires: null`).
   - Česká televize does **not** publish a per-episode spot roster or chapter index (`description: null`, `indexes: []`); only the generic show tagline (`"Aktuální povětrnostní zpravodajství pohledem panoramatických kamer."`) is exposed in page metadata.
2. **Sitour / Holidayinfo exposes the exact TV-broadcast camera roster via `_has_tvbroadcast: 1`.**
   - Holidayinfo's winter camera map (`holidayinfo.cz/cs/mapcams`) lists **90 mapspots** (88 unique locations), of which **50 unique locations** host **83 unique active panoramic video cameras** (`_has_video: 1`, `camactive: 1`).
   - Exactly **42 unique cameras** across **13 regions** carry the **`_has_tvbroadcast: 1`** flag used for Sitour's TV broadcast pipeline (ČT Panorama / HbbTV Panorama TV). This includes non-mountain city/attraction spots (Praha – Kavčí hory, Hradec Králové, Humpolec – Centrum Bernard, Prostějov). Cross-border Feratel resorts **Hochficht** (Austria) and **Fichtelberg** (Germany) appear on Holidayinfo's winter map under Šumava and Krušné hory respectively, but are **not** flagged `_has_tvbroadcast: 1`.
3. **Holidayinfo / Sitour serves recorded 40-second looping 1080p MP4 sweeps, NOT live HLS.**
   - Individual panoramic cameras on `holidayinfo.cz` are served via `https://holidayinfo.cz/hol3_data.php?type=camvideo&ext=mp4&camid=<id>&dt=<YYYYMMDDHHMMSS>` as **40.0 s H.264/AVC MP4 clips (1920×1080, 25 fps, ~687 kbps, video-only, ~3.3 MB)** refreshed every ~10–30 minutes.
   - The endpoint returns `HTTP 200` / `206 Partial Content` (`Accept-Ranges: bytes`) with **`Access-Control-Allow-Origin: *`** and requires a `dt` query parameter (omitting `dt` returns `404`). `ext=webm` returns `200 text/html` (non-video).
   - Holidayinfo's own Panorama TV page (`holidayinfo.cz/cs/sitourtv`) points to an unresolvable legacy iframe host (`m.devel2.holidayinfo.cz`), and Sitour's linked YouTube live stream (`youtube.com/watch?v=nL-49DIj1iY`) is currently `UNPLAYABLE` (`isLiveNow: false`).
4. **Cross-reference with `src/catalog.ts` (14 live HLS Spots across 4 regions):**
   - Only **4 of 14** catalog spots directly match a `_has_tvbroadcast: 1` resort (Rokytnice n. J., Klínovec, Praděd, Ramzová), and **7 mountain regions** featured on ČT Panorama are completely absent from `src/catalog.ts` (**Šumava**, **Jizerské hory**, **Ještědský hřbet**, **Orlické hory**, **Králický Sněžník**, **Javorníky**, **Česká Sibiř / Monínec**), along with flagship Krkonoše and Beskydy spots (Sněžka, Špindlerův Mlýn, Pec pod Sněžkou, Černá hora, Harrachov, Pustevny, Bílá).
   - Direct probing of official resort pages and 18 WebCamLive.cz camera pages across these missing regions confirmed that most resorts embed Holidayinfo MP4s/YouTube and most WebCamLive.cz cameras in those regions are **JPEG snapshots only** (`camera_image.php`, with `cam<id>.m3u8` returning `404`). Covering the missing ČT Panorama regions reliably under the current HLS-only invariant is severely constrained by upstream availability.

---

## 1. Today's Morning ČT Panorama Broadcast (2026-12-21)

Verified directly against Česká televize's public SSR pages (`__NEXT_DATA__` and TV schedule HTML) on **2026-12-21**:

| Field | Verified Value | Primary Source |
| :--- | :--- | :--- |
| Show ID / Slug | `10215161238` / `10215161238-panorama` | `https://www.ceskatelevize.cz/porady/10215161238-panorama/` |
| Episode IDEC | `226471290280709` | `https://www.ceskatelevize.cz/porady/10215161238-panorama/226471290280709/` |
| Episode Title | `21. prosince 08:00` | Same |
| Channel | **ČT sport** | `https://www.ceskatelevize.cz/porady/10215161238-panorama/dily/` |
| First Broadcast | `2026-12-21T07:00:00.000Z` (08:00 CET) | `https://www.ceskatelevize.cz/porady/10215161238-panorama/226471290280709/` |
| Schedule Slot | `08:00`, `24 minut`, flags `L` (Živě), `T` (Titulky) | `https://www.ceskatelevize.cz/tv-program/21.12.2026/` |
| Actual Duration | `1406` s (23 min 26 s; `durationText: "24 min"`) | `https://www.ceskatelevize.cz/porady/10215161238-panorama/226471290280709/` |
| iVysílání Upload | `2026-12-21T07:27:35.000Z` (`isPlayable: true`, `expires: null`) | Same |
| Technical Flags | `HD` (Ve vysokém rozlišení), `]D[` (Duální zvuk), `T` (Titulky) | Same |
| Published Spot List / Chapters | **None** (`description: null`, `indexes: []`) | Same |
| Generic Description | `"Aktuální povětrnostní zpravodajství pohledem panoramatických kamer."` | Same |
| Next Scheduled Episode | `226471290280711` — `22. prosince 08:10` (`1210` s / `21 min`) | Same |

### Recent Broadcast Cadence (Verified on `dily/` page, 2026-12-21)

On `https://www.ceskatelevize.cz/porady/10215161238-panorama/dily/` (`playableEpisodeCount: 5589`), *Panorama* airs daily on **ČT sport** around **07:35–08:25 CET** (15–32 minutes), with occasional midday editions (~12:05 CET on 15 and 16 December 2026). No ČT2 slot appeared in the `2026-12-21` TV schedule (`https://www.ceskatelevize.cz/tv-program/21.12.2026/`).

---

## 2. Official ČT Panorama / Sitour / Holidayinfo Winter Roster

According to Sitour Česká republika's product page (`https://www.sitour.cz/cs/produkt/panorama-tv-1`, verified 2026-12-21), Sitour operates the panoramic camera network distributed to **ČT Sport**, **HbbTV**, **Holidayinfo.cz**, **Feratel.com**, and **YouTube**.

### Inventory Summary (`holidayinfo.cz/cs/mapcams` & `holidayinfo.cz/cs/camera/<alias>`, verified 2026-12-21)

- **Total winter mapspots:** 90 entries (88 unique aliases; `praha` and `bernard` appear twice in `reg=11`).
  - `spottype: "img"` (static webcams only): 38 spots
  - `spottype: "both"` (panoramic video + static webcams): 30 spots
  - `spottype: "video"` (panoramic video only): 22 spots
- **Unique spots with active panoramic video cameras (`locvideocams > 0`):** 50 spots hosting **83 unique active video cameras** (`camactive: 1`, `_has_video: 1`).
- **Cameras flagged `"_has_tvbroadcast": 1`:** **42 unique cameras** (45 spot-camera entries before deduplicating shared cameras: `2104`/`2113` appear on both `medvedin` and `svpetr`, and `2168` appears on both `pec` and `boborelaxpec`).

### Complete `_has_tvbroadcast: 1` Camera Roster by Region (Verified 2026-12-21)

All camera IDs, names, elevations, and `lastdt` timestamps below were extracted directly from `https://holidayinfo.cz/cs/camera/<alias>` on 2026-12-21 (~17:30–18:30 CET):

| Region (`reg` ID) | Resort / Spot (`alias`) | Cam ID | Camera Name | Elev. (m) | Latest Clip (`lastdt`, CET) |
| :--- | :--- | :--- | :--- | ---: | :--- |
| **Jizerské hory** (`1`) | Ski areál Tanvaldský Špičák (`tspicak`) | `2102` | Tanvaldský Špičák II – spodní stanice | 605 | `2026-12-21 18:21:46` |
| **Jizerské hory** (`1`) | Ski areál Tanvaldský Špičák (`tspicak`) | `2184` | Tanvaldský Špičák I – spodní stanice | 550 | `2026-12-21 18:18:45` |
| **Krkonoše** (`2`) | Sportovní areál Harrachov (`harr`) | `2138` | Harrachov | 715 | `2026-12-21 18:22:34` |
| **Krkonoše** (`2`) | Nahoru Resort Rokytnice (`rokytnicenj`) | `2103` | Rokytnice nad Jizerou | 860 | `2026-12-21 18:21:02` |
| **Krkonoše** (`2`) | Skiareál Benecko (`benecko`) | `2175` | Benecko | 865 | `2026-12-21 18:18:07` |
| **Krkonoše** (`2`) | Skiareál Špindlerův Mlýn (`svpetr`/`medvedin`) | `2104` | Svatý Petr | 720 | `2026-12-21 18:22:08` |
| **Krkonoše** (`2`) | Skiareál Špindlerův Mlýn (`medvedin`/`svpetr`) | `2113` | Medvědín | 1235 | `2026-12-21 18:23:21` |
| **Krkonoše** (`2`) | SkiResort Černá hora – Pec (`chora`) | `2116` | Černá hora | 1260 | `2026-12-21 18:17:25` |
| **Krkonoše** (`2`) | SkiResort Černá hora – Pec (`chora`) | `2137` | Hofmanky | 1050 | `2026-12-21 18:25:39` |
| **Krkonoše** (`2`) | SkiResort Černá hora – Pec (`pec`) | `2105` | Pec pod Sněžkou – Zahrádky | 900 | `2026-12-21 18:17:31` |
| **Krkonoše** (`2`) | SkiResort Černá hora – Pec (`pec`) | `2150` | Pec pod Sněžkou I. | 1200 | `2026-12-21 18:24:43` |
| **Krkonoše** (`2`) | SkiResort Černá hora – Pec (`pec`/`boborelaxpec`) | `2168` | Pec pod Sněžkou II. / Relax park | 800 | `2026-12-21 18:23:31` |
| **Krkonoše** (`2`) | Lanová dráha Sněžka (`ldsnezka`) | `2187` | Sněžka – horní stanice | 1603 | `2026-12-21 18:23:18` |
| **Krkonoše** (`2`) | SKiMU Malá Úpa (`mupa`) | `2012` | U Kostela – horní stanice | 1160 | `2026-12-21 18:00:39` |
| **Krkonoše** (`2`) | Areál Mladé Buky (`mbuky`) | `2084` | Mladé Buky | 600 | `2026-12-21 18:24:55` |
| **Orlické hory** (`3`) | Skicentrum Deštné v O.h. (`destne_voh`) | `2117` | Deštné v Orlických horách | 740 | `2026-12-21 18:25:31` |
| **Orlické hory** (`3`) | Ski centrum Říčky v O.h. (`ricky_voh`) | `2141` | Říčky v Orlických horách | 752 | `2026-12-21 18:26:38` |
| **Orlické hory** (`3`) | Horský resort Buková hora (`cervena_voda`) | `2118` | Horský resort Buková hora | 600–1000 | `2026-12-21 18:16:33` |
| **Jeseníky** (`4`) | Bonera Ramzová (`ramz`) | `2079` | Ramzová Čerňava | 1068 | `2026-12-21 18:22:56` |
| **Jeseníky** (`4`) | Ski areál Praděd – Figura (`praded`) | `2124` | Praděd | 1491 | `2026-12-21 17:50:00` |
| **Jeseníky** (`4`) | Ski areál Kouty nad Desnou (`kouty_nd`) | `2142` | Kouty nad Desnou | 1100 | `2026-12-21 18:14:31` |
| **Jeseníky** (`4`) | Skiareál Kopřivná (`koprivna`) | `2120` | Kopřivná – spodní stanice | 700 | `2026-12-21 18:27:45` |
| **Jeseníky** (`4`) | Skiareál Kopřivná (`koprivna`) | `2178` | Kopřivná – horní stanice | 890 | `2026-12-21 18:14:19` |
| **Beskydy** (`5`) | Lyžařské středisko Pustevny (`pustevny`) | `2121` | Pustevny | 1024 | `2026-12-21 18:00:20` |
| **Beskydy** (`5`) | SKI Bílá (`bila`) | `2123` | Ski Bílá | 585 | `2026-12-21 18:22:56` |
| **Šumava** (`6`) | Lyžařský areál Zadov (`zadov`) | `2106` | Zadov – Kobyla, rozhledna | 1099 | `2026-12-21 18:13:26` |
| **Šumava** (`6`) | Skiareál Lipno (`kramolin`) | `2115` | Lipno – Yetti | 760 | `2026-12-21 17:55:58` |
| **Šumava** (`6`) | Skiareál Lipno (`kramolin`) | `2176` | Jezerní | 740 | `2026-12-21 18:00:32` |
| **Krušné hory** (`7`) | Skiareál Klínovec (`klinovec`) | `2107` | LD Dámská spodní stanice | 1008 | `2026-12-21 17:54:18` |
| **Krušné hory** (`7`) | Skiareál Plešivec (`plesivec`) | `2129` | Plešivec | 1020 | `2026-12-21 17:53:55` |
| **Javorníky** (`9`) | Ski centrum Kohútka (`kohutka`) | `2122` | Kohútka | 913 | `2026-12-21 17:59:31` |
| **Králický Sněžník** (`17`) | Horský resort Dolní Morava (`dolmor`) | `2119` | Sjezdovka Slamník | 1116 | `2026-12-21 18:25:55` |
| **Králický Sněžník** (`17`) | Kraličák (`kralicak`) | `2144` | Kraličák | 620 | `2026-12-21 17:57:09` |
| **Králický Sněžník** (`17`) | Kraličák (`kralicak`) | `2158` | Kraličák II | 870 | `2026-12-21 18:22:45` |
| **Ašsko / Z. Čechy** (`21`) | Město Aš – vrch Háj (`mestoas`) | `2171` | Aš – Sportovní areál | 750 | `2026-12-21 18:01:43` |
| **Česká Sibiř** (`25`) | Nahoru Resort Monínec (`moninec`) | `2074` | Bobovka Monínec | 600 | `2026-12-21 17:57:31` |
| **Česká Sibiř** (`25`) | Nahoru Resort Monínec (`moninec`) | `2185` | Monínec lanovka | 515 | `2026-12-21 18:27:33` |
| **Ještědský hřbet** (`28`) | Skiareál Ještěd (`jested`) | `2101` | Skalka – Horní stanice | 892 | `2026-12-21 18:20:08` |
| **Zajímavá místa / Cities** (`11`) | Praha – informační centrum (`praha`) | `2127` | Praha – Kavčí hory | 240 | `2026-12-12 23:02:57` |
| **Zajímavá místa / Cities** (`11`) | Infocentrum Hradec Králové (`hrkr`) | `2177` | Hradec Králové | 235 | `2026-12-21 18:26:03` |
| **Zajímavá místa / Cities** (`11`) | Návštěvnické centrum Bernard (`bernard`) | `2172` | Humpolec – Centrum Bernard | 525 | `2026-12-21 18:28:31` |
| **Zajímavá místa / Cities** (`11`) | Prostějov (`prostejov`) | `2182` | Náměstí T. G. Masaryka | 230 | `2026-12-21 18:17:38` |

### Notable Active Holidayinfo Video Cameras *Without* `_has_tvbroadcast: 1`

Holidayinfo also operates **41 additional active panoramic video cameras** (`camactive: 1`, `_has_video: 1`, no `_has_tvbroadcast` flag), including:
- **Cross-border Feratel resorts:**
  - **Skigebiet Hochficht (Austria, listed under Šumava `reg=6`):** `F5115` (Hochfichtbahn Bergstation, 1337 m), `F5116` (Hochficht, 1337 m), `F5118` (Skiarena Hochficht, 960 m).
  - **Skigebiet am Fichtelberg (Germany, listed under Krušné hory `reg=7`):** `F3115` (Oberwiesenthal – Fichtelberg Skihang, 1008 m; stale `lastdt: 2026-12-03`).
- **Czech mountain resorts with active Holidayinfo video but no `_has_tvbroadcast` flag:**
  - **Šumava:** Železná Ruda – Špičák (`2134`, `2152`), Železná Ruda – Nad Nádražím (`2313`), Kvilda (`2166`), Lipno – Stezka korunami stromů (`2100`), Lipno Express (`2311`), Zadov (`2300`).
  - **Krkonoše:** Herlíkovice – Bubákov (`2149`, `2165`), Černý Důl (`2140`), Velká Úpa (`2064`), Svoboda nad Úpou (`2315`), Vysoké n. J. – Šachty (`2314`), Vítkovice Aldrov (`2160`), Špindlerův Mlýn – Horní Mísečky (`2111`), Hromovka (`2151`), Pláně (`2157`), plus `2301`/`2303`/`2304`/`2308`/`2310`.
  - **Jeseníky:** Červenohorské sedlo (`2153`), Filipovice (`2154`), Karlov pod Pradědem (`2136`).
  - **Králický Sněžník:** Dolní Morava – Sky Bridge 721 (`2163`), Sjezdovka B (`2164`), Velký a Malý Slon (`2169`), `2307`.
  - **Krušné hory:** Klínovec – Jáchymov spodní stanice (`2188`), Klínovec (`2302`).
  - **Cities (`reg=11`):** Karlovy Vary (`2179`).
  - **Vysočina (`reg=10`):** No panoramic video cameras (`locvideocams: 0`; static JPEGs only for Nové Město na Moravě, Olešnice, Hodonín u Kunštátu).

---

## 3. Video Sources, Formats, and Direct Browser Playback

### 3.1 Holidayinfo / Sitour Delivery Architecture

Verified via `curl` and `ffprobe` on **2026-12-21**:

- **Endpoint pattern** (from `holidayinfo.cz/cs/camera/<alias>` and `js/pws_hol3_cams.min.js`):
  - MP4 video: `https://holidayinfo.cz/hol3_data.php?type=camvideo&ext=mp4&camid=<camid>&dt=<YYYYMMDDHHMMSS>`
  - Poster image: `https://holidayinfo.cz/hol3_data.php?type=videoposter&camid=<camid>&dt=<YYYYMMDDHHMMSS>`
  - Partner resort embeds (observed on `https://www.pustevny.cz/webkamery/`): `https://exports.holidayinfo.cz/loc_cams_expvideo_lastvideofile.php?dc=<partner_token>&camid=<camid>&size=full&ext=mp4` (token-gated via `dc=`).
- **Observed media format (`camid=2101`, Ještěd — and `camid=F5116`, Hochficht):**
  - Container / Codec: **Progressive MP4 (`mov,mp4,...`), H.264/AVC**, video-only (no audio stream).
  - Resolution / Framerate / Bitrate: **1920×1080**, **25 fps**, **~687 kbps**, **duration = 40.00 s** (~3.3 MB per clip).
  - Nature of video: **Recorded looping panoramic pan/sweep**, updated roughly every 10–30 minutes (not a continuous live HLS stream).
- **HTTP & CORS behavior (tested with `Origin: https://example.com`):**
  - With `dt=<YYYYMMDDHHMMSS>` (exact `lastdt` or nearby timestamp such as `20261221182000`): **`HTTP/1.1 200 OK`**, `Content-Type: video/mp4`, `Accept-Ranges: bytes` (`HTTP/1.1 206 Partial Content` verified for `Range: bytes=0-1023`), **`Access-Control-Allow-Origin: *`**, `Cache-Control: max-age=0`.
  - Without `dt`: **`HTTP/1.1 404 Not found`**.
  - With `ext=webm`: **`HTTP/1.1 200 OK`** but `Content-Type: text/html; charset=UTF-8` (not valid WebM video).
  - Direct browser `<video>` playback works cross-origin (CORS `*` + Range requests), **but it is not HLS (`.m3u8`)** and requires supplying a valid `dt` timestamp and polling for clip refreshes.
- **Broken / offline Sitour live channels (verified 2026-12-21):**
  - `https://holidayinfo.cz/cs/sitourtv` embeds `https://m.devel2.holidayinfo.cz/vp_uniplay.php?lang=cs&playspec=playlist&playlist=pano_zima...` — `m.devel2.holidayinfo.cz` fails DNS resolution (`NXDOMAIN`), and `https://m.holidayinfo.cz/...` fails TLS hostname verification.
  - `https://www.youtube.com/watch?v=nL-49DIj1iY` ("Panorama – živé vysílání", linked from `https://www.sitour.cz/cs/produkt/panorama-tv-1`) reports `playabilityStatus.status: "UNPLAYABLE"`, `isLiveNow: false`.

### 3.2 Official Czech Ski Resort Webcam Pages (Verified 2026-12-21)

Direct HTTP inspection of official resort webcam pages confirms that almost all major Czech resorts rely on **Holidayinfo** and/or **YouTube**, rather than publishing unauthenticated HLS `.m3u8` URLs:

| Resort | Official URL Checked | Observed Video / Image Providers |
| :--- | :--- | :--- |
| Tanvaldský Špičák | `https://www.skijizerky.cz/cz/zima/skiareal-jizerky/webkamery/` | Holidayinfo |
| Sněžka (lanovka) | `https://www.snezkalanovka.cz/webkamera/` | Holidayinfo |
| SkiResort Černá hora – Pec | `https://www.skiresort.cz/webkamery/` | Holidayinfo, YouTube, Humlnet |
| Dolní Morava | `https://www.dolnimorava.cz/webkamery` | Holidayinfo, YouTube |
| Lipno | `https://www.lipno.info/webkamery.html` | Holidayinfo (`intmap.holidayinfo.cz`), YouTube |
| Plešivec | `https://skiarealplesivec.com/cs/webkamery` | Holidayinfo, YouTube |
| Monínec | `https://zima.moninec.cz/webkamery` | YouTube |
| Pustevny | `https://www.pustevny.cz/webkamery/` | Holidayinfo (`exports.holidayinfo.cz` MP4/JPG), YouTube, HVfree (`streaming.hvfree.net/pustevny.jpg` snapshot) |

*(Note: `humlnet.cz/cz/webkamery/` failed TLS handshake from this environment; `www.netair.net` and `www.mycrony.cz` have TLS hostname mismatches on their marketing sites while their streaming subdomains work; `www.smartcams.cz` returned HTTP 500.)*

### 3.3 First-Party Live HLS Operators vs. Missing ČT Panorama Regions

All 5 operators currently used in [src/catalog.ts](../../src/catalog.ts) were verified live on **2026-12-21**:

| Operator | Sample Verified Endpoint | HTTP Status | Content-Type | CORS (`ACAO`) | Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **NETAIR, s.r.o.** | `https://cams-1.netair.net/nhr-rokytnice-nad-jizerou-lysa-hora/index.m3u8` | `200` (`#EXTM3U`) | `application/vnd.apple.mpegurl` | `*` | Direct browser HLS works |
| **Mycrony** (Klínovec) | `https://stream.mycrony.cz/webcam/klinovec_ptz4_jach.m3u8` | `200` (`#EXTM3U`) | `application/vnd.apple.mpegurl` | `*` | Works in `curl`/browsers (incomplete chain in Python's strict CA store) |
| **Rete** (Boží Dar) | `https://cdn.rete.cz/novakoSKI-bozak-areal.m3u8` | `200` (`#EXTM3U`) | `application/vnd.apple.mpegurl` | `*` | Direct browser HLS works |
| **Smartcams** (Klíny) | `https://kliny.e.smartcams.cz/smartcam-kliny/2.smil/playlist.m3u8` | `200` (`#EXTM3U`) | `application/vnd.apple.mpegurl` | `*` | Direct browser HLS works |
| **WebCamLive.cz** | `https://media.webcamlive.cz/webcamlive/streams/cam547.m3u8` | `200` (`#EXTM3U`) | `application/vnd.apple.mpegurl` | `*` | Live HLS only on a subset of cameras |

**Critical finding on WebCamLive.cz coverage of missing regions:**
Probing **18 WebCamLive.cz camera pages** across Šumava (Zadov `898`, Kvilda `342`, Špičák–Pancíř `339`, Lipno `587`), Jizerské hory (Bedřichov `991`, Smědava `990`, Kořenov–Rejdice `873`), Orlické hory (Říčky `820`/`819`, Buková hora–Čenkovice `910`), Jeseníky (Kouty n. D. `993`), Beskydy (Pustevny `981`, Lysá hora `869`), and flagship Krkonoše spots (Sněžka `157`, Labská bouda `1033`, Špindlerův Mlýn–Sv. Petr `326`, Benecko/Žalý `861`, Harrachov `301`) on **2026-12-21** showed:
- **0 of 18** expose a live HLS stream (`media.webcamlive.cz/webcamlive/streams/cam<id>.m3u8` returned `404` on all 18; HTML contained `camera_image.php` periodic JPEG snapshots only).
- By contrast, the control page `https://www.webcamlive.cz/cs/webkamera/praded/547` confirmed `html_hls=True` and `cam547.m3u8` `200 OK (ACAO: *)`.

---

## 4. Cross-Reference with `src/catalog.ts` (14 Spots)

### Region-by-Region Comparison

| Region | ČT Panorama (`_has_tvbroadcast: 1`) Spots | Current `src/catalog.ts` Spots | Gap Assessment |
| :--- | :--- | :--- | :--- |
| **Krkonoše** | **13 cams** across 10 resorts: Harrachov, Rokytnice n. J., Benecko, Špindlerův Mlýn (Sv. Petr, Medvědín), Černá hora (+ Hofmanky), Pec pod Sněžkou (3 cams), Sněžka, Malá Úpa, Mladé Buky | **5 spots** (all Netair): Lysá hora (Rokytnice), Dvoračky, Černý Důl, Paseky n. J., Vysoké n. J. – Šachty | Only **Rokytnice** overlaps `_has_tvbroadcast: 1` (Černý Důl & Šachty have non-TV Holidayinfo video). Missing all eastern/central icons: **Sněžka, Špindlerův Mlýn, Pec, Černá hora, Harrachov, Benecko, Malá Úpa**. |
| **Krušné hory** | **2 cams**: Klínovec (LD Dámská), Plešivec | **4 spots**: Klínovec PTZ, Klínovec Přemostěná, Boží Dar – Novako, Klíny | **Klínovec** well covered (2 live HLS). Missing **Plešivec** (Holidayinfo + YouTube only). |
| **Jeseníky** | **5 cams** across 4 resorts: Praděd, Ramzová, Kouty n. D., Kopřivná (2 cams) | **4 spots** (all WebCamLive): Praděd, Červenohorské sedlo, Ramzová, Filipovice | Strong coverage: **Praděd** & **Ramzová** match `_has_tvbroadcast: 1`; Červenohorské sedlo & Filipovice are active Holidayinfo video spots. Missing **Kouty n. D.** & **Kopřivná**. |
| **Beskydy** | **2 cams**: Pustevny, Ski Bílá | **1 spot** (WebCamLive): Karolinka | **0 overlap** with `_has_tvbroadcast: 1` (Karolinka is in Vsetínské Beskydy / Javorníky area). Missing **Pustevny** & **Ski Bílá**. |
| **Šumava** | **3 cams**: Zadov (Kobyla), Lipno (Yetti, Jezerní) *(+ non-TV Špičák, Kvilda, Hochficht)* | **0 spots** | **Completely missing region.** Public live HLS not found on resort pages or WebCamLive. |
| **Jizerské hory** | **2 cams**: Tanvaldský Špičák (I & II) | **0 spots** | **Completely missing region.** Official site embeds Holidayinfo only. |
| **Ještědský hřbet** | **1 cam**: Ještěd (Skalka) | **0 spots** | **Completely missing region.** |
| **Orlické hory** | **3 cams**: Deštné v O.h., Říčky v O.h., Buková hora (Červená Voda) | **0 spots** | **Completely missing region.** |
| **Králický Sněžník** | **3 cams**: Dolní Morava (Slamník), Kraličák (2 cams) | **0 spots** | **Completely missing region.** Official Dolní Morava site embeds Holidayinfo + YouTube only. |
| **Javorníky** | **1 cam**: Kohútka | **0 spots** | **Completely missing region.** |
| **Česká Sibiř** | **2 cams**: Monínec (Bobovka, lanovka) | **0 spots** | **Completely missing region.** Official site embeds YouTube only. |
| **Ašsko / Z. Čechy** | **1 cam**: Aš – vrch Háj | **0 spots** | Minor border spot; absent. |
| **Cities / Attractions** | **4 cams**: Praha – Kavčí hory, Hradec Králové, Humpolec – Bernard, Prostějov | **0 spots** | Non-mountain promotional/city cams; likely out of scope for a mountain panorama viewer. |

### Architectural Takeaway for `mountain-panorama`

- Under the current HLS-only invariant (`AGENTS.md`: *"Live video is HLS-only via the injected `VideoSlot`/`VideoSlotFactory` seam"*), expanding to **Šumava, Jizerské hory, Ještěd, Orlické hory, Králický Sněžník, Pustevny, Sněžka, Špindlerův Mlýn, and Pec pod Sněžkou** is blocked by the fact that Sitour/Holidayinfo and the resorts themselves distribute those views primarily as **40-second looping 1080p MP4 panoramic sweeps** (`holidayinfo.cz/hol3_data.php`) or **YouTube embeds**, not unauthenticated `.m3u8` HLS streams.
- Because `holidayinfo.cz/hol3_data.php?type=camvideo&ext=mp4&camid=<id>&dt=<ts>` serves standard `H.264/AVC` MP4 with `Accept-Ranges: bytes` and `Access-Control-Allow-Origin: *`, supporting a recorded panoramic MP4 clip mode (if desired and subject to Sitour/Holidayinfo terms of use) is technically feasible in `<video>`, whereas keeping strict live HLS requires sourcing additional regional HLS operators beyond the 5 currently in `src/catalog.ts`.
