Fonts embedded in the generated social preview images (`opengraph-image.tsx`)
and in the photo books (PDF, `src/lib/book/render.ts`).
next/og needs the font files themselves at render time, and the Docker image
has no network access to fetch them.

- Bricolage Grotesque (WOFF, and a TTF generated with scripts/brand/woff-to-ttf.py for sharp): © The Bricolage Grotesque Project Authors, SIL Open Font License 1.1, via [Fontsource](https://fontsource.org)
- Noto Sans TC Regular and Bold (OTF, from notofonts/noto-cjk SubsetOTF/TC), the fallback for Chinese and Japanese text in photo frames, the photo book, QR code captions and social previews. It has Traditional Chinese, kana and most kanji, but not the characters only Simplified Chinese uses: © Adobe, SIL Open Font License 1.1 (`NotoSansTC-OFL.txt`), via [Noto CJK](https://github.com/notofonts/noto-cjk)
