// Shared by server and browser code: no Node imports here.

// Han, kana, bopomofo, their punctuation and full-width forms: none of it is in
// Bricolage Grotesque. The bundled Noto Sans TC has Traditional Chinese, kana and
// most kanji, but not the characters only Simplified Chinese uses.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\u3000-\u30ff\ufe30-\ufe4f\uff00-\uffef]/u;

/** True when `text` has characters to set in the CJK font. */
export function hasCjk(text: string): boolean {
  return CJK.test(text);
}

/**
 * Rough width of `text` in em for a semibold sans: ~0.6 em per Latin character,
 * twice that per emoji, a full em per CJK one, so long captions can be shrunk to fit.
 */
export function textEm(text: string): number {
  let em = 0;
  for (const char of text) em += CJK.test(char) ? 1 : char.length * 0.6;
  return em;
}
