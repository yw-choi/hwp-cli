import { Command } from 'commander';
import { HwpxParser } from '@hwp-cli/core';
import type { HwpDocument, Section, Paragraph, Table } from '@hwp-cli/core';
import { formatAsText } from '../formatters/text.js';
import { formatAsJson } from '../formatters/json.js';
import { formatAsMarkdown } from '../formatters/markdown.js';

async function parseFile(filePath: string): Promise<HwpDocument> {
  const parser = new HwpxParser();
  return parser.parseFile(filePath);
}

function formatOutput(doc: HwpDocument, format: string): string {
  switch (format) {
    case 'json':
      return formatAsJson(doc);
    case 'markdown':
      return formatAsMarkdown(doc);
    case 'text':
    default:
      return formatAsText(doc);
  }
}

export function registerReadCommands(program: Command): void {
  program
    .command('read')
    .description('Read document content')
    .argument('<file>', 'HWPX file path')
    .option('--format <type>', 'Output format (text, json, markdown)', 'text')
    .action(async (file: string, opts: { format: string }) => {
      try {
        const doc = await parseFile(file);
        console.log(formatOutput(doc, opts.format));
      } catch (err) {
        console.error(`Error reading file: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  program
    .command('info')
    .description('Show document metadata and structure summary')
    .argument('<file>', 'HWPX file path')
    .action(async (file: string) => {
      try {
        const doc = await parseFile(file);
        const meta = doc.meta;
        const lines: string[] = [
          `Format: ${meta.format} v${meta.version}`,
        ];
        if (meta.title) lines.push(`Title: ${meta.title}`);
        if (meta.creator) lines.push(`Creator: ${meta.creator}`);
        if (meta.createdAt) lines.push(`Created: ${meta.createdAt}`);
        if (meta.modifiedAt) lines.push(`Modified: ${meta.modifiedAt}`);
        lines.push(`Sections: ${doc.sections.length}`);

        let totalParagraphs = 0;
        let totalTables = 0;
        let totalImages = 0;
        for (const section of doc.sections) {
          totalParagraphs += section.paragraphs.length;
          for (const para of section.paragraphs) {
            for (const child of para.children) {
              if (child.type === 'table') totalTables++;
              if (child.type === 'picture') totalImages++;
            }
          }
        }
        lines.push(`Paragraphs: ${totalParagraphs}`);
        lines.push(`Tables: ${totalTables}`);
        lines.push(`Images: ${totalImages}`);
        lines.push(`Fonts: ${doc.header.fonts.length}`);
        lines.push(`Styles: ${doc.header.styles.length}`);

        console.log(lines.join('\n'));
      } catch (err) {
        console.error(`Error reading file: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  program
    .command('structure')
    .description('Show full document tree')
    .argument('<file>', 'HWPX file path')
    .action(async (file: string) => {
      try {
        const doc = await parseFile(file);
        console.log(`Document (${doc.meta.format} v${doc.meta.version})`);
        for (const section of doc.sections) {
          console.log(`  Section ${section.id}`);
          printParagraphs(section.paragraphs, '    ');
        }
      } catch (err) {
        console.error(`Error reading file: ${(err as Error).message}`);
        process.exit(1);
      }
    });
}

function printParagraphs(paragraphs: Paragraph[], indent: string): void {
  paragraphs.forEach((para, i) => {
    const text = para.runs.map(r => r.text).join('');
    const preview = text.length > 60 ? text.slice(0, 57) + '...' : text;
    console.log(`${indent}Paragraph ${i}${preview ? `: "${preview}"` : ''}`);
    for (const child of para.children) {
      if (child.type === 'table') {
        const t = child as Table;
        console.log(`${indent}  Table (${t.rowCount}x${t.colCount})`);
        t.rows.forEach((row, ri) => {
          row.cells.forEach((cell, ci) => {
            const cellText = cell.paragraphs.map(p => p.runs.map(r => r.text).join('')).join(' ');
            const cellPreview = cellText.length > 40 ? cellText.slice(0, 37) + '...' : cellText;
            if (cellPreview) {
              console.log(`${indent}    Cell [${ri},${ci}]: "${cellPreview}"`);
            }
          });
        });
      } else if (child.type === 'picture') {
        console.log(`${indent}  Picture (binDataId=${child.binDataId})`);
      } else if (child.type === 'equation') {
        console.log(`${indent}  Equation`);
      } else if (child.type === 'drawing') {
        console.log(`${indent}  Drawing (${child.drawingType})`);
      }
    }
  });
}
