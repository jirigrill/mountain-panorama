# Průzkum zdrojů živých video streamů z českých hor

**Ticket:** [jirigrill/mountain-panorama#2](https://github.com/jirigrill/mountain-panorama/issues/2)  
**Blokuje:** [#6 Architektura v1](https://github.com/jirigrill/mountain-panorama/issues/6), [#8 Pravidla přepínání streamů a nočního režimu](https://github.com/jirigrill/mountain-panorama/issues/8)  
**Metodika:** Ověřeno přímo vůči primárním zdrojům (inspekce HTML/JS přehrávačů, `curl -I` HTTP/CORS/iframe hlaviček, oficiální API dokumentace a licenčních podmínek).

---

## Shrnutí (TL;DR)

1. **Většina českých horských webkamer (ČHMÚ, Horská služba, Humlnet, Šumava.eu, Webkamery.live, Panomax) nejsou živé video streamy**, ale periodické JPEG snímky (obnovované po 1–10 minutách) nebo časosběry.
2. **Pro legální, čistě klientskou v1 bez vlastního backendu je nejvhodnějším zdrojem skutečného živého videa YouTube Live** přes oficiální IFrame Player API (`<iframe>`). Nevyžaduje API klíč pro přehrávání, neřeší CORS a je výslovně povolen podmínkami YouTube.
3. **HolidayInfo / Sitour a Feratel** (síť panoramatických kamer známá z *ČT Sport Panorama*) **neposkytují kontinuální HLS (`.m3u8`) živý stream**, ale periodicky nahrávané HD panoramatické klipy `.mp4` / `.webm` (obnovované každých ~5–15 minut). Navíc jde o komerční B2B síť — neautorizované přebírání streamů nebo partnerských exportů je v rozporu s podmínkami provozovatele.
4. **Windy Webcams API v3** je legální a pokrývá stovky kamer v ČR, ale vyžaduje API klíč (`x-windy-api-key`), nemá otevřený CORS (vyžaduje lehký backend/proxy), tokeny na free tieru expirují po 10–15 minutách a většina kamer nabízí jen časosběr (`player.day`), nikoliv skutečný live stream (`player.live`).
5. **Klíčový dopad na noční režim (#8):** Protože oficiální embedy (YouTube Live, Windy, IPCamLive) běží v cross-origin `<iframe>`, prohlížeč z nich nemůže číst pixely přes `<canvas>` (CORS/tainted canvas). Detekce tmy / nočního režimu pro iframe zdroje musí stát na **astronomickém výpočtu východu/západu slunce podle GPS souřadnic** (případně na náhledových obrázcích, kde to CORS dovolí), nikoliv na analýze pixelů videa.

---

## Srovnávací matice zdrojů

| Zdroj | Protokol / formát | Přehrávání v prohlížeči | Auth / stabilita URL | CORS / proxy | Podmínky použití (ToS) | Počet horských video kamer v ČR & spolehlivost |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **YouTube Live** (lokální ISP, skiareály, CamStreamer) | Adaptivní stream uvnitř YT přehrávače | `<iframe>` (YouTube IFrame Player API) | Přehrávání **bez API klíče**; `videoId` se mění při restartu vysílání (stabilní jen `embed/live_stream?channel=...` pro 1-stream kanály) | **Přímo z klienta** (bez proxy); cross-origin iframe blokuje `<canvas>` | **Povoleno** přes oficiální Embeddable Player (nelze skrývat branding, extrahovat surový stream ani dávat za paywall) | ~20–50 aktivních horských streamů (nejsilnější Krkonoše, např. `@HDinternetsro`); vysoká dostupnost CDN, střední stabilita `videoId` |
| **HolidayInfo / Sitour** (`holidayinfo.cz`, `exports.holidayinfo.cz`) | Periodické HD `.mp4` / `.webm` panoramatické klipy (5–15 min) | `<video>` nebo `<iframe>` (`camframe`) | Přímé exporty vyžadují placený partnerský token `dc=` / `account=`; `camid` je stabilní | `exports.holidayinfo.cz` vrací `Access-Control-Allow-Origin: *`; `camframe` nemá `X-Frame-Options` | **Komerční / restriktivní** — vyžaduje licenční smlouvu se Sitour; hotlinking cizích partnerských exportů porušuje ToS | ~50–80+ horských video kamer (nejširší pokrytí ČR: Krkonoše, Šumava, Jeseníky, Beskydy, Krušné hory, Dolní Morava); 99%+ v sezóně |
| **Feratel** (`feratel.com`, `stsfc001.feratel.com`) | Periodické HD `.mp4` panoramatické klipy (~40 MB, stejná síť jako HolidayInfo) | `<video>` | Bez auth u ověřeného interního endpointu (`camId` shodné s HolidayInfo, např. `2116`), ale není to veřejné API | **Chybí `Access-Control-Allow-Origin`** (přehraje `<video>`, blokuje `<canvas>`) | **Komerční / restriktivní** — bez licence nepoužitelné pro veřejnou aplikaci 3. strany | Na `feratel.com` přímo syndikovány 4 české kamery (Medvědín, Černá hora, Dolní Morava, Praha); vysoká dostupnost |
| **Windy Webcams API v3** (`api.windy.com`) | REST JSON + embedovatelný `<iframe>` (`player.live`, `player.day`) | `<iframe>` (po načtení URL z API) | **Vyžaduje API klíč** (`x-windy-api-key`); tokeny expirují po 10–15 min (Free) / 24 h (Pro) | **Vyžaduje backend/proxy** (chybí CORS na API + ochrana API klíče) | **Povoleno** dle Windy API Terms; Free tier vyžaduje atribuci (*„Webcams provided by Windy.com“*) a zpětný odkaz, přehrávač obsahuje reklamy | Stovky kamer v ČR (desítky v horách), ale **většina jsou časosběry/snímky**, jen menšina má `player.live`; vysoká spolehlivost API |
| **IPCamLive** (`g0.ipcamlive.com`) | HLS (`.m3u8`) / WebRTC uvnitř embed přehrávače | `<iframe>` (`player.php?alias=...`) | `alias` statický pro iframe; interní `.m3u8` má dynamický session `token` | `<iframe>` přímo z klienta, **pokud majitel nezapne Domain Lock** | Komerční SaaS pro majitele kamer; chybí centrální katalog, bez souhlasu majitele riziko zablokování domény | Roztříštěné (~5–15 kamer, např. Lipno `alias=5afd345fa07a3`, menší areály/hotely) |
| **ČHMÚ, Humlnet, Šumava.eu, Horská služba, Webkamery.live, Panomax** | **Statické JPEG snímky** (1–10 min) / časosběry | `<img>` (není video stream) | Různé | Různé | ČHMÚ otevřená data; ostatní portály většinou autorsky chráněné | **0 přímých live video streamů** (Humlnet své live video publikuje na YouTube) |

---

## Detailní zjištění podle zdrojů

### 1. YouTube Live (české horské kanály, ISP a CamStreamer)

* **Protokol a přehrávání:** Adaptivní video stream uvnitř oficiálního přehrávače **YouTube IFrame Player API** (`https://www.youtube.com/embed/{videoId}` nebo `https://www.youtube-nocookie.com/embed/{videoId}`). Při přímém ověření živé krkonošské kamery (`https://www.youtube.com/embed/AH2DgVvfIwY`) vrací server `HTTP/2 200`, `cross-origin-resource-policy: cross-origin` a neblokuje vložení do `<iframe>`.
* **Dostupnost bez API klíče a stabilita URL:**
  * Pro samotné přehrávání v `<iframe>` **není potřeba API klíč ani přihlášení**.
  * **Klíčové riziko — rotace `videoId`:** Pokud provozovatel kamery restartuje vysílání bez persistentního stream key, původní `videoId` zanikne. Přímo ověřeno: odkaz na YouTube Live zapsaný ve skriptu `kamery.humlnet.cz/js/engine.js` (`FE3SBKu2bnE`) již vracel `Not Found`, zatímco na kanálu provozovatele `@HDinternetsro/streams` běželo v tentýž okamžik **12+ aktivních živých streamů**, včetně horských kamer v Krkonoších:
    * `AH2DgVvfIwY` — Pec pod Sněžkou, Krkonoše (hotel Horizont)
    * `NtdJf7DVXZQ` — Černý Důl – JZ směr (4K)
    * `vsXevNpyb5c` — Černá hora – LD Hofmanky Express
    * `z5fMW3ny1Yc` — Ski areál Arrakis, Žacléř – Prkenný Důl
    * `x40rfRAEXBg` — Žacléř – Rýchorské náměstí
  * Pro kanály vysílající **právě jeden** live stream existuje stabilní URL bez `videoId`: `https://www.youtube.com/embed/live_stream?channel={CHANNEL_ID}`. Pro multikanálové provozovatele (jako `@HDinternetsro` nebo `SlowTV`) je pro automatickou obnovu `videoId` potřeba buď občasná kurátorská aktualizace, nebo **YouTube Data API v3** na straně lehkého backendu.
* **CORS a prohlížeč:** Přehrávání v `<iframe>` funguje **čistě z klienta bez proxy**. Autoplay v prohlížečích vyžaduje start v režimu `mute=1` (což pro Mountain Panorama sedí, protože ambientní hudba běží zvlášť). Cross-origin `<iframe>` ale **znemožňuje analýzu pixelů přes `<canvas>`** (viz dopad na #8).
* **Podmínky použití (ToS):** [YouTube Terms of Service](https://www.youtube.com/t/terms) výslovně povolují vkládání veřejných videí na weby třetích stran pomocí oficiálního **Embeddable Playeru**, pokud:
  * neměníte ani neskrýváte prvky přehrávače (logo YouTube, odkazy na YouTube),
  * neextrahujete surový video stream (`googlevideo.com` / `yt-dlp`) do vlastního `<video>` přehrávače,
  * neprodáváte přístup k přehrávači za paywallem,
  * vlastník videa nezakázal vkládání (`embeddable: false`).
* **Pokrytí a spolehlivost:** Řádově **20–50 živých horských streamů** napříč ČR (nejsilnější zastoupení v Krkonoších díky lokálním ISP a české technologii **CamStreamer** pro kamery Axis; další lokality v Šumavě, Beskydech, Jeseníkách, Krušných a Orlických horách přes skiareály, obce a hotely). Velmi vysoká technická spolehlivost distribuce (Google CDN), ale nutno počítat s občasným výpadkem jednotlivých kamer nebo rotací `videoId`.

---

### 2. HolidayInfo / Sitour a Feratel (síť ČT Sport Panorama)

* **Zásadní technické zjištění (ověřeno přímo na stránkách):** Na rozdíl od rozšířeného předpokladu nejde o kontinuální živý HLS (`.m3u8`) stream. Jak přímo na `holidayinfo.cz/cs/camera/2116` (Černá hora), tak na webech středisek (`skiresort.cz/webkamery/`, `dolnimorava.cz/webkamery`, `lipno.info/webkamery-na-lipne.html`) i na `feratel.com/en/webcams/czech-republic.html` jsou distribuovány **periodicky nahrané HD panoramatické klipy `.mp4` (H.264, 1920×1080 nebo 1280×720) a `.webm`**, obnovované každých ~5–15 minut.
  * Obě platformy sdílejí stejnou síť a identická `camid` (Sitour je českým partnerem Feratelu): např. `2116` = Černá hora, `2113` = Špindlerův Mlýn – Medvědín, `2163` = Dolní Morava – Sky Bridge 721.
  * Na HolidayInfo je u kamer přímo příznak `"_has_tvbroadcast": 1` — jde o totožný obraz, který vysílá *ČT Sport Panorama*.
* **Auth, stabilita URL a CORS (ověřeno přes `curl -sI -H "Origin: https://example.com"`):**
  * `https://exports.holidayinfo.cz/loc_cams_expvideo_lastvideofile.php?dc=<partner_dc>&camid=2116&size=full&ext=mp4`: vrací `HTTP/1.1 200 OK`, `Content-Type: video/mp4`, **`Access-Control-Allow-Origin: *`**. Vyžaduje však partnerský exportní klíč (`dc=` nebo `account=user:pass`), který patří konkrétnímu platícímu skiareálu.
  * `https://holidayinfo.cz/cs/camframe/2116`: vrací `HTTP/1.1 200 OK`, neobsahuje `X-Frame-Options` ani `CSP frame-ancestors` (technicky lze vložit do `<iframe>`), přehrávač uvnitř používá `Plyr` (`<video>`).
  * `https://stsfc001.feratel.com/streams/latest/1/2116.mp4?dcsdesign=WTP_feratel.com`: vrací `HTTP/1.1 200`, `Content-Type: video/mp4`, `Content-Length: 40575847` (~40 MB), **bez hlavičky `Access-Control-Allow-Origin`** (přehraje se v `<video>`, ale nelze číst pixely přes `<canvas>` bez proxy).
* **Podmínky použití (ToS):** Obě sítě ([Sitour / HolidayInfo](https://www.sitour.cz/), [Feratel](https://www.feratel.com/)) jsou **komerční B2B služby** financované skiareály a partnery. Partnerské exporty podléhají licenční smlouvě; přebírání cizích `dc=` tokenů, scraping `holidayinfo.cz` nebo hotlinking `stsfc001.feratel.com` bez souhlasu provozovatele porušuje autorská práva a podmínky užití.
* **Pokrytí a spolehlivost:** Kvalitativně i pokrytím **nejlepší česká horská síť** (~50–80+ video kamer napříč všemi českými pohořími, v zimní sezóně >99% dostupnost), ale **pro veřejnou aplikaci 3. strany použitelná pouze po uzavření oficiální partnerské/licenční dohody se Sitourem**.

---

### 3. Windy Webcams API v3

* **Protokol a přehrávání:** Oficiální REST JSON API (`https://api.windy.com/webcams/api/v3/webcams?include=player,...`). Objekt `player` vrací URL pro vložení do `<iframe>` (`player.live` pro živé kamery, `player.day` / `month` / `year` / `lifetime` pro časosběry).
* **Auth a stabilita URL:**
  * Vyžaduje API klíč v hlavičce `x-windy-api-key` (ověřeno: bez klíče vrací `HTTP/2 403`).
  * URL médií/náhledů jsou chráněny **expirujícími tokeny** — na Free tieru platí **10–15 minut**, na Professional tieru **24 hodin**. URL nelze staticky uložit; aplikace je musí pravidelně obnovovat.
* **CORS a proxy:** Přímý požadavek `curl -sI -H "Origin: https://example.com" https://api.windy.com/webcams/api/v3/webcams` **nevrací `Access-Control-Allow-Origin`**. Navíc nelze API klíč bezpečně vložit do klientského JS. **Vyžaduje tedy lehký backend/proxy** pro dotazování metadat a obnovu tokenů; samotný přehrávač `player.*` se pak vykreslí v `<iframe>`.
* **Podmínky použití (ToS):** Oficiálně určeno pro weby třetích stran ([Windy Webcams API Docs](https://api.windy.com/webcams/docs)). Free tier vyžaduje viditelnou atribuci (*„Webcams provided by Windy.com“*) s odkazem zpět na Windy, má omezené stránkování a reklamy v přehrávači. Placený Professional tier reklamy odstraňuje a prodlužuje platnost tokenů.
* **Pokrytí a spolehlivost:** Stovky webkamer v ČR (včetně horských oblastí), vysoká stabilita API, ale **většina kamer v databázi Windy jsou jen časosběry/statické snímky** — skutečný `player.live` má jen menší část.

---

### 4. IPCamLive

* **Protokol a přehrávání:** Cloudová služba, která převádí RTSP/RTMP z IP kamer na **HLS (`.m3u8`) a WebRTC** uvnitř embedovatelného HTML přehrávače (`https://g0.ipcamlive.com/player/player.php?alias=...`). Ověřeno na kameře z Lipna (`alias=5afd345fa07a3` nalezeném na `lipno.info/webkamery-na-lipne.html`): vrací `HTTP/2 200`, bez `X-Frame-Options` / `CSP frame-ancestors`. Uvnitř HTML stránky generuje pro každou relaci dynamický `token`, `streamid` a adresu serveru (`s110.ipcamlive.com`).
* **Auth a stabilita URL:** Parametr `alias` pro `<iframe>` je statický; přímá `.m3u8` URL je vázaná na session token a rotuje, takže scraping `.m3u8` není spolehlivý.
* **CORS a prohlížeč:** `<iframe>` funguje přímo z klienta, **pokud majitel kamery nezapne funkci Domain Lock** ([IPCamLive](https://www.ipcamlive.com/)).
* **Podmínky použití (ToS) a pokrytí:** Komerční SaaS bez veřejného katalogu českých hor. Používají ho jednotlivé skiareály a hotely (~5–15 dohledatelných horských kamer); bez domluvy s majitelem hrozí zapnutí Domain Locku.

---

### 5. Ověřené portály bez skutečného živého videa (pouze statické JPEG / časosběry)

Tyto portály se v českých horách často zmiňují, ale při přímé inspekci bylo ověřeno, že **neposkytují živé video streamy**:

* **ČHMÚ** (`chmi.cz` — meteorologické webkamery): Statické JPEG snímky obnovované po 10 minutách (otevřená data, vhodné případně jen jako fallback/náhled, ne jako video).
* **Humlnet** (`kamery.humlnet.cz`, *HD internet s.r.o.*): Primárně statické JPEG snímky s refresh intervalem 60 s + časosběrné sekvence z Krkonoš. Jejich skutečné živé streamy běží na **YouTube (`@HDinternetsro`)**.
* **Šumava.eu** (`webcam.sumava.eu`): Primárně statické JPEG snímky (`camdata.sumava.eu/.../last.jpg`) + denní časosběr („Přehrát den“).
* **Horská služba ČR** (`horskasluzba.cz/cz/webkamery/...`): Agregátor s lokálně cachovanými JPEG náhledy odkazující na kamery třetích stran (hlavně HolidayInfo/Humlnet).
* **Webkamery.live** (`webkamery.live`): Agregátor převážně statických JPEG snímků (např. Radhošť `streaming.hvfree.net/radhostkaple.jpg`) a cizích embedů.
* **Panomax** (`panomax.com`): 360° dlaždicované JPEG snímky (10 min interval), nikoliv video; v ČR navíc téměř nezastoupeno (dominantně Alpy).

---

## Doporučení pro architekturu v1 (#6) a přepínání streamů (#8)

1. **Čistě klientská v1 (bez backendu):**
   * Postavit na **kurátorovaném katalogu YouTube Live streamů z českých hor** přehrávaných přes **YouTube IFrame Player API** (`youtube-nocookie.com/embed/...` nebo `YT.Player` s `mute: 1`, `autoplay: 1`).
   * Preferovat kanály podporující `embed/live_stream?channel={CHANNEL_ID}` tam, kde kanál vysílá 1 kameru, a u multikanálových zdrojů (`@HDinternetsro`) mít záložní seznam + detekci chyby přehrávače (`onError` / timeout) pro automatické přeskočení na další kameru (#8).
   * Protože z YouTube `<iframe>` nelze číst pixely, implementovat noční režim / přeskakování tmavých kamer (#8) deterministicky pomocí **astronomického výpočtu úhlu slunce (východ/západ + občanský soumrak)** podle GPS souřadnic kamery.
2. **Pokud v1 zvolí lehký backend/proxy (Cloudflare Worker / serverless funkce):**
   * Odemkne **automatickou obnovu aktivních `videoId` přes YouTube Data API v3** (eliminuje ruční údržbu rotujících streamů).
   * Odemkne **Windy Webcams API v3** jako doplňkový legální zdroj (zejména pro pokrytí pohoří s menším počtem YouTube Live kamer, byť převážně formou časosběrů).
   * V budoucnu umožní bezpečně uložit partnerský exportní klíč **HolidayInfo/Sitour**, pokud by projekt získal oficiální licenci.

---

## Primární zdroje

1. **HolidayInfo / Sitour** — inspekce kamery Černá hora (`https://holidayinfo.cz/cs/camera/2116`), embed frame (`https://holidayinfo.cz/cs/camframe/2116`), partnerské exporty na `https://www.skiresort.cz/webkamery/`, `https://www.dolnimorava.cz/webkamery`, `https://www.lipno.info/webkamery-na-lipne.html`, web provozovatele `https://www.sitour.cz/`.
2. **Feratel** — český katalog webkamer `https://www.feratel.com/en/webcams/czech-republic.html` a přímý stream `https://stsfc001.feratel.com/streams/latest/1/2116.mp4?dcsdesign=WTP_feratel.com`.
3. **YouTube** — aktivní živé vysílání krkonošských kamer `https://www.youtube.com/@HDinternetsro/streams`, embed endpoint `https://www.youtube.com/embed/AH2DgVvfIwY`, [YouTube Terms of Service](https://www.youtube.com/t/terms), [YouTube IFrame Player API Reference](https://developers.google.com/youtube/iframe_api_reference).
4. **Windy Webcams API v3** — [Windy Webcams API Documentation](https://api.windy.com/webcams/docs) a přímý HTTP test `https://api.windy.com/webcams/api/v3/webcams`.
5. **IPCamLive** — živý embed z Lipna `https://g0.ipcamlive.com/player/player.php?alias=5afd345fa07a3` (vložený na `https://www.lipno.info/webkamery-na-lipne.html`), oficiální web `https://www.ipcamlive.com/`.
6. **Snapshot portály (ověřeno přímo)** — `https://kamery.humlnet.cz/` (+ `/js/engine.js`), `https://webcam.sumava.eu/`, `https://www.horskasluzba.cz/cz/webkamery/krkonose`, `https://www.webkamery.live/online/webkamery-na-radhosti/`.
