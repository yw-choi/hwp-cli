import { Command } from 'commander';
import { HwpxParser, HwpxWriter } from '@hwp-cli/core';
import type { HwpDocument, Picture } from '@hwp-cli/core';
import { writeFile, mkdir } from 'node:fs/promises';
import { join, extname } from 'node:path';

async function parseFile(filePath: string): Promise<HwpDocument> {
  const parser = new HwpxParser();
  return parser.parseFile(filePath);
}

function findImages(doc: HwpDocument): Picture[] {
  const images: Picture[] = [];
  for (const section of doc.sections) {
    for (const para of section.paragraphs) {
      for (const child of para.children) {
        if (child.type === 'picture') {
          images.push(child);
        }
      }
    }
  }
  return images;
}

export function registerImageCommands(program: Command): void {
  const image = program
    .command('image')
    .description('Image manipulation commands');

  image
    .command('list')
    .description('List images in document')
    .argument('<file>', 'HWPX file path')
    .action(async (file: string) => {
      try {
        const doc = await parseFile(file);
        const images = findImages(doc);

        if (images.length === 0) {
          console.log('No images found.');
          return;
        }

        images.forEach((img, i) => {
          const binEntry = doc.binData.items.get(img.binDataId);
          const path = binEntry?.relPath ?? 'unknown';
          const format = binEntry?.format ?? 'unknown';
          console.log(`[${i}] binDataId=${img.binDataId} format=${format} path=${path} size=${img.width}x${img.height}${img.altText ? ` alt="${img.altText}"` : ''}`);
        });
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  image
    .command('extract')
    .description('Extract images from document')
    .argument('<file>', 'HWPX file path')
    .option('--image <n>', 'Image index to extract (0-based)', parseInt)
    .option('--all', 'Extract all images')
    .requiredOption('--outdir <dir>', 'Output directory')
    .action(async (file: string, opts: { image?: number; all?: boolean; outdir: string }) => {
      try {
        if (opts.image === undefined && !opts.all) {
          throw new Error('Specify --image <n> or --all');
        }

        const doc = await parseFile(file);
        const images = findImages(doc);
        await mkdir(opts.outdir, { recursive: true });

        const indices = opts.all
          ? images.map((_, i) => i)
          : [opts.image!];

        for (const idx of indices) {
          if (idx < 0 || idx >= images.length) {
            console.error(`Image ${idx} not found (${images.length} images)`);
            continue;
          }
          const img = images[idx];
          const binEntry = doc.binData.items.get(img.binDataId);
          if (!binEntry?.data) {
            console.error(`No binary data for image ${idx} (binDataId=${img.binDataId})`);
            continue;
          }
          const ext = binEntry.format ? `.${binEntry.format}` : '';
          const outPath = join(opts.outdir, `image_${idx}${ext}`);
          await writeFile(outPath, binEntry.data);
          console.log(`Extracted: ${outPath}`);
        }
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });

  image
    .command('replace')
    .description('Replace an image in document')
    .argument('<file>', 'HWPX file path')
    .requiredOption('--image <n>', 'Image index (0-based)', parseInt)
    .requiredOption('--with <path>', 'Path to replacement image')
    .requiredOption('-o, --output <path>', 'Output file path')
    .option('--dry-run', 'Show changes without writing')
    .action(async (file: string, opts: { image: number; with: string; output: string; dryRun?: boolean }) => {
      try {
        const doc = await parseFile(file);
        const images = findImages(doc);
        if (opts.image < 0 || opts.image >= images.length) {
          throw new Error(`Image ${opts.image} not found (${images.length} images)`);
        }

        const img = images[opts.image];
        const binEntry = doc.binData.items.get(img.binDataId);
        if (!binEntry) {
          throw new Error(`No binary data entry for binDataId=${img.binDataId}`);
        }

        const newData = await readFile(opts.with);
        const ext = extname(opts.with).slice(1).toLowerCase();
        binEntry.data = Buffer.from(newData);
        if (ext) binEntry.format = ext;

        console.log(`Replaced image ${opts.image} (binDataId=${img.binDataId}) with ${opts.with}`);

        if (opts.dryRun) {
          console.log('[dry-run] Would write to:', opts.output);
          return;
        }
        const writer = new HwpxWriter();
        const data = await writer.write(doc);
        await writeFile(opts.output, data);
        console.log(`Written to: ${opts.output}`);
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`);
        process.exit(1);
      }
    });
}
