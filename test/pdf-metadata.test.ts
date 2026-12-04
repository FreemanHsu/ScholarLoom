import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";

import { PdfMetadataExtractor } from "../src/adapters/pdf-metadata.js";

async function metadataPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Locate Anything on Earth");
  pdf.setAuthor("Junyan Zhu; Ada Researcher");
  pdf.setCreationDate(new Date("2025-01-02T00:00:00.000Z"));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  pdf.addPage().drawText("Locate Anything on Earth", { x: 40, y: 700, font });
  return pdf.save();
}

describe("PdfMetadataExtractor", () => {
  it("extracts complete embedded metadata without guessing from the filename", async () => {
    await expect(new PdfMetadataExtractor().extract(await metadataPdf())).resolves.toEqual({
      title: "Locate Anything on Earth",
      authors: ["Junyan Zhu", "Ada Researcher"],
      year: 2025,
    });
  });

  it("uses structured first-page text as a fallback", async () => {
    const pdf = await PDFDocument.create();
    pdf.setCreationDate(new Date("2024-01-01T00:00:00.000Z"));
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage();
    page.drawText("A Reliable Paper Title", { x: 40, y: 720, font, size: 18 });
    page.drawText("Ada Researcher and Junyan Zhu", { x: 40, y: 690, font, size: 11 });
    page.drawText("Proceedings of FixtureConf 2024", { x: 40, y: 660, font, size: 10 });
    await expect(new PdfMetadataExtractor().extract(await pdf.save())).resolves.toEqual({
      title: "A Reliable Paper Title", authors: ["Ada Researcher", "Junyan Zhu"], year: 2024,
    });
  });

  it("joins a multi-line title block and the following author lines", async () => {
    const pdf = await PDFDocument.create();
    pdf.setCreationDate(new Date("2026-05-27T00:00:00.000Z"));
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage();
    page.drawText("LocateAnything: Fast and High-Quality Vision-Language", { x: 40, y: 740, font, size: 17 });
    page.drawText("Grounding with Parallel Box Decoding", { x: 40, y: 718, font, size: 17 });
    page.drawText("Shihao Wang, Shilong Liu, Yuanguo Kuang", { x: 40, y: 682, font, size: 9 });
    page.drawText("Andrew Tao, Guilin Liu, Jan Kautz", { x: 40, y: 668, font, size: 9 });
    page.drawText("Links: Project Page", { x: 40, y: 645, font, size: 10 });

    await expect(new PdfMetadataExtractor().extract(await pdf.save())).resolves.toEqual({
      title: "LocateAnything: Fast and High-Quality Vision-Language Grounding with Parallel Box Decoding",
      authors: ["Shihao Wang", "Shilong Liu", "Yuanguo Kuang", "Andrew Tao", "Guilin Liu", "Jan Kautz"],
      year: 2026,
    });
  });

  it("joins a display-size subtitle to the title and separates spaced author columns", async () => {
    const pdf = await PDFDocument.create();
    pdf.setCreationDate(new Date("2026-10-14T00:00:00.000Z"));
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage();
    page.drawText("Learning to Compose", { x: 160, y: 743, font, size: 26 });
    page.drawText("Recursive Self-Improvement of Shared Executable Stacks", { x: 80, y: 708, font, size: 16 });
    page.drawText("for Zero-Shot Long-Horizon Robot Manipulation", { x: 110, y: 687, font, size: 16 });
    page.drawText("1 1 2", { x: 90, y: 664, font, size: 7 });
    page.drawText("Yangzhi Chen", { x: 80, y: 656, font, size: 11 });
    page.drawText("Feiran Liu", { x: 200, y: 656, font, size: 11 });
    page.drawText("Wenjuan Han", { x: 300, y: 656, font, size: 11 });
    page.drawText("Beijing Jiaotong University", { x: 80, y: 620, font, size: 10 });
    page.drawText("GitHub: https://github.com/example/compose", { x: 80, y: 582, font, size: 9 });

    await expect(new PdfMetadataExtractor().extract(await pdf.save())).resolves.toEqual({
      title: "Learning to Compose: Recursive Self-Improvement of Shared Executable Stacks for Zero-Shot Long-Horizon Robot Manipulation",
      authors: ["Yangzhi Chen", "Feiran Liu", "Wenjuan Han"],
      year: 2026,
    });
  });

  it("never records a project URL or table-of-contents heading as an author", async () => {
    const pdf = await PDFDocument.create();
    pdf.setCreationDate(new Date("2026-11-09T00:00:00.000Z"));
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage();
    page.drawText("November 2026", { x: 40, y: 780, font, size: 8 });
    page.drawText("GR00T 2: Scaling Robot Foundation Models for", { x: 40, y: 744, font, size: 17 });
    page.drawText("Generalization, Dexterity, and Adaptation", { x: 40, y: 721, font, size: 17 });
    page.drawText("NVIDIA", { x: 40, y: 691, font, size: 9 });
    page.drawText("https://research.nvidia.com/labs/gear/gr00t-2", { x: 40, y: 677, font, size: 9 });
    page.drawText("Contents", { x: 40, y: 637, font, size: 13 });
    page.drawText("1 Introduction 3", { x: 40, y: 613, font, size: 10 });

    await expect(new PdfMetadataExtractor().extract(await pdf.save())).resolves.toEqual({
      title: "GR00T 2: Scaling Robot Foundation Models for Generalization, Dexterity, and Adaptation",
      authors: ["NVIDIA"],
      year: 2026,
    });
  });

  it("attributes a report to its organization instead of the document label", async () => {
    const pdf = await PDFDocument.create();
    pdf.setTitle("S-Space: Exploring Spatial Workspace in Multimodal Models");
    pdf.setAuthor("MirroS Technical Report");
    pdf.setCreationDate(new Date("2026-09-07T00:00:00.000Z"));
    pdf.addPage();

    await expect(new PdfMetadataExtractor().extract(await pdf.save())).resolves.toEqual({
      title: "S-Space: Exploring Spatial Workspace in Multimodal Models",
      authors: ["MirroS"],
      year: 2026,
    });
  });

  it("prefers the named authors over an anonymous template field and skips per-row affiliations", async () => {
    const pdf = await PDFDocument.create();
    pdf.setAuthor("Anonymous Submission");
    pdf.setCreationDate(new Date("2026-08-01T00:00:00.000Z"));
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const page = pdf.addPage();
    page.drawText("Why Does Action Chunking Improve Behavioral", { x: 40, y: 695, font, size: 17 });
    page.drawText("Cloning Performance in Robotic Control?", { x: 40, y: 676, font, size: 17 });
    page.drawText("Filippo Lazzati", { x: 40, y: 642, font, size: 10 });
    page.drawText("Kyle Stachowicz", { x: 220, y: 642, font, size: 10 });
    page.drawText("Politecnico di Milano", { x: 40, y: 631, font, size: 10 });
    page.drawText("UC Berkeley", { x: 220, y: 631, font, size: 10 });
    page.drawText("Sergey Levine", { x: 40, y: 603, font, size: 10 });
    page.drawText("UC Berkeley", { x: 40, y: 592, font, size: 10 });
    page.drawText("Abstract: Action chunking predicts several actions.", { x: 40, y: 544, font, size: 10 });

    await expect(new PdfMetadataExtractor().extract(await pdf.save())).resolves.toEqual({
      title: "Why Does Action Chunking Improve Behavioral Cloning Performance in Robotic Control?",
      authors: ["Filippo Lazzati", "Kyle Stachowicz", "Sergey Levine"],
      year: 2026,
    });
  });

  it("keeps an anonymous attribution when the page names no authors", async () => {
    const pdf = await PDFDocument.create();
    pdf.setTitle("Blind Review Draft");
    pdf.setAuthor("Anonymous Submission");
    pdf.setCreationDate(new Date("2026-08-01T00:00:00.000Z"));
    pdf.addPage();
    await expect(new PdfMetadataExtractor().extract(await pdf.save())).resolves.toMatchObject({
      authors: ["Anonymous Submission"],
    });
  });

  it("reports exact missing fields instead of inventing metadata", async () => {
    const pdf = await PDFDocument.create();
    pdf.setTitle("Title Only");
    pdf.addPage();
    await expect(new PdfMetadataExtractor().extract(await pdf.save())).rejects.toMatchObject({
      code: "paper-metadata-incomplete", message: expect.stringContaining("authors"),
    });
  });

  it("rejects damaged PDF bytes", async () => {
    await expect(new PdfMetadataExtractor().extract(new TextEncoder().encode("%PDF-damaged"))).rejects.toMatchObject({
      code: "paper-source-invalid-pdf",
    });
  });
});
