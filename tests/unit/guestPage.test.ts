import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/color";
import { BODY_FONT_IDS, FONT_IDS, fontFaceCss, fontFile, FONTS } from "@/lib/guestPage/fonts";
import { pageLook, wallLook } from "@/lib/guestPage/look";
import { withButtonText } from "@/lib/guestPage/messages";
import {
  applyPreset,
  cleanText,
  DEFAULT_GUEST_PAGE,
  matchesPreset,
  pageText,
  parseGuestPage,
  parseGuestPageInput,
  PRESETS,
  readGuestPage,
  splitLinks,
  TEXT_LIMITS,
  type PageImage,
} from "@/lib/guestPage/style";
import { pageVeil, THEME_TONES, veilFor, wallVeil, WALL_TONES, worstContrast } from "@/lib/guestPage/veil";
import { messages } from "@/lib/i18n/messages";
import { parseEventInput } from "@/lib/validation";

const root = path.resolve(__dirname, "../..");
const image = (tones = { dark: 10, light: 245 }): PageImage => ({ version: 1700000000000, width: 1600, height: 900, widths: [480, 828, 1200], tones });

describe("guest page style", () => {
  it("is off, and empty, unless the hosts set it up", () => {
    expect(DEFAULT_GUEST_PAGE.enabled).toBe(false);
    expect(readGuestPage(null)).toEqual(DEFAULT_GUEST_PAGE);
    expect(readGuestPage("{broken")).toEqual(DEFAULT_GUEST_PAGE);
    expect(parseGuestPage({ enabled: "yes", headingFont: "comic-sans", align: "right", imageMode: "tiled", focusX: "a" })).toEqual(DEFAULT_GUEST_PAGE);
  });

  it("keeps what's valid and clamps the focus point", () => {
    const style = parseGuestPage({ enabled: true, headingFont: "playfair", bodyFont: "lora", align: "center", imageMode: "header", focusX: 140, focusY: -3, onWall: true });
    expect(style).toMatchObject({ enabled: true, headingFont: "playfair", bodyFont: "lora", align: "center", imageMode: "header", focusX: 100, focusY: 0, onWall: true });
  });

  it("never sets a script face as the text font", () => {
    expect(parseGuestPage({ bodyFont: "great-vibes" }).bodyFont).toBeNull();
    expect(parseGuestPageInput({ bodyFont: "pacifico" })).toMatchObject({ ok: false });
    expect(BODY_FONT_IDS).not.toContain("great-vibes");
  });

  it("drops pictures with missing or odd fields", () => {
    expect(parseGuestPage({ image: image() }).image).toEqual(image());
    expect(parseGuestPage({ image: { ...image(), widths: [] } }).image).toBeNull();
    expect(parseGuestPage({ card: { ...image(), tones: { dark: 300, light: 0 } } }).card).toBeNull();
    expect(parseGuestPage({ image: "x.jpg" }).image).toBeNull();
  });

  it("refuses texts over their limit in a request, cuts them when reading what's stored", () => {
    const long = "é".repeat(TEXT_LIMITS.title + 1);
    expect(parseGuestPageInput({ texts: { all: { title: long } } })).toEqual({ ok: false, error: "texts.all.title: at most 80 characters" });
    expect(parseGuestPageInput({ texts: { all: { title: "é".repeat(TEXT_LIMITS.title) } } }).ok).toBe(true);
    expect([...readGuestPage(JSON.stringify({ texts: { all: { title: long } } })).texts.all!.title!].length).toBe(TEXT_LIMITS.title);
  });

  it("refuses unknown languages, fields and shapes", () => {
    expect(parseGuestPageInput({ texts: { ja: { title: "こんにちは" } } }).ok).toBe(false);
    expect(parseGuestPageInput({ texts: { pt: { title: "Olá" }, nl: { title: "Hallo" } } }).ok).toBe(true);
    expect(parseGuestPageInput({ texts: { all: { footer: "x" } } }).ok).toBe(false);
    expect(parseGuestPageInput({ texts: { all: { title: 3 } } }).ok).toBe(false);
    expect(parseGuestPageInput({ texts: [] }).ok).toBe(false);
    expect(parseGuestPageInput("on").ok).toBe(false);
  });

  it("never takes the pictures from a request", () => {
    const parsed = parseGuestPageInput({ enabled: true, image: image(), card: image() });
    expect(parsed.ok && "image" in parsed.value).toBe(false);
    expect(parsed.ok && "card" in parsed.value).toBe(false);
  });

  it("goes through the event's validation", () => {
    const ok = parseEventInput({ guestPage: { enabled: true, texts: { fr: { button: "On y va !" } } } }, true);
    expect(ok.ok && JSON.parse(ok.value.guestPage!)).toMatchObject({ enabled: true, texts: { fr: { button: "On y va !" } } });
    expect(parseEventInput({ guestPage: { texts: { all: { button: "x".repeat(40) } } } }, true)).toMatchObject({ ok: false, errors: { guestPage: expect.any(String) } });
  });
});

