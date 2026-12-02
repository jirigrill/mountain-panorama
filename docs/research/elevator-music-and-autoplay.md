# Průzkum: Zdroje výtahové hudby a prohlížečová omezení autoplay

**Související tickety:** #4 (výzkum), #7 (rozhodnutí o zdroji hudby a strategii spuštění zvuku), #1 (Mountain Panorama v1)  
**Cíl:** Zmapovat z primárních zdrojů konkrétní možnosti nepřetržité „výtahové hudby“ (ambient / lounge / muzak) pro offline-first webovou aplikaci a ověřit přesná pravidla autoplay policy v Chrome, Safari a Firefoxu pro čistě pasivní fullscreen provoz.

---

## 1. Zdroje nepřetržité „výtahové hudby“

### 1.1 Royalty-free / CC0 / CC-BY lokální nebo self-hosted MP3/OGG knihovny

| Zdroj | Licence | Atribuce | Vhodnost pro „výtahový“ styl | Velikost / formát | Poznámky a omezení |
| --- | --- | --- | --- | --- | --- |
| **Incompetech** (Kevin MacLeod) | **CC BY 4.0** (zdarma) nebo placená standardní licence bez atribuce | **Povinná** u bezplatné verze (název skladby, autor, URL licence) | **Vysoká** — ikonické elevator/lounge skladby (*Local Forecast*, *Bossa Antigua*, *Airport Lounge*) | ~2–4 MB / skladba (MP3 128–192 kbps); 1 hodina playlistu ≈ 55–85 MB | Stabilní, jasná licence, přímý download MP3. Atribuci lze elegantně zobrazovat v overlay („Now Playing“) nebo v patičce/o aplikaci. |
| **FreePD.com** | CC0 1.0 (Public Domain) | Nepovinná | Vysoká (dřívější CC0 katalog K. MacLeoda) | — | **Upozornění:** Web `freepd.com` byl po 17 letech **trvale ukončen a je offline** [4]. Nelze jej použít jako aktivní zdroj. |
| **Pixabay Music** | **Pixabay Content License** | Nepovinná | Střední až vysoká (lounge, bossa nova, ambient) | ~2–5 MB / skladba (MP3) | Povoluje použití jako podkres uvnitř větší aplikace; **zakazuje standalone distribuci** surových audio souborů [5]. Nevhodné, pokud by raw MP3 měly být volně redistribuovatelné v open-source repozitáři. |
| **Freesound / OpenGameArt / Wikimedia Commons** | Smíšené (**CC0**, **CC BY 4.0**, CC BY-SA) | Dle konkrétního souboru | Nízká až střední (nutná ruční kurace) | MP3 / OGG / WAV (nutná komprese na OGG/MP3) | Licence je nutno ověřit a zdokumentovat pro každou skladbu zvlášť. |

**Příklad povinné atribuce (Incompetech, CC BY 4.0)** [3]:
```text
"Local Forecast" Kevin MacLeod (incompetech.com)
Licensed under Creative Commons: By Attribution 4.0 License
http://creativecommons.org/licenses/by/4.0/
```

**Shrnutí varianty 1.1:**
- **Plusy:** 100% deterministické přehrávání, funguje offline (např. ze statických assetů nebo lokálního cache), nulové CORS problémy (same-origin), nulová závislost na dostupnosti cizích serverů, autentický „ČT Sport Panorama“ zvuk (bossa nova / smooth lounge).
- **Mínusy:** Nutnost hostovat a verzovat audio soubory (typicky 15–50 MB pro pestrý smyčkovaný playlist) a u CC BY 4.0 správně uvádět atribuci.

---

### 1.2 Veřejné internetové ambient / lounge radio streamy (Icecast / HLS)

