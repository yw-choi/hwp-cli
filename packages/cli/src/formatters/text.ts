import type { HwpDocument, Section, Paragraph, Table, TableRow } from '@hwp-cli/core';

export function formatAsText(doc: HwpDocument): string {
  const lines: string[] = [];
  for (const section of doc.sections) {
    lines.push(...formatSection(section));
  }
  return lines.join('\n');
}

function formatSection(section: Section): string[] {
  const lines: string[] = [];
  for (const para of section.paragraphs) {
    lines.push(...formatParagraph(para));
  }
  return lines;
}

function formatParagraph(para: Paragraph): string[] {
  const lines: string[] = [];
  const text = para.runs.map(r => r.text).join('');
  if (text) {
    lines.push(text);
  }
  for (const child of para.children) {
    if (child.type === 'table') {
      lines.push(...formatTable(child));
    }
  }
  return lines;
}

function formatTable(table: Table): string[] {
  const lines: string[] = [];
  for (const row of table.rows) {
    lines.push(formatRow(row));
  }
  return lines;
}

function formatRow(row: TableRow): string {
  return row.cells
    .map(cell => cell.paragraphs.map(p => p.runs.map(r => r.text).join('')).join(' '))
    .join('\t');
}
