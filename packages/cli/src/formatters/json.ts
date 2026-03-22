import type { HwpDocument, Section, Paragraph, Run, Table, TableRow, TableCell, Picture } from '@hwp-cli/core';

export function formatAsJson(doc: HwpDocument): string {
  return JSON.stringify(serializeDocument(doc), null, 2);
}

function serializeDocument(doc: HwpDocument) {
  return {
    meta: doc.meta,
    header: {
      fonts: doc.header.fonts.map(f => ({ id: f.id, lang: f.lang, name: f.name })),
      charShapes: doc.header.charShapes.map(cs => ({
        id: cs.id, fontSize: cs.fontSize, bold: cs.bold, italic: cs.italic,
        textColor: cs.textColor, underline: cs.underline, strikethrough: cs.strikethrough,
      })),
      paraShapes: doc.header.paraShapes.map(ps => ({
        id: ps.id, alignment: ps.alignment, lineSpacing: ps.lineSpacing,
      })),
      styles: doc.header.styles.map(s => ({
        id: s.id, name: s.name, engName: s.engName, type: s.type,
      })),
    },
    sections: doc.sections.map(serializeSection),
  };
}

function serializeSection(section: Section) {
  return {
    id: section.id,
    properties: section.properties,
    paragraphs: section.paragraphs.map(serializeParagraph),
  };
}

function serializeParagraph(para: Paragraph, index: number) {
  return {
    index,
    paraShapeId: para.paraShapeId,
    styleId: para.styleId,
    runs: para.runs.map(serializeRun),
    children: para.children.map(serializeChild),
  };
}

function serializeRun(run: Run) {
  return {
    charShapeId: run.charShapeId,
    text: run.text,
  };
}

function serializeChild(child: Table | Picture | { type: string }) {
  if (child.type === 'table') {
    return serializeTable(child as Table);
  }
  if (child.type === 'picture') {
    const pic = child as Picture;
    return {
      type: 'picture',
      id: pic.id,
      binDataId: pic.binDataId,
      width: pic.width,
      height: pic.height,
      altText: pic.altText,
    };
  }
  return { type: child.type };
}

function serializeTable(table: Table) {
  return {
    type: 'table',
    id: table.id,
    rowCount: table.rowCount,
    colCount: table.colCount,
    rows: table.rows.map(serializeRow),
  };
}

function serializeRow(row: TableRow) {
  return {
    cells: row.cells.map(serializeCell),
  };
}

function serializeCell(cell: TableCell) {
  return {
    colAddr: cell.colAddr,
    rowAddr: cell.rowAddr,
    colSpan: cell.colSpan,
    rowSpan: cell.rowSpan,
    text: cell.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\n'),
  };
}
