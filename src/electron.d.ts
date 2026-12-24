declare module "electron" {
  interface NativeImage {
    isEmpty(): boolean;
  }
  export const clipboard: {
    writeText(text: string): void;
    write(content: { html: string; text: string }): void;
    writeImage(image: NativeImage): void;
  };
  export const nativeImage: {
    createFromBuffer(buffer: Buffer): NativeImage;
  };
}
