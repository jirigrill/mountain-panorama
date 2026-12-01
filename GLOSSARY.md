# Mountain Panorama — Domain Glossary

- **Webcam**: A catalog entry in `data/` with location metadata (name, elevation, region, stream/image source) and audio/ambient pairing.
- **Frame**: A decoded JPEG image buffer + pixel luminance stats produced through `ImageDecoder` (`jpeg-js` in tests).
- **Dark Frame**: A nighttime/black webcam frame detected deterministically via luminance threshold and handled cleanly by the player/UI.
- **Seams (`src/contracts.ts`)**: Pure injected interfaces (`FetchLike`, `Clock`, `Rng`, `ImageDecoder`) enabling deterministic, zero-network tests.
- **Overlay**: Metadata strip displaying location, elevation, and weather/temperature without blocking the webcam view.
