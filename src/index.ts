#!/usr/bin/env node

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { createServerFromEnv } from './app.js';

try {
  const server = createServerFromEnv(process.env);
  await server.connect(new StdioServerTransport());
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Failed to start umami-mcp: ${message}`);
  process.exitCode = 1;
}
