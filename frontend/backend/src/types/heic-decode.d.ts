declare module 'heic-decode' {
  interface DecodedImage {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
  }
  interface Image {
    readonly width: number;
    readonly height: number;
    decode(): Promise<DecodedImage>;
  }
  interface Images extends Array<Image> {
    dispose(): void;
  }
  const decode: { all(options: { buffer: Uint8Array }): Promise<Images> };
  export default decode;
}
