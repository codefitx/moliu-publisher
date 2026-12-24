const MIME_BY_EXTENSION: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export type ImageKind = "raster" | "svg" | null;

export function imageKind(path: string): ImageKind {
  const extension = extensionOf(path);
  if (extension === "svg") return "svg";
  return MIME_BY_EXTENSION[extension] ? "raster" : null;
}

export function imageMime(path: string): string | null {
  return MIME_BY_EXTENSION[extensionOf(path)] ?? null;
}

function extensionOf(path: string): string {
  const name = path.split("/").pop() ?? path;
  const separator = name.lastIndexOf(".");
  return separator === -1 ? "" : name.slice(separator + 1).toLowerCase();
}
