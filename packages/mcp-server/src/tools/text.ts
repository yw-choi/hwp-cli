import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  HwpxParser,
  HwpxWriter,
  type HwpDocument,
  type Paragraph,
  type Run,
} from "@hwp-cli/core";

async function parseDocument(filePath: string): Promise<HwpDocument> {
  const parser = new HwpxParser();
  return parser.parse(filePath);
}

async function writeDocument(
  doc: HwpDocument,
  outputPath: string
): Promise<void> {
  const { writeFile } = await import("node:fs/promises");
  const writer = new HwpxWriter();
  const buf = await writer.write(doc);
  await writeFile(outputPath, buf);
}

export function registerTextTools(server: McpServer): void {
  // hwp_text_replace - Find and replace text
  server.tool(
    "hwp_text_replace",
    "Find and replace text in an HWP/HWPX document. Supports plain text and regex.",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
      search: z.string().describe("Text or regex pattern to search for"),
      replace: z.string().describe("Replacement text"),
      outputPath: z
        .string()
        .optional()
        .describe("Output file path. If not specified, overwrites input"),
      regex: z
        .boolean()
        .default(false)
        .describe("Treat search as a regular expression"),
    },
    async ({ filePath, search, replace: replaceText, outputPath, regex }) => {
      try {
        const doc = await parseDocument(filePath);
        let replacements = 0;
        const pattern = regex ? new RegExp(search, "g") : null;

        for (const section of doc.sections) {
          for (const para of section.paragraphs) {
            replacements += replaceInParagraph(
              para,
              search,
              replaceText,
              pattern
            );
            // Also handle table cells
            for (const child of para.children) {
              if (child.type === "table") {
                for (const row of child.rows) {
                  for (const cell of row.cells) {
                    for (const cellPara of cell.paragraphs) {
                      replacements += replaceInParagraph(
                        cellPara,
                        search,
                        replaceText,
                        pattern
                      );
                    }
                  }
                }
              }
            }
          }
        }

        const out = outputPath ?? filePath;
        await writeDocument(doc, out);

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  replacements,
                  outputPath: out,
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

  // hwp_text_insert - Insert a paragraph
  server.tool(
    "hwp_text_insert",
    "Insert a new paragraph at a specific position in an HWP/HWPX document",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
      section: z.number().describe("Section index (0-based)"),
      paragraph: z
        .number()
        .describe("Insert before this paragraph index (0-based)"),
      text: z.string().describe("Text content of the new paragraph"),
      outputPath: z
        .string()
        .optional()
        .describe("Output file path. If not specified, overwrites input"),
    },
    async ({ filePath, section, paragraph, text, outputPath }) => {
      try {
        const doc = await parseDocument(filePath);

        if (section < 0 || section >= doc.sections.length) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Error: Section index ${section} out of range (0-${doc.sections.length - 1})`,
              },
            ],
            isError: true,
          };
        }

        const sec = doc.sections[section];
        const insertIdx = Math.min(
          Math.max(0, paragraph),
          sec.paragraphs.length
        );

        // Create a new paragraph with default shape references
        const defaultParaShapeId =
          sec.paragraphs.length > 0 ? sec.paragraphs[0].paraShapeId : 0;
        const defaultCharShapeId =
          sec.paragraphs.length > 0 && sec.paragraphs[0].runs.length > 0
            ? sec.paragraphs[0].runs[0].charShapeId
            : 0;

        const newParagraph: Paragraph = {
          paraShapeId: defaultParaShapeId,
          runs: [{ charShapeId: defaultCharShapeId, text }],
          children: [],
        };

        sec.paragraphs.splice(insertIdx, 0, newParagraph);

        const out = outputPath ?? filePath;
        await writeDocument(doc, out);

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  inserted: true,
                  section,
                  paragraphIndex: insertIdx,
                  outputPath: out,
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

function replaceInParagraph(
  para: Paragraph,
  search: string,
  replaceText: string,
  pattern: RegExp | null
): number {
  let count = 0;
  for (const run of para.runs) {
    if (pattern) {
      const matches = run.text.match(pattern);
      if (matches) {
        count += matches.length;
        run.text = run.text.replace(pattern, replaceText);
        run._raw = undefined; // Mark as modified for writer
      }
    } else {
      let idx = 0;
      let localCount = 0;
      while ((idx = run.text.indexOf(search, idx)) !== -1) {
        localCount++;
        idx += search.length;
      }
      if (localCount > 0) {
        count += localCount;
        run.text = run.text.split(search).join(replaceText);
        run._raw = undefined; // Mark as modified for writer
      }
    }
  }
  return count;
}
