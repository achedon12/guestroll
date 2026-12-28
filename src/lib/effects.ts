/**
 * Photo filters and frames. A filter is applied in the guest's browser before
 * the upload (see components/upload/applyEffects.ts): it is part of the photo.
 * A frame is drawn by the server (lib/images/frame.ts), which keeps the photo
 * without it too; the photo booth's screen draws the same frame for its preview.
 * The pixel math and the frame's plan live here, pure, so they are tested
 * without a browser and identical everywhere: canvas `filter` is missing on
 * older Safari.
 */

export const FILTERS = ["none", "bw", "warm", "vintage", "vivid"] as const;
export type Filter = (typeof FILTERS)[number];

export const FRAMES = ["none", "print", "border", "stamp"] as const;
export type Frame = (typeof FRAMES)[number];

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** Rewrites RGBA pixels in place. */
export function applyFilter(data: Uint8ClampedArray, filter: Filter): void {
  if (filter === "none") return;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    // Rec. 709 luma.
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    switch (filter) {
      case "bw": {
        // A touch of contrast: flat greys look washed out on a phone.
        const v = clamp((y - 128) * 1.12 + 128);
        data[i] = data[i + 1] = data[i + 2] = v;
        break;
      }
      case "warm":
        data[i] = clamp(r * 1.08 + 6);
        data[i + 1] = clamp(g * 1.02 + 2);
        data[i + 2] = clamp(b * 0.88);
        break;
      case "vintage": {
        // Sepia mixed with the original, lifted blacks, softened whites.
        const sr = 0.393 * r + 0.769 * g + 0.189 * b;
        const sg = 0.349 * r + 0.686 * g + 0.168 * b;
        const sb = 0.272 * r + 0.534 * g + 0.131 * b;
        data[i] = clamp(0.55 * sr + 0.45 * r) * 0.86 + 24;
        data[i + 1] = clamp(0.55 * sg + 0.45 * g) * 0.86 + 20;
        data[i + 2] = clamp(0.55 * sb + 0.45 * b) * 0.86 + 18;
        break;
      }
      case "vivid": {
        const s = 1.32;
        data[i] = clamp(((y + (r - y) * s - 128) * 1.08 + 128));
        data[i + 1] = clamp(((y + (g - y) * s - 128) * 1.08 + 128));
        data[i + 2] = clamp(((y + (b - y) * s - 128) * 1.08 + 128));
        break;
      }
    }
  }
}

/** Where the photo sits inside the framed canvas, and how big the canvas is. */
export function frameLayout(frame: Frame, width: number, height: number) {
  const short = Math.min(width, height);
  switch (frame) {
    case "print": {
      // Instant-print proportions: equal thin sides, a deep bottom for the caption.
      const side = Math.round(short * 0.055);
      const bottom = Math.round(short * 0.2);
      return { width: width + side * 2, height: height + side + bottom, x: side, y: side, captionHeight: bottom };
    }
    case "border": {
      const side = Math.round(short * 0.035);
      const bottom = Math.round(short * 0.09);
      return { width: width + side * 2, height: height + side + bottom, x: side, y: side, captionHeight: bottom };
    }
    default:
      return { width, height, x: 0, y: 0, captionHeight: 0 };
  }
}

/** The frame draws something on this photo: a stamp without a logo leaves it as it is. */
export function frameDraws(frame: Frame, hasLogo: boolean): boolean {
  return frame === "print" || frame === "border" || (frame === "stamp" && hasLogo);
}

/** The event's date as the frame writes it, in `locale`'s words ("20 June 2026"); empty without one. */
export function frameDate(eventDate: string | null, locale: string | undefined): string {
  if (!eventDate) return "";
  // Noon: the same day in every time zone the photo may be framed in.
  return new Intl.DateTimeFormat(locale || undefined, { dateStyle: "long" }).format(new Date(`${eventDate}T12:00:00`));
}

/** One line of the caption band; `y` is its middle, `size` the font size before fitting it. */
export interface FrameText {
  text: string;
  size: number;
  weight: 500 | 700;
  alpha: number;
  align: "center" | "left";
  x: number;
  y: number;
}

export interface FramePlan extends ReturnType<typeof frameLayout> {
  background: string;
  ink: string;
  /** No line is wider: the logo keeps its place beside the words. */
  maxTextWidth: number;
  texts: FrameText[];
  /** Where the logo goes, a square; null without one. */
  logo: { x: number; y: number; size: number } | null;
}

/**
 * Everything a frame draws on a `width` × `height` photo, where and how big:
 * the browser (canvas) and the server (sharp) both draw from this plan, so a
 * frame looks the same wherever it was drawn. `ink` is the text color on the
 * event color (see lib/color.ts `readableInk`).
 */
export function framePlan(frame: Frame, width: number, height: number, look: { name: string; date: string; accent: string; ink: string; logo: boolean }): FramePlan {
  const layout = frameLayout(frame, width, height);
  const area = layout.captionHeight;
  const top = layout.y + height;
  const texts: FrameText[] = [];
  if (frame === "print") {
    texts.push({ text: look.name, size: Math.round(area * 0.28), weight: 700, alpha: 1, align: "center", x: layout.width / 2, y: top + area * (look.date ? 0.4 : 0.5) });
    if (look.date) texts.push({ text: look.date, size: Math.round(area * 0.15), weight: 500, alpha: 0.6, align: "center", x: layout.width / 2, y: top + area * 0.72 });
  } else if (frame === "border") {
    texts.push({ text: look.date ? `${look.name}, ${look.date}` : look.name, size: Math.round(area * 0.42), weight: 700, alpha: 1, align: "left", x: layout.x, y: top + area / 2 });
  }
  let logo: FramePlan["logo"] = null;
  if (look.logo && frame !== "none") {
    // In a frame the logo sits in the caption band, so it can't be taller than the band.
    const short = Math.min(width, height);
    const size = Math.round(frame === "stamp" ? short * 0.16 : Math.min(short * 0.1, area * 0.8));
    const margin = Math.round(size * 0.25);
    logo =
      frame === "stamp"
        ? { x: layout.x + width - size - margin, y: layout.y + height - size - margin, size }
        : { x: layout.width - layout.x - size, y: Math.round(top + (area - size) / 2), size };
  }
  return {
    ...layout,
    // On the event color, the text takes the same ink as the buttons do.
    background: frame === "border" ? look.accent : "#ffffff",
    ink: frame === "border" ? look.ink : "#1a1b1d",
    maxTextWidth: layout.width - layout.x * 2 - (look.logo ? area : 0) * 1.2,
    texts,
    logo,
  };
}

/**
 * The font size a line is drawn at: `size`, made smaller step by step until
 * `measure` (its width at that size) fits `maxWidth`, never under 10 px.
 */
export async function fitTextSize(size: number, maxWidth: number, measure: (px: number) => number | Promise<number>): Promise<number> {
  let px = size;
  while (px > 10 && (await measure(px)) > maxWidth) px = Math.floor(px * 0.92);
  return px;
}
