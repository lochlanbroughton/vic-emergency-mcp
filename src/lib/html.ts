/** Turns the HTML in warning bodies into plain text without changing the wording. Links keep their address. */
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’",
  ldquo: "“", rdquo: "”", bull: "•", hellip: "…", deg: "°", middot: "·", eacute: "é", frac12: "½",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, e: string) => {
    if (e[0] !== "#") return NAMED[e] ?? NAMED[e.toLowerCase()] ?? whole;
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
  });
}

export function htmlToText(html: string): string {
  // Without tags it's already plain text, where line breaks mean something. In HTML they don't.
  if (!/<[a-z][^>]*>/i.test(html)) return clean(decodeEntities(html));
  const text = html
    .replace(/\s+/g, " ")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a\s*>/gi, (_m, a?: string, b?: string, label = "") => {
      const href = (a ?? b ?? "").trim();
      return /^(https?:|tel:)/i.test(href) && !label.includes(href.replace(/^tel:/i, "")) ? `${label} (${href})` : label;
    })
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(td|th)\s*>/gi, " | ")
    .replace(/<br\s*\/?>|<\/?(p|div|h[1-6]|ul|ol|table|tr|section|article|blockquote)\b[^>]*>/gi, "\n")
    // Attributes can hold ">" inside quotes; the second pass catches tags with broken quotes.
    .replace(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^>"'])*>/gi, "")
    .replace(/<\/?[a-z][^>]*>/gi, "");
  return clean(decodeEntities(text));
}

/** Tidies whitespace and removes control characters. */
export function clean(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
