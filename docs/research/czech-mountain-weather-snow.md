# Průzkum zdrojů aktuálního počasí a výšky sněhu pro české hory

**Ticket:** [#3](https://github.com/jirigrill/mountain-panorama/issues/3)  
**Blokuje:** [#6 Architektura v1: čistě klientská aplikace vs. lehký backend/proxy](https://github.com/jirigrill/mountain-panorama/issues/6)  
**Datum živého ověření endpointů:** 2026-12-02

---

## Shrnutí a doporučení pro v1

1. **Pro čistě klientskou v1 (bez backendu / proxy)** je jediným spolehlivým, legálně čistým a přímo z prohlížeče volitelným zdrojem **Open-Meteo** (`/v1/forecast` resp. `/v1/dwd-icon`). Jako jediný nabízí **CORS (`*`)**, nevyžaduje API klíč, pokrývá libovolné souřadnice českých hor v 15minutovém kroku a v jednom požadavku vrátí teplotu, pocitovou teplotu, vítr i nárazy, oblačnost, stav počasí (WMO kód), tlak, dohlednost, hranici mrazu, čerstvý sníh (`snowfall`) i **celkovou výšku sněhu (`snow_depth`)**. Omezením bezplatného tarifu je **pouze nekomerční využití** (bez reklam a předplatného) a fakt, že jde o modelová data (DWD ICON-D2 2,2 km), nikoli fyzická staniční čidla.
2. **Pro nejvyšší přesnost a reálná fyzická měření na českých horách** (včetně případného komerčního použití) je nejlepším zdrojem **ČHMÚ Open Data (`opendata.chmi.cz`)** pod licencí **CC BY 4.0**. Poskytuje **10minutová měření z 39 horských stanic (≥ 900 m n. m.)**, z toho **92 stanic v ČR (včetně Luční boudy, Labské boudy, Černé hory, Malého Děda, Červenohorského sedla, Dolní Moravy či Velké Deštné) měří automaticky výšku sněhu (`SCEa`) každých 10 minut**. Zásadní architektonické zjištění pro [#6](https://github.com/jirigrill/mountain-panorama/issues/6): **`opendata.chmi.cz` neposílá hlavičku `Access-Control-Allow-Origin`**, takže **nelze volat přímo z prohlížeče** — vyžaduje lehkou proxy (např. Cloudflare Worker s krátkou cache).
3. **Provoz lanovek a sjezdovek** není v ČR dostupný přes žádné oficiální otevřené API. **HolidayInfo / Sitour CZ** poskytuje XML export jen smluvním partnerům; **Horská služba ČR** ani jednotlivé skiareály veřejné API nenabízejí. Jako volitelný doplněk s `CORS: *` existuje komunitní agregátor **LiftRadar** (42 českých středisek), ale pro česká data parsuje weby třetích stran (`kudyznudy.cz`, `horskasluzba.cz`) bez jasného licenčního krytí — nehodí se tedy jako kritická závislost.

---

## Srovnávací matice zdrojů

| Zdroj | Teplota, vítr, stav počasí | Výška sněhu | Lanovky / sjezdovky | Aktualizace | API klíč | CORS (přímý `fetch` z prohlížeče) | Licence / podmínky |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Open-Meteo** (`api.open-meteo.com`) | Ano (vše + pocitová, tlak, dohlednost, WMO) | Ano (`snow_depth`, `snowfall` — model ICON-D2) | Ne | 15 min (`current`), model 3 h | Ne (free tier) | **Ano (`*`)** | CC BY 4.0; free tier **jen nekomerční** |
| **ČHMÚ Open Data** (`opendata.chmi.cz`) | Ano (reálné stanice; oblačnost/dohlednost na synoptických 1h) | Ano (`SCEa` každých 10 min na 92 stanicích) | Ne | 10 min (zpoždění ~10–20 min) | Ne | **Ne** (nutná proxy) | **CC BY 4.0** (i komerčně, uvést ČHMÚ) |
| **MET Norway** (`api.met.no`) | Ano (bez nárazů v `/compact` a dohlednosti) | **Ne** (jen `symbol_code` srážek) | Ne | 1–6 h (ToS: cache ≥ 3 h mimo Skandinávii) | Ne (povinný vlastní `User-Agent`) | Hlavička `*`, ale **nekompatibilní s ToS v prohlížeči** | CC BY 4.0 (nutná proxy kvůli `User-Agent`) |
| **HolidayInfo / Sitour CZ** (`exports.holidayinfo.cz`) | Ano (střediskové hlášení) | Ano (sjezdovka/vrchol/údolí, nový sníh) | Ano | ~5 min | **Ano** (smluvní `account=user:pass`) | **Ne** (B2B XML export) | Proprietární smlouva se Sitour CZ |
| **Horská služba ČR** (`horskasluzba.cz`) | Jen web HTML | Jen web HTML (+ laviny) | Ne | Denně / operativně | — (žádné veřejné API) | **Ne** (`no-store`, jen `<iframe>` mapa) | Nekomerční web, bez open-data licence |
| **LiftRadar** (`liftradar.eu`) | Ne | Částečně (`mountain_cm`, `valley_cm`, `fresh_cm`; často `null`) | Ano (42 středisek v ČR) | ~1–2× denně | Ne | **Ano (`*`)** | ODbL pro geometrie; česká data bez ověřené upstream licence |
| **Jednotlivé skiareály** (`skiareal.cz`, `skiresort.cz`, `klinovec.cz`) | Neveřejné widgety | Neveřejné widgety | Neveřejné widgety | Různě | — (nedokumentováno) | Ne / negarantováno | Bez veřejné API licence |

---

## Detailní analýza jednotlivých zdrojů

### 1. Open-Meteo (`api.open-meteo.com`)

- **Primární zdroje:**
  - Dokumentace Weather Forecast API: https://open-meteo.com/en/docs
  - Dokumentace DWD ICON API: https://open-meteo.com/en/docs/dwd-api
  - Podmínky užití a limity: https://open-meteo.com/en/terms
  - Ceník a licence: https://open-meteo.com/en/pricing
- **Dostupné metriky (ověřeno živým voláním 2026-12-02):**
  - Parametr `current` (interval `900` s = 15 min): `temperature_2m` (°C), `apparent_temperature` (°C), `weather_code` (WMO kód stavu počasí), `cloud_cover` (%), `surface_pressure` (hPa), `wind_speed_10m` (km/h), `wind_direction_10m` (°), `wind_gusts_10m` (km/h), `snowfall` (cm), **`snow_depth` (m)**.
  - Parametr `hourly`: `snow_depth` (m), `visibility` (m), `freezing_level_height` (m).
  - Živý test pro Sněžku (`latitude=50.7360&longitude=15.7397&elevation=1603`) na `/v1/dwd-icon` vrátil `temperature_2m: -1.0`, `apparent_temperature: -6.3`, `wind_speed_10m: 9.7`, `wind_gusts_10m: 19.4`, `cloud_cover: 0`, `surface_pressure: 844.3`, `snow_depth: 0.35` (35 cm — srovnatelné s reálným čidlem ČHMÚ na Luční boudě 38 cm).
- **Pokrytí a frekvence:** 100 % ČR na základě souřadnic a volitelného parametru `elevation` (korekce teploty podle nadmořské výšky). Nad ČR využívá vysoce přesný model **DWD ICON-D2** (rozlišení ~2,2 km, přepočet každé 3 h), `current` hodnoty mají krok 15 minut.
- **Autentizace a rate limity:** Bez API klíče na free tieru. Limity dle Terms of Use a živých hlaviček: **600 volání/min**, **5 000/hod**, **10 000/den** na IP adresu (váženo podle počtu lokalit a proměnných — živé hlavičky vrátily `X-RateLimit-Cost: 1.2` pro 1 lokalitu a `5.0` pro 5 lokalit v jednom dávkovém dotazu).
- **CORS:** Ověřeno živě s hlavičkou `Origin: https://example.com`:
  - `access-control-allow-origin: *`
  - `access-control-allow-methods: GET, POST, OPTIONS`
  - `access-control-expose-headers: x-ratelimit-cost, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-ratelimit-window, retry-after`
- **Licence a podmínky:** Data pod **CC BY 4.0** (nutno uvést zdroj *Open-Meteo.com*). Free API je výhradně pro **nekomerční použití** (osobní, hobby, open-source a neziskové projekty bez reklam a předplatného). Pro komerční provoz vyžaduje placený tarif (`customer-api.open-meteo.com`).
- **Omezení:** Jde o numerický model (NWP), nikoli přímé měření — nezachycuje technické zasněžování na sjezdovkách ani extrémní lokální závěje.

### 2. ČHMÚ Open Data (`opendata.chmi.cz`)

- **Primární zdroje:**
  - Portál otevřených dat (operativní 10min a 1h data): https://opendata.chmi.cz/meteorology/climate/now/data/
  - Metadata stanic a prvků: https://opendata.chmi.cz/meteorology/climate/now/metadata/ (`meta1-YYYYMMDD.json`, `meta2-YYYYMMDD.json`)
  - Dokumentace klimatologických dat: https://opendata.chmi.cz/meteorology/climate/Klimatologicka_data_popis.pdf
  - Licenční rámec: Národní databáze hydrometeorologických údajů dle zákona č. 262/2024 Sb., licence **CC BY 4.0** (https://www.chmi.cz).
- **Dostupné metriky (ověřeno živým rozborem `meta2-20261202.json` a `10m-*.json`):**
  - 10minutové soubory (`10m-<WSI>-<YYYYMMDD>.json`): teplota (`T`, `TMA`, `TMI`), vítr (`F`, `Fmax`, `Fprum`, `D`, `Dmax` v m/s a °), vlhkost (`H`), tlak (`P`), srážky (`SRA10M`), sluneční svit (`SSV10M`) a **automatická výška sněhu `SCEa` (cm)**.
  - 1hodinové soubory (`1h-<WSI>-<YYYYMMDD>.json`) na synoptických stanicích (Praděd, Lysá hora, Churáňov): oblačnost (`N` v osminách), vodorovná dohlednost (`VV`), stav počasí (`ww`), rosný bod (`Td`), tlak (`P`).
  - Živý test pro Luční boudu (`10m-0-203-0-11633-20261202.json` v 06:37 UTC): poslední záznam `2026-12-02T05:50:00Z` obsahoval `T = -1.2 °C`, `F = 0.8 m/s`, `Fmax = 1.5 m/s`, **`SCEa = 38.0 cm`**.
- **Pokrytí českých hor (ověřeno v `meta1-20261202.json`):**
  - Celkem 758 stanic, z toho **39 stanic v nadmořské výšce ≥ 900 m** napříč všemi českými pohořími.
  - **92 stanic v ČR hlásí automatickou výšku sněhu `SCEa` každých 10 minut**, z toho v horách mj.:
    - Krkonoše: Luční bouda (1413 m, `0-203-0-11633`), Labská bouda (1320 m, `0-203-0-11640`), Černá hora (1297 m, `0-203-0-10102004001`), Richtrovy Boudy (1222 m), Dvoračky (1115 m), Obří důl (950 m).
    - Jeseníky & Králický Sněžník: Malý Děd (1367 m, `0-203-0-20201004002`), Jelení studánka (1238 m), Dolní Morava – Slaměnka (1105 m), Červenohorské sedlo (1010 m), Paprsek (999 m).
    - Šumava: Zlatý stoleček (1197 m), Větřín (1157 m), Rokytská slať (1098 m), Horská Kvilda (1052 m), Kubova Huť (997 m).
    - Orlické hory, Jizerské hory, Beskydy, Krušné hory: Velká Deštná (1105 m), Rozmezí (993 m), Velká Čantoryje (952 m), Přebuz (904 m), Bílý Kříž (892 m).
  - *Důležitá nuance:* Vrcholové stanice nemívají všechny senzory na jednom místě — např. **Sněžka, Poštovna (`0-20000-0-11653`, 1602 m)** měří 10min teplotu, vítr a vlhkost, ale nemá `SCEa` (nutno párovat s nedalekou Luční boudou); **Praděd (`0-203-0-11735`, 1490 m)** má 10min vítr/teplotu a 1h oblačnost/dohlednost/stav počasí, ale `SCEa` měří sousední Malý Děd.
- **Autentizace, rate limity a CORS:**
  - Bez API klíče (statické JSON soubory na `nginx/1.22.1`, ~45 KB/stanice/den).
  - **CORS NENÍ povoleno** (ověřeno živě na adresáři i na `10m-0-20000-0-11406-20261202.json` s `Origin: https://example.com` — odpověď neobsahuje žádnou `Access-Control-Allow-*` hlavičku). Přímý `fetch()` z webové aplikace selže na CORS; je nutná lehká proxy.
- **Licence:** **CC BY 4.0** — zdarma pro nekomerční i komerční využití s povinností uvést zdroj (*Český hydrometeorologický ústav / ČHMÚ*).

### 3. MET Norway Locationforecast 2.0 (`api.met.no`)

- **Primární zdroje:**
  - API dokumentace: https://api.met.no/weatherapi/locationforecast/2.0/documentation
  - Terms of Service: https://api.met.no/doc/TermsOfService
- **Dostupné metriky (ověřeno živě na `/compact` pro Sněžku):** `air_temperature`, `wind_speed`, `wind_from_direction`, `cloud_area_fraction`, `air_pressure_at_sea_level`, `relative_humidity`, `precipitation_amount` a kvalitativní `symbol_code`. **Neposkytuje výšku sněhu (`snow_depth`)**, dohlednost ani stav sjezdovek.
- **CORS a identifikace:** Ačkoliv server živě vrátil `Access-Control-Allow-Origin: *`, **podmínky užití (ToS) striktně vyžadují unikátní hlavičku `User-Agent`** s názvem aplikace a kontaktem a zakazují generické prohlížečové `User-Agent` řetězce (hrozí zablokování IP). Protože prohlížeče dle specifikace Fetch zakazují měnit hlavičku `User-Agent`, **nelze API v souladu s ToS volat přímo z prohlížeče** (vyžaduje backend proxy). Mimo Skandinávii ToS navíc vyžadují minimálně 3hodinové cachování.
- **Licence:** CC BY 4.0. Pro českou horskou aplikaci je Open-Meteo ve všech směrech výhodnější (má navíc `snow_depth`, nárazy větru, dohlednost a legální přímý prohlížečový přístup).

### 4. HolidayInfo / Sitour CZ (`holidayinfo.cz`)

- **Primární zdroje:**
  - Exportní portál: https://exports.holidayinfo.cz / https://www.holidayinfo.cz
- **Dostupné metriky:** Nejobsáhlejší středisková data v ČR — výška sněhu (sjezdovka/vrchol/údolí, nový sníh, typ sněhu), počet otevřených lanovek a sjezdovek, teplota a počasí ve střediscích. Aktualizace exportů cca do 5 minut.
- **Přístup, CORS a licence:** **Nejedná se o veřejné otevřené API.** XML exporty vyžadují smluvní/partnerský přístup se společností Sitour CZ (`account=jméno:heslo`, kontakt `exports@holidayinfo.cz`), povinnou atribuci *„Zdroj dat: www.holidayinfo.cz, (c) Sitour CZ“* a neoprávněné scrapování webu je smluvně zakázáno. Bez CORS.

### 5. Horská služba ČR (`horskasluzba.cz`)

- **Primární zdroje:**
  - Web počasí a sněhu: https://www.horskasluzba.cz/cz/pocasi-na-horach
- **Dostupné metriky:** Počasí na hřebenech, výška sněhu, lavinové nebezpečí — vše pouze v lidsky čitelné HTML podobě (a formou oficiálního `<iframe>` pro vložení mapy).
- **Přístup, CORS a licence:** **Žádné veřejné JSON/XML/RSS API neexistuje.** Živá kontrola HTTP hlaviček potvrdila Cloudflare proxy, `cache-control: no-store`, `content-security-policy: frame-ancestors 'self' http://127.0.0.1` a absenci CORS. Data nemají otevřenou licenci pro strojové vytěžování.

### 6. LiftRadar (`liftradar.eu`) — komunitní agregátor lyžařských středisek

- **Primární zdroje:**
  - API dokumentace: https://liftradar.eu/api
  - Index středisek: https://liftradar.eu/json/index.json (OpenAPI 3.1 + JSON Schema)
  - Přehled zdrojů: https://liftradar.eu/json/sources.json
- **Dostupné metriky (ověřeno živě na `index.json` a `cz/cerna-hora.json`):**
  - Pokrývá **42 českých středisek** (Špindlerův Mlýn, Černá hora, Pec pod Sněžkou, Klínovec, Praděd, Červenohorské sedlo, Zadov, Lipno, Bílá, Ještěd, Harrachov ad.).
  - Vrací `status` (`open`/`closed`), `snow` (`mountain_cm`, `valley_cm`, `fresh_cm`, `condition`), `lifts` (`open`/`total` + rozpad dle typu), `slopes` (`open`/`total`, `open_km`/`total_km` + rozpad dle obtížnosti) a lavinové nebezpečí (`avalanche`). **Neobsahuje aktuální počasí** (teplota, vítr, oblačnost).
- **CORS a aktualizace:** Živě ověřeno `access-control-allow-origin: *` (statický JSON přes Cloudflare, bez API klíče). Aktualizace cca 1–2× denně; u zavřených středisek bývá `snow` nevyplněno (`null`).
- **Rizika a licence:** Nezávislý komunitní projekt jednoho autora (`miron@liftradar.eu`). Pole `source_details` u českých středisek uvádí jako zdroj `kudyznudy.cz` a `horskasluzba.cz` s `"attribution_required": null` (neověřené licenční podmínky upstreamu). Hodí se nanejvýš jako volitelná nekritická vrstva pro sjezdovky/lanovky s graceful fallbackem, nikoli jako primární zdroj.

### 7. Individuální weby českých skiareálů (`skiareal.cz`, `skiresort.cz`, `klinovec.cz`, `dolnimorava.cz`)

- Žádné z hlavních českých středisek nepublikuje oficiálně zdokumentované, otevřeně licencované veřejné JSON API. Jejich weby na pozadí volají interní CMS/widget endpointy (často napojené na HolidayInfo/Sitour) bez SLA, bez CORS a bez záruky stability.

---

## Dopad na architektonické rozhodnutí (#6)

- **Varianta A — Čistě klientská v1 (zero-backend):**
  - Použít **Open-Meteo (`/v1/dwd-icon` nebo `/v1/forecast`)** přímo z prohlížeče (CORS `*`, dávkový dotaz pro všechny kamery najednou, 15min data včetně `snow_depth`).
  - Nutné dodržet nekomerční režim a uvést atribuci *Open-Meteo.com* (CC BY 4.0).
- **Varianta B — Lehký backend / edge proxy (např. Cloudflare Worker + cache 5–10 min):**
  - Otevírá přístup k **ČHMÚ Open Data (`opendata.chmi.cz`)** — reálná 10minutová měření teploty, větru a výšky sněhu (`SCEa`) pod **CC BY 4.0** (bez omezení na nekomerční použití).
  - Ideální hybridní kombinace v backendu: **ČHMÚ** pro skutečnou teplotu, vítr a výšku sněhu (`SCEa`) z nejbližší horské stanice + **Open-Meteo** pro `weather_code`, oblačnost, pocitovou teplotu a fallback pro lokality bez čidla sněhu.
