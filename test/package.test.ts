import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test('uses a test-file pattern supported across Node 20, 22, and 24', async () => {
  const packageJson = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { scripts?: { test?: string } };

  assert.equal(packageJson.scripts?.test, 'tsx --test test/*.test.ts');
});
