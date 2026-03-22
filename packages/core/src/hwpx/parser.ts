/**
 * HWPX parser — reads a HWPX (ZIP) file and produces an HwpDocument.
 */

import { XMLParser } from 'fast-xml-parser';
import * as yauzl from 'yauzl';
import { Readable } from 'node:stream';
import { NS, extractNamespaces, findPrefix } from './namespace.js';
import type {
  HwpDocument,
  DocumentMeta,
  DocumentHeader,
  Section,
  SectionProperties,
  Paragraph,
  Run,
  ParagraphChild,
  Table,
  TableRow,
  TableCell,
  Picture,
  FontFace,
  FontLang,
  CharShape,
  ParaShape,
  BorderFill,
  Style,
  BinDataItem,
  BinDataStore,
  BinDataEntry,
  RawDocumentData,
  Alignment,
  UnderlineType,
  StrikeType,
} from '../model/document.js';

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: false,
});

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export class HwpxParser {
  /**
   * Parse an HWPX file from a file path.
   */
  async parseFile(filePath: string): Promise<HwpDocument> {
    // Detect HWP binary format (OLE2 signature: D0 CF 11 E0)
    const { readFile } = await import('node:fs/promises');
    const buf = await readFile(filePath);
    if (buf.length >= 4 && buf[0] === 0xD0 && buf[1] === 0xCF && buf[2] === 0x11 && buf[3] === 0xE0) {
      throw new Error(
        `"${filePath}" is an HWP binary file (not HWPX). ` +
        `HWP binary format is not yet supported. Please convert to HWPX format using Hancom Office.`
      );
    }
    const entries = await readZipEntries(filePath);
    return this.parseFromEntries(entries);
  }

  /**
   * Parse an HWPX file from a Buffer.
   */
  async parseBuffer(buffer: Buffer): Promise<HwpDocument> {
    const entries = await readZipEntriesFromBuffer(buffer);
    return this.parseFromEntries(entries);
  }

  /**
   * Alias for parseBuffer — accepts a Buffer and returns an HwpDocument.
   */
  async parse(buffer: Buffer): Promise<HwpDocument> {
    return this.parseBuffer(buffer);
  }

  /**
   * Parse from pre-extracted ZIP entries (Map<path, Buffer>).
   */
  parseFromEntries(entries: Map<string, Buffer>): HwpDocument {
    const rawEntries = new Map(entries);

    // Parse version
    const meta = parseVersionAndMeta(entries);

    // Parse header.xml
    const headerXml = entries.get('Contents/header.xml');
    if (!headerXml) throw new Error('Missing Contents/header.xml');
    const header = parseHeader(headerXml.toString('utf-8'));

    // Find and parse section files
    const sections: Section[] = [];
    const sectionFiles = [...entries.keys()]
      .filter((k) => /^Contents\/section\d+\.xml$/i.test(k))
      .sort();
    for (let i = 0; i < sectionFiles.length; i++) {
      const sectionBuf = entries.get(sectionFiles[i])!;
      const rawXml = sectionBuf.toString('utf-8');
      sections.push(parseSection(i, rawXml));
    }

    // Collect binary data
    const binData = collectBinData(header.binDataItems, entries);

    return {
      meta,
      header,
      sections,
      binData,
      _raw: { entries: rawEntries } satisfies RawDocumentData,
    };
  }
}

// ---------------------------------------------------------------------------
// ZIP reading helpers (yauzl is callback-based, wrap with promises)
// ---------------------------------------------------------------------------

function readZipEntries(filePath: string): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.open(filePath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) return reject(err ?? new Error('Failed to open ZIP'));
      const entries = new Map<string, Buffer>();
      zipfile.readEntry();
      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) {
          zipfile.readEntry();
          return;
        }
        zipfile.openReadStream(entry, (err2, stream) => {
          if (err2 || !stream) return reject(err2 ?? new Error('Failed to open entry'));
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('end', () => {
            entries.set(entry.fileName, Buffer.concat(chunks));
            zipfile.readEntry();
          });
          stream.on('error', reject);
        });
      });
      zipfile.on('end', () => resolve(entries));
      zipfile.on('error', reject);
    });
  });
}

