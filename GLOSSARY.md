# Mountain Panorama — Domain Glossary

- **Webcam**: A catalog entry in `data/` with location metadata (name, elevation, region, stream/image source) and audio/ambient pairing.
  _Avoid_: "camera", "stream"
- **Frame**: A decoded JPEG image buffer + pixel luminance stats produced through `ImageDecoder` (`jpeg-js` in tests).
  _Avoid_: "image", "snapshot"
- **Dark Frame**: A nighttime/black webcam frame detected deterministically via luminance threshold and handled cleanly by the player/UI.
  _Avoid_: "black screen", "offline frame"
- **Seams (`src/contracts.ts`)**: Pure injected interfaces (`FetchLike`, `Clock`, `Rng`, `ImageDecoder`) enabling deterministic, zero-network tests.
  _Avoid_: "mocks", "adapters"
- **Overlay**: Metadata strip displaying location, elevation, and weather/temperature without blocking the webcam view.
  _Avoid_: "HUD", "banner"
