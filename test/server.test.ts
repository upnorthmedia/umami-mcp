import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createUmamiMcpServer } from '../src/server.js';
import { UmamiClient } from '../src/umami-client.js';
import { sendJson, startTestServer } from './helpers/http-server.js';

const expectedTools = [
  'get_active_visitors',
  'get_events',
  'get_metrics',
  'get_pageviews',
  'get_realtime',
  'get_sessions',
  'get_stats',
  'get_website',
  'list_websites',
];

test('exposes a focused read-only Umami toolset', async () => {
  const umami = new UmamiClient({
    apiUrl: 'https://analytics.example.com/api',
    auth: { type: 'token', token: 'token' },
  });
  const server = createUmamiMcpServer(umami);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const { tools } = await client.listTools();

    assert.deepEqual(
      tools.map((tool) => tool.name).sort(),
      expectedTools,
    );
    for (const tool of tools) {
      assert.equal(tool.annotations?.readOnlyHint, true);
      assert.equal(tool.annotations?.destructiveHint, false);
    }
  } finally {
    await client.close();
    await server.close();
  }
});

test('converts ISO date inputs and returns Umami JSON from tool calls', async () => {
  let requestUrl = '';
  const httpServer = await startTestServer((request, response) => {
    requestUrl = request.url ?? '';
    sendJson(response, { pageviews: 42 });
  });
  const umami = new UmamiClient({
    apiUrl: httpServer.apiUrl,
    auth: { type: 'token', token: 'token' },
  });
  const server = createUmamiMcpServer(umami);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const result = await client.callTool({
      name: 'get_stats',
      arguments: {
        websiteId: 'website-id',
        start: '2026-07-01T00:00:00.000Z',
        end: '2026-07-02T00:00:00.000Z',
        filters: { country: 'US' },
      },
    });

    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, { data: { pageviews: 42 } });
    assert.equal(
      requestUrl,
      '/api/websites/website-id/stats?startAt=1782864000000&endAt=1782950400000&country=US',
    );
  } finally {
    await client.close();
    await server.close();
    await httpServer.close();
  }
});

test('returns safe tool errors for Umami API failures', async () => {
  const httpServer = await startTestServer((_request, response) => {
    sendJson(response, { error: 'Unauthorized' }, 401);
  });
  const umami = new UmamiClient({
    apiUrl: httpServer.apiUrl,
    auth: { type: 'token', token: 'secret-token' },
  });
  const server = createUmamiMcpServer(umami);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const result = await client.callTool({
      name: 'list_websites',
      arguments: {},
    });
    const content = result.content as Array<{ type: string; text?: string }>;

    assert.equal(result.isError, true);
    assert.match(content[0]?.text ?? '', /401 Unauthorized/);
    assert.doesNotMatch(content[0]?.text ?? '', /secret-token/);
  } finally {
    await client.close();
    await server.close();
    await httpServer.close();
  }
});

test('turns Umami\'s bare 400 on a renamed metric type into a usable correction', async () => {
  const httpServer = await startTestServer((_request, response) => {
    sendJson(response, { error: { message: 'Bad request' } }, 400);
  });
  const umami = new UmamiClient({
    apiUrl: httpServer.apiUrl,
    auth: { type: 'token', token: 'token' },
  });
  const server = createUmamiMcpServer(umami);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    // 'url' is the v2 name for the page breakdown, so it is a legal argument
    // that a v3 instance rejects with no field information at all.
    const result = await client.callTool({
      name: 'get_metrics',
      arguments: {
        websiteId: 'website-id',
        start: '2026-07-01T00:00:00.000Z',
        end: '2026-07-02T00:00:00.000Z',
        type: 'url',
      },
    });
    const content = result.content as Array<{ type: string; text?: string }>;

    assert.equal(result.isError, true);
    assert.match(content[0]?.text ?? '', /retry with 'path'/);
  } finally {
    await client.close();
    await server.close();
    await httpServer.close();
  }
});

test('rejects a metric type no Umami release accepts', async () => {
  let requested = false;
  const httpServer = await startTestServer((_request, response) => {
    requested = true;
    sendJson(response, { error: 'Bad request' }, 400);
  });
  const umami = new UmamiClient({
    apiUrl: httpServer.apiUrl,
    auth: { type: 'token', token: 'token' },
  });
  const server = createUmamiMcpServer(umami);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    // Umami spells this 'utmSource'; the snake_case guess is not a column on
    // any supported line, so the schema should stop it before the round trip.
    const result = await client.callTool({
      name: 'get_metrics',
      arguments: {
        websiteId: 'website-id',
        start: '2026-07-01T00:00:00.000Z',
        end: '2026-07-02T00:00:00.000Z',
        type: 'utm_source',
      },
    });

    assert.equal(result.isError, true);
    assert.equal(requested, false, 'an unknown type must not reach the Umami API');
  } finally {
    await client.close();
    await server.close();
    await httpServer.close();
  }
});

test('passes an accepted metric type through to Umami', async () => {
  let requestUrl = '';
  const httpServer = await startTestServer((request, response) => {
    requestUrl = request.url ?? '';
    sendJson(response, [{ x: '/pricing', y: 12 }]);
  });
  const umami = new UmamiClient({
    apiUrl: httpServer.apiUrl,
    auth: { type: 'token', token: 'token' },
  });
  const server = createUmamiMcpServer(umami);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    const result = await client.callTool({
      name: 'get_metrics',
      arguments: {
        websiteId: 'website-id',
        start: '2026-07-01T00:00:00.000Z',
        end: '2026-07-02T00:00:00.000Z',
        type: 'path',
        limit: 30,
      },
    });

    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, { data: [{ x: '/pricing', y: 12 }] });
    assert.equal(
      requestUrl,
      '/api/websites/website-id/metrics?startAt=1782864000000&endAt=1782950400000&type=path&limit=30',
    );
  } finally {
    await client.close();
    await server.close();
    await httpServer.close();
  }
});
