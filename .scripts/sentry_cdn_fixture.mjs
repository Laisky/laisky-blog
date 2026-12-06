/* global window, Element, HTMLScriptElement */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const sdkVersion = '7.120.4';
export const loaderBundleURL = 'https://browser.sentry-cdn.com/7.120.4/bundle.tracing.replay.min.js';

const projectLoaderURLSHA256 = '94b7b1ef2a4ee2cb2e4a25be3266fa64e4a0f3be4f76d79d3adffb10437f698c';
const hash = (value) => createHash('sha256').update(value).digest('hex');

/** Select the built loader URL only if it matches the reviewed CDN fixture's origin and path. */
export function readPinnedProjectLoaderURL(html) {
  const loaderURL = html.match(/(["'])(https:\/\/js\.sentry-cdn\.com\/[^"'\s<>]+)\1/)?.[2];
  assert.ok(loaderURL, 'The built HTML must reference the project loader');
  assert.ok(hash(loaderURL) === projectLoaderURLSHA256, 'The project loader URL changed; review and update the CDN fixture pins together');
  return loaderURL;
}

/**
 * Install before any document scripts. Record the insertion synchronously, before the browser
 * can start the script request, and retain the first on-load callable after the loader removes it.
 * Keep only a boolean comparison with the expected clean URL, never the current URL.
 */
export function observeProjectLoaderInsertion({ loaderURL, expectedCleanURL }) {
  const observation = { cleanAtInsertion: [], firstOnLoad: undefined, loadErrors: 0 };
  window.__fixtureProjectLoader = observation;
  const append = Element.prototype.append;
  Element.prototype.append = function (...nodes) {
    for (const node of nodes) {
      if (!(node instanceof HTMLScriptElement) || node.src !== loaderURL) continue;
      if (observation.cleanAtInsertion.length === 0) observation.firstOnLoad = window.sentryOnLoad;
      observation.cleanAtInsertion.push(window.location.href === expectedCleanURL);
      node.addEventListener('error', () => observation.loadErrors++, { once: true });
    }
    return Reflect.apply(append, this, nodes);
  };
}

/** Read an approved fixture file and return its exact bytes only when its SHA-256 matches. */
const readCdnFixture = async (directory, filename, sha256) => {
  const bytes = await readFile(path.join(directory, filename));
  assert.equal(hash(bytes), sha256, `Unexpected bytes in ${filename}`);
  return bytes;
};
/** loadProjectCdnFixture returns the digest-pinned project loader and SDK bytes. */
export const loadProjectCdnFixture = async (directory, html) => ({
  loaderURL: readPinnedProjectLoaderURL(html),
  loader: await readCdnFixture(directory, 'loader.js', '268a7dd0242b59d221991472adb88c60acc8caf7f2972e2fb38573bd842cf026'),
  sdk: await readCdnFixture(directory, 'sdk.js', 'c64569818823dcea0e2b4d1f52e408858bd75322f3066eb7fb0bc9435d542097'),
});
