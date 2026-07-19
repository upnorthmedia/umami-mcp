import assert from 'node:assert/strict';
import { test } from 'node:test';

import * as configModule from '../src/config.js';

type LoadHostedConfig = (
  headers: Record<string, string | string[] | undefined>,
) => configModule.UmamiConfig;
type AssertHostedUrlIsSafe = (
  apiUrl: string,
  lookup?: () => Promise<Array<{ address: string; family: number }>>,
) => Promise<void>;

test('loads hosted Umami credentials from MCP request headers', () => {
  const loadHostedConfig = (
    configModule as typeof configModule & {
      loadHostedConfig?: LoadHostedConfig;
    }
  ).loadHostedConfig;

  assert.ok(loadHostedConfig, 'loadHostedConfig must be exported');
  assert.deepEqual(
    loadHostedConfig({
      'x-umami-url': 'https://analytics.example.com',
      'x-umami-username': 'admin',
      'x-umami-password': 'secret',
    }),
    {
      apiUrl: 'https://analytics.example.com/api',
      auth: {
        type: 'credentials',
        username: 'admin',
        password: 'secret',
      },
    },
  );
});

test('loads a hosted Umami bearer token from MCP request headers', () => {
  const loadHostedConfig = configModule.loadHostedConfig as LoadHostedConfig;

  assert.deepEqual(
    loadHostedConfig({
      'x-umami-url': 'https://analytics.example.com',
      'x-umami-token': 'umami-token',
    }),
    {
      apiUrl: 'https://analytics.example.com/api',
      auth: { type: 'token', token: 'umami-token' },
    },
  );
});

test('rejects non-HTTPS Umami URLs in hosted mode', async () => {
  const assertHostedUrlIsSafe = (
    configModule as typeof configModule & {
      assertHostedUrlIsSafe?: AssertHostedUrlIsSafe;
    }
  ).assertHostedUrlIsSafe;

  assert.ok(assertHostedUrlIsSafe, 'assertHostedUrlIsSafe must be exported');
  await assert.rejects(
    () => assertHostedUrlIsSafe('http://analytics.example.com/api'),
    /Hosted Umami URLs must use HTTPS/,
  );
});

test('rejects local IP address targets in hosted mode', async () => {
  const assertHostedUrlIsSafe = configModule.assertHostedUrlIsSafe;

  for (const url of [
    'https://0.0.0.1/api',
    'https://127.0.0.1/api',
    'https://10.20.30.40/api',
    'https://100.64.0.1/api',
    'https://169.254.169.254/api',
    'https://172.16.0.1/api',
    'https://192.168.0.1/api',
    'https://198.18.0.1/api',
    'https://224.0.0.1/api',
    'https://240.0.0.1/api',
    'https://[::1]/api',
    'https://[fc00::1]/api',
    'https://[fe80::1]/api',
    'https://[ff00::1]/api',
  ]) {
    await assert.rejects(
      () => assertHostedUrlIsSafe(url),
      /publicly routable host/,
    );
  }
});

test('rejects hostnames that resolve to local addresses in hosted mode', async () => {
  const assertHostedUrlIsSafe =
    configModule.assertHostedUrlIsSafe as AssertHostedUrlIsSafe;

  await assert.rejects(
    () =>
      assertHostedUrlIsSafe('https://analytics.example.com/api', async () => [
        { address: '10.0.0.5', family: 4 },
      ]),
    /publicly routable host/,
  );
});

test('rejects Umami URLs containing embedded credentials in hosted mode', async () => {
  await assert.rejects(
    () =>
      configModule.assertHostedUrlIsSafe(
        'https://embedded-user:embedded-password@1.1.1.1/api',
      ),
    /must not contain embedded credentials/,
  );
});

test('rejects a private DNS result at the outbound connection boundary', async () => {
  const createHostedFetch = (
    configModule as typeof configModule & {
      createHostedFetch?: (lookup: configModule.HostedLookup) => typeof fetch;
    }
  ).createHostedFetch;

  assert.ok(createHostedFetch, 'createHostedFetch must be exported');
  const hostedFetch = createHostedFetch(async () => [
    { address: '127.0.0.1', family: 4 },
  ]);

  await assert.rejects(
    () => hostedFetch('https://analytics.example.test/api'),
    /publicly routable host/,
  );
});
