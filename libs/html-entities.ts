// Decodes the HTML/XML entities store APIs leave in text: Play's short
// description ("fitness &amp; workouts", "Today&#8217;s plan") and Apple's
// search hints XML. Numeric entities included, which a named-only decoder
// would leave raw. &amp; goes last so "&amp;lt;" stays the literal "&lt;".
// An out-of-range code point stays as written (fromCodePoint would throw).
// No imports: the store worker bundles this.
function codePoint(entity: string, cp: number) {
  return cp <= 0x10ffff ? String.fromCodePoint(cp) : entity;
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (m, n) => codePoint(m, Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => codePoint(m, parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
