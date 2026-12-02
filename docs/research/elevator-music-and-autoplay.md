# Research: Elevator Music Sources and Browser Autoplay Policies

**Related issues:** #4 (research), #7 (decision on music source and audio startup strategy), #1 (Mountain Panorama v1)  
**Goal:** Map concrete options for continuous "elevator music" (ambient / lounge / muzak) for an offline-first web application from primary sources, and verify exact autoplay policy rules in Chrome, Safari, and Firefox for purely passive fullscreen operation.

---

## 1. Sources of Continuous "Elevator Music"

### 1.1 Royalty-Free / CC0 / CC-BY Local or Self-Hosted MP3/OGG Libraries

| Source | License | Attribution | Fit for "Elevator" Style | Size / Format | Notes & Limitations |
| --- | --- | --- | --- | --- | --- |
| **Incompetech** (Kevin MacLeod) | **CC BY 4.0** (free) or paid standard license without attribution | **Required** for the free version (track title, author, license URL) | **High** — iconic elevator/lounge tracks (*Local Forecast*, *Bossa Antigua*, *Airport Lounge*) | ~2–4 MB / track (MP3 128–192 kbps); 1 hour of playlist ≈ 55–85 MB | Stable, clear license, direct MP3 download. Attribution can be displayed cleanly in an overlay ("Now Playing") or in the footer / about section. |
| **FreePD.com** | CC0 1.0 (Public Domain) | Not required | High (Kevin MacLeod's former CC0 catalog) | — | **Warning:** `freepd.com` has been **permanently shut down after 17 years and is offline** [4]. Cannot be used as an active source. |
| **Pixabay Music** | **Pixabay Content License** | Not required | Medium to high (lounge, bossa nova, ambient) | ~2–5 MB / track (MP3) | Allows use as background audio inside a larger application; **prohibits standalone distribution** of raw audio files [5]. Unsuitable if raw MP3s would be freely redistributable in an open-source repository. |
| **Freesound / OpenGameArt / Wikimedia Commons** | Mixed (**CC0**, **CC BY 4.0**, CC BY-SA) | Depends on the specific file | Low to medium (requires manual curation) | MP3 / OGG / WAV (requires compression to OGG/MP3) | Licenses must be verified and documented individually for each track. |

**Example of required attribution (Incompetech, CC BY 4.0)** [3]:
```text
"Local Forecast" Kevin MacLeod (incompetech.com)
Licensed under Creative Commons: By Attribution 4.0 License
http://creativecommons.org/licenses/by/4.0/
```

**Summary of Option 1.1:**
- **Pros:** 100% deterministic playback, works offline (e.g., from static assets or local cache), zero CORS issues (same-origin), zero dependency on third-party server uptime, authentic "ČT Sport Panorama" sound (bossa nova / smooth lounge).
- **Cons:** Requires hosting and versioning audio files (typically 15–50 MB for a varied looping playlist) and properly displaying attribution for CC BY 4.0.

---

### 1.2 Public Internet Ambient / Lounge Radio Streams (Icecast / HLS)

| Source | Type | License Terms / ToS | 24/7 Stability | CORS & Technical Limits |
| --- | --- | --- | --- | --- |
| **SomaFM** (e.g., *Groove Salad*, *Drone Zone*, *Illinois Street Lounge*) | Independent internet radio (Icecast MP3/AAC) | Listener-supported project; **prohibits unauthorized re-streaming, scraping, and bypassing the official ecosystem** in third-party apps without approval [6]. | High (long-term 24/7 operation) | See CORS note below. Unsuitable for a public web app without explicit consent. |
| **Radio Browser** (`api.radio-browser.info`) | Community directory of stream URLs (Icecast/Shoutcast/HLS) | **Directory metadata is Public Domain** (GPL software), but **the audio streams themselves are subject to the individual stations' copyrights** [7]. | Variable (individual stations change URLs or go offline) | Frequent `http://` streams cause **mixed-content blocking** on `https://` pages; inconsistent CORS headers. |

**Technical Note on CORS (MDN Web Docs)** [8]:
- Plain playback via `<audio src="https://...">` **does not require CORS headers** (the browser plays an opaque response).
- However, as soon as the stream is routed into the Web Audio API via `AudioContext.createMediaElementSource()` (e.g., for smooth crossfading, loudness normalization, EQ, or visualization), the browser requires both:
  1. the `crossorigin="anonymous"` attribute on the `<audio>` element (set before `src`), and
  2. an `Access-Control-Allow-Origin` header from the streaming server.
- Without both conditions satisfied, the browser marks the element as *tainted* for security reasons and `createMediaElementSource()` **silently outputs zeros (silence)** [8].

**Summary of Option 1.2:**
- **Pros:** Zero audio asset size in the repository, endless variety without needing to maintain a playlist.
- **Cons:** Violates the application's offline-first principle, licensing/ToS risk when embedding third-party radio stations, risk of broken URLs, and mixed-content/CORS complications.

---

### 1.3 Procedural Generation via the Web Audio API

| Approach | License | Size | Sound Character | Offline & 24/7 Reliability |
| --- | --- | --- | --- | --- |
| **Pure native Web Audio API** | Browser standard (0 dependencies) | ~2–5 kB of code, **0 B of audio files** | Generative ambient / warm Rhodes-like FM chords, soft pads, filtered noise | **100% offline, endless non-repeating playback** |
| **Tone.js** (`Tonejs/Tone.js`) | **MIT License** [9] | Larger JS bundle (~200+ kB minified), 0 B audio (unless samples are used) | Richer synthesizers, musical `Transport` scheduling, reverb/delay effects | **100% offline** |
| **Generative.fm / `generative-music`** (Alex Bainter) | **MIT License** [10] | Requires Tone.js + optionally instrument samples | Long, slow ambient compositions | Depends on whether the chosen piece uses samples |

**Summary of Option 1.3:**
- **Pros:** Zero licensing complications, zero network dependency, 0 B of binary audio assets, full control over dynamics and smooth transitions, never ends or drops out.
- **Cons:** Without samples, the output sounds more like synthetic ambient/chillout than the classic "elevator" bossa-nova/lounge orchestra of ČT Sport Panorama. However, it is excellent as a **built-in offline fallback** or an optional "Ambient Synth" mode.

---

## 2. Browser Autoplay Rules for a Passive Fullscreen Web App

According to MDN [11] and primary browser vendor documentation [1][2][12], a single baseline rule applies across browsers: **a purely passive web page with no user gesture and no prior browser configuration cannot automatically play audio**. This restriction applies equally to `<audio>` / unmuted `<video>` (`play()` returns a rejected `Promise` with `NotAllowedError`) and to the **Web Audio API** (`AudioContext` starts in the `"suspended"` state and requires `.resume()` invoked from a user interaction) [11].

### 2.1 Browser Comparison from Primary Sources

| Browser | Default Policy for Sound Without Interaction | Exceptions Without User Settings Changes | Explicit Overrides for Passive / Kiosk Operation |
| --- | --- | --- | --- |
| **Chrome / Chromium** [1][13] | **Blocked** (`<audio>` and `AudioContext`). Muted media is always allowed. | 1. Exceeding the **Media Engagement Index (MEI)** on desktop (`chrome://media-engagement` — visit history with playback >7 s with sound).<br>2. Installed **PWA** on desktop or added to Home Screen on mobile.<br>3. `allow="autoplay"` delegation from the top-level frame. | 1. CLI flag: `--autoplay-policy=no-user-gesture-required` (ideal for kiosk/TV).<br>2. Enterprise policies: `AutoplayAllowed` (global) or `AutoplayAllowlist` (list of URL patterns, e.g., `https://[*.]example.com`) [13]. |
| **Safari / WebKit** [2][14] | **Blocked** (`Stop Media with Sound` on macOS; strict user gesture requirement on iOS). `AudioContext` is `"suspended"`. | Engagement heuristics on macOS; on iOS, an explicit user gesture is effectively required. | **macOS:** Per-site or global setting *Safari → Settings → Websites → Auto-Play → Allow All Auto-Play* [14].<br>**iOS:** No CLI flag or per-site exception for zero-click audio. |
| **Firefox** [11][12] | **Blocked** (default level *Block Audio*; muted video passes, audio is blocked). | Granted camera/microphone permission (inappropriate to abuse). | Per-site setting via the address bar icon (*Autoplay → Allow Audio and Video*) or globally in *Settings → Privacy & Security → Permissions → Autoplay* [12]. |

### 2.2 Practical Implications and Clean Audio Startup Patterns

1. **Visuals must not wait for audio:** Muted video and webcam images always run immediately on load without restriction [1][11].
2. **Runtime detection of blocked audio:**
   - For `<audio>`: always handle the `Promise` returned by `audio.play().catch(...)` (`NotAllowedError`) [2][11].
   - For the Web Audio API: check `audioCtx.state === "suspended"` after attempting `audioCtx.resume()` [11].
3. **One-time user gesture (fallback for regular visitors):** If autoplay is blocked, display an unobtrusive prompt (e.g., a subtle corner indicator: "Click anywhere or press any key to enable music"). A single `click`, `keydown`, or `touchstart` unlocks both `<audio>` and `AudioContext` for the entire lifetime of the page, and the indicator disappears.
4. **Pure zero-click passive mode (TV / kiosk / second monitor):**
   - **Recommended path:** Chromium/Chrome launched with `--autoplay-policy=no-user-gesture-required` (optionally combined with `--kiosk` or `--start-fullscreen`) [1].
   - **Alternative without CLI flags:** One-time permission for the specific URL in browser settings (Firefox *Allow Audio and Video* [12], Safari macOS *Allow All Auto-Play* [14]), or installing as a desktop PWA / building up MEI in Chrome [1].

---

## 3. Recommendations for Decision Issue (#7)

1. **Music source:** Choose a **curated local/self-hosted playlist of CC BY 4.0 tracks** (e.g., a selection of lounge/elevator tracks from Incompetech with unobtrusive attribution in the overlay) paired with a **simple procedural Web Audio API fallback** (for 100% offline/zero-asset mode and testability). We do not recommend public third-party radio streams as the primary source due to ToS restrictions, lack of license clearance, and 24/7 uptime risks.
2. **Autoplay strategy:** Implement **graceful autoplay** — attempt to start audio automatically on startup (works immediately in kiosk mode with `--autoplay-policy=no-user-gesture-required`, in an allowed PWA, or with a per-site exception), and upon catching `NotAllowedError` / `"suspended"` state, keep the visuals running smoothly and unlock music on the first click or keypress anywhere.

---

## Primary Sources

1. **Chrome for Developers — Autoplay policy in Chrome** (`developer.chrome.com/blog/autoplay`) — MEI, PWA exceptions, `--autoplay-policy=no-user-gesture-required`.
2. **WebKit Blog — Auto-Play Policy Changes for macOS** (`webkit.org/blog/7734/auto-play-policy-changes-for-macos/`) — user gesture policy, `play()` Promise handling, muted playback.
3. **Incompetech — Royalty-Free Music & CC BY 4.0 Attribution** (`incompetech.com/music/royalty-free/`) — license text for *Local Forecast*, *Bossa Antigua*, *Airport Lounge* (CC BY 4.0).
4. **FreePD.com** (`freepd.com`) — notice of permanent shutdown of the CC0 music library.
5. **Pixabay — Content License Summary** (`pixabay.com/service/license-summary/`) — prohibition on standalone distribution of digital files vs. permission as background audio in an application.
6. **SomaFM** (`somafm.com`) — terms for third-party clients and prohibition on unauthorized re-streaming.
7. **Radio Browser** (`radio-browser.info`) — Public Domain license for directory metadata (GPL software), noting broadcasters' copyrights on the streams themselves.
8. **MDN Web Docs — `AudioContext.createMediaElementSource()` & CORS** (`developer.mozilla.org/en-US/docs/Web/API/AudioContext/createMediaElementSource`) — requirement for `crossorigin="anonymous"` and `Access-Control-Allow-Origin` on cross-origin media.
9. **Tone.js GitHub Repository — LICENSE.md** (`github.com/Tonejs/Tone.js/blob/dev/LICENSE.md`) — MIT license.
10. **Generative Music (Alex Bainter) GitHub Organization** (`github.com/generative-music`) — MIT license.
11. **MDN Web Docs — Autoplay guide for media and Web Audio APIs** (`developer.mozilla.org/en-US/docs/Web/Media/Autoplay_guide`) — rules for `HTMLMediaElement` and `AudioContext.state === "suspended"`.
12. **Mozilla Support — Allow or block media autoplay in Firefox** (`support.mozilla.org/en-US/kb/block-autoplay`) — default *Block Audio* setting and per-site *Allow Audio and Video*.
13. **Chrome Enterprise Policy List — `AutoplayAllowed` & `AutoplayAllowlist`** (`chromeenterprise.google/policies/`) — enterprise/kiosk policies for allowing autoplay by URL patterns.
14. **Apple Support — Change Auto-Play settings in Safari on Mac** (`support.apple.com/guide/safari/stop-autoplay-videos-ibrw29c6ecf8/mac`) — per-site and global *Allow All Auto-Play* settings.