describe("guest page texts", () => {
  it("are plain text: control characters out, one line except the welcome", () => {
    expect(cleanText("title", "  Anna\n&\tTom\u0007  ")).toBe("Anna & Tom");
    expect(cleanText("welcome", "Hello\r\n\n\n\nsee you\u2028soon ")).toBe("Hello\n\nsee yousoon");
    // Markup stays text: the pages print it escaped, never as HTML.
    expect(cleanText("subtitle", "<b>Lyon</b>")).toBe("<b>Lyon</b>");
  });

  it("take the language's own text, then the one for every language, else the standard one", () => {
    const style = parseGuestPage({ texts: { all: { title: "Anna & Tom", button: "Snap" }, fr: { button: "Clic" } } });
    expect(pageText(style, "fr", "button")).toBe("Clic");
    expect(pageText(style, "de", "button")).toBe("Snap");
    expect(pageText(style, "fr", "title")).toBe("Anna & Tom");
    expect(pageText(style, "fr", "welcome")).toBeUndefined();
  });

  it("turn only http(s) addresses into links, without the sentence's punctuation", () => {
    expect(splitLinks("Program: https://example.com/plan. See you!")).toEqual([{ text: "Program: " }, { href: "https://example.com/plan", text: "https://example.com/plan" }, { text: ". See you!" }]);
    expect(splitLinks("javascript:alert(1) data:text/html,x ftp://x")).toEqual([{ text: "javascript:alert(1) data:text/html,x ftp://x" }]);
    expect(splitLinks("(https://example.com/a_(b))")).toEqual([{ text: "(" }, { href: "https://example.com/a_(b)", text: "https://example.com/a_(b)" }, { text: ")" }]);
    expect(splitLinks("")).toEqual([]);
  });

  it("swap the main button's label in the messages the page sends", () => {
    const camera = withButtonText(messages.en, "Snap!", "camera");
    expect(camera.guest.takePhoto).toBe("Snap!");
    expect(camera.guest.pickPhotos).toBe(messages.en.guest.pickPhotos);
    const picker = withButtonText(messages.fr, "Partager", "picker");
    expect([picker.guest.pickPhotos, picker.guest.pickMedia]).toEqual(["Partager", "Partager"]);
    // The shared object is never changed.
    expect(messages.en.guest.takePhoto).toBe("Take a photo");
  });
});

describe("presets", () => {
  it("fill the fonts and the layout, and stay selected until one of those changes", () => {
    for (const preset of PRESETS) {
      const style = applyPreset({ ...DEFAULT_GUEST_PAGE, texts: { all: { title: "Kept" } } }, preset);
      expect(style.texts.all?.title).toBe("Kept");
      expect(matchesPreset(style)).toBe(preset);
      expect(matchesPreset({ ...style, align: style.align === "center" ? "start" : "center" })).toBeNull();
      expect(parseGuestPage(style)).toMatchObject({ headingFont: style.headingFont, bodyFont: style.bodyFont });
    }
  });
});

