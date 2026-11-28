declare module "bmp-js" {
  interface BitmapData {
    data: Uint8Array;
    width: number;
    height: number;
  }
  export function decode(input: Buffer): BitmapData;
}
