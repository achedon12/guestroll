// Shared by the encoder (server) and the pages' srcsets (server and browser).

/** Widths a guest page picture is encoded at: a phone's screen at 1x to 3x, a desktop's background. */
export const PAGE_IMAGE_WIDTHS = [480, 828, 1200, 1920] as const;
/** AVIF first: pages list it first, and browsers that can't show it take the WebP. */
export const PAGE_IMAGE_FORMATS = ["avif", "webp"] as const;
export type PageImageFormat = (typeof PAGE_IMAGE_FORMATS)[number];
