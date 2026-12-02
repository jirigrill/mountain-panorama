# Czech Mountain Live Video Stream Sources Research

**Issue:** [jirigrill/mountain-panorama#2](https://github.com/jirigrill/mountain-panorama/issues/2)  
**Blocks:** [#6 v1 Architecture](https://github.com/jirigrill/mountain-panorama/issues/6), [#8 Stream Switching & Night Mode Rules](https://github.com/jirigrill/mountain-panorama/issues/8)  
**Methodology:** Verified directly against primary sources (inspection of HTML/JS players, `curl -I` HTTP/CORS/iframe headers, official API documentation, and license terms).

---

## Summary (TL;DR)

1. **Most Czech mountain webcams (ČHMÚ, Horská služba, Humlnet, Šumava.eu, Webkamery.live, Panomax) are not live video streams**, but periodic JPEG snapshots (refreshed every 1–10 minutes) or timelapses.
2. **For a legal, purely client-side v1 without a custom backend, YouTube Live is the most suitable source of true live video** via the official IFrame Player API (`<iframe>`). It requires no API key for playback, avoids CORS issues, and is explicitly permitted by YouTube's Terms of Service.
3. **HolidayInfo / Sitour and Feratel** (the panoramic camera network known from *ČT Sport Panorama*) **do not provide a continuous HLS (`.m3u8`) live stream**, but periodically uploaded HD panoramic `.mp4` / `.webm` clips (refreshed every ~5–15 minutes). Moreover, this is a commercial B2B network — unauthorized redistribution of streams or partner exports violates the operator's terms.
4. **Windy Webcams API v3** is legal and covers hundreds of cameras in the Czech Republic, but requires an API key (`x-windy-api-key`), lacks open CORS (requiring a lightweight backend/proxy), expires free-tier tokens after 10–15 minutes, and most cameras only offer timelapses (`player.day`) rather than true live streams (`player.live`).
5. **Key impact on night mode (#8):** Because official embeds (YouTube Live, Windy, IPCamLive) run inside a cross-origin `<iframe>`, the browser cannot read pixels from them via `<canvas>` (CORS/tainted canvas). Darkness detection / night mode for iframe sources must rely on **astronomical sunrise/sunset calculations based on GPS coordinates** (or preview thumbnails where CORS permits), rather than video pixel analysis.

---

## Source Comparison Matrix

| Source | Protocol / Format | Browser Playback | Auth / URL Stability | CORS / Proxy | Terms of Service (ToS) | Czech Mountain Video Cameras & Reliability |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **YouTube Live** (local ISPs, ski resorts, CamStreamer) | Adaptive stream inside YT player | `<iframe>` (YouTube IFrame Player API) | Playback **without API key**; `videoId` changes on broadcast restart (only `embed/live_stream?channel=...` is stable for single-stream channels) | **Direct from client** (no proxy); cross-origin iframe blocks `<canvas>` | **Permitted** via official Embeddable Player (cannot hide branding, extract raw stream, or put behind a paywall) | ~20–50 active mountain streams (strongest in Krkonoše, e.g., `@HDinternetsro`); high CDN availability, medium `videoId` stability |
| **HolidayInfo / Sitour** (`holidayinfo.cz`, `exports.holidayinfo.cz`) | Periodic HD `.mp4` / `.webm` panoramic clips (5–15 min) | `<video>` or `<iframe>` (`camframe`) | Direct exports require a paid partner token `dc=` / `account=`; `camid` is stable | `exports.holidayinfo.cz` returns `Access-Control-Allow-Origin: *`; `camframe` has no `X-Frame-Options` | **Commercial / restrictive** — requires a license agreement with Sitour; hotlinking third-party partner exports violates ToS | ~50–80+ mountain video cameras (broadest coverage in CZ: Krkonoše, Šumava, Jeseníky, Beskydy, Krušné hory, Dolní Morava); 99%+ in season |
| **Feratel** (`feratel.com`, `stsfc001.feratel.com`) | Periodic HD `.mp4` panoramic clips (~40 MB, same network as HolidayInfo) | `<video>` | No auth on the verified internal endpoint (`camId` matches HolidayInfo, e.g., `2116`), but it is not a public API | **Missing `Access-Control-Allow-Origin`** (`<video>` plays, `<canvas>` is blocked) | **Commercial / restrictive** — unusable for a public third-party app without a license | 4 Czech cameras directly syndicated on `feratel.com` (Medvědín, Černá hora, Dolní Morava, Praha); high availability |
| **Windy Webcams API v3** (`api.windy.com`) | REST JSON + embeddable `<iframe>` (`player.live`, `player.day`) | `<iframe>` (after fetching URL from API) | **Requires API key** (`x-windy-api-key`); tokens expire after 10–15 min (Free) / 24 h (Pro) | **Requires backend/proxy** (no CORS on API + API key protection) | **Permitted** under Windy API Terms; Free tier requires attribution (*"Webcams provided by Windy.com"*) and backlink, player contains ads | Hundreds of cameras in CZ (dozens in the mountains), but **most are timelapses/snapshots**, only a minority have `player.live`; high API reliability |
| **IPCamLive** (`g0.ipcamlive.com`) | HLS (`.m3u8`) / WebRTC inside embed player | `<iframe>` (`player.php?alias=...`) | `alias` is static for iframe; internal `.m3u8` has a dynamic session `token` | `<iframe>` directly from client, **unless the owner enables Domain Lock** | Commercial SaaS for camera owners; no central catalog, risk of domain blocking without owner consent | Fragmented (~5–15 cameras, e.g., Lipno `alias=5afd345fa07a3`, smaller resorts/hotels) |
| **ČHMÚ, Humlnet, Šumava.eu, Horská služba, Webkamery.live, Panomax** | **Static JPEG snapshots** (1–10 min) / timelapses | `<img>` (not a video stream) | Varies | Varies | ČHMÚ is open data; other portals are mostly copyright-protected | **0 direct live video streams** (Humlnet publishes its live video on YouTube) |

---

## Detailed Findings by Source

### 1. YouTube Live (Czech mountain channels, ISPs, and CamStreamer)

* **Protocol and playback:** Adaptive video stream inside the official **YouTube IFrame Player API** (`https://www.youtube.com/embed/{videoId}` or `https://www.youtube-nocookie.com/embed/{videoId}`). Direct verification of a live Krkonoše camera (`https://www.youtube.com/embed/AH2DgVvfIwY`) returns `HTTP/2 200`, `cross-origin-resource-policy: cross-origin`, and does not block `<iframe>` embedding.
* **Keyless playback and URL stability:**
  * Playback in an `<iframe>` **requires no API key or login**.
  * **Key risk — `videoId` rotation:** If the camera operator restarts the broadcast without a persistent stream key, the original `videoId` becomes invalid. Directly verified: the YouTube Live link hardcoded in `kamery.humlnet.cz/js/engine.js` (`FE3SBKu2bnE`) already returned `Not Found`, while the operator's channel `@HDinternetsro/streams` had **12+ active live streams** running at the exact same time, including mountain cameras in Krkonoše:
    * `AH2DgVvfIwY` — Pec pod Sněžkou, Krkonoše (hotel Horizont)
    * `NtdJf7DVXZQ` — Černý Důl – SW direction (4K)
    * `vsXevNpyb5c` — Černá hora – LD Hofmanky Express
    * `z5fMW3ny1Yc` — Ski areál Arrakis, Žacléř – Prkenný Důl
    * `x40rfRAEXBg` — Žacléř – Rýchorské náměstí
  * For channels broadcasting **exactly one** live stream, a stable URL without a `videoId` exists: `https://www.youtube.com/embed/live_stream?channel={CHANNEL_ID}`. For multi-stream operators (such as `@HDinternetsro` or `SlowTV`), automatic `videoId` refresh requires either periodic manual curation or **YouTube Data API v3** on a lightweight backend.
* **CORS and browser behavior:** `<iframe>` playback works **purely client-side without a proxy**. Browser autoplay requires starting muted (`mute=1`), which fits Mountain Panorama well since ambient audio runs separately. However, a cross-origin `<iframe>` **prevents pixel analysis via `<canvas>`** (see impact on #8).
* **Terms of Service (ToS):** The [YouTube Terms of Service](https://www.youtube.com/t/terms) explicitly allow embedding public videos on third-party websites using the official **Embeddable Player**, provided you:
  * do not modify or hide player elements (YouTube logo, links to YouTube),
  * do not extract the raw video stream (`googlevideo.com` / `yt-dlp`) into a custom `<video>` player,
  * do not sell access to the player behind a paywall,
  * respect the owner's embedding setting (`embeddable: false`).
* **Coverage and reliability:** Roughly **20–50 live mountain streams** across the Czech Republic (strongest coverage in Krkonoše thanks to local ISPs and the Czech **CamStreamer** technology for Axis cameras; additional locations in Šumava, Beskydy, Jeseníky, Krušné hory, and Orlické hory via ski resorts, municipalities, and hotels). Very high technical distribution reliability (Google CDN), though occasional individual camera outages or `videoId` rotations must be expected.

---

### 2. HolidayInfo / Sitour and Feratel (ČT Sport Panorama network)

* **Key technical finding (verified directly on the sites):** Contrary to common assumption, this is not a continuous live HLS (`.m3u8`) stream. Directly on `holidayinfo.cz/cs/camera/2116` (Černá hora), on resort websites (`skiresort.cz/webkamery/`, `dolnimorava.cz/webkamery`, `lipno.info/webkamery-na-lipne.html`), and on `feratel.com/en/webcams/czech-republic.html`, the distributed media consists of **periodically recorded HD panoramic `.mp4` (H.264, 1920×1080 or 1280×720) and `.webm` clips**, refreshed every ~5–15 minutes.
  * Both platforms share the same network and identical `camid` values (Sitour is Feratel's Czech partner): e.g., `2116` = Černá hora, `2113` = Špindlerův Mlýn – Medvědín, `2163` = Dolní Morava – Sky Bridge 721.
  * On HolidayInfo, cameras even carry the flag `"_has_tvbroadcast": 1` — this is the exact same feed broadcast on *ČT Sport Panorama*.
* **Auth, URL stability, and CORS (verified via `curl -sI -H "Origin: https://example.com"`):**
  * `https://exports.holidayinfo.cz/loc_cams_expvideo_lastvideofile.php?dc=<partner_dc>&camid=2116&size=full&ext=mp4`: returns `HTTP/1.1 200 OK`, `Content-Type: video/mp4`, **`Access-Control-Allow-Origin: *`**. However, it requires a partner export key (`dc=` or `account=user:pass`) belonging to a specific paying ski resort.
  * `https://holidayinfo.cz/cs/camframe/2116`: returns `HTTP/1.1 200 OK`, includes no `X-Frame-Options` or `CSP frame-ancestors` (technically embeddable in an `<iframe>`); the inner player uses `Plyr` (`<video>`).
  * `https://stsfc001.feratel.com/streams/latest/1/2116.mp4?dcsdesign=WTP_feratel.com`: returns `HTTP/1.1 200`, `Content-Type: video/mp4`, `Content-Length: 40575847` (~40 MB), **without an `Access-Control-Allow-Origin` header** (plays in `<video>`, but pixels cannot be read via `<canvas>` without a proxy).
* **Terms of Service (ToS):** Both networks ([Sitour / HolidayInfo](https://www.sitour.cz/), [Feratel](https://www.feratel.com/)) are **commercial B2B services** funded by ski resorts and partners. Partner exports are governed by licensing agreements; reusing third-party `dc=` tokens, scraping `holidayinfo.cz`, or hotlinking `stsfc001.feratel.com` without operator permission violates copyright and terms of use.
* **Coverage and reliability:** By quality and coverage, the **best Czech mountain camera network** (~50–80+ video cameras across all Czech mountain ranges, >99% winter-season availability), but **usable in a public third-party application only after signing an official partnership/licensing agreement with Sitour**.

---

### 3. Windy Webcams API v3

* **Protocol and playback:** Official REST JSON API (`https://api.windy.com/webcams/api/v3/webcams?include=player,...`). The `player` object returns `<iframe>` embed URLs (`player.live` for live cameras, `player.day` / `month` / `year` / `lifetime` for timelapses).
* **Auth and URL stability:**
  * Requires an API key in the `x-windy-api-key` header (verified: returns `HTTP/2 403` without a key).
  * Media/preview URLs are protected by **expiring tokens** — valid for **10–15 minutes** on the Free tier and **24 hours** on the Professional tier. URLs cannot be stored statically; the application must refresh them periodically.
* **CORS and proxy:** A direct request `curl -sI -H "Origin: https://example.com" https://api.windy.com/webcams/api/v3/webcams` **does not return `Access-Control-Allow-Origin`**. In addition, the API key cannot be safely embedded in client-side JS. **It therefore requires a lightweight backend/proxy** for querying metadata and refreshing tokens; the `player.*` itself then renders in an `<iframe>`.
* **Terms of Service (ToS):** Officially designed for third-party websites ([Windy Webcams API Docs](https://api.windy.com/webcams/docs)). The Free tier requires visible attribution (*"Webcams provided by Windy.com"*) with a backlink to Windy, has pagination limits, and displays ads in the player. The paid Professional tier removes ads and extends token validity.
* **Coverage and reliability:** Hundreds of webcams in the Czech Republic (including mountain areas), high API stability, but **most cameras in Windy's database are timelapses/static snapshots** — only a smaller subset offers a true `player.live`.

---

### 4. IPCamLive

* **Protocol and playback:** A cloud service that converts RTSP/RTMP from IP cameras into **HLS (`.m3u8`) and WebRTC** inside an embeddable HTML player (`https://g0.ipcamlive.com/player/player.php?alias=...`). Verified on a Lipno camera (`alias=5afd345fa07a3` found on `lipno.info/webkamery-na-lipne.html`): returns `HTTP/2 200`, with no `X-Frame-Options` / `CSP frame-ancestors`. Inside the HTML page, it generates a dynamic per-session `token`, `streamid`, and server address (`s110.ipcamlive.com`).
* **Auth and URL stability:** The `alias` parameter for the `<iframe>` is static; the direct `.m3u8` URL is tied to a rotating session token, so scraping `.m3u8` is unreliable.
* **CORS and browser behavior:** The `<iframe>` works directly from the client **unless the camera owner enables the Domain Lock feature** ([IPCamLive](https://www.ipcamlive.com/)).
* **Terms of Service (ToS) and coverage:** Commercial SaaS without a public catalog of Czech mountains. Used by individual ski resorts and hotels (~5–15 discoverable mountain cameras); without an agreement with the owner, there is a risk of Domain Lock being enabled.

---

### 5. Verified Portals Without True Live Video (Static JPEG / Timelapses Only)

These portals are frequently mentioned for Czech mountains, but direct inspection confirmed they **do not provide live video streams**:

* **ČHMÚ** (`chmi.cz` — meteorological webcams): Static JPEG snapshots refreshed every 10 minutes (open data; potentially useful only as a fallback/preview, not as video).
* **Humlnet** (`kamery.humlnet.cz`, *HD internet s.r.o.*): Primarily static JPEG snapshots with a 60 s refresh interval + timelapse sequences from Krkonoše. Their actual live streams run on **YouTube (`@HDinternetsro`)**.
* **Šumava.eu** (`webcam.sumava.eu`): Primarily static JPEG snapshots (`camdata.sumava.eu/.../last.jpg`) + daily timelapse ("Přehrát den").
* **Horská služba ČR** (`horskasluzba.cz/cz/webkamery/...`): Aggregator with locally cached JPEG previews linking out to third-party cameras (mainly HolidayInfo/Humlnet).
* **Webkamery.live** (`webkamery.live`): Aggregator of mostly static JPEG snapshots (e.g., Radhošť `streaming.hvfree.net/radhostkaple.jpg`) and third-party embeds.
* **Panomax** (`panomax.com`): 360° tiled JPEG snapshots (10 min interval), not video; also barely represented in the Czech Republic (predominantly the Alps).

---

## Recommendations for v1 Architecture (#6) and Stream Switching (#8)

1. **Purely client-side v1 (no backend):**
   * Build on a **curated catalog of Czech mountain YouTube Live streams** played via the **YouTube IFrame Player API** (`youtube-nocookie.com/embed/...` or `YT.Player` with `mute: 1`, `autoplay: 1`).
   * Prefer channels supporting `embed/live_stream?channel={CHANNEL_ID}` where a channel broadcasts a single camera, and for multi-stream sources (`@HDinternetsro`) maintain a fallback list + player error detection (`onError` / timeout) to automatically skip to the next camera (#8).
   * Because pixels cannot be read from a YouTube `<iframe>`, implement night mode / dark-camera skipping (#8) deterministically using **astronomical solar angle calculations (sunrise/sunset + civil twilight)** from the camera's GPS coordinates.
2. **If v1 adopts a lightweight backend/proxy (Cloudflare Worker / serverless function):**
   * Unlocks **automatic refresh of active `videoId`s via YouTube Data API v3** (eliminating manual maintenance of rotating streams).
   * Unlocks **Windy Webcams API v3** as a supplemental legal source (especially for mountain ranges with fewer YouTube Live cameras, albeit mostly via timelapses).
   * Allows securely storing a **HolidayInfo/Sitour** partner export key in the future should the project obtain an official license.

---

## Primary Sources

1. **HolidayInfo / Sitour** — inspection of the Černá hora camera (`https://holidayinfo.cz/cs/camera/2116`), embed frame (`https://holidayinfo.cz/cs/camframe/2116`), partner exports on `https://www.skiresort.cz/webkamery/`, `https://www.dolnimorava.cz/webkamery`, `https://www.lipno.info/webkamery-na-lipne.html`, operator website `https://www.sitour.cz/`.
2. **Feratel** — Czech webcam catalog `https://www.feratel.com/en/webcams/czech-republic.html` and direct stream `https://stsfc001.feratel.com/streams/latest/1/2116.mp4?dcsdesign=WTP_feratel.com`.
3. **YouTube** — active Krkonoše camera livestreams `https://www.youtube.com/@HDinternetsro/streams`, embed endpoint `https://www.youtube.com/embed/AH2DgVvfIwY`, [YouTube Terms of Service](https://www.youtube.com/t/terms), [YouTube IFrame Player API Reference](https://developers.google.com/youtube/iframe_api_reference).
4. **Windy Webcams API v3** — [Windy Webcams API Documentation](https://api.windy.com/webcams/docs) and direct HTTP test `https://api.windy.com/webcams/api/v3/webcams`.
5. **IPCamLive** — live embed from Lipno `https://g0.ipcamlive.com/player/player.php?alias=5afd345fa07a3` (embedded on `https://www.lipno.info/webkamery-na-lipne.html`), official website `https://www.ipcamlive.com/`.
6. **Snapshot portals (directly verified)** — `https://kamery.humlnet.cz/` (+ `/js/engine.js`), `https://webcam.sumava.eu/`, `https://www.horskasluzba.cz/cz/webkamery/krkonose`, `https://www.webkamery.live/online/webkamery-na-radhosti/`.
