import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('uses a test-file pattern supported across Node 20, 22, and 24', async () => {
  const packageJson = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { scripts?: { test?: string } };

  assert.equal(packageJson.scripts?.test, 'tsx --test test/*.test.ts');
});

test('defines the hosted HTTP production command', async () => {
  const packageJson = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { scripts?: { start?: string } };

  assert.equal(packageJson.scripts?.start, 'node dist/http.js');
});

test('configures the container command and Railway health check', async () => {
  const [dockerfile, railwayConfig] = await Promise.all([
    readFile(new URL('../Dockerfile', import.meta.url), 'utf8').catch(() => ''),
    readFile(new URL('../railway.toml', import.meta.url), 'utf8').catch(
      () => '',
    ),
  ]);

  assert.match(dockerfile, /RUN npm ci --ignore-scripts/);
  assert.match(dockerfile, /CMD \["node", "dist\/http\.js"\]/);
  assert.match(railwayConfig, /healthcheckPath = "\/health"/);
});

test('builds the Railway container in CI', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/ci.yml', import.meta.url),
    'utf8',
  );

  assert.match(workflow, /docker build/);
});