| Zdroj | Typ | Licenční podmínky / ToS | 24/7 stabilita | CORS a technické limity |
| --- | --- | --- | --- | --- |
| **SomaFM** (např. *Groove Salad*, *Drone Zone*, *Illinois Street Lounge*) | Nezávislé internetové rádio (Icecast MP3/AAC) | Posluchači financovaný projekt; **zakazuje neautorizovaný re-streaming, scraping a obcházení oficiálního ekosystému** ve třetistranných aplikacích bez schválení [6]. | Vysoká (dlouhodobý 24/7 provoz) | Viz poznámka o CORS níže. Pro veřejnou webovou aplikaci nevhodné bez výslovného souhlasu. |
| **Radio Browser** (`api.radio-browser.info`) | Komunitní katalog URL streamů (Icecast/Shoutcast/HLS) | **Metadata katalogu jsou Public Domain** (software GPL), ale **samotné audio streamy podléhají autorským právům jednotlivých stanic** [7]. | Proměnlivá (jednotlivé stanice mění URL nebo vypadávají) | Časté `http://` streamy způsobují **mixed-content blokaci** na `https://` stránkách; nejednotné CORS hlavičky. |

**Technická poznámka ke CORS (MDN Web Docs)** [8]:
- Prosté přehrávání přes `<audio src="https://...">` **nevyžaduje CORS hlavičky** (prohlížeč přehraje tzv. opaque response).
- Jakmile ale stream napojíme do Web Audio API přes `AudioContext.createMediaElementSource()` (např. pro plynulý crossfade, normalizaci hlasitosti, EQ nebo vizualizaci), prohlížeč vyžaduje současně:
  1. atribut `crossorigin="anonymous"` na elementu `<audio>` (nastavený před `src`), a
  2. hlavičku `Access-Control-Allow-Origin` ze streamovacího serveru.
- Bez splnění obou podmínek prohlížeč z bezpečnostních důvodů označí element jako *tainted* a `createMediaElementSource()` **tiše vydává nuly (ticho)** [8].

**Shrnutí varianty 1.2:**
- **Plusy:** Nulová velikost audio assetů v repozitáři, nekonečná rozmanitost bez nutnosti spravovat playlist.
- **Mínusy:** Porušuje offline-first princip aplikace, licenční/ToS riziko při embedování třetistranných rádií, riziko výpadků URL a mixed-content/CORS komplikace.

---

### 1.3 Procedurální generování přes Web Audio API

| Přístup | Licence | Velikost | Charakter zvuku | Offline & 24/7 spolehlivost |
| --- | --- | --- | --- | --- |
| **Čisté nativní Web Audio API** | Standard prohlížeče (0 závislostí) | ~2–5 kB kódu, **0 B audio souborů** | Generativní ambient / teplé Rhodes-like FM akordy, měkké pady, filtrovaný šum | **100% offline, nekonečný běh bez opakování** |
| **Tone.js** (`Tonejs/Tone.js`) | **MIT License** [9] | Vyšší JS bundle (~200+ kB min), 0 B audio (pokud se nepoužijí samply) | Bohatší syntezátory, hudební `Transport` scheduling, reverb/delay efekty | **100% offline** |
| **Generative.fm / `generative-music`** (Alex Bainter) | **MIT License** [10] | Vyžaduje Tone.js + případně samply nástrojů | Dlouhé, pomalé ambientní kompozice | Závislé na tom, zda vybraná skladba používá samply |

**Shrnutí varianty 1.3:**
- **Plusy:** Nulové licenční komplikace, nulová síťová závislost, 0 B binárních audio assetů, plná kontrola nad dynamikou a plynulými přechody, nikdy neskončí ani nevypadne.
- **Mínusy:** Bez samplů zní výstup spíše jako syntetický ambient/chillout než klasický „výtahový“ bossa-nova/lounge orchestr z ČT Sport Panorama. Vynikající ale jako **vestavěný offline fallback** nebo volitelný „Ambient Synth“ režim.

---

## 2. Pravidla prohlížečového Autoplay pro pasivní fullscreen webovou aplikaci

