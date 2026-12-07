// Public website only. Never use these colors as private portal theme tokens.
const HEX = /^#[0-9a-f]{6}$/i;
const DEFAULT_PRIMARY = "#1F6B3B";

export type WebsitePalette = { primary_color: string; accent_color: string; footer_color: string };

export function normalizePublicColor(value: unknown): string | null {
  return typeof value === "string" && HEX.test(value) ? value.toUpperCase() : null;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map(i => {
    const channel = parseInt(hex.slice(i, i + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

export function publicColorContrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

export function publicColorForeground(color: string): string {
  return publicColorContrast(color, "#FFFFFF") >= publicColorContrast(color, "#000000")
    ? "#FFFFFF" : "#000000";
}

export function resolvePublicSchoolTheme(storedPrimary: unknown, palette?: Partial<WebsitePalette> | null) {
  const primary = normalizePublicColor(palette?.primary_color) ?? normalizePublicColor(storedPrimary) ?? DEFAULT_PRIMARY;
  const accent = normalizePublicColor(palette?.accent_color) ?? primary;
  const footer = normalizePublicColor(palette?.footer_color) ?? primary;
  return {
    primary, accent, footer,
    primaryForeground: publicColorForeground(primary),
    accentForeground: publicColorForeground(accent),
    footerForeground: publicColorForeground(footer),
    // Titles and links are rendered on a light card, not a branded surface.
    heading: publicColorContrast(primary, "#FFFFFF") >= 4.5 ? primary : "#000000",
  };
}