function readZipEntriesFromBuffer(buffer: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) return reject(err ?? new Error('Failed to open ZIP'));
      const entries = new Map<string, Buffer>();
      zipfile.readEntry();
      zipfile.on('entry', (entry: yauzl.Entry) => {
        if (/\/$/.test(entry.fileName)) {
          zipfile.readEntry();
          return;
        }
        zipfile.openReadStream(entry, (err2, stream) => {
          if (err2 || !stream) return reject(err2 ?? new Error('Failed to open entry'));
          const chunks: Buffer[] = [];
          stream.on('data', (chunk: Buffer) => chunks.push(chunk));
          stream.on('end', () => {
            entries.set(entry.fileName, Buffer.concat(chunks));
            zipfile.readEntry();
          });
          stream.on('error', reject);
        });
      });
      zipfile.on('end', () => resolve(entries));
      zipfile.on('error', reject);
    });
  });
}

// ---------------------------------------------------------------------------
// Metadata / Version parsing
// ---------------------------------------------------------------------------

function parseVersionAndMeta(entries: Map<string, Buffer>): DocumentMeta {
  let version = '1.0';
  const versionXml = entries.get('version.xml');
  if (versionXml) {
    const parsed = xmlParser.parse(versionXml.toString('utf-8'));
    const versionNode = findElement(parsed, 'version');
    if (versionNode) {
      const attrs = getAttrs(versionNode);
      version = attrs['@_version'] ?? attrs['@_app-version'] ?? '1.0';
    }
  }
  return { format: 'hwpx', version };
}

// ---------------------------------------------------------------------------
// Header parsing
// ---------------------------------------------------------------------------

function parseHeader(xml: string): DocumentHeader {
  const parsed = xmlParser.parse(xml);
  const headNode = findElementByLocalName(parsed, 'head');
  if (!headNode) throw new Error('Cannot find <head> element in header.xml');

  const headAttrs = getAttrs(headNode);
  const prefixMap = extractNamespaces(headAttrs);

  const refListNode = findChildByLocalName(getChildren(headNode), 'refList');
  const refChildren = refListNode ? getChildren(refListNode) : [];

  const fonts = parseFontFaces(refChildren);
  const charShapes = parseCharProperties(refChildren);
  const paraShapes = parseParaProperties(refChildren);
  const styles = parseStyles(refChildren);
  const borderFills = parseBorderFills(refChildren);
  const binDataItems = parseBinDataList(refChildren);

  return {
    fonts,
    charShapes,
    paraShapes,
    styles,
    borderFills,
    numberings: [],
    bullets: [],
    binDataItems,
  };
}

function parseFontFaces(refChildren: unknown[]): FontFace[] {
  const fonts: FontFace[] = [];
  let globalId = 0;
  const fontfacesNode = findChildByLocalName(refChildren, 'fontfaces');
  if (!fontfacesNode) return fonts;

  for (const ffNode of getChildren(fontfacesNode)) {
    const tagName = getTagName(ffNode);
    if (!tagName || !localNameOf(tagName).toLowerCase().includes('fontface')) continue;
    const ffAttrs = getAttrs(ffNode);
    const lang = (ffAttrs['@_lang'] ?? 'HANGUL') as FontLang;
    for (const fontNode of getChildren(ffNode)) {
      const ftag = getTagName(fontNode);
      if (!ftag || localNameOf(ftag) !== 'font') continue;
      const fontAttrs = getAttrs(fontNode);
      fonts.push({
        id: globalId++,
        lang,
        name: fontAttrs['@_face'] ?? '',
        type: fontAttrs['@_type'],
        familyType: fontAttrs['@_familyType'],
        _raw: fontNode,
      });
    }
  }
  return fonts;
}

