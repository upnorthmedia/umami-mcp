#!/usr/bin/env node

import {
  loadHostedServerOptions,
  startHostedHttpServer,
} from './app.js';

try {
  const server = await startHostedHttpServer(
    loadHostedServerOptions(process.env),
  );
  console.log(`umami-mcp is listening at ${server.url}/mcp`);

  let closing = false;
  const shutdown = async () => {
    if (closing) {
      return;
    }

    closing = true;
    await server.close();
  };

  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Failed to start hosted umami-mcp: ${message}`);
  process.exitCode = 1;
}
