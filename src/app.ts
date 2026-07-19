import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { loadConfig } from './config.js';
import { createUmamiMcpServer } from './server.js';
import { UmamiClient } from './umami-client.js';

export function createServerFromEnv(env: NodeJS.ProcessEnv): McpServer {
  const config = loadConfig(env);
  return createUmamiMcpServer(new UmamiClient(config));
}