function parseCharProperties(refChildren: unknown[]): CharShape[] {
  const shapes: CharShape[] = [];
  const node = findChildByLocalName(refChildren, 'charProperties');
  if (!node) return shapes;

  for (const cpNode of getChildren(node)) {
    const tag = getTagName(cpNode);
    if (!tag || localNameOf(tag) !== 'charPr') continue;
    const attrs = getAttrs(cpNode);
    const children = getChildren(cpNode);

    const fontRefNode = findChildByLocalName(children, 'fontRef');
    const fontRefAttrs = fontRefNode ? getAttrs(fontRefNode) : {};

    const fontRef: Record<FontLang, number> = {
      HANGUL: num(fontRefAttrs['@_hangul']),
      LATIN: num(fontRefAttrs['@_latin']),
      HANJA: num(fontRefAttrs['@_hanja']),
      JAPANESE: num(fontRefAttrs['@_japanese']),
      OTHER: num(fontRefAttrs['@_other']),
      SYMBOL: num(fontRefAttrs['@_symbol']),
      USER: num(fontRefAttrs['@_user']),
    };

    const relSzNode = findChildByLocalName(children, 'relSz');
    const relSzAttrs = relSzNode ? getAttrs(relSzNode) : {};

    const charOffsetNode = findChildByLocalName(children, 'charOffset');
    const charOffsetAttrs = charOffsetNode ? getAttrs(charOffsetNode) : {};

    shapes.push({
      id: num(attrs['@_id']),
      fontRef,
      fontSize: num(attrs['@_height'], 1000),
      bold: attrs['@_bold'] === 'true' || attrs['@_bold'] === '1',
      italic: attrs['@_italic'] === 'true' || attrs['@_italic'] === '1',
      underline: (attrs['@_underline'] ?? 'NONE') as UnderlineType,
      strikethrough: (attrs['@_strikeout'] ?? 'NONE') as StrikeType,
      textColor: colorToHex(attrs['@_textColor']),
      shadeColor: attrs['@_shadeColor'] ? colorToHex(attrs['@_shadeColor']) : undefined,
      letterSpacing: attrs['@_spacing'] != null ? num(attrs['@_spacing']) : undefined,
      relativeSize: relSzNode
        ? {
            HANGUL: num(relSzAttrs['@_hangul'], 100),
            LATIN: num(relSzAttrs['@_latin'], 100),
            HANJA: num(relSzAttrs['@_hanja'], 100),
            JAPANESE: num(relSzAttrs['@_japanese'], 100),
            OTHER: num(relSzAttrs['@_other'], 100),
            SYMBOL: num(relSzAttrs['@_symbol'], 100),
            USER: num(relSzAttrs['@_user'], 100),
          }
        : undefined,
      charOffset: charOffsetNode
        ? {
            HANGUL: num(charOffsetAttrs['@_hangul']),
            LATIN: num(charOffsetAttrs['@_latin']),
            HANJA: num(charOffsetAttrs['@_hanja']),
            JAPANESE: num(charOffsetAttrs['@_japanese']),
            OTHER: num(charOffsetAttrs['@_other']),
            SYMBOL: num(charOffsetAttrs['@_symbol']),
            USER: num(charOffsetAttrs['@_user']),
          }
        : undefined,
      _raw: cpNode,
    });
  }
  return shapes;
}

function parseParaProperties(refChildren: unknown[]): ParaShape[] {
  const shapes: ParaShape[] = [];
  const node = findChildByLocalName(refChildren, 'paraProperties');
  if (!node) return shapes;

  for (const ppNode of getChildren(node)) {
    const tag = getTagName(ppNode);
    if (!tag || localNameOf(tag) !== 'paraPr') continue;
    const attrs = getAttrs(ppNode);
    shapes.push({
      id: num(attrs['@_id']),
      alignment: (attrs['@_align'] ?? 'JUSTIFY') as Alignment,
      lineSpacing: num(attrs['@_lineSpacing'], 160),
      lineSpacingType: attrs['@_lineSpacingType'] as ParaShape['lineSpacingType'],
      marginLeft: num(attrs['@_marginLeft']),
      marginRight: num(attrs['@_marginRight']),
      indentFirstLine: num(attrs['@_indent']),
      spaceBefore: num(attrs['@_spaceBefore']),
      spaceAfter: num(attrs['@_spaceAfter']),
      tabDefId: attrs['@_tabPrIDRef'] != null ? num(attrs['@_tabPrIDRef']) : undefined,
      _raw: ppNode,
    });
  }
  return shapes;
}

function parseStyles(refChildren: unknown[]): Style[] {
  const styles: Style[] = [];
  const node = findChildByLocalName(refChildren, 'styles');
  if (!node) return styles;

  for (const sNode of getChildren(node)) {
    const tag = getTagName(sNode);
    if (!tag || localNameOf(tag) !== 'style') continue;
    const attrs = getAttrs(sNode);
    styles.push({
      id: num(attrs['@_id']),
      name: attrs['@_name'] ?? '',
      engName: attrs['@_engName'],
      type: (attrs['@_type'] ?? 'PARA') as 'PARA' | 'CHAR',
      paraShapeId: attrs['@_paraPrIDRef'] != null ? num(attrs['@_paraPrIDRef']) : undefined,
      charShapeId: attrs['@_charPrIDRef'] != null ? num(attrs['@_charPrIDRef']) : undefined,
      nextStyleId: attrs['@_nextStyleIDRef'] != null ? num(attrs['@_nextStyleIDRef']) : undefined,
      _raw: sNode,
    });
  }
  return styles;
}

