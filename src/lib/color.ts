/** WCAG relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two `#rrggbb` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on `hex` (WCAG relative luminance). */
export function readableInk(hex: string): string {
  const l = luminance(hex);
  // Contrast with #1a1b1d (L≈0.011) vs with white (L=1): pick the larger.
  return (l + 0.05) / 0.061 >= 1.05 / (l + 0.05) ? "#1a1b1d" : "#ffffff";
}

/** The contrast guests get on `hex`: their pages write on it in `readableInk`, in the light and the dark theme alike. */
export function inkContrast(hex: string): number {
  return contrastRatio(readableInk(hex), hex);
}

/**
 * A button in the event's colour that stays readable: its ink from
 * `readableInk`, and, for the few mid-tones where neither ink reaches 4.5:1,
 * the colour darkened until white text does.
 */
export function readableButton(hex: string): { background: string; ink: string } {
  const ink = readableInk(hex);
  if (contrastRatio(ink, hex) >= 4.5) return { background: hex, ink };
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (let k = 0.95; k > 0; k -= 0.05) {
    const darker = `#${channels.map((c) => Math.round(c * k).toString(16).padStart(2, "0")).join("")}`;
    if (contrastRatio("#ffffff", darker) >= 4.5) return { background: darker, ink: "#ffffff" };
  }
  return { background: "#1a1b1d", ink: "#ffffff" };
}
