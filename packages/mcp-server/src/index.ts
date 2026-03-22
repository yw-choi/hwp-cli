#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerReadTools } from "./tools/read.js";
import { registerTextTools } from "./tools/text.js";
import { registerTableTools } from "./tools/table.js";
import { registerImageTools } from "./tools/image.js";

const server = new McpServer({
  name: "hwp-cli",
  version: "0.1.0",
});

registerReadTools(server);
registerTextTools(server);
registerTableTools(server);
registerImageTools(server);

const transport = new StdioServerTransport();
await server.connect(transport);
