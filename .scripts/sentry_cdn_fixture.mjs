import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const sdkVersion = '7.120.4';
export const loaderBundleURL = 'https://browser.sentry-cdn.com/7.120.4/bundle.tracing.replay.min.js';

/** Read an approved fixture file and return its exact bytes only when its SHA-256 matches. */
const readCdnFixture = async (directory, filename, sha256) => {
  const bytes = await readFile(path.join(directory, filename));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, `Unexpected bytes in ${filename}`);
  return bytes;
};
/** loadProjectCdnFixture returns the digest-pinned project loader and SDK bytes. */
export const loadProjectCdnFixture = async (directory) => ({
  loader: await readCdnFixture(directory, 'loader.js', '268a7dd0242b59d221991472adb88c60acc8caf7f2972e2fb38573bd842cf026'),
  sdk: await readCdnFixture(directory, 'sdk.js', 'c64569818823dcea0e2b4d1f52e408858bd75322f3066eb7fb0bc9435d542097'),
});