Podle MDN [11] a primární dokumentace výrobců prohlížečů [1][2][12] platí jednotné základní pravidlo: **čistě pasivní webová stránka bez jakéhokoli uživatelského gesta a bez předchozí konfigurace prohlížeče nemůže automaticky přehrát zvuk**. Toto omezení platí stejně pro `<audio>` / neztlumené `<video>` (`play()` vrací odmítnutou `Promise` s `NotAllowedError`) i pro **Web Audio API** (`AudioContext` startuje ve stavu `"suspended"` a vyžaduje `.resume()` vyvolané z uživatelské interakce) [11].

### 2.1 Srovnání prohlížečů z primárních zdrojů

| Prohlížeč | Výchozí politika pro zvuk bez interakce | Výjimky bez zásahu uživatele do nastavení | Explicitní přepsání pro pasivní / kiosk provoz |
| --- | --- | --- | --- |
| **Chrome / Chromium** [1][13] | **Blokováno** (`<audio>` i `AudioContext`). Ztlumené médium je vždy povoleno. | 1. Překročení **Media Engagement Index (MEI)** na desktopu (`chrome://media-engagement` — historie návštěv s přehráváním >7 s se zvukem).<br>2. Nainstalovaná **PWA** na desktopu nebo přidání na plochu na mobilu.<br>3. Delegace `allow="autoplay"` z top-level frame. | 1. CLI flag: `--autoplay-policy=no-user-gesture-required` (ideální pro kiosk/TV).<br>2. Enterprise politiky: `AutoplayAllowed` (globálně) nebo `AutoplayAllowlist` (seznam URL vzorů, např. `https://[*.]example.com`) [13]. |
| **Safari / WebKit** [2][14] | **Blokováno** (`Stop Media with Sound` na macOS; přísný požadavek user gesture na iOS). `AudioContext` je `"suspended"`. | Heuristiky engagementu na macOS; na iOS prakticky vyžadováno explicitní gesto uživatele. | **macOS:** Per-site nebo globální nastavení *Safari → Settings → Websites → Auto-Play → Allow All Auto-Play* [14].<br>**iOS:** Žádný CLI flag ani per-site výjimka pro zero-click zvuk. |
| **Firefox** [11][12] | **Blokováno** (výchozí úroveň *Block Audio*; ztlumené video projde, zvuk je zablokován). | Udělené oprávnění ke kameře/mikrofonu (nevhodné zneužívat). | Per-site nastavení přes ikonu v adresním řádku (*Autoplay → Allow Audio and Video*) nebo globálně *Settings → Privacy & Security → Permissions → Autoplay* [12]. |

### 2.2 Praktické důsledky a čisté způsoby spuštění zvuku

1. **Vizuál nesmí čekat na zvuk:** Ztlumené video / obrázky webkamer běží vždy ihned po načtení bez omezení [1][11].
2. **Detekce zablokovaného audia v runtime:**
   - U `<audio>`: vždy zpracovat `Promise` z `audio.play().catch(...)` (chyba `NotAllowedError`) [2][11].
   - U Web Audio API: kontrolovat `audioCtx.state === "suspended"` po pokusu o `audioCtx.resume()` [11].
3. **Jednorázové uživatelské gesto (fallback pro běžného návštěvníka):** Pokud je autoplay zablokován, zobrazit nerušivou výzvu (např. jemný indikátor v rohu „Klikněte kamkoli nebo stiskněte klávesu pro zapnutí hudby“). Jediný `click`, `keydown` nebo `touchstart` odemkne `<audio>` i `AudioContext` na celou dobu běhu stránky a indikátor zmizí.
4. **Čistý zero-click pasivní režim (TV / kiosk / druhý monitor):**
   - **Doporučená cesta:** Chromium/Chrome spuštěný s `--autoplay-policy=no-user-gesture-required` (případně v kombinaci s `--kiosk` nebo `--start-fullscreen`) [1].
   - **Alternativa bez CLI flagů:** Jednorázové povolení pro konkrétní URL v nastavení prohlížeče (Firefox *Allow Audio and Video* [12], Safari macOS *Allow All Auto-Play* [14]), nebo instalace jako desktopová PWA / vybudování MEI v Chrome [1].

