/**
 * HWPX writer — takes an HwpDocument and produces a HWPX (ZIP) buffer.
 *
 * Round-trip strategy:
 *   - If the document has _raw entries, use them as the base and only
 *     replace entries that were modified.
 *   - `mimetype` is always the first entry, stored uncompressed.
 *   - `linesegarray` elements are removed from modified section XML.
 */

import { XMLBuilder, XMLParser } from 'fast-xml-parser';
import * as yazl from 'yazl';
import { Readable } from 'node:stream';
import { NS, URI_TO_PREFIX, extractNamespaces, findPrefix } from './namespace.js';
import type {
  HwpDocument,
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
  RawDocumentData,
} from '../model/document.js';

const xmlParser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: false,
});

const xmlBuilder = new XMLBuilder({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  format: true,
  suppressEmptyNode: false,
});

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export class HwpxWriter {
  /**
   * Write an HwpDocument to a Buffer (HWPX ZIP).
   */
  async write(doc: HwpDocument): Promise<Buffer> {
    const rawEntries = doc._raw?.entries;
    const zipfile = new yazl.ZipFile();

    // Track which entries we'll add explicitly
    const writtenPaths = new Set<string>();

    // 1. mimetype — MUST be first, uncompressed
    const mimetype = Buffer.from('application/hwp+zip', 'utf-8');
    zipfile.addBuffer(mimetype, 'mimetype', { compress: false });
    writtenPaths.add('mimetype');

    // 2. version.xml
    const versionXml = buildVersionXml(doc.meta.version);
    zipfile.addBuffer(Buffer.from(versionXml, 'utf-8'), 'version.xml');
    writtenPaths.add('version.xml');

    // 3. META-INF/manifest.xml — rebuild from doc
    const manifestXml = buildManifestXml(doc);
    zipfile.addBuffer(Buffer.from(manifestXml, 'utf-8'), 'META-INF/manifest.xml');
    writtenPaths.add('META-INF/manifest.xml');

    // 4. Contents/content.hpf — OPF spine
    const contentHpf = buildContentHpf(doc);
    zipfile.addBuffer(Buffer.from(contentHpf, 'utf-8'), 'Contents/content.hpf');
    writtenPaths.add('Contents/content.hpf');

    // 5. Contents/header.xml
    const headerXml = buildHeaderXml(doc.header, rawEntries);
    zipfile.addBuffer(Buffer.from(headerXml, 'utf-8'), 'Contents/header.xml');
    writtenPaths.add('Contents/header.xml');

    // 6. Section files
    for (const section of doc.sections) {
      const path = `Contents/section${section.id}.xml`;
      const sectionXml = buildSectionXml(section, rawEntries);
      zipfile.addBuffer(Buffer.from(sectionXml, 'utf-8'), path);
      writtenPaths.add(path);
    }

    // 7. Binary data
    for (const [id, entry] of doc.binData.items) {
      if (entry.data) {
        const zipPath = entry.relPath.startsWith('BinData/')
          ? entry.relPath
          : `Contents/${entry.relPath}`;
        zipfile.addBuffer(entry.data, zipPath);
        writtenPaths.add(zipPath);
        writtenPaths.add(entry.relPath);
      }
    }

    // 8. Copy remaining raw entries that we didn't replace
    if (rawEntries) {
      for (const [path, data] of rawEntries) {
        if (!writtenPaths.has(path)) {
          zipfile.addBuffer(data, path);
        }
      }
    }

    zipfile.end();

    return await zipToBuffer(zipfile);
  }
}

// ---------------------------------------------------------------------------
// ZIP finalization
// ---------------------------------------------------------------------------

function zipToBuffer(zipfile: yazl.ZipFile): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zipfile.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
    zipfile.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    zipfile.outputStream.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// version.xml
// ---------------------------------------------------------------------------

