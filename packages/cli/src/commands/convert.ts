import { Command } from 'commander';
import { HwpxParser, HwpxWriter } from '@hwp-cli/core';
import type { HwpDocument } from '@hwp-cli/core';
import { writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { formatAsText } from '../formatters/text.js';
import { formatAsJson } from '../formatters/json.js';
import { formatAsMarkdown } from '../formatters/markdown.js';

async function parseFile(filePath: string): Promise<HwpDocument> {
  const parser = new HwpxParser();
  return parser.parseFile(filePath);
}

function inferFormat(outputPath: string): string {
  const ext = extname(outputPath).toLowerCase();
  switch (ext) {
    case '.hwpx': return 'hwpx';
    case '.json': return 'json';
    case '.md': return 'markdown';
    case '.txt': return 'text';
    default: return 'text';
  }
}

export function registerConvertCommand(program: Command): void {
  program
    .command('convert')
    .description('Convert HWPX to another format (hwpx, txt, md, json)')
    .argument('<file>', 'HWPX file path')
    .requiredOption('-o, --output <path>', 'Output file path (.hwpx, .txt, .md, .json)')
    .option('--format <type>', 'Output format (hwpx, text, json, markdown)')
    .option('--dry-run', 'Show what would change without writing')
    .action(async (file: string, opts: { output: string; format?: string; dryRun?: boolean }) => {
      try {
        const doc = await parseFile(file);
        const format = opts.format ?? inferFormat(opts.output);

        if (format === 'hwpx') {
          if (opts.dryRun) {
            console.log(`[dry-run] Would write HWPX to: ${opts.output}`);
            return;
          }
          const writer = new HwpxWriter();
          const buf = await writer.write(doc);
          await writeFile(opts.output, buf);
          console.log(`Written HWPX: ${opts.output}`);
          return;
        }

        let content: string;
        switch (format) {
          case 'json':
            content = formatAsJson(doc);
            break;
          case 'markdown':
            content = formatAsMarkdown(doc);
            break;
          case 'text':
          default:
            content = formatAsText(doc);
            break;
        }

        if (opts.dryRun) {
          console.log(`[dry-run] Would write ${content.length} chars (${format}) to: ${opts.output}`);
          console.log(content.slice(0, 500));
          if (content.length > 500) console.log('...');
          return;
        }

        await writeFile(opts.output, content, 'utf-8');
        console.log(`Converted to ${format}: ${opts.output}`);
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });
}
