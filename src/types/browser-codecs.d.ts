declare module "utif" {
  interface UtifIfd {
    width: number;
    height: number;
    [key: string]: unknown;
  }
  const UTIF: {
    decode(buffer: ArrayBuffer): UtifIfd[];
    decodeImage(buffer: ArrayBuffer, ifd: UtifIfd): void;
    toRGBA8(ifd: UtifIfd): Uint8Array;
    encodeImage(
      rgba: ArrayBuffer,
      width: number,
      height: number,
      metadata?: Record<string, unknown>,
    ): ArrayBuffer;
  };
  export default UTIF;
}

declare module "gifenc" {
  export function quantize(
    rgba: Uint8Array | Uint8ClampedArray,
    maxColors: number,
    options?: { format?: "rgb565" | "rgb444" | "rgba4444"; oneBitAlpha?: boolean | number },
  ): number[][];
  export function applyPalette(
    rgba: Uint8Array | Uint8ClampedArray,
    palette: number[][],
    options?: { format?: "rgb565" | "rgb444" | "rgba4444" },
  ): Uint8Array;
  export function GIFEncoder(options?: Record<string, unknown>): {
    writeFrame(
      index: Uint8Array,
      width: number,
      height: number,
      options?: { palette?: number[][]; delay?: number },
    ): void;
    finish(): void;
    bytes(): Uint8Array;
  };
}

declare module "*.mjs?url" {
  const url: string;
  export default url;
}

declare module "@imagemagick/magick-wasm/magick.wasm?url" {
  const wasmAssetUrl: string;
  export default wasmAssetUrl;
}
