/**
 * Generate HWPX test fixtures programmatically using yazl.
 * Usage: npx tsx fixtures/create-fixtures.ts
 */
import { ZipFile } from 'yazl';
import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

const FIXTURES_DIR = path.dirname(new URL(import.meta.url).pathname);

// ── Shared XML templates ──

const VERSION_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version"
  tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="0" buildNumber="1"/>`;

const MANIFEST_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">
  <odf:file-entry odf:full-path="/" odf:media-type="application/hwp+zip"/>
  <odf:file-entry odf:full-path="version.xml" odf:media-type="application/xml"/>
  <odf:file-entry odf:full-path="Contents/content.hpf" odf:media-type="application/xml"/>
  <odf:file-entry odf:full-path="Contents/header.xml" odf:media-type="application/xml"/>
  <odf:file-entry odf:full-path="Contents/section0.xml" odf:media-type="application/xml"/>
  <odf:file-entry odf:full-path="Preview/PrvText.txt" odf:media-type="text/plain"/>
</odf:manifest>`;

function contentHpf(title: string): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<opf:package xmlns:opf="http://www.idpf.org/2007/opf" version="1.0">
  <opf:metadata>
    <opf:title>${title}</opf:title>
    <opf:creator>hwp-cli test</opf:creator>
  </opf:metadata>
  <opf:manifest>
    <opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>
    <opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>
  </opf:manifest>
  <opf:spine>
    <opf:itemref idref="section0"/>
  </opf:spine>
</opf:package>`;
}

function headerXml(opts: { borderFillCount?: number } = {}): string {
  const borderFillCount = opts.borderFillCount ?? 1;
  const borderFills = Array.from({ length: borderFillCount }, (_, i) => `
      <hh:borderFill id="${i + 1}">
        <hh:slash type="NONE"/>
        <hh:backSlash type="NONE"/>
        <hh:leftBorder type="NONE" width="0.12mm" color="#000000"/>
        <hh:rightBorder type="NONE" width="0.12mm" color="#000000"/>
        <hh:topBorder type="NONE" width="0.12mm" color="#000000"/>
        <hh:bottomBorder type="NONE" width="0.12mm" color="#000000"/>
      </hh:borderFill>`).join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hh:head version="1.31" secCnt="1"
  xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head"
  xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>
  <hh:refList>
    <hh:fontfaces itemCnt="2">
      <hh:fontface lang="HANGUL" fontCnt="1">
        <hh:font face="맑은 고딕" type="TTF" familyType="FCAT_GOTHIC"/>
      </hh:fontface>
      <hh:fontface lang="LATIN" fontCnt="1">
        <hh:font face="맑은 고딕" type="TTF" familyType="FCAT_GOTHIC"/>
      </hh:fontface>
    </hh:fontfaces>
    <hh:borderFills itemCnt="${borderFillCount}">${borderFills}
    </hh:borderFills>
    <hh:charProperties itemCnt="1">
      <hh:charPr id="0" height="1000" textColor="#000000" bold="false" italic="false" underline="NONE" strikeout="NONE">
        <hh:fontRef hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>
        <hh:ratio hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>
        <hh:spacing hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>
        <hh:relSz hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>
        <hh:charOffset hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>
      </hh:charPr>
    </hh:charProperties>
    <hh:tabDefs itemCnt="1">
      <hh:tabDef id="0" autoTabLeft="false" autoTabRight="false"/>
    </hh:tabDefs>
    <hh:numberings itemCnt="0"/>
    <hh:bullets itemCnt="0"/>
    <hh:paraProperties itemCnt="1">
      <hh:paraPr id="0" align="JUSTIFY">
        <hh:margin left="0" right="0" indent="0" prev="0" next="0"/>
        <hh:lineSpacing type="PERCENT" value="160"/>
      </hh:paraPr>
    </hh:paraProperties>
    <hh:styles itemCnt="1">
      <hh:style id="0" type="PARA" name="바탕글" engName="Body Text" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0"/>
    </hh:styles>
  </hh:refList>
</hh:head>`;
}

// ── Section XML builders ──

const SEC_OPEN = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hp:sec xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph"
        xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">`;
const SEC_CLOSE = `</hp:sec>`;

const SEC_PR = `    <hp:run charPrIDRef="0">
      <hp:secPr>
        <hp:pagePr landscape="NARROWLY" width="59528" height="84188">
          <hp:margin left="8504" right="8504" top="5668" bottom="4252" header="4252" footer="4252" gutter="0"/>
        </hp:pagePr>
      </hp:secPr>
    </hp:run>`;

