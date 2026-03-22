import { Command } from 'commander';
import { HwpxParser, HwpxWriter } from '@hwp-cli/core';
import type { HwpDocument, Table, Paragraph, Run, TableCell, TableRow } from '@hwp-cli/core';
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

function findTables(doc: HwpDocument): Table[] {
  const tables: Table[] = [];
  for (const section of doc.sections) {
    for (const para of section.paragraphs) {
      for (const child of para.children) {
        if (child.type === 'table') {
          tables.push(child);
        }
      }
    }
  }
  return tables;
}

function getTable(doc: HwpDocument, index: number): Table {
  const tables = findTables(doc);
  if (index < 0 || index >= tables.length) {
    throw new Error(`Table ${index} not found (0-based, ${tables.length} tables)`);
  }
  return tables[index];
}

function cellText(cell: TableCell): string {
  return cell.paragraphs.map(p => p.runs.map(r => r.text).join('')).join(' ');
}

export function registerTableCommands(program: Command): void {
  const table = program
    .command('table')
    .description('Table manipulation commands');

  table
    .command('read')
    .description('Read table content')
    .argument('<file>', 'HWPX file path')
    .requiredOption('--table <n>', 'Table index (0-based)', parseInt)
    .option('--format <type>', 'Output format (markdown, json)', 'markdown')
    .action(async (file: string, opts: { table: number; format: string }) => {
      try {
        const doc = await parseFile(file);
        const t = getTable(doc, opts.table);

        if (opts.format === 'json') {
          const data = t.rows.map(row =>
            row.cells.map(cell => cellText(cell))
          );
          console.log(JSON.stringify(data, null, 2));
        } else {
          // markdown
          if (t.rows.length === 0) return;
          const header = t.rows[0];
          console.log('| ' + header.cells.map(c => cellText(c)).join(' | ') + ' |');
          console.log('|' + header.cells.map(() => '---').join('|') + '|');
          for (let i = 1; i < t.rows.length; i++) {
            console.log('| ' + t.rows[i].cells.map(c => cellText(c)).join(' | ') + ' |');
          }
        }
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  table
    .command('update')
    .description('Update a table cell')
    .argument('<file>', 'HWPX file path')
    .requiredOption('--table <n>', 'Table index (0-based)', parseInt)
    .requiredOption('--row <n>', 'Row index (0-based)', parseInt)
    .requiredOption('--col <n>', 'Column index (0-based)', parseInt)
    .requiredOption('--text <text>', 'New cell text')
    .requiredOption('-o, --output <path>', 'Output file path')
    .option('--dry-run', 'Show changes without writing')
    .action(async (file: string, opts: { table: number; row: number; col: number; text: string; output: string; dryRun?: boolean }) => {
      try {
        const doc = await parseFile(file);
        const t = getTable(doc, opts.table);
        const row = t.rows[opts.row];
        if (!row) throw new Error(`Row ${opts.row} not found`);
        const cell = row.cells[opts.col];
        if (!cell) throw new Error(`Column ${opts.col} not found`);

        const oldText = cellText(cell);
        // For simple cells (single run), do targeted text replacement
        // preserving all XML structure via the writer's XML patching
        for (const para of cell.paragraphs) {
          for (const run of para.runs) {
            // Store original and set new text; clear _raw to mark as modified
            if (!run._originalText) run._originalText = run.text;
            run._raw = undefined;
          }
        }
        // Set the new text on the first run, clear others
        if (cell.paragraphs.length > 0 && cell.paragraphs[0].runs.length > 0) {
          cell.paragraphs[0].runs[0].text = opts.text;
          // Clear text from other runs in this cell
          for (let pi = 0; pi < cell.paragraphs.length; pi++) {
            const startRun = pi === 0 ? 1 : 0;
            for (let ri = startRun; ri < cell.paragraphs[pi].runs.length; ri++) {
              cell.paragraphs[pi].runs[ri].text = '';
            }
          }
        }

        console.log(`Cell [${opts.row},${opts.col}]: "${oldText}" → "${opts.text}"`);
        await writeDoc(doc, opts.output, !!opts.dryRun);
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  table
    .command('insert-row')
    .description('Insert a row into a table')
    .argument('<file>', 'HWPX file path')
    .requiredOption('--table <n>', 'Table index (0-based)', parseInt)
    .requiredOption('--after <n>', 'Insert after this row index (0-based)', parseInt)
    .requiredOption('--data <json>', 'Row data as JSON array of strings')
    .requiredOption('-o, --output <path>', 'Output file path')
    .option('--dry-run', 'Show changes without writing')
    .action(async (file: string, opts: { table: number; after: number; data: string; output: string; dryRun?: boolean }) => {
      try {
        const doc = await parseFile(file);
        const t = getTable(doc, opts.table);
        const values: string[] = JSON.parse(opts.data);

        if (values.length !== t.colCount) {
          throw new Error(`Expected ${t.colCount} values, got ${values.length}`);
        }

        // Use first row as template for cell dimensions
        const templateRow = t.rows[0];
        const newRow: TableRow = {
          cells: values.map((text, i): TableCell => {
            const templateCell = templateRow?.cells[i];
            return {
              colAddr: i,
              rowAddr: opts.after + 1,
              colSpan: 1,
              rowSpan: 1,
              width: templateCell?.width ?? 0,
              height: templateCell?.height ?? 0,
              paragraphs: [{
                paraShapeId: templateCell?.paragraphs[0]?.paraShapeId ?? 0,
                runs: [{ charShapeId: templateCell?.paragraphs[0]?.runs[0]?.charShapeId ?? 0, text }],
                children: [],
              }],
            };
          }),
        };

        t.rows.splice(opts.after + 1, 0, newRow);
        t.rowCount++;
        // Clear section _raw for structural table changes
        for (const section of doc.sections) {
          section._raw = undefined;
        }

        console.log(`Inserted row after index ${opts.after}: ${JSON.stringify(values)}`);
        await writeDoc(doc, opts.output, !!opts.dryRun);
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  table
    .command('delete-row')
    .description('Delete a row from a table')
    .argument('<file>', 'HWPX file path')
    .requiredOption('--table <n>', 'Table index (0-based)', parseInt)
    .requiredOption('--row <n>', 'Row index (0-based)', parseInt)
    .requiredOption('-o, --output <path>', 'Output file path')
    .option('--dry-run', 'Show changes without writing')
    .action(async (file: string, opts: { table: number; row: number; output: string; dryRun?: boolean }) => {
      try {
        const doc = await parseFile(file);
        const t = getTable(doc, opts.table);
        if (opts.row < 0 || opts.row >= t.rows.length) {
          throw new Error(`Row ${opts.row} not found (0-based, ${t.rows.length} rows)`);
        }

        const removed = t.rows.splice(opts.row, 1)[0];
        t.rowCount--;
        // Clear section _raw for structural table changes
        for (const section of doc.sections) {
          section._raw = undefined;
        }
        const preview = removed.cells.map(c => cellText(c)).join(', ');
        console.log(`Deleted row ${opts.row}: [${preview}]`);
        await writeDoc(doc, opts.output, !!opts.dryRun);
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });
}
