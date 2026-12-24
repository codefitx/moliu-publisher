// Contour traced from the selected monogram design.
// The markup stays vector-based; no font or raster is needed at runtime.
import markUrl from "./assets/moliu-mark.svg";

export const MOLIU_ICON = "moliu-mark";
export function brandIconSvg(): string {
  const comma = markUrl.indexOf(",");
  const content = markUrl.slice(comma + 1);
  return markUrl.slice(0, comma).endsWith(";base64") ? atob(content) : decodeURIComponent(content);
}
