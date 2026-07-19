import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import * as appModule from '../src/app.js';

type HostedHttpServer = {
  url: string;
  close: () => Promise<void>;
};

type StartHostedHttpServer = (options: {
  host: string;
  port: number;
  maxRequestsPerMinute?: number;
}) => Promise<HostedHttpServer>;

test('serves a Railway-compatible health endpoint', async () => {
  const startHostedHttpServer = (
    appModule as typeof appModule & {
      startHostedHttpServer?: StartHostedHttpServer;
    }
  ).startHostedHttpServer;

  assert.ok(startHostedHttpServer, 'startHostedHttpServer must be exported');
  const server = await startHostedHttpServer({ host: '127.0.0.1', port: 0 });

  try {
    const response = await fetch(`${server.url}/health`);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  } finally {
    await server.close();
  }
});

test('serves the Umami tools over Streamable HTTP using local credential headers', async () => {
  const server = await appModule.startHostedHttpServer({
    host: '127.0.0.1',
    port: 0,
  });
  const client = new Client({ name: 'http-test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(
    new URL(`${server.url}/mcp`),
    {
      requestInit: {
        headers: {
          'x-umami-url': 'https://1.1.1.1',
          'x-umami-token': 'umami-token',
        },
      },
    },
  );

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();

    assert.equal(tools.length, 9);
  } finally {
    await client.close();
    await server.close();
  }
});

test('rejects browser-originated MCP requests', async () => {
  const server = await appModule.startHostedHttpServer({
    host: '127.0.0.1',
    port: 0,
  });

  try {
    const response = await fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        origin: 'https://untrusted.example',
        'x-umami-url': 'https://1.1.1.1',
        'x-umami-token': 'secret-token',
      },
      body: JSON.stringify({}),
    });

    assert.equal(response.status, 403);
    assert.doesNotMatch(await response.text(), /secret-token/);
  } finally {
    await server.close();
  }
});

test('rate limits repeated MCP requests from one client', async () => {
  const startHostedHttpServer =
    appModule.startHostedHttpServer as StartHostedHttpServer;
  const server = await startHostedHttpServer({
    host: '127.0.0.1',
    port: 0,
    maxRequestsPerMinute: 1,
  });
  const request = () =>
    fetch(`${server.url}/mcp`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'x-umami-url': 'https://1.1.1.1',
        'x-umami-token': 'umami-token',
      },
      body: JSON.stringify({}),
    });

  try {
    await request();
    const response = await request();

    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '60');
  } finally {
    await server.close();
  }
});