function parseBorderFills(refChildren: unknown[]): BorderFill[] {
  const fills: BorderFill[] = [];
  const node = findChildByLocalName(refChildren, 'borderFills');
  if (!node) return fills;

  for (const bfNode of getChildren(node)) {
    const tag = getTagName(bfNode);
    if (!tag || localNameOf(tag) !== 'borderFill') continue;
    const attrs = getAttrs(bfNode);
    fills.push({
      id: num(attrs['@_id']),
      borderType: attrs['@_type'],
      _raw: bfNode,
    });
  }
  return fills;
}

function parseBinDataList(refChildren: unknown[]): BinDataItem[] {
  const items: BinDataItem[] = [];
  const node = findChildByLocalName(refChildren, 'binDataList');
  if (!node) return items;

  for (const bdNode of getChildren(node)) {
    const tag = getTagName(bdNode);
    if (!tag || localNameOf(tag) !== 'binData') continue;
    const attrs = getAttrs(bdNode);
    items.push({
      id: num(attrs['@_id']),
      format: attrs['@_format'] ?? 'png',
      relPath: attrs['@_relPath'] ?? '',
      _raw: bdNode,
    });
  }
  return items;
}

// ---------------------------------------------------------------------------
// Section parsing
// ---------------------------------------------------------------------------

function parseSection(sectionIndex: number, xml: string): Section {
  const parsed = xmlParser.parse(xml);
  const secNode = findElementByLocalName(parsed, 'sec');
  if (!secNode) throw new Error(`Cannot find <sec> element in section${sectionIndex}.xml`);

  const paragraphs = parseParagraphs(getChildren(secNode));

  // Extract section properties from first paragraph's first run if present
  let properties: SectionProperties | undefined;
  if (paragraphs.length > 0) {
    properties = extractSectionProperties(getChildren(secNode));
  }

  return {
    id: sectionIndex,
    properties,
    paragraphs,
    _raw: xml,
  };
}

function extractSectionProperties(secChildren: unknown[]): SectionProperties | undefined {
  // Look through paragraphs for secPr
  for (const pNode of secChildren) {
    const tag = getTagName(pNode);
    if (!tag || localNameOf(tag) !== 'p') continue;
    for (const runNode of getChildren(pNode)) {
      const rTag = getTagName(runNode);
      if (!rTag || localNameOf(rTag) !== 'run') continue;
      for (const child of getChildren(runNode)) {
        const cTag = getTagName(child);
        if (!cTag || localNameOf(cTag) !== 'secPr') continue;
        return parseSecPr(child);
      }
    }
  }
  return undefined;
}

function parseSecPr(secPrNode: unknown): SectionProperties {
  const children = getChildren(secPrNode);
  const pagePrNode = findChildByLocalName(children, 'pagePr');
  const pagePrAttrs = pagePrNode ? getAttrs(pagePrNode) : {};
  const marginNode = pagePrNode ? findChildByLocalName(getChildren(pagePrNode), 'margin') : null;
  const marginAttrs = marginNode ? getAttrs(marginNode) : {};

  return {
    pageWidth: num(pagePrAttrs['@_width'], 59528),
    pageHeight: num(pagePrAttrs['@_height'], 84188),
    marginLeft: num(marginAttrs['@_left'], 8504),
    marginRight: num(marginAttrs['@_right'], 8504),
    marginTop: num(marginAttrs['@_top'], 5668),
    marginBottom: num(marginAttrs['@_bottom'], 4252),
    marginHeader: num(marginAttrs['@_header'], 4252),
    marginFooter: num(marginAttrs['@_footer'], 4252),
    landscape: pagePrAttrs['@_landscape'] === 'WIDELY',
    _raw: secPrNode,
  };
}

function parseParagraphs(parentChildren: unknown[]): Paragraph[] {
  const paragraphs: Paragraph[] = [];
  for (const node of parentChildren) {
    const tag = getTagName(node);
    if (!tag || localNameOf(tag) !== 'p') continue;
    paragraphs.push(parseParagraph(node));
  }
  return paragraphs;
}

