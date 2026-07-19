import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createServerFromEnv } from '../src/app.js';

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
