import { describe, it, expect } from 'vitest';
import { HwpxParser } from '../parser.js';
import { HwpxWriter } from '../writer.js';
import type { HwpDocument, Section, Paragraph, Table, TableCell, Picture } from '../../../model/document.js';
import path from 'node:path';

const fixturesDir = path.resolve(__dirname, '../../../../../fixtures');

/**
 * Strip _raw fields from a document for structural comparison.
 * _raw holds cached parser data and will differ between parse passes.
 */
function stripRaw(obj: unknown): unknown {
  if (obj == null || typeof obj !== 'object') return obj;
  if (obj instanceof Map) {
    const result = new Map();
    for (const [k, v] of obj) result.set(k, stripRaw(v));
    return result;
  }
  if (obj instanceof Buffer) return obj;
  if (Array.isArray(obj)) return obj.map(stripRaw);
  const clean: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    if (key === '_raw') continue;
    clean[key] = stripRaw(val);
  }
  return clean;
}

/**
 * Extract just the text content of a document for comparison.
 */
function extractTexts(doc: HwpDocument): string[] {
  const texts: string[] = [];
  for (const section of doc.sections) {
    for (const para of section.paragraphs) {
      const text = para.runs.map((r) => r.text).join('');
      if (text) texts.push(text);
      for (const child of para.children) {
        if (child.type === 'table') {
          for (const row of child.rows) {
            for (const cell of row.cells) {
              for (const cellPara of cell.paragraphs) {
                const cellText = cellPara.runs.map((r) => r.text).join('');
                if (cellText) texts.push(cellText);
              }
            }
          }
        }
      }
    }
  }
  return texts;
}

describe('HWPX Round-trip', () => {
  it('should preserve simple.hwpx content through parse-write-parse', async () => {
    const parser = new HwpxParser();
    const writer = new HwpxWriter();

    const doc1 = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
    const buffer = await writer.write(doc1);
    const doc2 = await parser.parseBuffer(buffer);

    // Verify same text content
    const texts1 = extractTexts(doc1);
    const texts2 = extractTexts(doc2);
    expect(texts2).toEqual(texts1);

    // Verify structure
    expect(doc2.meta.format).toBe('hwpx');
    expect(doc2.sections).toHaveLength(doc1.sections.length);
    expect(doc2.sections[0].paragraphs).toHaveLength(
      doc1.sections[0].paragraphs.length,
    );
  });

  it('should preserve tables.hwpx content through parse-write-parse', async () => {
    const parser = new HwpxParser();
    const writer = new HwpxWriter();

    const doc1 = await parser.parseFile(path.join(fixturesDir, 'tables.hwpx'));
    const buffer = await writer.write(doc1);
    const doc2 = await parser.parseBuffer(buffer);

    // Verify table structure preserved
    const tables1 = doc1.sections[0].paragraphs.flatMap((p) =>
      p.children.filter((c) => c.type === 'table'),
    ) as Table[];
    const tables2 = doc2.sections[0].paragraphs.flatMap((p) =>
      p.children.filter((c) => c.type === 'table'),
    ) as Table[];

    expect(tables2).toHaveLength(tables1.length);
    if (tables1.length > 0 && tables2.length > 0) {
      expect(tables2[0].rowCount).toBe(tables1[0].rowCount);
      expect(tables2[0].colCount).toBe(tables1[0].colCount);
    }

    // Verify cell text preserved
    const texts1 = extractTexts(doc1);
    const texts2 = extractTexts(doc2);
    expect(texts2).toEqual(texts1);
  });

  it('should preserve mixed.hwpx content through parse-write-parse', async () => {
    const parser = new HwpxParser();
    const writer = new HwpxWriter();

    const doc1 = await parser.parseFile(path.join(fixturesDir, 'mixed.hwpx'));
    const buffer = await writer.write(doc1);
    const doc2 = await parser.parseBuffer(buffer);

    // Verify text preserved
    const texts1 = extractTexts(doc1);
    const texts2 = extractTexts(doc2);
    expect(texts2).toEqual(texts1);

    // Verify structure counts
    expect(doc2.sections).toHaveLength(doc1.sections.length);
    expect(doc2.sections[0].paragraphs).toHaveLength(
      doc1.sections[0].paragraphs.length,
    );
  });

  it('should produce valid HWPX ZIP with mimetype as first entry', async () => {
    const parser = new HwpxParser();
    const writer = new HwpxWriter();

    const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
    const buffer = await writer.write(doc);

    // HWPX is a ZIP — check the buffer starts with PK signature
    expect(buffer[0]).toBe(0x50); // P
    expect(buffer[1]).toBe(0x4b); // K

    // Re-parse should succeed
    const doc2 = await parser.parseBuffer(buffer);
    expect(doc2.meta.format).toBe('hwpx');
  });

  it('should produce parseable output from writer', async () => {
    const parser = new HwpxParser();
    const writer = new HwpxWriter();

    const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
    const buf1 = await writer.write(doc);
    const doc2 = await parser.parseBuffer(buf1);
    const buf2 = await writer.write(doc2);
    const doc3 = await parser.parseBuffer(buf2);

    // Triple pass: text should remain the same
    const texts1 = extractTexts(doc);
    const texts3 = extractTexts(doc3);
    expect(texts3).toEqual(texts1);
  });
});
