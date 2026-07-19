import type { UmamiConfig } from './config.js';

export class UmamiApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'UmamiApiError';
  }
}

export type QueryValue =
  | string
  | number
  | boolean
  | readonly (string | number)[];
export type UmamiFilters = Record<string, QueryValue | undefined>;

export type DateRangeParams = {
  startAt: number;
  endAt: number;
  filters?: UmamiFilters;
};

export type ListWebsitesParams = {
  query?: string;
  page?: number;
  pageSize?: number;
  orderBy?: string;
};

export type PageviewsParams = DateRangeParams & {
  unit: string;
  timezone: string;
  compare?: string;
};

export type MetricsParams = DateRangeParams & {
  type: string;
  limit?: number;
  offset?: number;
};

export type EventsParams = DateRangeParams & {
  query?: string;
  page?: number;
  pageSize?: number;
  orderBy?: string;
};

export type SessionsParams = DateRangeParams & {
  query?: string;
  page?: number;
  pageSize?: number;
  orderBy?: string;
};

export type UmamiClientOptions = {
  fetch?: typeof globalThis.fetch;
  redirect?: RequestRedirect;
};

type QueryParams = Record<
  string,
  QueryValue | UmamiFilters | undefined
> & {
  filters?: UmamiFilters;
};

function appendQueryValue(
  searchParams: URLSearchParams,
  key: string,
  value: QueryValue,
): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      searchParams.append(key, String(item));
    }
    return;
  }

  searchParams.append(key, String(value));
}

function createRequestUrl(
  apiUrl: string,
  path: string,
  query?: QueryParams,
): URL {
  const url = new URL(`${apiUrl}${path}`);

  if (!query) {
    return url;
  }

  for (const [key, value] of Object.entries(query)) {
    if (key === 'filters' || value === undefined) {
      continue;
    }
    appendQueryValue(url.searchParams, key, value as QueryValue);
  }

  for (const [key, value] of Object.entries(query.filters ?? {})) {
    if (value !== undefined) {
      appendQueryValue(url.searchParams, key, value);
    }
  }

  return url;
}

async function readResponse(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function getErrorDetail(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') {
    return undefined;
  }

  const candidate = body as { error?: unknown; message?: unknown };
  if (typeof candidate.error === 'string') {
    return candidate.error;
  }
  if (typeof candidate.message === 'string') {
    return candidate.message;
  }
  return undefined;
}

function createApiError(response: Response, body: unknown): UmamiApiError {
  const detail = getErrorDetail(body);
  const suffix = detail ? `: ${detail}` : '';
  return new UmamiApiError(
    `Umami API request failed with ${response.status} ${response.statusText}${suffix}`,
    response.status,
  );
}

function websitePath(websiteId: string, suffix = ''): string {
  return `/websites/${encodeURIComponent(websiteId)}${suffix}`;
}

export class UmamiClient {
  private readonly apiUrl: string;
  private readonly auth: UmamiConfig['auth'];
  private readonly fetch: typeof globalThis.fetch;
  private readonly redirect: RequestRedirect | undefined;
  private token: string | undefined;

  constructor(config: UmamiConfig, options: UmamiClientOptions = {}) {
    this.apiUrl = config.apiUrl;
    this.auth = config.auth;
    this.fetch = options.fetch ?? globalThis.fetch;
    this.redirect = options.redirect;
    this.token = config.auth.type === 'token' ? config.auth.token : undefined;
  }

  private async login(): Promise<string> {
    if (this.auth.type !== 'credentials') {
      return this.auth.token;
    }

    const response = await this.fetch(`${this.apiUrl}/auth/login`, {
      method: 'POST',
      ...(this.redirect ? { redirect: this.redirect } : {}),
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        username: this.auth.username,
        password: this.auth.password,
      }),
    });
    const body = await readResponse(response);

    if (!response.ok) {
      throw createApiError(response, body);
    }

    const token =
      body && typeof body === 'object'
        ? (body as { token?: unknown }).token
        : undefined;
    if (typeof token !== 'string' || !token) {
      throw new Error('Umami login did not return a bearer token');
    }

    this.token = token;
    return token;
  }

  private async getToken(): Promise<string> {
    return this.token ?? this.login();
  }

  private async get(
    path: string,
    query?: QueryParams,
    allowCredentialRefresh = true,
  ): Promise<unknown> {
    const token = await this.getToken();
    const response = await this.fetch(createRequestUrl(this.apiUrl, path, query), {
      ...(this.redirect ? { redirect: this.redirect } : {}),
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${token}`,
      },
    });

    if (
      response.status === 401 &&
      this.auth.type === 'credentials' &&
      allowCredentialRefresh
    ) {
      await response.body?.cancel();
      this.token = undefined;
      return this.get(path, query, false);
    }

    const body = await readResponse(response);
    if (!response.ok) {
      throw createApiError(response, body);
    }

    return body;
  }

  listWebsites(query: ListWebsitesParams = {}): Promise<unknown> {
    return this.get('/websites', query);
  }

  getWebsite(websiteId: string): Promise<unknown> {
    return this.get(websitePath(websiteId));
  }

  getActiveVisitors(websiteId: string): Promise<unknown> {
    return this.get(websitePath(websiteId, '/active'));
  }

  getStats(websiteId: string, query: DateRangeParams): Promise<unknown> {
    return this.get(websitePath(websiteId, '/stats'), query);
  }

  getPageviews(
    websiteId: string,
    query: PageviewsParams,
  ): Promise<unknown> {
    return this.get(websitePath(websiteId, '/pageviews'), query);
  }

  getMetrics(websiteId: string, query: MetricsParams): Promise<unknown> {
    return this.get(websitePath(websiteId, '/metrics'), query);
  }

  getEvents(websiteId: string, query: EventsParams): Promise<unknown> {
    return this.get(websitePath(websiteId, '/events'), query);
  }

  getSessions(websiteId: string, query: SessionsParams): Promise<unknown> {
    return this.get(websitePath(websiteId, '/sessions'), query);
  }

  getRealtime(websiteId: string): Promise<unknown> {
    return this.get(`/realtime/${encodeURIComponent(websiteId)}`);
  }
}
