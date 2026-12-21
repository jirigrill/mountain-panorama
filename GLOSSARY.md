# Mountain Panorama

Passive fullscreen Czech mountain panorama viewer combining live video streams, current weather and snow conditions, and continuous ambient music.

## Language

**Spot**:
A geographic place of interest (peak, ski resort, mountain town, or notable viewpoint) with location metadata, optional operator attribution, per-metric ObservationSource bindings, and a single attached VideoFeed.
_Avoid_: Webcam, camera, location, POI

**Catalog**:
The curated, region-ordered collection of Spots that the viewer cycles through.
_Avoid_: Playlist (reserved for Soundtrack), feed list, database

**VideoFeed**:
A continuous live video stream attached 1:1 to a Spot (no static snapshots or recorded clips in v1).
_Avoid_: Frame, snapshot, webcam, recorded clip

**StreamHealth**:
Whether a Spot's VideoFeed is currently `live` (playable) or `unavailable`, checked before or during playback.
_Avoid_: Liveness, playback state, online status

**Conditions**:
Current measured weather and snow observations (temperature, wind, snow depth) fetched on demand for a Spot right before switching to it, never computed or modelled, with any metric lacking a nearby fresh reading omitted.
_Avoid_: Weather report, telemetry, forecast

**ObservationSource**:
A verified external weather or snow station or feed that provides measured observations, bound per Conditions metric on a Spot in priority order (primary and optional backups).
_Avoid_: Endpoint, weather API, provider, station (when referring to the general concept)

**Overlay**:
Non-intrusive metadata strip displaying a Spot's identity and available Conditions over the live video, gracefully hiding any metric that is unavailable or zero-snow in summer.
_Avoid_: HUD, banner

**Soundtrack**:
The continuous background music playlist playing independently of Spot switches, cycling endlessly through available Tracks.
_Avoid_: Radio, background audio, BGM

**Track**:
A single self-hosted audio piece in the Soundtrack, verified and preloaded before playback so transitions remain seamless.
_Avoid_: Song, clip, AudioTrack (in domain prose)
