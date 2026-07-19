export type UmamiConfig = {
  apiUrl: string;
  auth:
    | { type: 'token'; token: string }
    | { type: 'credentials'; username: string; password: string };
};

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
