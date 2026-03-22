import { describe, it, expect } from 'vitest';
import { HwpxParser } from '../parser.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const fixturesDir = path.resolve(__dirname, '../../../../../fixtures');

describe('HwpxParser', () => {
  describe('simple.hwpx', () => {
    it('should parse from file path', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      expect(doc.meta.format).toBe('hwpx');
    });

    it('should parse from buffer', async () => {
      const parser = new HwpxParser();
      const buf = await readFile(path.join(fixturesDir, 'simple.hwpx'));
      const doc = await parser.parseBuffer(buf);
      expect(doc.meta.format).toBe('hwpx');
    });

    it('should have 1 section with 3 paragraphs', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      expect(doc.sections).toHaveLength(1);
      expect(doc.sections[0].paragraphs).toHaveLength(3);
    });

    it('should parse Korean text correctly', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      const p0 = doc.sections[0].paragraphs[0];
      const text = p0.runs.map((r) => r.text).join('');
      expect(text).toContain('안녕하세요');
      expect(text).toContain('테스트 문서');
    });

    it('should parse English text correctly', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      const p1 = doc.sections[0].paragraphs[1];
      const text = p1.runs.map((r) => r.text).join('');
      expect(text).toContain('test document for hwp-cli');
    });

    it('should parse third paragraph', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      const p2 = doc.sections[0].paragraphs[2];
      const text = p2.runs.map((r) => r.text).join('');
      expect(text).toContain('세 번째 문단');
    });

    it('should parse section properties (page size)', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      const props = doc.sections[0].properties;
      expect(props).toBeDefined();
      expect(props!.pageWidth).toBe(59528);
      expect(props!.pageHeight).toBe(84188);
    });

    it('should parse header with fonts', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      expect(doc.header.fonts.length).toBeGreaterThanOrEqual(2);
      const hangulFont = doc.header.fonts.find((f) => f.lang === 'HANGUL');
      expect(hangulFont).toBeDefined();
      expect(hangulFont!.name).toBe('맑은 고딕');
    });

    it('should parse character shapes', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      expect(doc.header.charShapes).toHaveLength(1);
      expect(doc.header.charShapes[0].fontSize).toBe(1000);
      expect(doc.header.charShapes[0].bold).toBe(false);
    });

    it('should parse paragraph shapes', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      expect(doc.header.paraShapes).toHaveLength(1);
      expect(doc.header.paraShapes[0].alignment).toBe('JUSTIFY');
    });

    it('should parse styles', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      expect(doc.header.styles).toHaveLength(1);
      expect(doc.header.styles[0].name).toBe('바탕글');
      expect(doc.header.styles[0].engName).toBe('Body Text');
    });

    it('should have no children (no tables/pictures) in paragraphs', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      for (const para of doc.sections[0].paragraphs) {
        expect(para.children).toHaveLength(0);
      }
    });

    it('should preserve raw data for round-trip', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'simple.hwpx'));
      expect(doc._raw).toBeDefined();
      expect(doc._raw!.entries).toBeInstanceOf(Map);
      expect(doc._raw!.entries.size).toBeGreaterThan(0);
    });
  });

  describe('tables.hwpx', () => {
    it('should parse successfully', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'tables.hwpx'));
      expect(doc.meta.format).toBe('hwpx');
      expect(doc.sections).toHaveLength(1);
    });

    it('should contain a table in paragraph children', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'tables.hwpx'));
      const tables = doc.sections[0].paragraphs.flatMap((p) =>
        p.children.filter((c) => c.type === 'table'),
      );
      expect(tables.length).toBeGreaterThanOrEqual(1);
    });

    it('should parse 3x3 table dimensions', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'tables.hwpx'));
      const table = doc.sections[0].paragraphs
        .flatMap((p) => p.children)
        .find((c) => c.type === 'table');
      expect(table).toBeDefined();
      expect(table!.type).toBe('table');
      if (table!.type === 'table') {
        expect(table!.rowCount).toBe(3);
        expect(table!.colCount).toBe(3);
        expect(table!.rows).toHaveLength(3);
      }
    });

    it('should parse table cell content', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'tables.hwpx'));
      const table = doc.sections[0].paragraphs
        .flatMap((p) => p.children)
        .find((c) => c.type === 'table');
      if (table?.type === 'table') {
        // First row header
        const headerRow = table.rows[0];
        expect(headerRow.cells).toHaveLength(3);
        const firstCellText = headerRow.cells[0].paragraphs
          .flatMap((p) => p.runs)
          .map((r) => r.text)
          .join('');
        expect(firstCellText).toContain('이름');

        // Second row data
        const dataRow = table.rows[1];
        const nameCell = dataRow.cells[0].paragraphs
          .flatMap((p) => p.runs)
          .map((r) => r.text)
          .join('');
        expect(nameCell).toContain('홍길동');
      }
    });

    it('should parse cell addresses correctly', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'tables.hwpx'));
      const table = doc.sections[0].paragraphs
        .flatMap((p) => p.children)
        .find((c) => c.type === 'table');
      if (table?.type === 'table') {
        expect(table.rows[0].cells[0].colAddr).toBe(0);
        expect(table.rows[0].cells[0].rowAddr).toBe(0);
        expect(table.rows[1].cells[1].colAddr).toBe(1);
        expect(table.rows[1].cells[1].rowAddr).toBe(1);
      }
    });
  });

  describe('mixed.hwpx', () => {
    it('should parse successfully', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'mixed.hwpx'));
      expect(doc.meta.format).toBe('hwpx');
      expect(doc.sections).toHaveLength(1);
    });

    it('should contain paragraphs with text', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'mixed.hwpx'));
      const texts = doc.sections[0].paragraphs
        .flatMap((p) => p.runs)
        .map((r) => r.text)
        .filter(Boolean);
      expect(texts.some((t) => t.includes('다양한 요소'))).toBe(true);
      expect(texts.some((t) => t.includes('mixed content'))).toBe(true);
    });

    it('should contain a table', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'mixed.hwpx'));
      const tables = doc.sections[0].paragraphs.flatMap((p) =>
        p.children.filter((c) => c.type === 'table'),
      );
      expect(tables.length).toBeGreaterThanOrEqual(1);
    });

    it('should contain a picture reference', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'mixed.hwpx'));
      const pics = doc.sections[0].paragraphs.flatMap((p) =>
        p.children.filter((c) => c.type === 'picture'),
      );
      expect(pics.length).toBeGreaterThanOrEqual(1);
      if (pics[0]?.type === 'picture') {
        expect(pics[0].width).toBeGreaterThan(0);
        expect(pics[0].height).toBeGreaterThan(0);
      }
    });

    it('should have multiple paragraph types in one document', async () => {
      const parser = new HwpxParser();
      const doc = await parser.parseFile(path.join(fixturesDir, 'mixed.hwpx'));
      const section = doc.sections[0];
      // Should have at least: text paragraphs + table paragraph + image paragraph
      expect(section.paragraphs.length).toBeGreaterThanOrEqual(4);
    });
  });

  describe('error handling', () => {
    it('should reject non-existent file', async () => {
      const parser = new HwpxParser();
      await expect(parser.parseFile('/nonexistent.hwpx')).rejects.toThrow();
    });

    it('should reject invalid ZIP buffer', async () => {
      const parser = new HwpxParser();
      await expect(parser.parseBuffer(Buffer.from('not a zip'))).rejects.toThrow();
    });
  });
});