function buildVersionXml(version: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<hv:HWPMLVersion version="${escapeAttr(version)}" xmlns:hv="${NS.VERSION}"/>`;
}

// ---------------------------------------------------------------------------
// META-INF/manifest.xml
// ---------------------------------------------------------------------------

function buildManifestXml(doc: HwpDocument): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">',
    '  <manifest:file-entry manifest:full-path="/" manifest:media-type="application/hwp+zip"/>',
    '  <manifest:file-entry manifest:full-path="version.xml" manifest:media-type="application/xml"/>',
    '  <manifest:file-entry manifest:full-path="Contents/content.hpf" manifest:media-type="application/xml"/>',
    '  <manifest:file-entry manifest:full-path="Contents/header.xml" manifest:media-type="application/xml"/>',
  ];
  for (const section of doc.sections) {
    lines.push(`  <manifest:file-entry manifest:full-path="Contents/section${section.id}.xml" manifest:media-type="application/xml"/>`);
  }
  for (const [id, entry] of doc.binData.items) {
    if (entry.data) {
      const path = entry.relPath.startsWith('BinData/') ? entry.relPath : `Contents/${entry.relPath}`;
      lines.push(`  <manifest:file-entry manifest:full-path="${escapeAttr(path)}" manifest:media-type="application/octet-stream"/>`);
    }
  }
  lines.push('</manifest:manifest>');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Contents/content.hpf (OPF manifest/spine)
// ---------------------------------------------------------------------------

function buildContentHpf(doc: HwpDocument): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<opf:package version="1.0" xmlns:opf="${NS.OPF}" unique-identifier="bookid">`,
    '  <opf:manifest>',
    '    <opf:item id="header" href="header.xml" media-type="application/xml"/>',
  ];
  for (const section of doc.sections) {
    lines.push(`    <opf:item id="section${section.id}" href="section${section.id}.xml" media-type="application/xml"/>`);
  }
  for (const [id, entry] of doc.binData.items) {
    lines.push(`    <opf:item id="bindata${id}" href="${escapeAttr(entry.relPath)}" media-type="application/octet-stream"/>`);
  }
  lines.push('  </opf:manifest>');
  lines.push('  <opf:spine>');
  for (const section of doc.sections) {
    lines.push(`    <opf:itemref idref="section${section.id}"/>`);
  }
  lines.push('  </opf:spine>');
  lines.push('</opf:package>');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Contents/header.xml
// ---------------------------------------------------------------------------

