import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  test('normalizes an Umami host URL and loads username/password authentication', () => {
    const config = loadConfig({
      UMAMI_URL: 'https://analytics.example.com/',
      UMAMI_USERNAME: 'admin',
      UMAMI_PASSWORD: 'secret',
    });

    assert.deepEqual(config, {
      apiUrl: 'https://analytics.example.com/api',
      auth: {
        type: 'credentials',
        username: 'admin',
        password: 'secret',
      },
    });
  });

  test('preserves a base path when appending the API suffix', () => {
    const config = loadConfig({
      UMAMI_URL: 'https://example.com/analytics',
      UMAMI_TOKEN: 'token',
    });

    assert.equal(config.apiUrl, 'https://example.com/analytics/api');
  });

  test('does not append a second API suffix', () => {
    const config = loadConfig({
      UMAMI_URL: 'https://analytics.example.com/api/',
      UMAMI_TOKEN: 'token',
    });

    assert.equal(config.apiUrl, 'https://analytics.example.com/api');
  });

  test('loads bearer-token authentication', () => {
    const config = loadConfig({
      UMAMI_URL: 'https://analytics.example.com',
      UMAMI_TOKEN: 'token',
    });

    assert.deepEqual(config.auth, { type: 'token', token: 'token' });
  });

  test('rejects missing Umami URLs', () => {
    assert.throws(
      () => loadConfig({ UMAMI_TOKEN: 'token' }),
      /UMAMI_URL is required/,
    );
  });

  test('rejects unsupported URL protocols', () => {
    assert.throws(
      () =>
        loadConfig({
          UMAMI_URL: 'file:///tmp/umami',
          UMAMI_TOKEN: 'token',
        }),
      /UMAMI_URL must use http or https/,
    );
  });

  test('rejects incomplete username/password authentication', () => {
    assert.throws(
      () =>
        loadConfig({
          UMAMI_URL: 'https://analytics.example.com',
          UMAMI_USERNAME: 'admin',
        }),
      /UMAMI_USERNAME and UMAMI_PASSWORD must be provided together/,
    );
  });

  test('rejects multiple authentication methods', () => {
    assert.throws(
      () =>
        loadConfig({
          UMAMI_URL: 'https://analytics.example.com',
          UMAMI_TOKEN: 'token',
          UMAMI_USERNAME: 'admin',
          UMAMI_PASSWORD: 'secret',
        }),
      /Choose either UMAMI_TOKEN or UMAMI_USERNAME and UMAMI_PASSWORD/,
    );
  });

  test('rejects missing authentication', () => {
    assert.throws(
      () => loadConfig({ UMAMI_URL: 'https://analytics.example.com' }),
      /Umami authentication is required/,
    );
  });
});
