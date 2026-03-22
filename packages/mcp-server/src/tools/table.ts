import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  HwpxParser,
  HwpxWriter,
  type HwpDocument,
  type Table,
  type Paragraph,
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

function getAllTables(doc: HwpDocument): Table[] {
  const tables: Table[] = [];
  for (const section of doc.sections) {
    for (const para of section.paragraphs) {
      for (const child of para.children) {
        if (child.type === "table") {
          tables.push(child);
        }
      }
    }
  }
  return tables;
}

function getText(para: Paragraph): string {
  return para.runs.map((r) => r.text).join("");
}

function tableToMarkdown(table: Table): string {
  if (table.rows.length === 0) return "(empty table)";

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

function tableToJson(table: Table): object {
  return {
    rowCount: table.rowCount,
    colCount: table.colCount,
    rows: table.rows.map((row) => ({
      cells: row.cells.map((cell) => ({
        row: cell.rowAddr,
        col: cell.colAddr,
        colSpan: cell.colSpan,
        rowSpan: cell.rowSpan,
        text: cell.paragraphs.map((p) => getText(p)).join("\n"),
      })),
    })),
  };
}

export function registerTableTools(server: McpServer): void {
  // hwp_table_read - Read a table
  server.tool(
    "hwp_table_read",
    "Read a specific table from an HWP/HWPX document by its 0-based index across all sections",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
      tableIndex: z
        .number()
        .describe("0-based table index across all sections"),
      format: z
        .enum(["json", "markdown"])
        .default("markdown")
        .describe("Output format"),
    },
    async ({ filePath, tableIndex, format }) => {
      try {
        const doc = await parseDocument(filePath);
        const tables = getAllTables(doc);

        if (tableIndex < 0 || tableIndex >= tables.length) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Error: Table index ${tableIndex} out of range. Document has ${tables.length} table(s).`,
              },
            ],
            isError: true,
          };
        }

        const table = tables[tableIndex];
        const result =
          format === "markdown"
            ? tableToMarkdown(table)
            : JSON.stringify(tableToJson(table), null, 2);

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

  // hwp_table_update_cell - Update a cell
  server.tool(
    "hwp_table_update_cell",
    "Update the text content of a specific table cell in an HWP/HWPX document",
    {
      filePath: z.string().describe("Path to HWP or HWPX file"),
      tableIndex: z
        .number()
        .describe("0-based table index across all sections"),
      row: z.number().describe("0-based row index"),
      col: z.number().describe("0-based column index"),
      text: z.string().describe("New text content for the cell"),
      outputPath: z
        .string()
        .optional()
        .describe("Output file path. If not specified, overwrites input"),
    },
    async ({ filePath, tableIndex, row, col, text, outputPath }) => {
      try {
        const doc = await parseDocument(filePath);
        const tables = getAllTables(doc);

        if (tableIndex < 0 || tableIndex >= tables.length) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Error: Table index ${tableIndex} out of range. Document has ${tables.length} table(s).`,
              },
            ],
            isError: true,
          };
        }

        const table = tables[tableIndex];
        if (row < 0 || row >= table.rows.length) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Error: Row ${row} out of range (0-${table.rows.length - 1})`,
              },
            ],
            isError: true,
          };
        }

        const tableRow = table.rows[row];
        const cell = tableRow.cells.find(
          (c) => c.colAddr === col && c.rowAddr === row
        );

        if (!cell) {
          return {
            content: [
              {
                type: "text" as const,
                text: `Error: Cell at row=${row}, col=${col} not found. Available columns: ${tableRow.cells.map((c) => c.colAddr).join(", ")}`,
              },
            ],
            isError: true,
          };
        }

        // Replace cell text: keep first paragraph's shape, update text
        if (cell.paragraphs.length > 0) {
          const firstPara = cell.paragraphs[0];
          const charShapeId =
            firstPara.runs.length > 0 ? firstPara.runs[0].charShapeId : 0;
          firstPara.runs = [{ charShapeId, text }];
          // Remove extra paragraphs
          cell.paragraphs.length = 1;
        } else {
          cell.paragraphs = [
            {
              paraShapeId: 0,
              runs: [{ charShapeId: 0, text }],
              children: [],
            },
          ];
        }

        const out = outputPath ?? filePath;
        await writeDocument(doc, out);

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(
                {
                  updated: true,
                  tableIndex,
                  row,
                  col,
                  text,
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