function buildHeaderXml(
  header: DocumentHeader,
  rawEntries?: Map<string, Buffer>,
): string {
  // If we have raw header.xml, use it as base for round-trip fidelity
  const rawHeader = rawEntries?.get('Contents/header.xml');
  if (rawHeader) {
    return rawHeader.toString('utf-8');
  }

  // Build from scratch
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<hh:head version="1.31" secCnt="1" xmlns:hh="${NS.HEAD}" xmlns:hc="${NS.CORE}">`,
    '  <hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>',
    '  <hh:refList>',
  ];

  // fontfaces
  lines.push('    <hh:fontfaces>');
  const fontsByLang = groupBy(header.fonts, (f) => f.lang);
  for (const [lang, fonts] of Object.entries(fontsByLang)) {
    lines.push(`      <hh:fontface lang="${lang}" fontCnt="${fonts.length}">`);
    for (const font of fonts) {
      lines.push(`        <hh:font face="${escapeAttr(font.name)}"${font.type ? ` type="${escapeAttr(font.type)}"` : ''}/>`);
    }
    lines.push('      </hh:fontface>');
  }
  lines.push('    </hh:fontfaces>');

  // charProperties
  lines.push(`    <hh:charProperties itemCnt="${header.charShapes.length}">`);
  for (const cs of header.charShapes) {
    lines.push(`      <hh:charPr id="${cs.id}" height="${cs.fontSize}"${cs.bold ? ' bold="true"' : ''}${cs.italic ? ' italic="true"' : ''}${cs.underline !== 'NONE' ? ` underline="${cs.underline}"` : ''}${cs.strikethrough !== 'NONE' ? ` strikeout="${cs.strikethrough}"` : ''} textColor="${colorToDecimal(cs.textColor)}">`);
    lines.push(`        <hh:fontRef hangul="${cs.fontRef.HANGUL}" latin="${cs.fontRef.LATIN}" hanja="${cs.fontRef.HANJA}" japanese="${cs.fontRef.JAPANESE}" other="${cs.fontRef.OTHER}" symbol="${cs.fontRef.SYMBOL}" user="${cs.fontRef.USER}"/>`);
    lines.push('      </hh:charPr>');
  }
  lines.push('    </hh:charProperties>');

  // paraProperties
  lines.push(`    <hh:paraProperties itemCnt="${header.paraShapes.length}">`);
  for (const ps of header.paraShapes) {
    lines.push(`      <hh:paraPr id="${ps.id}" align="${ps.alignment}"/>`);
  }
  lines.push('    </hh:paraProperties>');

  // styles
  lines.push(`    <hh:styles itemCnt="${header.styles.length}">`);
  for (const s of header.styles) {
    lines.push(`      <hh:style id="${s.id}" type="${s.type}" name="${escapeAttr(s.name)}"${s.engName ? ` engName="${escapeAttr(s.engName)}"` : ''}${s.paraShapeId != null ? ` paraPrIDRef="${s.paraShapeId}"` : ''}${s.charShapeId != null ? ` charPrIDRef="${s.charShapeId}"` : ''}/>`);
  }
  lines.push('    </hh:styles>');

  // borderFills
  if (header.borderFills.length > 0) {
    lines.push(`    <hh:borderFills itemCnt="${header.borderFills.length}">`);
    for (const bf of header.borderFills) {
      lines.push(`      <hh:borderFill id="${bf.id}"/>`);
    }
    lines.push('    </hh:borderFills>');
  }

  // binDataList
  if (header.binDataItems.length > 0) {
    lines.push(`    <hh:binDataList itemCnt="${header.binDataItems.length}">`);
    for (const bd of header.binDataItems) {
      lines.push(`      <hh:binData id="${bd.id}" relPath="${escapeAttr(bd.relPath)}" format="${bd.format}"/>`);
    }
    lines.push('    </hh:binDataList>');
  }

  lines.push('  </hh:refList>');
  lines.push('</hh:head>');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Section XML building
// ---------------------------------------------------------------------------

/** Check if the section structure was modified (paragraphs added/removed) */
function sectionStructureModified(section: Section): boolean {
  for (const para of section.paragraphs) {
    if (!para._raw) return true;
  }
  return false;
}

/**
 * Collect text modifications from the section model.
 * Returns pairs of [originalText, newText] for runs that were modified.
 */
function collectModifiedTexts(paragraphs: Paragraph[]): Array<{ original: string; replacement: string }> {
  const mods: Array<{ original: string; replacement: string }> = [];
  for (const para of paragraphs) {
    for (const run of para.runs) {
      if (!run._raw && run._originalText && run.text !== run._originalText) {
        mods.push({ original: run._originalText, replacement: run.text });
      }
    }
    for (const child of para.children) {
      if (child.type === 'table') {
        for (const row of child.rows) {
          for (const cell of row.cells) {
            mods.push(...collectModifiedTexts(cell.paragraphs));
          }
        }
      }
    }
  }
  return mods;
}

/**
 * Apply text replacements directly to raw XML string.
 * This preserves all XML structure (tables, images, formatting) while
 * only changing the text content that was modified.
 */
function applyTextReplacementsToXml(
  rawXml: string,
  section: Section,
): string {
  let xml = rawXml;

  // Walk the model and find runs whose _raw was cleared (modified).
  // For each, find the original text from _originalText and replace in XML.
  function applyFromParagraphs(paragraphs: Paragraph[]) {
    for (const para of paragraphs) {
      for (const run of para.runs) {
        if (!run._raw && run._originalText && run.text !== run._originalText) {
          // Replace the escaped XML text content
          const origEscaped = escapeXml(run._originalText);
          const newEscaped = escapeXml(run.text);
          xml = xml.replace(origEscaped, newEscaped);
        }
      }
      for (const child of para.children) {
        if (child.type === 'table') {
          for (const row of child.rows) {
            for (const cell of row.cells) {
              applyFromParagraphs(cell.paragraphs);
            }
          }
        }
      }
    }
  }

  applyFromParagraphs(section.paragraphs);
  return stripLinesegarray(xml);
}

function buildSectionXml(
  section: Section,
  rawEntries?: Map<string, Buffer>,
): string {
  if (typeof section._raw === 'string') {
    if (!sectionStructureModified(section)) {
      // Apply text-level changes directly to raw XML, preserving all structure
      return applyTextReplacementsToXml(section._raw, section);
    }
    // Structure changed — fall through to rebuild
  }

  // Build from scratch
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<hp:sec xmlns:hp="${NS.PARA}" xmlns:hc="${NS.CORE}">`,
  ];

  for (const para of section.paragraphs) {
    buildParagraphXml(para, lines, '  ');
  }

  lines.push('</hp:sec>');
  return lines.join('\n');
}

