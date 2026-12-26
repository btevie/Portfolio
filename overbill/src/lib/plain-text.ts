/**
 * Makes text safe to paste anywhere (email, a web form, a chat): no hidden or direction-changing characters, no stray carriage
 * returns, no run of blank lines, and the typographic quotes, dashes and spaces that some forms reject become plain ones.
 * Money, words and numbers are never touched, so a copied letter says exactly what the screen says.
 */
export function plainText(s: string): string {
  return s
    .normalize("NFC")
    .replace(/\r\n?|\u2028|\u2029/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "") // control characters (tab and newline stay)
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u00ad]/g, "") // zero-width, direction marks, soft hyphen
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ")
    .replace(/[\u2018\u2019\u201b]/g, "'").replace(/[\u201c\u201d\u201f]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-").replace(/\u2026/g, "...")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
