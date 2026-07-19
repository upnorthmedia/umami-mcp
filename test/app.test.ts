import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import * as appModule from '../src/app.js';

const { createServerFromEnv } = appModule;

test('creates a usable MCP server from environment configuration', async () => {
  const server = createServerFromEnv({
    UMAMI_URL: 'https://analytics.example.com',
    UMAMI_TOKEN: 'token',
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const { tools } = await client.listTools();
    assert.equal(tools.length, 9);
  } finally {
    await client.close();
    await server.close();
  }
});

test('loads Railway HTTP listener options from the environment', () => {
  const loadHostedServerOptions = (
    appModule as typeof appModule & {
      loadHostedServerOptions?: (
        env: NodeJS.ProcessEnv,
      ) => { host: string; port: number };
    }
  ).loadHostedServerOptions;

  assert.ok(loadHostedServerOptions, 'loadHostedServerOptions must be exported');
  assert.deepEqual(loadHostedServerOptions({ PORT: '8080' }), {
    host: '0.0.0.0',
    port: 8080,
  });
});

test('rejects an invalid hosted HTTP port', () => {
  assert.throws(
    () => appModule.loadHostedServerOptions({ PORT: 'not-a-port' }),
    /PORT must be an integer between 1 and 65535/,
  );
});
