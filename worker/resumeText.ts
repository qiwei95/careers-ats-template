// Plain text from an uploaded resume (PDF or DOCX), for the AI resume summary.

import { unzipSync } from "fflate";

export const MAX_RESUME_TEXT = 30000;

/** Returns "" when the file has no readable text (for example a scanned PDF). */
export async function resumeText(bytes: Uint8Array, type: string): Promise<string> {
  let text = "";
  if (type === "application/pdf") {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const r = await extractText(pdf, { mergePages: true });
    text = Array.isArray(r.text) ? r.text.join("\n") : r.text;
  } else {
    text = docxText(bytes);
  }
  return tidy(text).slice(0, MAX_RESUME_TEXT);
}

export function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: (f) => f.name === "word/document.xml" && f.originalSize < 15 * 1024 * 1024 });
  const xml = files["word/document.xml"];
  if (!xml) return "";
  return new TextDecoder()
    .decode(xml)
    .replace(/<w:tab\/>/g, "\t")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

function tidy(s: string) {
  return s
    .replace(/\r/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Best-effort masking of email addresses, Malaysian IC numbers and phone numbers before text is sent to the AI service. */
export function maskContacts(s: string) {
  return s
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    // Malaysian IC: 900101-14-5678 or 900101145678.
    .replace(/\b\d{6}-?\d{2}-?\d{4}\b/g, "[IC]")
    // Phone numbers: 9–13 digits starting with +, 0 or 60 (so "2019-2023" stays). Never across line breaks.
    .replace(/(?:\+?\d[\d \t().-]{6,}\d)/g, (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length >= 9 && digits.length <= 13 && /^(\+|0|60)/.test(m.trim()) ? "[phone]" : m;
    });
}