function textParagraph(id: number, text: string, includeSecPr = false): string {
  const secPrBlock = includeSecPr ? `\n${SEC_PR}` : '';
  return `  <hp:p id="${id}" paraPrIDRef="0" styleIDRef="0">${secPrBlock}
    <hp:run charPrIDRef="0">
      <hp:t>${escapeXml(text)}</hp:t>
    </hp:run>
  </hp:p>`;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function tableCell(col: number, row: number, text: string, subId: number): string {
  return `        <hp:tc borderFillIDRef="1">
          <hp:cellAddr colAddr="${col}" rowAddr="${row}"/>
          <hp:cellSpan colSpan="1" rowSpan="1"/>
          <hp:cellSz width="14173" height="1000"/>
          <hp:subList id="${subId}" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER">
            <hp:p id="${subId}" paraPrIDRef="0" styleIDRef="0">
              <hp:run charPrIDRef="0"><hp:t>${escapeXml(text)}</hp:t></hp:run>
            </hp:p>
          </hp:subList>
        </hp:tc>`;
}

function tableRow(rowIdx: number, cells: string[], subIdStart: number): string {
  const cellsXml = cells.map((text, colIdx) =>
    tableCell(colIdx, rowIdx, text, subIdStart + colIdx)
  ).join('\n');
  return `      <hp:tr>\n${cellsXml}\n      </hp:tr>`;
}

function tableXml(data: string[][], subIdStart: number): string {
  const rowCount = data.length;
  const colCount = data[0].length;
  const totalWidth = 42520;
  const totalHeight = rowCount * 1000;
  const rowsXml = data.map((row, ri) =>
    tableRow(ri, row, subIdStart + ri * colCount)
  ).join('\n');
  return `    <hp:run charPrIDRef="0">
      <hp:tbl rowCnt="${rowCount}" colCnt="${colCount}" borderFillIDRef="1">
        <hp:sz width="${totalWidth}" height="${totalHeight}"/>
${rowsXml}
      </hp:tbl>
    </hp:run>`;
}

// ── Build HWPX ZIP ──

interface HwpxContent {
  title: string;
  section0Xml: string;
  headerXml: string;
  previewText: string;
  extraEntries?: Array<{ path: string; content: Buffer | string }>;
}

async function writeHwpx(filename: string, content: HwpxContent): Promise<void> {
  const zip = new ZipFile();
  const outPath = path.join(FIXTURES_DIR, filename);

  // mimetype must be first entry, stored (not compressed)
  zip.addBuffer(Buffer.from('application/hwp+zip'), 'mimetype', { compress: false });

  zip.addBuffer(Buffer.from(VERSION_XML, 'utf-8'), 'version.xml');
  zip.addBuffer(Buffer.from(MANIFEST_XML, 'utf-8'), 'META-INF/manifest.xml');
  zip.addBuffer(Buffer.from(contentHpf(content.title), 'utf-8'), 'Contents/content.hpf');
  zip.addBuffer(Buffer.from(content.headerXml, 'utf-8'), 'Contents/header.xml');
  zip.addBuffer(Buffer.from(content.section0Xml, 'utf-8'), 'Contents/section0.xml');
  zip.addBuffer(Buffer.from(content.previewText, 'utf-8'), 'Preview/PrvText.txt');

  if (content.extraEntries) {
    for (const entry of content.extraEntries) {
      const buf = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf-8') : entry.content;
      zip.addBuffer(buf, entry.path);
    }
  }

  zip.end();
  await pipeline(zip.outputStream, createWriteStream(outPath));
  console.log(`Created ${outPath}`);
}

// ── Fixture: simple.hwpx ──

async function createSimple(): Promise<void> {
  const section0 = [
    SEC_OPEN,
    textParagraph(0, '안녕하세요. 이것은 테스트 문서입니다.', true),
    textParagraph(1, 'This is a test document for hwp-cli.'),
    textParagraph(2, '세 번째 문단입니다.'),
    SEC_CLOSE,
  ].join('\n');

  await writeHwpx('simple.hwpx', {
    title: 'Simple Test Document',
    section0Xml: section0,
    headerXml: headerXml(),
    previewText: '안녕하세요. 이것은 테스트 문서입니다.\nThis is a test document for hwp-cli.\n세 번째 문단입니다.',
  });
}

// ── Fixture: tables.hwpx ──

async function createTables(): Promise<void> {
  const tableData = [
    ['이름', '나이', '직업'],
    ['홍길동', '30', '개발자'],
    ['김철수', '25', '디자이너'],
  ];

  const section0 = [
    SEC_OPEN,
    `  <hp:p id="0" paraPrIDRef="0" styleIDRef="0">`,
    SEC_PR,
    tableXml(tableData, 10),
    `  </hp:p>`,
    SEC_CLOSE,
  ].join('\n');

  await writeHwpx('tables.hwpx', {
    title: 'Table Test Document',
    section0Xml: section0,
    headerXml: headerXml({ borderFillCount: 1 }),
    previewText: '이름\t나이\t직업\n홍길동\t30\t개발자\n김철수\t25\t디자이너',
  });
}

// ── Fixture: mixed.hwpx ──

async function createMixed(): Promise<void> {
  // Create a tiny 1x1 red PNG for the image reference
  const pngData = createMinimalPng();

  const tableData = [
    ['항목', '값'],
    ['언어', 'TypeScript'],
    ['프레임워크', 'Node.js'],
  ];

  const section0 = [
    SEC_OPEN,
    textParagraph(0, '이 문서는 다양한 요소를 포함합니다.', true),
    textParagraph(1, 'This document contains mixed content.'),
    // Paragraph with table
    `  <hp:p id="2" paraPrIDRef="0" styleIDRef="0">`,
    tableXml(tableData, 20),
    `  </hp:p>`,
    // Paragraph with image reference
    textParagraph(3, '아래는 이미지입니다.'),
    `  <hp:p id="4" paraPrIDRef="0" styleIDRef="0">
    <hp:run charPrIDRef="0">
      <hp:pic>
        <hp:sz width="14173" height="14173"/>
        <hp:img binDataIDRef="1"/>
      </hp:pic>
    </hp:run>
  </hp:p>`,
    textParagraph(5, '문서의 끝입니다.'),
    SEC_CLOSE,
  ].join('\n');

  // Update manifest to include BinData
  const manifestXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">
  <odf:file-entry odf:full-path="/" odf:media-type="application/hwp+zip"/>
  <odf:file-entry odf:full-path="version.xml" odf:media-type="application/xml"/>
  <odf:file-entry odf:full-path="Contents/content.hpf" odf:media-type="application/xml"/>
  <odf:file-entry odf:full-path="Contents/header.xml" odf:media-type="application/xml"/>
  <odf:file-entry odf:full-path="Contents/section0.xml" odf:media-type="application/xml"/>
  <odf:file-entry odf:full-path="BinData/BIN0001.png" odf:media-type="image/png"/>
  <odf:file-entry odf:full-path="Preview/PrvText.txt" odf:media-type="text/plain"/>
</odf:manifest>`;

  // Override the standard manifest for mixed
  const zip = new ZipFile();
  const outPath = path.join(FIXTURES_DIR, 'mixed.hwpx');

  zip.addBuffer(Buffer.from('application/hwp+zip'), 'mimetype', { compress: false });
  zip.addBuffer(Buffer.from(VERSION_XML, 'utf-8'), 'version.xml');
  zip.addBuffer(Buffer.from(manifestXml, 'utf-8'), 'META-INF/manifest.xml');
  zip.addBuffer(Buffer.from(contentHpf('Mixed Test Document'), 'utf-8'), 'Contents/content.hpf');
  zip.addBuffer(Buffer.from(headerXml({ borderFillCount: 1 }), 'utf-8'), 'Contents/header.xml');
  zip.addBuffer(Buffer.from(section0, 'utf-8'), 'Contents/section0.xml');
  zip.addBuffer(pngData, 'BinData/BIN0001.png');
  zip.addBuffer(
    Buffer.from('이 문서는 다양한 요소를 포함합니다.\nThis document contains mixed content.\n아래는 이미지입니다.\n문서의 끝입니다.', 'utf-8'),
    'Preview/PrvText.txt',
  );

  zip.end();
  const { createWriteStream: cws } = await import('node:fs');
  await pipeline(zip.outputStream, cws(outPath));
  console.log(`Created ${outPath}`);
}

/** Create a minimal valid 1x1 red PNG */
function createMinimalPng(): Buffer {
  // Minimal 1x1 RGB PNG
  const header = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG signature
  ]);
  const ihdr = createPngChunk('IHDR', Buffer.from([
    0x00, 0x00, 0x00, 0x01, // width = 1
    0x00, 0x00, 0x00, 0x01, // height = 1
    0x08,                   // bit depth = 8
    0x02,                   // color type = RGB
    0x00,                   // compression
    0x00,                   // filter
    0x00,                   // interlace
  ]));
  // IDAT: deflate of filter(0) + RGB(255,0,0)
  const rawData = Buffer.from([
    0x78, 0x01, 0x62, 0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x00, 0x04, 0x00, 0x01,
  ]);
  const idat = createPngChunk('IDAT', rawData);
  const iend = createPngChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([header, ihdr, idat, iend]);
}

function createPngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuffer, data]);
  const crc = crc32(body);
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc >>> 0, 0);
  return Buffer.concat([length, body, crcBuffer]);
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ── Main ──

async function main(): Promise<void> {
  await mkdir(FIXTURES_DIR, { recursive: true });
  await createSimple();
  await createTables();
  await createMixed();
  console.log('All fixtures created.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
