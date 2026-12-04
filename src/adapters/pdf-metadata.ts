import { dirname, join } from "node:path";
import { createRequire } from "node:module";

import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { PaperSourceError } from "./safe-pdf-downloader.js";

const standardFontDataUrl = `${join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts")}/`;

export type PaperMetadata = { title: string; authors: string[]; year: number };

export class PdfMetadataExtractor {
  async extract(input: Uint8Array): Promise<PaperMetadata> {
    try {
      const document = await getDocument({ data: new Uint8Array(input), standardFontDataUrl }).promise;
      const raw = (await document.getMetadata()).info as Record<string, unknown>;
      const firstPage = await document.getPage(1);
      const content = await firstPage.getTextContent();
      const structuredLines = textLines(content.items.filter((item): item is typeof item & { str: string; transform: number[]; width?: number } =>
        "str" in item));
      const lines = structuredLines.map((line) => line.text.replace(/\s+/g, " ").trim());
      const title = cleanString(raw.Title) ?? inferTitle(structuredLines);
      const embedded = embeddedAuthor(cleanString(raw.Author));
      // Templates often leave "Anonymous Submission" in the Author field while the page names the authors.
      const authors = embedded && !placeholderAuthor.test(embedded) ? splitAuthors(embedded)
        : splitAuthors(inferAuthors(structuredLines) ?? embedded);
      const year = extractYear(cleanString(raw.CreationDate)) ?? extractYear(lines.slice(0, 12).join(" "));
      const missing = [!title && "title", authors.length === 0 && "authors", !year && "year"].filter(Boolean);
      if (missing.length) throw new PaperSourceError("paper-metadata-incomplete", `缺少 metadata 字段：${missing.join(", ")}`);
      return { title: title!, authors, year: year! };
    } catch (error) {
      if (error instanceof PaperSourceError) throw error;
      throw new PaperSourceError("paper-source-invalid-pdf");
    }
  }
}

function cleanString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.replace(/\s+/g, " ").trim() : null;
}

type TextLine = { text: string; y: number; size: number };

// pdf.js returns positioned runs. Runs on one baseline form a line; a wide horizontal gap between runs is a column
// separator (authors are often laid out as "Ada Lovelace    Alan Turing" without commas).
function textLines(items: Array<{ str: string; transform: number[]; width?: number }>): TextLine[] {
  const lines: Array<TextLine & { end: number }> = [];
  for (const item of items) {
    const text = item.str.trim();
    if (!text) continue;
    const y = Math.round(item.transform[5] ?? 0);
    const x = item.transform[4] ?? 0;
    const size = Math.abs(item.transform[0] ?? 0);
    const end = x + (item.width ?? 0);
    const line = lines.find((candidate) => Math.abs(candidate.y - y) <= 2);
    if (!line) { lines.push({ text, y, size, end }); continue; }
    const separator = item.width !== undefined && x - line.end > Math.max(size, line.size) * 1.2 ? ", " : " ";
    line.text += `${separator}${text}`;
    line.size = Math.max(line.size, size);
    line.end = Math.max(line.end, end);
  }
  return lines.sort((a, b) => b.y - a.y).map(({ text, y, size }) => ({ text: text.replace(/\s+/g, " ").trim(), y, size }));
}

function splitAuthors(value: string | null): string[] {
  if (!value) return [];
  return value.split(/\s*(?:;|\band\b)\s*/i).map((author) => author.trim()).filter((author) => author && !isNonAuthor(author));
}

const documentLabel = /^(.*?)\s*\b(?:technical report|tech report|white ?paper|report)$/i;
const urlLike = /(?:https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|org|io|ai|net|edu)\/)|@/i;

function isNonAuthor(value: string): boolean {
  return urlLike.test(value) || /^[\d\s,.*†‡§¶♦]+$/.test(value) || sectionHeading.test(value);
}

// Some reports put the document type in the Author field ("Acme Technical Report"). The organization is the
// best available attribution; a bare label is no author at all.
function embeddedAuthor(value: string | null): string | null {
  if (!value) return null;
  const label = documentLabel.exec(value);
  if (!label) return value;
  return label[1]!.trim() || null;
}

