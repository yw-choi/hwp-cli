import { Command } from 'commander';
import { HwpxParser, HwpxWriter } from '@hwp-cli/core';
import type { HwpDocument, Paragraph, Run } from '@hwp-cli/core';
import { writeFile } from 'node:fs/promises';

async function parseFile(filePath: string): Promise<HwpDocument> {
  const parser = new HwpxParser();
  return parser.parseFile(filePath);
}

async function writeDoc(doc: HwpDocument, output: string, dryRun: boolean): Promise<void> {
  if (dryRun) {
    console.log('[dry-run] Would write to:', output);
    return;
  }
  const writer = new HwpxWriter();
  const data = await writer.write(doc);
  await writeFile(output, data);
  console.log(`Written to: ${output}`);
}

function getParagraph(doc: HwpDocument, sectionIdx: number, paraIdx: number): Paragraph {
  const section = doc.sections[sectionIdx];
  if (!section) throw new Error(`Section ${sectionIdx} not found (0-based, ${doc.sections.length} sections)`);
  const para = section.paragraphs[paraIdx];
  if (!para) throw new Error(`Paragraph ${paraIdx} not found in section ${sectionIdx} (0-based, ${section.paragraphs.length} paragraphs)`);
  return para;
}

export function registerTextCommands(program: Command): void {
  const text = program
    .command('text')
    .description('Text manipulation commands');

  text
    .command('replace')
    .description('Replace text in document')
    .argument('<file>', 'HWPX file path')
    .argument('<search>', 'Text to search for')
    .argument('<replace>', 'Replacement text')
    .requiredOption('-o, --output <path>', 'Output file path')
    .option('--dry-run', 'Show changes without writing')
    .action(async (file: string, search: string, replace: string, opts: { output: string; dryRun?: boolean }) => {
      try {
        const doc = await parseFile(file);
        let count = 0;
        function replaceInParagraphs(paragraphs: Paragraph[]) {
          for (const para of paragraphs) {
            for (const run of para.runs) {
              if (run.text.includes(search)) {
                const before = run.text;
                run.text = run.text.replaceAll(search, replace);
                run._raw = undefined; // Mark as modified for writer
                count++;
                if (opts.dryRun) {
                  console.log(`  "${before}" → "${run.text}"`);
                }
              }
            }
            // Also handle text inside table cells
            for (const child of para.children) {
              if (child.type === 'table') {
                for (const row of child.rows) {
                  for (const cell of row.cells) {
                    replaceInParagraphs(cell.paragraphs);
                  }
                }
              }
            }
          }
        }
        for (const section of doc.sections) {
          replaceInParagraphs(section.paragraphs);
        }
        console.log(`Replaced ${count} occurrence(s)`);
        await writeDoc(doc, opts.output, !!opts.dryRun);
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  text
    .command('insert')
    .description('Insert text into a paragraph')
    .argument('<file>', 'HWPX file path')
    .requiredOption('--section <n>', 'Section index (0-based)', parseInt)
    .requiredOption('--paragraph <n>', 'Paragraph index (0-based)', parseInt)
    .requiredOption('--text <text>', 'Text to insert')
    .requiredOption('-o, --output <path>', 'Output file path')
    .option('--dry-run', 'Show changes without writing')
    .action(async (file: string, opts: { section: number; paragraph: number; text: string; output: string; dryRun?: boolean }) => {
      try {
        const doc = await parseFile(file);
        const section = doc.sections[opts.section];
        if (!section) throw new Error(`Section ${opts.section} not found`);
        // Create a new paragraph (use first existing paragraph as template for shape IDs)
        const template = section.paragraphs[0];
        const newPara: Paragraph = {
          paraShapeId: template?.paraShapeId ?? 0,
          styleId: template?.styleId,
          runs: [{
            charShapeId: template?.runs[0]?.charShapeId ?? 0,
            text: opts.text,
          }],
          children: [],
        };
        // Insert before the specified paragraph index
        const insertIdx = Math.min(Math.max(0, opts.paragraph), section.paragraphs.length);
        section.paragraphs.splice(insertIdx, 0, newPara);
        // Clear section _raw since structure changed
        section._raw = undefined;
        console.log(`Inserted new paragraph at section ${opts.section}, index ${insertIdx}`);
        await writeDoc(doc, opts.output, !!opts.dryRun);
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  text
    .command('delete')
    .description('Delete a paragraph')
    .argument('<file>', 'HWPX file path')
    .requiredOption('--section <n>', 'Section index (0-based)', parseInt)
    .requiredOption('--paragraph <n>', 'Paragraph index (0-based)', parseInt)
    .requiredOption('-o, --output <path>', 'Output file path')
    .option('--dry-run', 'Show changes without writing')
    .action(async (file: string, opts: { section: number; paragraph: number; output: string; dryRun?: boolean }) => {
      try {
        const doc = await parseFile(file);
        const section = doc.sections[opts.section];
        if (!section) throw new Error(`Section ${opts.section} not found`);
        if (opts.paragraph < 0 || opts.paragraph >= section.paragraphs.length) {
          throw new Error(`Paragraph ${opts.paragraph} not found in section ${opts.section}`);
        }
        const removed = section.paragraphs.splice(opts.paragraph, 1)[0];
        // Clear section _raw since structure changed
        section._raw = undefined;
        const preview = removed.runs.map(r => r.text).join('');
        console.log(`Deleted paragraph ${opts.paragraph}: "${preview.slice(0, 60)}${preview.length > 60 ? '...' : ''}"`);
        await writeDoc(doc, opts.output, !!opts.dryRun);
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });
}