---

## 3. Doporučení pro rozhodovací ticket (#7)

1. **Zdroj hudby:** Zvolit **kurátorovaný lokální/self-hosted playlist CC BY 4.0 skladeb** (např. výběr lounge/elevator tracků z Incompetech s nenápadnou atribucí v overlay) doplněný o **jednoduchý procedurální Web Audio API fallback** (pro 100% offline/zero-asset režim a testovatelnost). Veřejné třetistranné radio streamy nedoporučujeme jako primární zdroj kvůli ToS omezením, absenci licenčního vyčištění a riziku 24/7 výpadků.
2. **Autoplay strategie:** Implementovat **graceful autoplay** — při startu zkusit spustit zvuk automaticky (funguje okamžitě v kiosk režimu s `--autoplay-policy=no-user-gesture-required`, v povolené PWA nebo při per-site výjimce), a při zachycení `NotAllowedError` / `suspended` stavu nechat obraz plynule běžet a odemknout hudbu na první libovolné kliknutí či stisk klávesy.

---

## Primární zdroje

1. **Chrome for Developers — Autoplay policy in Chrome** (`developer.chrome.com/blog/autoplay`) — MEI, PWA výjimky, `--autoplay-policy=no-user-gesture-required`.
2. **WebKit Blog — Auto-Play Policy Changes for macOS** (`webkit.org/blog/7734/auto-play-policy-changes-for-macos/`) — politika user gesture, `play()` Promise handling, ztlumené přehrávání.
3. **Incompetech — Royalty-Free Music & CC BY 4.0 Attribution** (`incompetech.com/music/royalty-free/`) — licenční texty pro *Local Forecast*, *Bossa Antigua*, *Airport Lounge* (CC BY 4.0).
4. **FreePD.com** (`freepd.com`) — oznámení o trvalém ukončení provozu CC0 hudební knihovny.
5. **Pixabay — Content License Summary** (`pixabay.com/service/license-summary/`) — zákaz standalone distribuce digitálních souborů vs. povolení jako podkresu v aplikaci.
6. **SomaFM** (`somafm.com`) — podmínky pro třetistranné klienty a zákaz neautorizovaného re-streamingu.
7. **Radio Browser** (`radio-browser.info`) — Public Domain licence katalogových metadat (GPL software) s výhradou autorských práv k samotným streamům vysílatelů.
8. **MDN Web Docs — `AudioContext.createMediaElementSource()` & CORS** (`developer.mozilla.org/en-US/docs/Web/API/AudioContext/createMediaElementSource`) — požadavek `crossorigin="anonymous"` a `Access-Control-Allow-Origin` u cross-origin médií.
9. **Tone.js GitHub Repository — LICENSE.md** (`github.com/Tonejs/Tone.js/blob/dev/LICENSE.md`) — MIT licence.
10. **Generative Music (Alex Bainter) GitHub Organization** (`github.com/generative-music`) — MIT licence.
11. **MDN Web Docs — Autoplay guide for media and Web Audio APIs** (`developer.mozilla.org/en-US/docs/Web/Media/Autoplay_guide`) — pravidla pro HTMLMediaElement a `AudioContext.state === "suspended"`.
12. **Mozilla Support — Allow or block media autoplay in Firefox** (`support.mozilla.org/en-US/kb/block-autoplay`) — výchozí nastavení *Block Audio* a per-site *Allow Audio and Video*.
13. **Chrome Enterprise Policy List — `AutoplayAllowed` & `AutoplayAllowlist`** (`chromeenterprise.google/policies/`) — podnikové/kiosk politiky pro povolení autoplay dle URL vzorů.
14. **Apple Support — Change Auto-Play settings in Safari on Mac** (`support.apple.com/guide/safari/stop-autoplay-videos-ibrw29c6ecf8/mac`) — per-site a globální nastavení *Allow All Auto-Play*.