function extractYear(value: string | null): number | null {
  const match = value?.match(/(?:D:)?((?:19|20)\d{2})/);
  return match ? Number(match[1]) : null;
}

const placeholderAuthor = /^anonymous\b/i;
const sectionHeading = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:abstract|introduction|contents|table of contents|keywords|links?|date)\b/i;
const affiliation = new RegExp(String.raw`\b(?:universit(?:y|ät|é|à|at)|universidad|politecnico|polytechnic|institut(?:e)?|`
  + String.raw`laboratory|college|school of|department|academy|UC|ETH|MIT|CMU|EPFL|KAIST)\b`, "i");

function inferAuthors(lines: TextLine[]): string | null {
  const titleBlock = selectTitleBlock(lines);
  if (!titleBlock.length) return null;
  const titleSize = Math.max(...titleBlock.map((line) => line.size));
  const titleBottom = Math.min(...titleBlock.map((line) => line.y));
  const below = lines.filter((candidate) => candidate.y < titleBottom);
  const authorLines: string[] = [];
  for (const line of below.slice(subtitleLines(lines).length)) {
    if (sectionHeading.test(line.text) || /^proceedings\b/i.test(line.text)) break;
    // Affiliations may sit under each author row, so they end nothing; they are just not names.
    if (affiliation.test(line.text)) continue;
    if (line.size < 8.5 || line.size >= 13 || line.size > titleSize * 0.8) {
      if (authorLines.length > 0 && line.size >= 13) break;
      continue;
    }
    if (urlLike.test(line.text) || /^[\d\s,.*†‡§¶♦]+$/.test(line.text)) continue;
    const labelled = documentLabel.exec(line.text);
    const text = labelled ? labelled[1]!.trim() : line.text;
    if (!text) continue;
    authorLines.push(text.replace(/[†‡*♦]/g, "").replace(/\s+/g, " ").trim());
    if (authorLines.length === 3) break;
  }
  const names = authorLines.join(", ").split(/\s*(?:,|;|\band\b)\s*/i)
    .map((name) => name.replace(/^\d+|\d+$/g, "").trim()).filter((name) => name && !isNonAuthor(name));
  return names.length >= 1 && names.length <= 20 ? names.join("; ") : null;
}

function inferTitle(lines: TextLine[]): string | null {
  const titleBlock = selectTitleBlock(lines);
  if (!titleBlock.length) return null;
  const title = titleBlock.map((line) => line.text).join(" ").replace(/\s+/g, " ").trim();
  const subtitle = subtitleLines(lines).map((line) => line.text).join(" ").replace(/\s+/g, " ").trim();
  const full = subtitle ? `${title.replace(/[:：]$/, "")}: ${subtitle}` : title;
  return full.length >= 8 ? full : null;
}

// A subtitle is set directly below the title in a clearly smaller but still display-sized face; author names are
// set near body size. Treating it as authors produced "authors" such as "for Zero-Shot ... Manipulation".
function subtitleLines(lines: TextLine[]): TextLine[] {
  const titleBlock = selectTitleBlock(lines);
  if (!titleBlock.length) return [];
  const titleSize = Math.max(...titleBlock.map((line) => line.size));
  const titleBottom = Math.min(...titleBlock.map((line) => line.y));
  const subtitle: TextLine[] = [];
  for (const line of lines.filter((candidate) => candidate.y < titleBottom)) {
    if (line.size < 13 || line.size < titleSize * 0.55 || sectionHeading.test(line.text) || urlLike.test(line.text)) break;
    subtitle.push(line);
    if (subtitle.length === 2) break;
  }
  return subtitle;
}

function selectTitleBlock(lines: TextLine[]): TextLine[] {
  const candidates = lines.slice(0, 8);
  if (!candidates.length) return [];
  const maxSize = Math.max(...candidates.map((line) => line.size));
  const start = candidates.findIndex((line) => line.size >= maxSize * 0.95);
  if (start < 0 || start > 2) return [];
  const block: typeof candidates = [];
  for (const line of candidates.slice(start)) {
    if (line.size < maxSize * 0.95) break;
    block.push(line);
  }
  const runnerUp = Math.max(0, ...candidates.filter((line) => !block.includes(line)).map((line) => line.size));
  return runnerUp > 0 && maxSize < runnerUp * 1.2 ? [] : block;
}
