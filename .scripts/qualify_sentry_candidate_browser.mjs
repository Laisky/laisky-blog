/* global process, console, window */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, URL } from 'node:url';
import { renderSentryCandidate } from './render_sentry_candidate.mjs';
import { loaderBundleURL, loadProjectCdnFixture, observeProjectLoaderInsertion } from './sentry_cdn_fixture.mjs';

const dist = path.resolve('dist');
const index = await readFile(path.join(dist, 'index.html'), 'utf8');
const application = index.match(/<script type="module"[^>]* src="(\/assets\/[A-Za-z0-9_.-]+\.js)"/)?.[1];
assert.ok(application);
const { loaderURL, loader, sdk } = await loadProjectCdnFixture(process.env.SENTRY_CDN_FIXTURE, index);
const chromiumEntry = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(chromiumEntry ? pathToFileURL(chromiumEntry).href : 'playwright');
const origin = 'https://blog.example';
const assetsDir = path.join(dist, 'assets');
const scripts = (await readdir(assetsDir)).filter((filename) => filename.endsWith('.js')).sort();

/** hash returns a SHA-256 digest for the provided bytes. */
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jsSet = await Promise.all(scripts.map(async (name) => ['assets/' + name, hash(await readFile(path.join(assetsDir, name)))]));
const receipt = {
  status: 'build-qualified-candidate',
  image_digest: 'sha256:' + 'e'.repeat(64),
  platform: 'linux/amd64',
  config: {
    environment: 'staging',
    origin,
    commit: 'a'.repeat(40),
    build: hash(JSON.stringify(jsSet)),
    assets: jsSet.map(([name]) => '/' + name),
  },
};
const html = await renderSentryCandidate(dist, receipt);
assert.equal(await readFile(path.join(dist, 'index.html'), 'utf8'), index);
await assert.rejects(renderSentryCandidate(dist, { ...receipt, status: 'unqualified-candidate' }));
await assert.rejects(renderSentryCandidate(dist, { ...receipt, config: { ...receipt.config, build: '0'.repeat(64) } }));
await assert.rejects(renderSentryCandidate(dist, { ...receipt, config: { ...receipt.config, environment: 'production' } }));
await assert.rejects(renderSentryCandidate(dist, { ...receipt, config: { ...receipt.config, origin: 'https://blog.laisky.com' } }));

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking'],
});
try {
  for (const scenario of [
    'off',
    'clean',
    'callback',
    'nested-callback',
    'cleanup-failure',
    'parse',
    'parse-after-loader',
    'loader-failure',
    'transport-failure',
  ]) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const envelopes = [];
    let loaderRequests = 0;
    const callback = ['callback', 'cleanup-failure'].includes(scenario);
    const cleanPath = scenario === 'nested-callback' ? '/#view=compact' : callback ? '/?view=compact' : '/';
    const requestPath = scenario === 'nested-callback' ? cleanPath + '&/route?sso_token' : callback ? cleanPath + '&sso_code' : cleanPath;
    await context.addInitScript(observeProjectLoaderInsertion, { loaderURL, expectedCleanURL: origin + cleanPath });
    let projectPosts = 0;
    let bundleRequests = 0;
    const parseFault = ['parse', 'parse-after-loader'].includes(scenario);
    let whenLoaderReady;
    const loaderReady = new Promise((resolve) => {
      whenLoaderReady = resolve;
    });
    let onParse;
    const parse = new Promise((resolve) => {
      onParse = resolve;
    });
    if (scenario === 'cleanup-failure') {
      await context.addInitScript(() => {
        window.history.replaceState = () => {
          throw new Error('Fixture cleanup failure');
        };
      });
    }
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.href === loaderURL) {
        loaderRequests++;
        if (scenario === 'loader-failure') return route.abort();
        if (scenario === 'parse') await parse;
        return route.fulfill({ contentType: 'application/javascript', body: loader });
      }
      if (url.href === loaderBundleURL) {
        bundleRequests++;
        whenLoaderReady();
        if (scenario === 'parse-after-loader') await parse;
        const body =
          scenario === 'transport-failure'
            ? Buffer.concat([sdk, Buffer.from('\nwindow.Sentry.makeFetchTransport=undefined;window.Sentry.makeXHRTransport=undefined;')])
            : sdk;
        return route.fulfill({ contentType: 'application/javascript', body });
      }
      if (url.hostname.endsWith('.ingest.us.sentry.io')) {
        projectPosts++;
        return route.fulfill({ status: 200, body: '{}' });
      }
      if (url.hostname === 'sentry.invalid' && url.protocol === 'https:' && request.method() === 'POST') {
        envelopes.push(request.postData());
        return route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': origin }, body: '{}' });
      }
      if (url.origin === 'https://gq_v2.laisky.com' && ['GET', 'OPTIONS'].includes(request.method())) {
        return route.fulfill({
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type, Cache-Control' },
          body: JSON.stringify({ data: { BlogPosts: [], BlogPostInfo: { total: 0 }, BlogPostCategories: [], BlogTags: [] } }),
        });
      }
      if (url.origin !== origin) return route.abort();
      if (request.isNavigationRequest()) {
        return route.fulfill({ contentType: 'text/html', body: scenario === 'off' ? index : html });
      }
      if (!/^\/assets\/[A-Za-z0-9_.-]+$/.test(url.pathname)) return route.abort();
      const contentType = url.pathname.endsWith('.js') ? 'application/javascript' : 'text/css';
      if (scenario === 'parse-after-loader' && url.pathname === application) await loaderReady;
      const body = parseFault && url.pathname === application ? 'const broken = ;' : await readFile(path.join(dist, url.pathname.slice(1)));
      return route.fulfill({ contentType, body });
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => {
      if (error.name === 'SyntaxError') onParse(true);
    });
    await page.goto(origin + requestPath, { waitUntil: 'load' });
    if (scenario === 'cleanup-failure') {
      await page.getByRole('alert').filter({ hasText: 'Sign-in could not be completed.' }).waitFor();
      assert.equal(loaderRequests, 0);
      assert.equal(bundleRequests, 0);
    } else if (scenario === 'loader-failure') {
      await page.waitForFunction(() => window.__BLOG_APP_STARTED__ && window.__fixtureProjectLoader.loadErrors === 1);
      assert.equal(loaderRequests, 1);
      assert.equal(await page.evaluate(() => window.__BLOG_DIAGNOSTICS_CANDIDATE__.arm()), false);
      assert.equal(bundleRequests, 0);
    } else if (scenario === 'transport-failure') {
      await page.waitForFunction(() => window.SENTRY_SDK_SOURCE === 'loader' && window.sentryOnLoad === undefined);
      assert.equal(await page.evaluate(() => Boolean(window.Sentry?.getClient?.())), false, 'guard must suppress default SDK init');
      assert.equal(envelopes.length, 0);
    } else {
      await page.waitForFunction(() => Boolean(window.Sentry?.getClient?.()));
      assert.equal(await page.evaluate(() => Boolean(window.__BLOG_DIAGNOSTICS_CANDIDATE__)), scenario !== 'off');
      if (scenario !== 'off') {
        await page.evaluate(async (asset) => {
          window.Sentry.captureEvent({
            user: { id: 'LOCAL_USER_CANARY' },
            exception: {
              values: [{ type: 'TypeError', stacktrace: { frames: [{ filename: window.location.origin + asset, lineno: 1, colno: 5 }] } }],
            },
          });
          await window.Sentry.flush(3000);
        }, application);
        assert.ok(envelopes.length > 0);
        const body = envelopes.join('\n');
        assert.ok(body.includes(receipt.config.build) && !body.includes('LOCAL_USER_CANARY'));
        const diagnosed = envelopes
          .flatMap((envelope) => envelope.trimEnd().split('\n').slice(2).map(JSON.parse))
          .filter((event) => event.exception?.values?.some(({ type }) => type === 'SyntaxError'));
        assert.equal(diagnosed.length, parseFault ? 1 : 0);
        if (parseFault) {
          assert.ok(await parse);
          const frame = diagnosed[0].exception.values[0].stacktrace.frames[0];
          assert.equal(frame.filename, origin + application);
          assert.ok(frame.lineno > 0 && frame.colno > 0);
        }
      } else {
        assert.equal(envelopes.length, 0);
        assert.deepEqual(
          await page.evaluate(() => {
            const options = window.Sentry.getClient().getOptions();
            return [options.replaysSessionSampleRate, options.replaysOnErrorSampleRate, options.tracesSampleRate];
          }),
          [0, 1, 1]
        );
      }
    }
    if (scenario !== 'off') assert.equal(projectPosts, 0, 'preview never uses the project ingestion endpoint');
    assert.equal(loaderRequests, scenario === 'cleanup-failure' ? 0 : 1, 'expected first-stage loader request count');
    assert.deepEqual(
      await page.evaluate(() => window.__fixtureProjectLoader.cleanAtInsertion),
      scenario === 'cleanup-failure' ? [] : [true],
      'loader insertion must be observed after cleanup'
    );
    console.log(scenario + ' passed');
    await context.close();
  }
} finally {
  await browser.close();
}