function buildParagraphXml(para: Paragraph, lines: string[], indent: string): void {
  const attrs = [
    `id="${para.id ?? 0}"`,
    `paraPrIDRef="${para.paraShapeId}"`,
  ];
  if (para.styleId != null) attrs.push(`styleIDRef="${para.styleId}"`);
  lines.push(`${indent}<hp:p ${attrs.join(' ')}>`);

  for (const run of para.runs) {
    lines.push(`${indent}  <hp:run charPrIDRef="${run.charShapeId}">`);
    if (run.text) {
      lines.push(`${indent}    <hp:t>${escapeXml(run.text)}</hp:t>`);
    }
    lines.push(`${indent}  </hp:run>`);
  }

  // Child elements (tables, pictures)
  for (const child of para.children) {
    if (child.type === 'table') {
      buildTableXml(child, lines, indent + '  ');
    } else if (child.type === 'picture') {
      buildPictureXml(child, lines, indent + '  ');
    }
  }

  lines.push(`${indent}</hp:p>`);
}

function buildTableXml(table: Table, lines: string[], indent: string): void {
  lines.push(`${indent}<hp:tbl rowCnt="${table.rowCount}" colCnt="${table.colCount}"${table.borderFillId != null ? ` borderFillIDRef="${table.borderFillId}"` : ''}>`);
  if (table.width != null || table.height != null) {
    lines.push(`${indent}  <hp:sz${table.width != null ? ` width="${table.width}"` : ''}${table.height != null ? ` height="${table.height}"` : ''}/>`);
  }
  for (const row of table.rows) {
    lines.push(`${indent}  <hp:tr>`);
    for (const cell of row.cells) {
      lines.push(`${indent}    <hp:tc${cell.borderFillId != null ? ` borderFillIDRef="${cell.borderFillId}"` : ''}>`);
      lines.push(`${indent}      <hp:cellAddr colAddr="${cell.colAddr}" rowAddr="${cell.rowAddr}"/>`);
      lines.push(`${indent}      <hp:cellSpan colSpan="${cell.colSpan}" rowSpan="${cell.rowSpan}"/>`);
      lines.push(`${indent}      <hp:cellSz width="${cell.width}" height="${cell.height}"/>`);
      lines.push(`${indent}      <hp:subList>`);
      for (const p of cell.paragraphs) {
        buildParagraphXml(p, lines, indent + '        ');
      }
      lines.push(`${indent}      </hp:subList>`);
      lines.push(`${indent}    </hp:tc>`);
    }
    lines.push(`${indent}  </hp:tr>`);
  }
  lines.push(`${indent}</hp:tbl>`);
}

function buildPictureXml(pic: Picture, lines: string[], indent: string): void {
  lines.push(`${indent}<hp:pic${pic.id != null ? ` id="${pic.id}"` : ''} numberingType="PICTURE">`);
  lines.push(`${indent}  <hp:sz width="${pic.width}" height="${pic.height}"/>`);
  lines.push(`${indent}  <hc:img binaryItemIDRef="${pic.binDataId}"/>`);
  lines.push(`${indent}</hp:pic>`);
}

// ---------------------------------------------------------------------------
// linesegarray stripping
// ---------------------------------------------------------------------------

function stripLinesegarray(xml: string): string {
  // Remove <hp:linesegarray>...</hp:linesegarray> and variants with different prefixes
  // Use a regex that handles any namespace prefix
  return xml.replace(/<[a-zA-Z]*:?linesegarray[^>]*>[\s\S]*?<\/[a-zA-Z]*:?linesegarray>/g, '');
}

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colorToDecimal(hex: string): string {
  if (!hex.startsWith('#')) return hex;
  return String(parseInt(hex.slice(1), 16));
}

function groupBy<T>(arr: T[], keyFn: (item: T) => string): Record<string, T[]> {
  const map: Record<string, T[]> = {};
  for (const item of arr) {
    const key = keyFn(item);
    (map[key] ??= []).push(item);
  }
  return map;
}
