# Recorded panoramic clips alongside live HLS via a Worker metadata resolver

To reach geographic parity with ČT Panorama across Czech mountain regions where public live HLS is unavailable (such as Šumava, Jizerské hory, Orlické hory, Králický Sněžník, and flagship Krkonoše/Beskydy resorts), `VideoFeed` supports two `FeedType` values: continuous `live` HLS streams and periodic `recorded` panoramic sweep MP4 clips (initially from Holidayinfo/Sitour). Static JPEG snapshots remain excluded. The `Overlay` differentiates them with a `LIVE` badge (with live indicator dot) versus a muted `RECORDED` badge (no timestamp suffix), while keeping a uniform 20 s dwell across all Spots.

Because Holidayinfo MP4 URLs require the current clip's capture timestamp (`dt=<YYYYMMDDHHMMSS>`, returning `404` when omitted) but serve the video file directly with `Access-Control-Allow-Origin: *` and byte-range support, a Cloudflare Worker endpoint resolves the latest clip metadata (short-TTL cached), enforces a **2-hour freshness threshold** so stale cameras report `StreamHealth = "unavailable"`, and returns the direct MP4 URL for browser playback.

## Considered Options

- **Stay strictly HLS-only:** Rejected because probing operators across missing ČT Panorama regions showed almost no public live HLS coverage outside the existing four regions; parity with ČT Panorama requires recorded panoramic sweeps.
- **Proxy recorded MP4 bytes through the Cloudflare Worker:** Rejected because Holidayinfo already serves `ACAO: *` and `Accept-Ranges: bytes`; resolving metadata only keeps video bandwidth off the Worker.
- **Play stale recorded clips indefinitely or dwell for the full 40 s clip:** Rejected because hours-old clips mislead viewers like dead streams (hence the 2-hour freshness cutoff), and a uniform 20 s dwell preserves a consistent broadcast rhythm across live and recorded Spots.

## Consequences

- `Catalog` expands to 12 Czech mountain/hill regions (excluding non-mountain city cameras) in West → East tour order; where a live HLS Spot and a TV Panorama recorded Spot overlap on the same resort, curation picks the higher-quality feed rather than duplicating the resort.
- `VideoSlot` / `VideoSlotFactory` must play both HLS streams (`feedType: "live"`) and direct MP4 clips (`feedType: "recorded"`), with recorded feeds resolved through an injected seam so offline tests remain deterministic and zero-network.
- New Spots continue to bind `ObservationSource` stations strictly under ADR-0003 guardrails (`chmi-10m` and `dwd-poi`), omitting metrics when no qualifying station exists.
