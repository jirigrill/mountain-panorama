import jpeg from "jpeg-js";
import type { DecodedImage, ImageDecoder } from "../contracts.js";

export class JpegJsDecoder implements ImageDecoder {
  decode(bytes: Uint8Array): DecodedImage {
    const raw = jpeg.decode(bytes, { useTArray: true });
    return {
      width: raw.width,
      height: raw.height,
      data: raw.data,
    };
  }
}
