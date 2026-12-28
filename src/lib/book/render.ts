import "server-only";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { finished } from "node:stream/promises";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { hasCjk } from "@/lib/cjk";
import type { BookContent, BookPhoto } from "./content";
import { fitInside, pageGeometry, planPages, printPixels, type Rect } from "./layout";
import type { BookOptions } from "./options";

/** The book's few words, already in its language. */
export interface BookText {
  title: string;
  /** The event's date, formatted; null without one. */
  date: string | null;
  /** "{n} photos", filled. */
  count: string;
  /** Title of the section of photos taken outside every moment. */
  otherMoment: string;
  /** "15:00 – 17:00" for a moment's divider page. */
  momentTime: (moment: { from: number; to: number; open?: boolean }) => string;
  /** "{n} photos" for a section. */
  sectionCount: (n: number) => string;
  guestbook: string;
}

export class BookCancelled extends Error {
  constructor() {
    super("Photo book cancelled");
  }
}

const fontsDir = path.join(/*turbopackIgnore: true*/ process.cwd(), "assets", "fonts");
const INK = "#1a1b1d";
const MUTED = "#63676b";
const FAINT = "#9a9ea2";
/** What pdfkit may hold before the disk takes it: a slow disk pauses the book, never the memory. */
const MAX_BUFFERED = 8 * 1024 * 1024;

/** Black or white, whichever reads on `hex` (WCAG relative luminance). */
export function inkOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (l + 0.05) / 0.05 > 1.05 / (l + 0.05) ? INK : "#ffffff";
}

interface RenderInput {
  title: string;
  accent: string;
  content: BookContent;
  options: BookOptions;
  text: BookText;
  /** Where the PDF goes: a file of the data folder, moved to storage once complete. */
  file: string;
  /** The photo's original (JPEG), or null when its file is gone. */
  readPhoto: (id: string) => Promise<Buffer | null>;
  /** Photos placed so far. */
  onProgress: (done: number) => void;
  cancelled: () => boolean;
}

/**
 * Writes the book to `file`, a page at a time. Each photo is read, scaled to
 * about 300 dpi at the size it is printed, embedded, and let go before the
 * next one: pdfkit writes an image out as soon as it's placed, so memory holds
 * one photo, whatever the size of the album.
 */
