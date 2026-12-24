export type Rgba = [number, number, number, number];
export type Rgb = [number, number, number];

/** Parses computed colors (`rgb()` / `rgba()`) and hex values used in tests. */
export function parseCssColor(value: string): Rgba | null {
  const input = value.trim().toLowerCase();
  if (!input) return null;
  if (input === "transparent") return [0, 0, 0, 0];
  const hex = /^#([0-9a-f]{3,8})$/.exec(input);
  if (hex) {
    const digits = hex[1];
    if (digits.length === 3 || digits.length === 4) {
      const values = [...digits].map((digit) => Number.parseInt(digit + digit, 16));
      return [values[0], values[1], values[2], digits.length === 4 ? values[3] / 255 : 1];
    }
    if (digits.length === 6 || digits.length === 8) {
      return [
        Number.parseInt(digits.slice(0, 2), 16),
        Number.parseInt(digits.slice(2, 4), 16),
        Number.parseInt(digits.slice(4, 6), 16),
        digits.length === 8 ? Number.parseInt(digits.slice(6, 8), 16) / 255 : 1,
      ];
    }
    return null;
  }
  const match = /^rgba?\(\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(input);
  if (!match) return null;
  const channel = (raw: string) => raw.endsWith("%") ? Number.parseFloat(raw) * 2.55 : Number.parseFloat(raw);
  const alpha = match[4] === undefined ? 1 : match[4].endsWith("%") ? Number.parseFloat(match[4]) / 100 : Number.parseFloat(match[4]);
  const values = [channel(match[1]), channel(match[2]), channel(match[3]), alpha];
  if (values.some((entry) => !Number.isFinite(entry))) return null;
  return [clamp(values[0]), clamp(values[1]), clamp(values[2]), clamp(values[3], 0, 1)];
}

/** Composites a foreground color over an opaque background. */
export function composite(color: Rgba, background: Rgb): Rgb {
  const alpha = clamp(color[3], 0, 1);
  return [
    color[0] * alpha + background[0] * (1 - alpha),
    color[1] * alpha + background[1] * (1 - alpha),
    color[2] * alpha + background[2] * (1 - alpha),
  ];
}

export function relativeLuminance(color: Rgb): number {
  const [red, green, blue] = color.map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

/** WCAG contrast ratio between two opaque colors. */
export function contrastRatio(foreground: Rgb, background: Rgb): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

export function formatRatio(value: number): string {
  return `${Math.round(value * 100) / 100}:1`;
}

function clamp(value: number, minimum = 0, maximum = 255): number {
  return Math.min(maximum, Math.max(minimum, value));
}
