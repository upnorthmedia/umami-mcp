import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { UmamiApiError, UmamiClient } from '../src/umami-client.js';
import { sendJson, startTestServer } from './helpers/http-server.js';

describe('UmamiClient authentication', () => {
  test('logs in with username and password before requesting data', async () => {
    let loginBody: unknown;
    const server = await startTestServer(async (request, response) => {
      if (request.url === '/api/auth/login') {
        const chunks: Buffer[] = [];
        for await (const chunk of request) {
          chunks.push(Buffer.from(chunk));
        }
        loginBody = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        sendJson(response, { token: 'session-token' });
        return;
      }

      assert.equal(request.headers.authorization, 'Bearer session-token');
      sendJson(response, { data: [] });
    });

    try {
      const client = new UmamiClient({
        apiUrl: server.apiUrl,
        auth: {
          type: 'credentials',
          username: 'admin',
          password: 'secret',
        },
      });

      await client.listWebsites();

      assert.deepEqual(loginBody, { username: 'admin', password: 'secret' });
    } finally {
      await server.close();
    }
  });

  test('caches a session token across requests', async () => {
    let loginCount = 0;
    const server = await startTestServer((request, response) => {
      if (request.url === '/api/auth/login') {
        loginCount += 1;
        sendJson(response, { token: 'session-token' });
        return;
      }

      sendJson(response, {});
    });

    try {
      const client = new UmamiClient({
        apiUrl: server.apiUrl,
        auth: {
          type: 'credentials',
          username: 'admin',
          password: 'secret',
        },
      });

      await client.listWebsites();
      await client.getWebsite('website-id');

      assert.equal(loginCount, 1);
    } finally {
      await server.close();
    }
  });

  test('uses a configured bearer token without calling the login endpoint', async () => {
    let requestedLogin = false;
    const server = await startTestServer((request, response) => {
      requestedLogin ||= request.url === '/api/auth/login';
      assert.equal(request.headers.authorization, 'Bearer configured-token');
      sendJson(response, { data: [] });
    });

    try {
      const client = new UmamiClient({
        apiUrl: server.apiUrl,
        auth: { type: 'token', token: 'configured-token' },
      });

      await client.listWebsites();

      assert.equal(requestedLogin, false);
    } finally {
      await server.close();
    }
  });

  test('refreshes credential authentication once after an unauthorized response', async () => {
    let loginCount = 0;
    let dataCount = 0;
    const server = await startTestServer((request, response) => {
      if (request.url === '/api/auth/login') {
        loginCount += 1;
        sendJson(response, { token: `session-token-${loginCount}` });
        return;
      }

      dataCount += 1;
      if (dataCount === 1) {
        sendJson(response, { error: 'Unauthorized' }, 401);
        return;
      }

      assert.equal(request.headers.authorization, 'Bearer session-token-2');
      sendJson(response, { data: [] });
    });

    try {
      const client = new UmamiClient({
        apiUrl: server.apiUrl,
        auth: {
          type: 'credentials',
          username: 'admin',
          password: 'secret',
        },
      });

      await client.listWebsites();

      assert.equal(loginCount, 2);
      assert.equal(dataCount, 2);
    } finally {
      await server.close();
    }
  });

  test('rejects login responses without a bearer token', async () => {
    const server = await startTestServer((_request, response) => {
      sendJson(response, { user: { username: 'admin' } });
    });

    try {
      const client = new UmamiClient({
        apiUrl: server.apiUrl,
        auth: {
          type: 'credentials',
          username: 'admin',
          password: 'secret',
        },
      });

      await assert.rejects(
        () => client.listWebsites(),
        /did not return a bearer token/,
      );
    } finally {
      await server.close();
    }
  });
});

test('can reject Umami API redirects for hosted requests', async () => {
  let followedRedirect = false;
  const server = await startTestServer((request, response) => {
    if (request.url === '/api/websites') {
      response.statusCode = 302;
      response.setHeader('location', '/api/redirect-target');
      response.end();
      return;
    }

    followedRedirect = true;
    sendJson(response, { data: [] });
  });
  const ConfigurableUmamiClient = UmamiClient as unknown as new (
    config: ConstructorParameters<typeof UmamiClient>[0],
    options: { redirect: RequestRedirect },
  ) => UmamiClient;

  try {
    const client = new ConfigurableUmamiClient(
      {
        apiUrl: server.apiUrl,
        auth: { type: 'token', token: 'token' },
      },
      { redirect: 'error' },
    );

    await assert.rejects(() => client.listWebsites());
    assert.equal(followedRedirect, false);
  } finally {
    await server.close();
  }
});

