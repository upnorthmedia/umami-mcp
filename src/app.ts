import { createServer, type Server } from 'node:http';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

import {
  assertHostedUrlIsSafe,
  createHostedFetch,
  loadConfig,
  loadHostedConfig,
} from './config.js';
import { createUmamiMcpServer } from './server.js';
import { UmamiClient } from './umami-client.js';

const hostedFetch = createHostedFetch();

export function createServerFromEnv(env: NodeJS.ProcessEnv): McpServer {
  const config = loadConfig(env);
  return createUmamiMcpServer(new UmamiClient(config));
}

export function loadHostedServerOptions(env: NodeJS.ProcessEnv): {
  host: string;
  port: number;
} {
  const port = Number(env.PORT ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  return {
    host: '0.0.0.0',
    port,
  };
}

async function handleHostedMcpRequest(
  request: Parameters<StreamableHTTPServerTransport['handleRequest']>[0],
  response: Parameters<StreamableHTTPServerTransport['handleRequest']>[1],
): Promise<void> {
  const config = loadHostedConfig(request.headers);
  await assertHostedUrlIsSafe(config.apiUrl);

  const server = createUmamiMcpServer(
    new UmamiClient(config, { fetch: hostedFetch, redirect: 'error' }),
  );
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(request, response);
  } finally {
    await transport.close();
    await server.close();
  }
}

function sendHostedError(
  response: Parameters<StreamableHTTPServerTransport['handleRequest']>[1],
  error: unknown,
): void {
  if (response.headersSent) {
    return;
  }

  response.statusCode = 400;
  response.setHeader('content-type', 'application/json');
  response.end(
    JSON.stringify({
      jsonrpc: '2.0',
      error: {
        code: -32600,
        message: error instanceof Error ? error.message : 'Invalid MCP request',
      },
      id: null,
    }),
  );
}

export async function startHostedHttpServer(options: {
  host: string;
  port: number;
  maxRequestsPerMinute?: number;
}): Promise<{ url: string; close: () => Promise<void> }> {
  const maxRequestsPerMinute = options.maxRequestsPerMinute ?? 120;
  const rateLimits = new Map<string, { count: number; resetAt: number }>();

  const httpServer: Server = createServer((request, response) => {
    if (request.url === '/health') {
      response.statusCode = 200;
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ status: 'ok' }));
      return;
    }

    if (request.url === '/mcp' && request.method === 'POST') {
      const forwardedFor = request.headers['x-forwarded-for'];
      const forwardedValue = Array.isArray(forwardedFor)
        ? forwardedFor.at(-1)
        : forwardedFor;
      const clientAddress =
        forwardedValue?.split(',').at(-1)?.trim() ||
        request.socket.remoteAddress ||
        'unknown';
      const now = Date.now();
      const current = rateLimits.get(clientAddress);
      const rateLimit =
        !current || current.resetAt <= now
          ? { count: 1, resetAt: now + 60_000 }
          : { count: current.count + 1, resetAt: current.resetAt };
      rateLimits.set(clientAddress, rateLimit);

      if (rateLimit.count > maxRequestsPerMinute) {
        response.statusCode = 429;
        response.setHeader(
          'retry-after',
          String(Math.max(1, Math.ceil((rateLimit.resetAt - now) / 1000))),
        );
        response.end('Too many MCP requests');
        return;
      }

      if (request.headers.origin) {
        response.statusCode = 403;
        response.setHeader('content-type', 'application/json');
        response.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32000, message: 'Browser origins are not allowed' },
            id: null,
          }),
        );
        return;
      }

      void handleHostedMcpRequest(request, response).catch((error: unknown) => {
        sendHostedError(response, error);
      });
      return;
    }

    response.statusCode = 404;
    response.end();
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(options.port, options.host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const address = httpServer.address();
  if (!address || typeof address === 'string') {
    throw new Error('Hosted HTTP server did not bind to a TCP port');
  }

  return {
    url: `http://${options.host}:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
