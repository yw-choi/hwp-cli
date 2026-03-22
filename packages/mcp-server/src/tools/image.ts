import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  HwpxParser,
  type HwpDocument,
  type Picture,
  hwpunitToMm,
} from "@hwp-cli/core";

async function parseDocument(filePath: string): Promise<HwpDocument> {
  const parser = new HwpxParser();
  return parser.parse(filePath);
}

interface ImageInfo {
  index: number;
  format: string;
  relPath: string;
  width: number;
  height: number;
  binDataId: number;
}

function getAllImages(doc: HwpDocument): ImageInfo[] {
  const images: ImageInfo[] = [];
  let index = 0;

  for (const section of doc.sections) {
    for (const para of section.paragraphs) {
      for (const child of para.children) {
        if (child.type === "picture") {
          const binItem = doc.header.binDataItems.find(
            (b) => b.id === child.binDataId
          );
          images.push({
            index: index++,
            format: binItem?.format ?? "unknown",
            relPath: binItem?.relPath ?? "",
            width: child.width,
            height: child.height,
            binDataId: child.binDataId,
          });
        }
      }
    }
  }

  return images;
}

export function registerImageTools(server: McpServer): void {
  // hwp_image_list - List embedded images
  server.tool(
    "hwp_image_list",
    "List all embedded images in an HWP/HWPX document with their format, size, and path",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
    },
    async ({ filePath }) => {
      try {
        const doc = await parseDocument(filePath);
        const images = getAllImages(doc);

        const result = images.map((img) => ({
          index: img.index,
          format: img.format,
          relPath: img.relPath,
          widthMm: Math.round(hwpunitToMm(img.width) * 100) / 100,
          heightMm: Math.round(hwpunitToMm(img.height) * 100) / 100,
        }));

        return {
          content: [
            { type: "text" as const, text: JSON.stringify(result, null, 2) },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    }
  );

  // hwp_image_extract - Extract an image to file
  server.tool(
    "hwp_image_extract",
    "Extract an embedded image from an HWP/HWPX document and save it to a directory",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
      imageIndex: z.number().describe("0-based image index"),
      outputDir: z.string().describe("Directory to save the extracted image"),
    },
    async ({ filePath, imageIndex, outputDir }) => {
      try {
        const doc = await parseDocument(filePath);
        const images = getAllImages(doc);

        if (imageIndex < 0 || imageIndex >= images.length) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Error: Image index ${imageIndex} out of range. Document has ${images.length} image(s).`,
              },
            ],
            isError: true,
          };
        }

        const img = images[imageIndex];
        const entry = doc.binData.items.get(img.binDataId);

        if (!entry?.data) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Error: Image data not available for index ${imageIndex}`,
              },
            ],
            isError: true,
          };
        }

        await fs.mkdir(outputDir, { recursive: true });

        const filename = path.basename(entry.relPath);
        const outputPath = path.join(outputDir, filename);
        await fs.writeFile(outputPath, entry.data);

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  extracted: true,
                  outputPath,
                  format: entry.format,
                  sizeBytes: entry.data.length,
                },
                null,
                2
              ),
            },
          ],
        };
      } catch (error) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error: ${error instanceof Error ? error.message : String(error)}`,
            },
          ],
          isError: true,
        };
      }
    }
  );
}
