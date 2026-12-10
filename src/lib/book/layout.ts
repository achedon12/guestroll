// Pure: page sizes and the placement of photos on pages. No I/O, so it is
// tested on its own and shared by the generator and the admin's preview text.

export const BOOK_FORMATS = ["a4-portrait", "a4-landscape", "a5-portrait", "a5-landscape", "square-21"] as const;
export type BookFormat = (typeof BOOK_FORMATS)[number];

const MM = 72 / 25.4;
/** Trim sizes in millimetres. */
const SIZES_MM: Record<BookFormat, [number, number]> = {
  "a4-portrait": [210, 297],
  "a4-landscape": [297, 210],
  "a5-portrait": [148, 210],
  "a5-landscape": [210, 148],
  "square-21": [210, 210],
};
/** What printers ask for around a page that prints to its edge. */
export const BLEED_MM = 3;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A page in points: the sheet (trim plus bleed), where the trim sits, and the box content stays inside. */
export interface PageGeometry {
  width: number;
  height: number;
  bleed: number;
  trim: Rect;
  content: Rect;
  /** Between photos, in points. */
  gap: number;
  /** A text size that reads the same on every format: 1 on A4. */
  scale: number;
}

export function pageGeometry(format: BookFormat, bleed: boolean): PageGeometry {
  const [wmm, hmm] = SIZES_MM[format];
  const b = bleed ? BLEED_MM * MM : 0;
  const trim = { x: b, y: b, w: wmm * MM, h: hmm * MM };
  // Margins grow with the page; never less than the 10 mm a binding and a guillotine need.
  const margin = Math.max(10, Math.min(wmm, hmm) * 0.075) * MM;
  const footer = 6 * MM;
  const scale = Math.min(wmm, hmm) / 210;
  return {
    width: trim.w + 2 * b,
    height: trim.h + 2 * b,
    bleed: b,
    trim,
    content: { x: trim.x + margin, y: trim.y + margin, w: trim.w - 2 * margin, h: trim.h - 2 * margin - footer },
    gap: 4 * MM * Math.max(scale, 0.75),
    scale,
  };
}

export interface LayoutItem {
  /** Width over height, as stored (the orientation already applied). */
  aspect: number;
  /** One of the hosts' favorites: it may get a page of its own. */
  favorite?: boolean;
}

export interface Slot extends Rect {
  /** Index of the item in the list given to `planPages`. */
  index: number;
}

export interface PlannedPage {
  slots: Slot[];
  /** Rows of photos per line, top to bottom: `[1, 2]` is one photo above two. */
  rows: number[];
}

export interface PlanOptions {
  gap: number;
  /** Room under each row for a line of credit or caption; 0 without captions. */
  captionHeight: number;
}

/** Each photo at least this share of the page: no thumbnails in a printed book. */
const MIN_SHARE = 0.07;
/** How many photos a page may hold. */
const MAX_PER_PAGE = 4;
/**
 * Pages of 2 and 3 read best; a single photo is for the strong ones; 4 for
 * the crowd. Applied to how much of the page the photos cover.
 */
const PREFERENCE: Record<number, number> = { 1: 0.72, 2: 1, 3: 1, 4: 0.93 };
/** The same arrangement twice in a row looks like a contact sheet. */
const REPEAT_PENALTY = 0.9;

/** Every way to split `n` photos into rows of 1 to 3, top to bottom. */
function partitions(n: number): number[][] {
  if (n === 0) return [[]];
  const out: number[][] = [];
  for (let first = 1; first <= Math.min(3, n); first++) for (const rest of partitions(n - first)) out.push([first, ...rest]);
  return out.filter((p) => p.length <= 3);
}
const PARTITIONS = Array.from({ length: MAX_PER_PAGE + 1 }, (_, n) => partitions(n));

/**
 * Places `aspects` in `box` in rows: the photos of a row share a height, and
 * fill the width; if the rows are too tall together, all of them shrink
 * evenly and the block is centred. Photos keep their shape: nothing is cropped.
 * Null when one photo would be too small to print.
 */
export function arrange(aspects: number[], rows: number[], box: Rect, options: PlanOptions): { slots: Rect[]; coverage: number } | null {
  const { gap, captionHeight } = options;
  let at = 0;
  const lines = rows.map((count) => {
    const row = aspects.slice(at, (at += count));
    const sum = row.reduce((s, a) => s + a, 0);
    const free = box.w - (count - 1) * gap;
    return { row, sum, free, height: free / sum };
  });
  const fixed = (rows.length - 1) * gap + rows.length * captionHeight;
  const natural = lines.reduce((s, l) => s + l.height, 0);
  const s = Math.min(1, (box.h - fixed) / natural);
  if (s <= 0) return null;
  const total = natural * s + fixed;
  let y = box.y + (box.h - total) / 2;
  const slots: Rect[] = [];
  let area = 0;
  for (const line of lines) {
    const h = line.height * s;
    const width = line.free * s + (line.row.length - 1) * gap;
    let x = box.x + (box.w - width) / 2;
    for (const a of line.row) {
      const w = a * h;
      slots.push({ x, y, w, h });
      area += w * h;
      x += w + gap;
    }
    y += h + captionHeight + gap;
  }
  const page = box.w * box.h;
  if (slots.some((r) => r.w * r.h < MIN_SHARE * page)) return null;
  return { slots, coverage: area / page };
}

/**
 * Pages for the photos, in their order: for each page, every count from one
 * to four and every split into rows is tried on the next photos, and the one
 * that covers the page best (weighted by `PREFERENCE`) wins. Portraits end up
 * side by side, landscapes stacked, a favorite alone now and then.
 */
export function planPages(items: LayoutItem[], box: Rect, options: PlanOptions): PlannedPage[] {
  const pages: PlannedPage[] = [];
  let previous = "";
  let i = 0;
  while (i < items.length) {
    let best: { score: number; rows: number[]; slots: Rect[] } | null = null;
    for (let n = 1; n <= Math.min(MAX_PER_PAGE, items.length - i); n++) {
      const aspects = items.slice(i, i + n).map((it) => (Number.isFinite(it.aspect) && it.aspect > 0 ? Math.min(Math.max(it.aspect, 0.2), 5) : 1));
      for (const rows of PARTITIONS[n]) {
        const placed = arrange(aspects, rows, box, options);
        if (!placed) continue;
        let score = placed.coverage * PREFERENCE[n];
        if (n === 1 && items[i].favorite) score *= 1.25;
        if (rows.join() === previous) score *= REPEAT_PENALTY;
        if (!best || score > best.score + 1e-9) best = { score, rows, slots: placed.slots };
      }
    }
    // A photo too extreme for every arrangement still gets a page of its own.
    if (!best) best = { score: 0, rows: [1], slots: [fitInside(items[i].aspect, { ...box, h: box.h - options.captionHeight })] };
    pages.push({ rows: best.rows, slots: best.slots.map((r, k) => ({ ...r, index: i + k })) });
    previous = best.rows.join();
    i += best.slots.length;
  }
  return pages;
}

/** The largest rectangle of that shape inside `box`, centred: a photo shown whole. */
export function fitInside(aspect: number, box: Rect): Rect {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  const w = Math.min(box.w, box.h * a);
  const h = w / a;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/** Pixels to ask of a photo shown `points` wide or high, for about 300 dpi in print. */
export function printPixels(points: number, dpi = 300): number {
  return Math.ceil((points / 72) * dpi);
}
