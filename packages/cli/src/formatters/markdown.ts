import type { HwpDocument, Section, Paragraph, CharShape, Table, TableRow, Picture, Run } from '@hwp-cli/core';

export function formatAsMarkdown(doc: HwpDocument): string {
  const charShapes = doc.header.charShapes;
  const lines: string[] = [];
  for (const section of doc.sections) {
    lines.push(...formatSection(section, charShapes));
  }
  return lines.join('\n\n');
}

function formatSection(section: Section, charShapes: CharShape[]): string[] {
  const blocks: string[] = [];
  for (const para of section.paragraphs) {
    blocks.push(...formatParagraph(para, charShapes));
  }
  return blocks;
}

function formatParagraph(para: Paragraph, charShapes: CharShape[]): string[] {
  const blocks: string[] = [];
  const text = para.runs.map(r => formatRun(r, charShapes)).join('');
  if (text) {
    blocks.push(text);
  }
  for (const child of para.children) {
    if (child.type === 'table') {
      blocks.push(formatTable(child, charShapes));
    } else if (child.type === 'picture') {
      blocks.push(formatPicture(child));
    }
  }
  return blocks;
}

function formatRun(run: Run, charShapes: CharShape[]): string {
  const shape = charShapes.find(s => s.id === run.charShapeId);
  let text = run.text;
  if (!text) return '';
  if (shape?.bold && shape?.italic) {
    text = `***${text}***`;
  } else if (shape?.bold) {
    text = `**${text}**`;
  } else if (shape?.italic) {
    text = `*${text}*`;
  }
  return text;
}

function formatTable(table: Table, charShapes: CharShape[]): string {
  if (table.rows.length === 0) return '';
  const lines: string[] = [];

  // Header row
  const headerRow = table.rows[0];
  lines.push(formatMdRow(headerRow, charShapes));
  lines.push('|' + headerRow.cells.map(() => '---').join('|') + '|');

  // Data rows
  for (let i = 1; i < table.rows.length; i++) {
    lines.push(formatMdRow(table.rows[i], charShapes));
  }
  return lines.join('\n');
}

function formatMdRow(row: TableRow, charShapes: CharShape[]): string {
  const cells = row.cells.map(cell => {
    return cell.paragraphs
      .map(p => p.runs.map(r => formatRun(r, charShapes)).join(''))
      .join(' ');
  });
  return '| ' + cells.join(' | ') + ' |';
}

function formatPicture(pic: Picture): string {
  const alt = pic.altText ?? 'image';
  return `![${alt}](BinData/${pic.binDataId})`;
}
