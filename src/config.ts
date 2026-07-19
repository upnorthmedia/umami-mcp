import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP, type LookupFunction } from 'node:net';

import { Agent, fetch as undiciFetch } from 'undici';

export type UmamiConfig = {
  apiUrl: string;
  auth:
    | { type: 'token'; token: string }
    | { type: 'credentials'; username: string; password: string };
};

const blockedAddresses = new BlockList();

for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv4');
}

for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blockedAddresses.addSubnet(network, prefix, 'ipv6');
}

export type HostedHeaders = Record<
  string,
  string | readonly string[] | undefined
>;
export type HostedLookup = (
  hostname: string,
) => Promise<Array<{ address: string; family: number }>>;

function requireApiUrl(value: string | undefined): string {
  if (!value?.trim()) {
    throw new Error('UMAMI_URL is required');
  }

  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('UMAMI_URL must be a valid URL');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('UMAMI_URL must use http or https');
  }

  url.search = '';
  url.hash = '';
  const basePath = url.pathname.replace(/\/+$/, '');
  url.pathname = basePath.endsWith('/api') ? basePath : `${basePath}/api`;

  return url.toString().replace(/\/$/, '');
}

export function loadConfig(env: NodeJS.ProcessEnv): UmamiConfig {
  const apiUrl = requireApiUrl(env.UMAMI_URL);
  const token = env.UMAMI_TOKEN;
  const username = env.UMAMI_USERNAME;
  const password = env.UMAMI_PASSWORD;
  const hasToken = Boolean(token);
  const hasUsername = Boolean(username);
  const hasPassword = Boolean(password);

  if (hasUsername !== hasPassword) {
    throw new Error(
      'UMAMI_USERNAME and UMAMI_PASSWORD must be provided together',
    );
  }

  if (hasToken && hasUsername) {
    throw new Error(
      'Choose either UMAMI_TOKEN or UMAMI_USERNAME and UMAMI_PASSWORD',
    );
  }

  if (token) {
    return { apiUrl, auth: { type: 'token', token } };
  }

  if (username && password) {
    return {
      apiUrl,
      auth: { type: 'credentials', username, password },
    };
  }

  throw new Error('Umami authentication is required');
}

function getHeader(headers: HostedHeaders, name: string): string | undefined {
  const value = headers[name];
  return typeof value === 'string' ? value : value?.[0];
}

export function loadHostedConfig(headers: HostedHeaders): UmamiConfig {
  return loadConfig({
    UMAMI_URL: getHeader(headers, 'x-umami-url'),
    UMAMI_TOKEN: getHeader(headers, 'x-umami-token'),
    UMAMI_USERNAME: getHeader(headers, 'x-umami-username'),
    UMAMI_PASSWORD: getHeader(headers, 'x-umami-password'),
  });
}

function isBlockedAddress(address: string, family: number): boolean {
  return (
    (family === 4 && blockedAddresses.check(address, 'ipv4')) ||
    (family === 6 && blockedAddresses.check(address, 'ipv6'))
  );
}

async function lookupAll(hostname: string) {
  return dnsLookup(hostname, { all: true, verbatim: true });
}

function createSafeLookup(lookup: HostedLookup): LookupFunction {
  return (hostname, options, callback) => {
    void lookup(hostname).then(
      (addresses) => {
        if (
          addresses.length === 0 ||
          addresses.some(({ address, family }) =>
            isBlockedAddress(address, family),
          )
        ) {
          const error = Object.assign(
            new Error('Hosted Umami URLs must use a publicly routable host'),
            { code: 'ENOTFOUND' },
          );
          callback(error, '', 4);
          return;
        }

        if (options.all) {
          callback(null, addresses);
          return;
        }

        const selected = addresses[0]!;
        callback(null, selected.address, selected.family);
      },
      (error: NodeJS.ErrnoException) => callback(error, '', 4),
    );
  };
}

export function createHostedFetch(
  lookup: HostedLookup = lookupAll,
): typeof globalThis.fetch {
  const dispatcher = new Agent({
    connect: { lookup: createSafeLookup(lookup) },
  });

  return (async (
    input: Parameters<typeof globalThis.fetch>[0],
    init?: RequestInit,
  ) => {
    try {
      const requestInit = {
        ...init,
        redirect: 'error',
        dispatcher,
      } as unknown as Parameters<typeof undiciFetch>[1];
      return (await undiciFetch(
        input as Parameters<typeof undiciFetch>[0],
        requestInit,
      )) as unknown as Response;
    } catch (error) {
      const cause =
        error instanceof Error ? (error.cause as Error | undefined) : undefined;
      if (cause?.message.includes('publicly routable host')) {
        throw cause;
      }
      throw error;
    }
  }) as typeof globalThis.fetch;
}

export async function assertHostedUrlIsSafe(
  apiUrl: string,
  lookup: HostedLookup = lookupAll,
): Promise<void> {
  const url = new URL(apiUrl);
  if (url.protocol !== 'https:') {
    throw new Error('Hosted Umami URLs must use HTTPS');
  }
  if (url.username || url.password) {
    throw new Error('Hosted Umami URLs must not contain embedded credentials');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const family = isIP(hostname);
  if (family && isBlockedAddress(hostname, family)) {
    throw new Error('Hosted Umami URLs must use a publicly routable host');
  }

  if (!family) {
    const addresses = await lookup(hostname);
    if (addresses.some(({ address, family }) => isBlockedAddress(address, family))) {
      throw new Error('Hosted Umami URLs must use a publicly routable host');
    }
  }
}