function parseParagraph(pNode: unknown): Paragraph {
  const attrs = getAttrs(pNode);
  const children = getChildren(pNode);
  const runs: Run[] = [];
  const childElements: ParagraphChild[] = [];

  for (const child of children) {
    const tag = getTagName(child);
    if (!tag) continue;
    const local = localNameOf(tag);

    if (local === 'run') {
      const run = parseRun(child);
      if (run) runs.push(run);

      // Check for inline objects inside the run
      for (const runChild of getChildren(child)) {
        const rcTag = getTagName(runChild);
        if (!rcTag) continue;
        const rcLocal = localNameOf(rcTag);
        if (rcLocal === 'tbl') childElements.push(parseTable(runChild));
        else if (rcLocal === 'pic') childElements.push(parsePicture(runChild));
      }
    } else if (local === 'linesegarray') {
      // Layout cache — skip during parse (stored in _raw)
      continue;
    }
  }

  return {
    id: attrs['@_id'] != null ? num(attrs['@_id']) : undefined,
    paraShapeId: num(attrs['@_paraPrIDRef']),
    styleId: attrs['@_styleIDRef'] != null ? num(attrs['@_styleIDRef']) : undefined,
    runs,
    children: childElements,
    _raw: pNode,
  };
}

function parseRun(runNode: unknown): Run | null {
  const attrs = getAttrs(runNode);
  const children = getChildren(runNode);

  // Collect text from <t> children
  let text = '';
  for (const child of children) {
    const tag = getTagName(child);
    if (!tag) continue;
    if (localNameOf(tag) === 't') {
      text += getTextContent(child);
    }
  }

  return {
    charShapeId: num(attrs['@_charPrIDRef']),
    text,
    _originalText: text,
    _raw: runNode,
  };
}

function parseTable(tblNode: unknown): Table {
  const attrs = getAttrs(tblNode);
  const children = getChildren(tblNode);
  const rows: TableRow[] = [];

  // Parse size
  const szNode = findChildByLocalName(children, 'sz');
  const szAttrs = szNode ? getAttrs(szNode) : {};

  for (const child of children) {
    const tag = getTagName(child);
    if (!tag || localNameOf(tag) !== 'tr') continue;
    rows.push(parseTableRow(child));
  }

  return {
    type: 'table',
    id: attrs['@_id'] != null ? num(attrs['@_id']) : undefined,
    rowCount: num(attrs['@_rowCnt']),
    colCount: num(attrs['@_colCnt']),
    borderFillId: attrs['@_borderFillIDRef'] != null ? num(attrs['@_borderFillIDRef']) : undefined,
    width: szAttrs['@_width'] != null ? num(szAttrs['@_width']) : undefined,
    height: szAttrs['@_height'] != null ? num(szAttrs['@_height']) : undefined,
    rows,
    _raw: tblNode,
  };
}

function parseTableRow(trNode: unknown): TableRow {
  const children = getChildren(trNode);
  const cells: TableCell[] = [];

  for (const child of children) {
    const tag = getTagName(child);
    if (!tag || localNameOf(tag) !== 'tc') continue;
    cells.push(parseTableCell(child));
  }

  return { cells, _raw: trNode };
}

function parseTableCell(tcNode: unknown): TableCell {
  const attrs = getAttrs(tcNode);
  const children = getChildren(tcNode);

  const addrNode = findChildByLocalName(children, 'cellAddr');
  const addrAttrs = addrNode ? getAttrs(addrNode) : {};

  const spanNode = findChildByLocalName(children, 'cellSpan');
  const spanAttrs = spanNode ? getAttrs(spanNode) : {};

  const szNode = findChildByLocalName(children, 'cellSz');
  const szAttrs = szNode ? getAttrs(szNode) : {};

  // Parse paragraphs from subList
  const subListNode = findChildByLocalName(children, 'subList');
  const paragraphs = subListNode ? parseParagraphs(getChildren(subListNode)) : [];

  return {
    colAddr: num(addrAttrs['@_colAddr']),
    rowAddr: num(addrAttrs['@_rowAddr']),
    colSpan: num(spanAttrs['@_colSpan'], 1),
    rowSpan: num(spanAttrs['@_rowSpan'], 1),
    width: num(szAttrs['@_width']),
    height: num(szAttrs['@_height']),
    borderFillId: attrs['@_borderFillIDRef'] != null ? num(attrs['@_borderFillIDRef']) : undefined,
    paragraphs,
    _raw: tcNode,
  };
}