export async function renderBook(input: RenderInput): Promise<{ pages: number; bytes: number }> {
  const { content, options, text } = input;
  const geo = pageGeometry(options.format, options.bleed);
  const s = geo.scale;
  const doc = new PDFDocument({ size: [geo.width, geo.height], margin: 0, autoFirstPage: false, info: { Title: input.title, Creator: "Guestroll" } });
  const out = fs.createWriteStream(input.file, { mode: 0o600 });
  doc.pipe(out);
  const written = finished(out);
  // Bricolage Grotesque, the app's own typeface (SIL Open Font License): subset and embedded by pdfkit.
  doc.registerFont("body", path.join(fontsDir, "BricolageGrotesque-400.woff"));
  doc.registerFont("semi", path.join(fontsDir, "BricolageGrotesque-600.woff"));
  doc.registerFont("bold", path.join(fontsDir, "BricolageGrotesque-800.woff"));
  // Bricolage has no Chinese or Japanese: a line that needs them is set in Noto Sans TC, whole.
  doc.registerFont("body-cjk", path.join(fontsDir, "NotoSansTC-Regular.otf"));
  doc.registerFont("semi-cjk", path.join(fontsDir, "NotoSansTC-Bold.otf"));
  doc.registerFont("bold-cjk", path.join(fontsDir, "NotoSansTC-Bold.otf"));
  const face = (weight: "body" | "semi" | "bold", line: string) => (hasCjk(line) ? `${weight}-cjk` : weight);

  /** Drops what the font can't draw (emoji, scripts it lacks): a box would print instead. */
  const printable = (value: string, weight: "body" | "semi" | "bold") => {
    doc.font(face(weight, value));
    const glyphs = (doc as unknown as { _font?: { font?: { hasGlyphForCodePoint?: (c: number) => boolean } } })._font?.font;
    return [...value.normalize("NFC")]
      .filter((ch) => {
        const cp = ch.codePointAt(0)!;
        return cp === 10 || (cp >= 32 && (glyphs?.hasGlyphForCodePoint?.(cp) ?? cp < 0x2000));
      })
      .join("")
      .replace(/[ \t]+/g, " ")
      .trim();
  };

  let pages = 0;
  const addPage = (background?: string) => {
    doc.addPage();
    pages++;
    if (geo.bleed > 0) {
      // Where the printer cuts, and how far the ink may go past it.
      const box = doc.page.dictionary.data as Record<string, unknown>;
      box.TrimBox = [geo.trim.x, geo.trim.y, geo.trim.x + geo.trim.w, geo.trim.y + geo.trim.h];
      box.BleedBox = [0, 0, geo.width, geo.height];
    }
    if (background) doc.rect(0, 0, geo.width, geo.height).fill(background);
  };
  const folio = () => {
    doc.font("body").fontSize(8 * Math.max(s, 0.8)).fillColor(FAINT).text(String(pages), geo.trim.x, geo.content.y + geo.content.h + (geo.trim.y + geo.trim.h - geo.content.y - geo.content.h) / 2 - 4, { width: geo.trim.w, align: "center", lineBreak: false });
  };
  const drain = async () => {
    while (doc.readableLength > MAX_BUFFERED && !out.destroyed) await new Promise((r) => setTimeout(r, 5));
  };

  /** The photo, whole, in `slot`; the rectangle it took, or null when its file is gone. */
  async function place(photo: BookPhoto, slot: Rect): Promise<Rect | null> {
    const original = await input.readPhoto(photo.id).catch(() => null);
    if (!original) return null;
    const { data, info } = await sharp(original, { sequentialRead: true, limitInputPixels: false })
      .rotate()
      .resize({ width: printPixels(slot.w), height: printPixels(slot.h), fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88 })
      .toBuffer({ resolveWithObject: true });
    const at = fitInside(info.width / info.height, slot);
    doc.image(data, at.x, at.y, { width: at.w, height: at.h });
    await drain();
    return at;
  }

  try {
    // ---- Cover: the event's color to the edge, its photo, its name ----
    const accent = /^#[0-9a-f]{6}$/i.test(input.accent) ? input.accent : "#f59e0b";
    const ink = inkOn(accent);
    addPage(accent);
    const c = geo.content;
    let textTop = c.y + c.h * 0.38;
    if (content.cover) {
      const frame = { x: c.x, y: c.y, w: c.w, h: c.h * 0.66 };
      const shape = fitInside(content.cover.width / content.cover.height, frame);
      // A white border, as a print laid on the cover.
      const pad = Math.min(shape.w, shape.h) * 0.035;
      const inner = { x: shape.x + pad, y: shape.y + pad, w: shape.w - 2 * pad, h: shape.h - 2 * pad };
      doc.rect(shape.x, shape.y, shape.w, shape.h).fill("#ffffff");
      await place(content.cover, inner);
      textTop = shape.y + shape.h + 22 * s;
    }
    const name = printable(input.title, "bold");
    let size = 42 * s;
    doc.font(face("bold", name)).fontSize(size);
    // Long names shrink until they fit on three lines.
    while (size > 14 * s && doc.heightOfString(name, { width: c.w }) > size * 1.25 * 3) doc.fontSize((size -= 2));
    doc.fillColor(ink).text(name, c.x, textTop, { width: c.w, align: "center", lineGap: -size * 0.1 });
    const subtitle = [text.date, text.count].filter(Boolean).join("  ·  ");
    if (subtitle) doc.moveDown(0.5).font(face("body", subtitle)).fontSize(15 * s).fillColor(ink).text(printable(subtitle, "body"), c.x, undefined, { width: c.w, align: "center" });

    // ---- The photos, a section per moment ----
    const captionHeight = options.captions ? 13 * Math.max(s, 0.8) : 0;
    let done = 0;
    for (const section of content.sections) {
      if (input.cancelled()) throw new BookCancelled();
      if (section.moment || section.key === "none") {
        addPage("#ffffff");
        doc.rect(0, 0, geo.trim.x + 9 * s * (72 / 25.4), geo.height).fill(accent);
        const title = printable(section.moment?.label ?? text.otherMoment, "bold");
        doc.font(face("bold", title)).fontSize(38 * s);
        const h = doc.heightOfString(title, { width: c.w * 0.85 });
        const top = c.y + c.h * 0.42 - h;
        doc.fillColor(INK).text(title, c.x + c.w * 0.08, top, { width: c.w * 0.85 });
        const sub = [section.moment ? text.momentTime(section.moment) : null, text.sectionCount(section.photos.length)].filter(Boolean).join("  ·  ");
        doc.moveDown(0.4).font(face("body", sub)).fontSize(13 * s).fillColor(MUTED).text(printable(sub, "body"), c.x + c.w * 0.08, undefined, { width: c.w * 0.85 });
      }
      const plan = planPages(
        section.photos.map((p) => ({ aspect: p.width / p.height, favorite: p.favorite })),
        c,
        { gap: geo.gap, captionHeight },
      );
      for (const page of plan) {
        if (input.cancelled()) throw new BookCancelled();
        addPage("#ffffff");
        for (const slot of page.slots) {
          const photo = section.photos[slot.index];
          const at = await place(photo, slot);
          done++;
          input.onProgress(done);
          if (!at || !options.captions) continue;
          const line = printable([photo.guestName, photo.caption].filter(Boolean).join(" — "), "body");
          if (line) doc.font(face("body", line)).fontSize(7.5 * Math.max(s, 0.8)).fillColor(MUTED).text(line, at.x, at.y + at.h + 3, { width: Math.max(at.w, 60), height: captionHeight, align: "left", lineBreak: false, ellipsis: true });
        }
        folio();
      }
    }

    // ---- The guestbook, words only ----
    if (content.messages.length > 0) {
      if (input.cancelled()) throw new BookCancelled();
      const width = Math.min(c.w, 400 * Math.max(s, 0.8));
      const x = c.x + (c.w - width) / 2;
      const bottom = c.y + c.h;
      addPage("#ffffff");
      doc.font(face("bold", text.guestbook)).fontSize(26 * s).fillColor(INK).text(printable(text.guestbook, "bold"), x, c.y, { width });
      let y = doc.y + 18 * s;
      for (const message of content.messages) {
        const words = printable(message.text, "body");
        if (!words) continue;
        const who = message.name ? printable(`— ${message.name}`, "semi") : "";
        doc.font(face("body", words)).fontSize(11 * s);
        const textHeight = doc.heightOfString(words, { width, lineGap: 2 });
        const needed = textHeight + (who ? 16 * s : 0) + 18 * s;
        if (y + needed > bottom && y > c.y + 1) {
          folio();
          addPage("#ffffff");
          y = c.y;
        }
        doc.font(face("body", words)).fontSize(11 * s).fillColor(INK).text(words, x, y, { width, lineGap: 2 });
        if (who) doc.font(face("semi", who)).fontSize(9 * s).fillColor(MUTED).text(who, x, doc.y + 4, { width });
        y = doc.y + 18 * s;
      }
      folio();
    }

    doc.end();
    await written;
  } catch (error) {
    doc.unpipe(out);
    out.destroy();
    await written.catch(() => {});
    throw error;
  }
  const { size } = await fsp.stat(input.file);
  return { pages, bytes: size };
}