describe("veil", () => {
  it("matches the theme colors of globals.css", () => {
    const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
    const light = css.slice(css.indexOf("@theme"), css.indexOf("@layer base"));
    const dark = css.slice(css.indexOf(':root[data-theme="dark"]'), css.indexOf("@media (prefers-color-scheme: dark)"));
    const value = (block: string, token: string) => new RegExp(`--color-${token}: (#[0-9a-f]{6})`).exec(block)?.[1];
    for (const [block, tones] of [
      [light, THEME_TONES.light],
      [dark, THEME_TONES.dark],
    ] as const) {
      expect(value(block, "canvas")).toBe(tones.canvas);
      expect(["ink", "ink-soft", "ink-muted"].map((t) => value(block, t))).toEqual(tones.text.map((t) => t.color));
    }
  });

  it("is as light as it can be: none on a picture that already gives AA contrast", () => {
    // A pale picture under dark text, a dark one under light text.
    expect(pageVeil({ dark: 240, light: 255 }).light).toBe(0);
    expect(pageVeil({ dark: 0, light: 20 }).dark).toBe(0);
  });

  it("gives every text of the theme AA contrast on the picture's worst spot", () => {
    for (let grey = 0; grey <= 255; grey += 5) {
      const veil = pageVeil({ dark: grey, light: grey });
      expect(worstContrast(grey, THEME_TONES.light.canvas, THEME_TONES.light.text, veil.light)).toBeGreaterThanOrEqual(4.5);
      expect(worstContrast(grey, THEME_TONES.dark.canvas, THEME_TONES.dark.text, veil.dark)).toBeGreaterThanOrEqual(4.5);
      expect(worstContrast(grey, WALL_TONES.canvas, WALL_TONES.text, wallVeil({ dark: grey, light: grey }))).toBeGreaterThanOrEqual(4.5);
      // And no more than needed: one step lighter would fail.
      if (veil.light > 0) expect(worstContrast(grey, THEME_TONES.light.canvas, THEME_TONES.light.text, veil.light - 0.01)).toBeLessThan(4.6);
    }
  });

  it("is stronger on a picture with deep shadows in the light theme, and on a bright one in the dark theme", () => {
    expect(pageVeil({ dark: 0, light: 255 }).light).toBeGreaterThan(pageVeil({ dark: 150, light: 255 }).light);
    expect(pageVeil({ dark: 0, light: 255 }).dark).toBeGreaterThan(pageVeil({ dark: 0, light: 100 }).dark);
  });

  it("falls back to the plain canvas, which passes by itself", () => {
    expect(veilFor(255, "#ffffff", [{ color: "#ffffff" }])).toBe(1);
    for (const tones of Object.values(THEME_TONES)) for (const { color } of tones.text) expect(contrastRatio(color, tones.canvas)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("fonts", () => {
  it("ship with the app, each with its license, and nothing points elsewhere", () => {
    for (const id of FONT_IDS) {
      for (const subset of ["latin", "latin-ext"] as const) {
        const file = path.join(root, "public", fontFile(id, subset));
        expect(fs.existsSync(file), file).toBe(true);
        expect(fs.readFileSync(file).subarray(0, 4).toString("latin1")).toBe("wOF2");
      }
      expect(fs.readFileSync(path.join(root, "public/fonts/page", `${id}-OFL.txt`), "utf8")).toContain("SIL OPEN FONT LICENSE");
    }
    expect(fontFaceCss(FONT_IDS)).not.toMatch(/https?:/);
  });

  it("declares only the faces in use", () => {
    expect(fontFaceCss([null, undefined])).toBe("");
    const css = fontFaceCss(["lora", "lora", null]);
    expect(css.match(/@font-face/g)).toHaveLength(2);
    expect(css).toContain(FONTS.lora.family);
    expect(css).not.toContain(FONTS.playfair.family);
  });
});

describe("page look", () => {
  it("is nothing while the hosts' page is off: the standard page renders", () => {
    const style = parseGuestPage({ headingFont: "playfair", image: image(), texts: { all: { title: "Hi" } } });
    expect(pageLook(style, "en", "/api/e/x/page-image")).toBeNull();
    expect(pageLook(style, "en", "/api/e/x/page-image", { force: true })).not.toBeNull();
    expect(wallLook(style, "/api/e/x/page-image")).toBeNull();
  });

  it("lists AVIF then WebP at the encoded widths, and veils a background", () => {
    const look = pageLook(parseGuestPage({ enabled: true, headingFont: "pacifico", image: image(), focusX: 20, focusY: 70 }), "fr", "/api/e/abc/page-image")!;
    expect(look.image?.sources.map((s) => s.type)).toEqual(["image/avif", "image/webp"]);
    expect(look.image?.sources[0].srcSet).toBe("/api/e/abc/page-image/image.480.avif?v=1700000000000 480w, /api/e/abc/page-image/image.828.avif?v=1700000000000 828w, /api/e/abc/page-image/image.1200.avif?v=1700000000000 1200w");
    expect(look.image?.position).toBe("20% 70%");
    expect(look.vars).toMatchObject({ "--gp-heading-weight": "400", "--gp-veil-light": expect.any(String), "--gp-veil-dark": expect.any(String) });
    expect(look.className).toBe("gp-root gp-head");
    expect(look.preloadFont).toBe("/fonts/page/pacifico-latin.v1.woff2");
  });

  it("shows no picture without a route to read it through (a locked gallery link)", () => {
    expect(pageLook(parseGuestPage({ enabled: true, image: image(), card: image() }), "en", null)).toMatchObject({ image: null, card: null });
  });

  it("carries only the title font and the picture to the wall, when asked", () => {
    const style = parseGuestPage({ enabled: true, onWall: true, headingFont: "lora", bodyFont: "nunito", image: image({ dark: 0, light: 255 }) });
    const wall = wallLook(style, "/api/e/abc/page-image")!;
    expect(wall.className).toBe("gp-root gp-head");
    expect(Object.keys(wall.vars).every((k) => k.startsWith("--gp-heading"))).toBe(true);
    expect(wall.image?.veil).toBeGreaterThan(0);
    expect(wallLook({ ...style, onWall: false }, "/x")).toBeNull();
  });
});