function parsePicture(picNode: unknown): Picture {
  const attrs = getAttrs(picNode);
  const children = getChildren(picNode);

  const szNode = findChildByLocalName(children, 'sz');
  const szAttrs = szNode ? getAttrs(szNode) : {};

  // Find img element (may be under hc: namespace)
  const imgNode = findChildByLocalName(children, 'img');
  const imgAttrs = imgNode ? getAttrs(imgNode) : {};

  return {
    type: 'picture',
    id: attrs['@_id'] != null ? num(attrs['@_id']) : undefined,
    binDataId: num(imgAttrs['@_binaryItemIDRef']),
    width: num(szAttrs['@_width']),
    height: num(szAttrs['@_height']),
    _raw: picNode,
  };
}

// ---------------------------------------------------------------------------
// Binary data collection
// ---------------------------------------------------------------------------

function collectBinData(
  binDataItems: BinDataItem[],
  entries: Map<string, Buffer>,
): BinDataStore {
  const items = new Map<number, BinDataEntry>();
  for (const item of binDataItems) {
    // relPath is relative to Contents/, but ZIP paths include the prefix
    const zipPath = item.relPath.startsWith('BinData/')
      ? item.relPath
      : `Contents/${item.relPath}`;
    // Try both with and without Contents/ prefix
    const data = entries.get(zipPath) ?? entries.get(item.relPath);
    items.set(item.id, {
      id: item.id,
      format: item.format,
      relPath: item.relPath,
      data,
    });
  }
  return { items };
}

// ---------------------------------------------------------------------------
// XML traversal helpers for fast-xml-parser preserveOrder mode
//
// In preserveOrder mode, parsed XML is an array of objects. Each object has
// a single key (the tag name) whose value is an array (children), plus an
// optional `:@` key for attributes.
// ---------------------------------------------------------------------------

function getTagName(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  const obj = node as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== ':@' && key !== '#text') return key;
  }
  return null;
}

function getChildren(node: unknown): unknown[] {
  if (!node || typeof node !== 'object') return [];
  const obj = node as Record<string, unknown>;
  const tag = getTagName(node);
  if (tag && Array.isArray(obj[tag])) return obj[tag] as unknown[];
  return [];
}

function getAttrs(node: unknown): Record<string, string> {
  if (!node || typeof node !== 'object') return {};
  const obj = node as Record<string, unknown>;
  return (obj[':@'] as Record<string, string>) ?? {};
}

function getTextContent(node: unknown): string {
  const children = getChildren(node);
  let text = '';
  for (const child of children) {
    if (child && typeof child === 'object' && '#text' in (child as Record<string, unknown>)) {
      text += String((child as Record<string, unknown>)['#text']);
    }
  }
  return text;
}

function localNameOf(tagName: string): string {
  const idx = tagName.indexOf(':');
  return idx === -1 ? tagName : tagName.slice(idx + 1);
}

function findElement(nodes: unknown[], localName: string): unknown | null {
  if (!Array.isArray(nodes)) return null;
  for (const node of nodes) {
    const tag = getTagName(node);
    if (tag && localNameOf(tag) === localName) return node;
  }
  return null;
}

function findElementByLocalName(parsed: unknown[], localName: string): unknown | null {
  if (!Array.isArray(parsed)) return null;
  for (const node of parsed) {
    const tag = getTagName(node);
    if (tag && localNameOf(tag) === localName) return node;
    // Recurse into children
    const children = getChildren(node);
    const found = findElementByLocalName(children, localName);
    if (found) return found;
  }
  return null;
}

function findChildByLocalName(children: unknown[], localName: string): unknown | null {
  for (const child of children) {
    const tag = getTagName(child);
    if (tag && localNameOf(tag) === localName) return child;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function num(val: unknown, defaultVal = 0): number {
  if (val == null) return defaultVal;
  const n = Number(val);
  return Number.isNaN(n) ? defaultVal : n;
}

function colorToHex(val: unknown): string {
  if (!val || typeof val !== 'string') return '#000000';
  // Already hex with #
  if (val.startsWith('#')) return val;
  // Numeric RGB value (decimal)
  const n = parseInt(val, 10);
  if (!Number.isNaN(n)) {
    return '#' + (n & 0xffffff).toString(16).padStart(6, '0');
  }
  // Assume it's a hex string without #
  if (/^[0-9a-fA-F]{6}$/.test(val)) return '#' + val;
  return '#000000';
}
