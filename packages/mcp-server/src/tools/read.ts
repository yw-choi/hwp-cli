import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HwpxParser, type HwpDocument, type Section, type Paragraph, type Table, type Picture } from "@hwp-cli/core";

function getText(paragraph: Paragraph): string {
  return paragraph.runs.map((r) => r.text).join("");
}

function sectionToText(section: Section): string {
  return section.paragraphs.map((p) => getText(p)).join("\n");
}

function docToText(doc: HwpDocument): string {
  return doc.sections.map((s, i) => sectionToText(s)).join("\n\n");
}

function docToMarkdown(doc: HwpDocument): string {
  const parts: string[] = [];

  if (doc.meta.title) {
    parts.push(`# ${doc.meta.title}\n`);
  }

  for (const section of doc.sections) {
    for (const para of section.paragraphs) {
      const text = getText(para);
      // Render tables as markdown tables
      for (const child of para.children) {
        if (child.type === "table") {
          parts.push(tableToMarkdown(child));
        }
      }
      if (text) {
        parts.push(text);
      }
    }
  }

  return parts.join("\n\n");
}

function tableToMarkdown(table: Table): string {
  if (table.rows.length === 0) return "";

  const lines: string[] = [];
  for (let ri = 0; ri < table.rows.length; ri++) {
    const row = table.rows[ri];
    const cells = row.cells.map((c) =>
      c.paragraphs.map((p) => getText(p)).join(" ")
    );
    lines.push("| " + cells.join(" | ") + " |");
    if (ri === 0) {
      lines.push("| " + cells.map(() => "---").join(" | ") + " |");
    }
  }
  return lines.join("\n");
}

async function parseDocument(filePath: string): Promise<HwpDocument> {
  const parser = new HwpxParser();
  return parser.parse(filePath);
}

function countItems(doc: HwpDocument): {
  paragraphs: number;
  tables: number;
  images: number;
} {
  let paragraphs = 0;
  let tables = 0;
  let images = 0;

  for (const section of doc.sections) {
    paragraphs += section.paragraphs.length;
    for (const para of section.paragraphs) {
      for (const child of para.children) {
        if (child.type === "table") tables++;
        if (child.type === "picture") images++;
      }
    }
  }

  return { paragraphs, tables, images };
}

export function registerReadTools(server: McpServer): void {
  // hwp_read - Read document content
  server.tool(
    "hwp_read",
    "Read HWP/HWPX document content in text, JSON, or markdown format",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
      format: z
        .enum(["text", "json", "markdown"])
        .default("json")
        .describe("Output format"),
      sections: z
        .array(z.number())
        .optional()
        .describe("Optional: specific section indices to read"),
    },
    async ({ filePath, format, sections }) => {
      try {
        const doc = await parseDocument(filePath);
        let target = doc;

        if (sections && sections.length > 0) {
          target = {
            ...doc,
            sections: doc.sections.filter((_, i) => sections.includes(i)),
          };
        }

        let result: string;
        switch (format) {
          case "text":
            result = docToText(target);
            break;
          case "markdown":
            result = docToMarkdown(target);
            break;
          case "json":
          default:
            result = JSON.stringify(
              target,
              (key, value) => {
                if (key === "_raw") return undefined;
                if (value instanceof Map)
                  return Object.fromEntries(value);
                if (Buffer.isBuffer(value))
                  return `<binary ${value.length} bytes>`;
                return value;
              },
              2
            );
            break;
        }

        return { content: [{ type: "text" as const, text: result }] };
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

  // hwp_info - Document metadata and stats
  server.tool(
    "hwp_info",
    "Get HWP/HWPX document metadata, stats (section/paragraph/table/image counts), and styles",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
    },
    async ({ filePath }) => {
      try {
        const doc = await parseDocument(filePath);
        const counts = countItems(doc);

        const info = {
          format: doc.meta.format,
          version: doc.meta.version,
          title: doc.meta.title ?? null,
          creator: doc.meta.creator ?? null,
          createdAt: doc.meta.createdAt ?? null,
          modifiedAt: doc.meta.modifiedAt ?? null,
          sectionCount: doc.sections.length,
          paragraphCount: counts.paragraphs,
          tableCount: counts.tables,
          imageCount: counts.images,
          styles: doc.header.styles.map((s) => ({
            id: s.id,
            name: s.name,
            type: s.type,
          })),
        };

        return {
          content: [
            { type: "text" as const, text: JSON.stringify(info, null, 2) },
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

  // hwp_structure - Document tree overview
  server.tool(
    "hwp_structure",
    "Get a tree overview of an HWP/HWPX document: sections > paragraphs (with text preview) > tables/images",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
    },
    async ({ filePath }) => {
      try {
        const doc = await parseDocument(filePath);

        const tree = doc.sections.map((section, si) => ({
          section: si,
          paragraphs: section.paragraphs.map((para, pi) => {
            const text = getText(para);
            const preview =
              text.length > 80 ? text.slice(0, 80) + "..." : text;

            const children: Array<{ type: string; detail: string }> = [];
            for (const child of para.children) {
              if (child.type === "table") {
                children.push({
                  type: "table",
                  detail: `${child.rowCount}x${child.colCount}`,
                });
              } else if (child.type === "picture") {
                children.push({
                  type: "image",
                  detail: `binDataId=${child.binDataId}`,
                });
              } else if (child.type === "equation") {
                children.push({
                  type: "equation",
                  detail: child.script?.slice(0, 40) ?? "",
                });
              } else if (child.type === "drawing") {
                children.push({
                  type: "drawing",
                  detail: child.drawingType,
                });
              }
            }

            return {
              index: pi,
              preview,
              ...(children.length > 0 ? { children } : {}),
            };
          }),
        }));

        return {
          content: [
            { type: "text" as const, text: JSON.stringify(tree, null, 2) },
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