describe('UmamiClient read methods', () => {
  async function captureRequest(
    action: (client: UmamiClient) => Promise<unknown>,
  ): Promise<string> {
    let requestUrl = '';
    const server = await startTestServer((request, response) => {
      requestUrl = request.url ?? '';
      sendJson(response, { requestUrl });
    });

    try {
      const client = new UmamiClient({
        apiUrl: server.apiUrl,
        auth: { type: 'token', token: 'token' },
      });
      await action(client);
      return requestUrl;
    } finally {
      await server.close();
    }
  }

  test('lists websites with pagination and search parameters', async () => {
    const url = await captureRequest((client) =>
      client.listWebsites({ query: 'store', page: 2, pageSize: 25 }),
    );

    assert.equal(url, '/api/websites?query=store&page=2&pageSize=25');
  });

  test('gets one website using an encoded identifier', async () => {
    const url = await captureRequest((client) =>
      client.getWebsite('website id'),
    );

    assert.equal(url, '/api/websites/website%20id');
  });

  test('gets active visitors', async () => {
    const url = await captureRequest((client) =>
      client.getActiveVisitors('website-id'),
    );

    assert.equal(url, '/api/websites/website-id/active');
  });

  test('gets summary statistics with filters', async () => {
    const url = await captureRequest((client) =>
      client.getStats('website-id', {
        startAt: 1000,
        endAt: 2000,
        filters: { country: 'US', path: ['/pricing', '/docs'] },
      }),
    );

    assert.equal(
      url,
      '/api/websites/website-id/stats?startAt=1000&endAt=2000&country=US&path=%2Fpricing&path=%2Fdocs',
    );
  });

  test('gets pageview time series', async () => {
    const url = await captureRequest((client) =>
      client.getPageviews('website-id', {
        startAt: 1000,
        endAt: 2000,
        unit: 'day',
        timezone: 'America/Chicago',
        compare: 'prev',
      }),
    );

    assert.equal(
      url,
      '/api/websites/website-id/pageviews?startAt=1000&endAt=2000&unit=day&timezone=America%2FChicago&compare=prev',
    );
  });

  test('gets a metric breakdown', async () => {
    const url = await captureRequest((client) =>
      client.getMetrics('website-id', {
        startAt: 1000,
        endAt: 2000,
        type: 'referrer',
        limit: 20,
        offset: 10,
      }),
    );

    assert.equal(
      url,
      '/api/websites/website-id/metrics?startAt=1000&endAt=2000&type=referrer&limit=20&offset=10',
    );
  });

  test('gets event details', async () => {
    const url = await captureRequest((client) =>
      client.getEvents('website-id', {
        startAt: 1000,
        endAt: 2000,
        query: 'signup',
        page: 2,
        pageSize: 50,
      }),
    );

    assert.equal(
      url,
      '/api/websites/website-id/events?startAt=1000&endAt=2000&query=signup&page=2&pageSize=50',
    );
  });

  test('gets sessions', async () => {
    const url = await captureRequest((client) =>
      client.getSessions('website-id', {
        startAt: 1000,
        endAt: 2000,
        page: 3,
        pageSize: 10,
        filters: { device: 'mobile' },
      }),
    );

    assert.equal(
      url,
      '/api/websites/website-id/sessions?startAt=1000&endAt=2000&page=3&pageSize=10&device=mobile',
    );
  });

  test('gets realtime activity', async () => {
    const url = await captureRequest((client) => client.getRealtime('website-id'));

    assert.equal(url, '/api/realtime/website-id');
  });

  test('raises a structured error for failed API requests', async () => {
    const server = await startTestServer((_request, response) => {
      sendJson(response, { error: 'database unavailable' }, 503);
    });

    try {
      const client = new UmamiClient({
        apiUrl: server.apiUrl,
        auth: { type: 'token', token: 'token' },
      });

      await assert.rejects(
        () => client.listWebsites(),
        (error: unknown) => {
          assert.ok(error instanceof UmamiApiError);
          assert.equal(error.status, 503);
          assert.match(error.message, /database unavailable/);
          return true;
        },
      );
    } finally {
      await server.close();
    }
  });
});
