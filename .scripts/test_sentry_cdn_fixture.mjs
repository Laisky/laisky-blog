import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadProjectCdnFixture, readPinnedProjectLoaderURL } from './sentry_cdn_fixture.mjs';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const changedURL = 'https://js.sentry-cdn.com/other-fixture.min.js';

test('the checked-in loader is the exact URL associated with the audited loader fixture', () => {
  assert.ok(readPinnedProjectLoaderURL(html).startsWith('https://js.sentry-cdn.com/'));
});

test('a changed loader URL fails before reading fixture bytes, without exposing the URL', async () => {
  const changedHTML = html.replace(readPinnedProjectLoaderURL(html), changedURL);
  await assert.rejects(loadProjectCdnFixture(undefined, changedHTML), (error) => {
    assert.match(error.message, /project loader URL changed/);
    assert.ok(!error.message.includes(changedURL));
    return true;
  });
});

test('a URL suffix does not qualify under the original loader pin', () => {
  const original = readPinnedProjectLoaderURL(html);
  for (const suffix of ['?variant=1', '#variant']) {
    assert.throws(() => readPinnedProjectLoaderURL(html.replace(original, original + suffix)), /project loader URL changed/);
  }
});
