/* global process, console, window */
/**
 * Run the actual public @sentry/browser SDK in a local intercepted browser fixture.
 * Requires an independently installed @sentry/browser@7.120.4 package and Playwright;
 * SDK_ENTRY points to its esm/index.js and PLAYWRIGHT_MODULE to Playwright's entry.
 * Install the package separately with Yarn; verify the official tarball SHA-512 before use:
 * sha512-ymlNtIPG6HAKzM/JXpWVGCzCNufZNADfy+O/olZuVJW5Be1DtOFyRnBvz0LeKbmxJbXb2lX/XMhuen6PXPdoQw==
 * Set SENTRY_CDN_FIXTURE instead to a directory with independently fetched and reviewed
 * loader.js and sdk.js from the project loader and its referenced bundle. Both inputs must
 * match the exact digests associated with the pinned loader URL. Browser requests are fulfilled or aborted locally;
 * no telemetry leaves the fixture.
 */
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, URL } from 'node:url';
import { build } from 'vite';
import {
  loaderBundleURL,
  loadProjectCdnFixture,
  observeProjectLoaderInsertion,
  readPinnedProjectLoaderURL,
  sdkVersion,
} from './sentry_cdn_fixture.mjs';

const dist = path.resolve(process.env.BLOG_DIST || 'dist');
const html = await readFile(path.join(dist, 'index.html'), 'utf8');
const sdkEntry = process.env.SDK_ENTRY;
const cdnFixture = process.env.SENTRY_CDN_FIXTURE;
const cdn = cdnFixture ? await loadProjectCdnFixture(cdnFixture, html) : null;
const loaderURL = cdn?.loaderURL ?? readPinnedProjectLoaderURL(html);
if (!cdn) {
  if (!sdkEntry || !path.isAbsolute(sdkEntry)) throw new Error('SDK_ENTRY must point to the locally installed SDK entry');
  const packageJson = JSON.parse(await readFile(path.resolve(path.dirname(sdkEntry), '../package.json'), 'utf8'));
  assert.equal(packageJson.name, '@sentry/browser');
  assert.equal(packageJson.version, sdkVersion);
}
const browserModule = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(browserModule ? pathToFileURL(browserModule).href : 'playwright');
const source = (name) => JSON.stringify(path.resolve('src/jsx/library', name));
const loaderTag = '<script id="failure-reporting">';
const appPath = html.match(/<script type="module"[^>]* src="(\/assets\/[A-Za-z0-9_.-]+\.js)"/)?.[1];
assert.ok(
  appPath && html.indexOf(loaderTag) >= 0 && html.indexOf(loaderTag) < html.indexOf(appPath),
  'built HTML loader must precede app module'
);
await readFile(path.join(dist, appPath));
const fixtureHTML = html.replace(loaderTag, '<script src="/fixture-bootstrap.js"></script>' + loaderTag);

const bootstrapEntry = `
import { installOfflineSentryAdapter } from ${source('sentryEventPrivacy.js')};
import { prepareOfflineSentryBootstrap } from ${source('sentryOfflineBootstrap.js')};
import { initializeOptionalTelemetry } from ${source('telemetry.jsx')};
import { hasSSOCallbackParameters, consumeSSOCallbackToken } from ${source('sso.jsx')};
import { reportFailure } from ${source('failureReport.js')};
window.__reportHandled = () => reportFailure('article_load', { name:'TimeoutError', message:'HANDLED_CANARY' }, 'warning');
const config = {
  commit:'a'.repeat(40), build:'b'.repeat(64), environment:'staging',
  origin:location.origin, assets:[${JSON.stringify(appPath)}]
};
const offline = prepareOfflineSentryBootstrap(window, config, hasSSOCallbackParameters);
window.__prepare = (negative) => {
  if (!negative) window.__armedInHead = offline.arm();
  else installOfflineSentryAdapter(window, config);
};
window.__finishCallback = async (fail) => {
  window.__preCleanupReady = offline.arm();
  window.__preCleanupLoader = initializeOptionalTelemetry();
  const replaceState = history.replaceState;
  try {
    if (fail) history.replaceState = () => { throw new Error('cleanup blocked'); };
    await consumeSSOCallbackToken();
  } catch {
    // An invalid code may still be safely removed before the login is rejected.
  } finally {
    history.replaceState = replaceState;
  }
  window.__cleanAfter = !hasSSOCallbackParameters();
  if (offline.arm()) initializeOptionalTelemetry();
  window.__callbackDone = true;
};
window.addEventListener('error', (event) => {
  if (event.target?.src?.startsWith('https://js.sentry-cdn.com/')) offline.stop();
}, true);
`;
const sdkSetup = cdn
  ? `
const SDK = window.Sentry;
window.__sdkVersion = SDK.SDK_VERSION;
window.__initCount = 0;
const onLoad = window.sentryOnLoad;
window.sentryOnLoad = () => {
  const init = SDK.init;
  SDK.init = options => {window.__initCount += 1; init(options);};
  onLoad();
};
`
  : `
import * as SDK from ${JSON.stringify(sdkEntry)};
window.__sdkVersion = SDK.SDK_VERSION;
window.__initCount = 0;
window.Sentry = {...SDK, init: options => {
  window.__initCount += 1;
  SDK.init({...options, dsn:'https://public@sentry.invalid/1'});
}};
window.sentryOnLoad();
`;
const sdkFixture = `${sdkSetup}
window.__emit = () => SDK.captureEvent({
  message:'MESSAGE_CANARY', user:{id:'USER_CANARY', ip_address:'IP_CANARY'},
  request:{url:'https://blog.example/?token=QUERY_CANARY', headers:{Cookie:'COOKIE_CANARY'}, data:'BODY_CANARY'},
  extra:{dom:'DOM_CANARY', storage:'STORAGE_CANARY'}, breadcrumbs:[{message:'BREADCRUMB_CANARY'}],
  exception:{values:[{type:'TypeError',value:'TOKEN_CANARY',stacktrace:{frames:[
    {filename:location.origin + ${JSON.stringify(appPath)} + '?TOKEN_CANARY',lineno:5,colno:9,vars:{x:'TOKEN_CANARY'}}
  ]}}]}
});
window.__emitNonErrors = () => {
  SDK.startSession(); SDK.captureSession();
  SDK.captureEvent({type:'transaction', transaction:'TRANSACTION_CANARY', spans:[]});
  SDK.withScope(scope => {
    scope.addAttachment({filename:'ATTACHMENT_CANARY.txt',data:'ATTACHMENT_CANARY'});
    SDK.captureException(new Error('ERROR_CANARY'));
  });
};
window.__flush = () => SDK.flush(2000);
`;
const bundle = async (content) => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: [{ find: /^@laisky\/js-utils$/, replacement: '@laisky/js-utils/dist/index.esm.js' }] },
    plugins: [
      {
        name: 'local-sdk-fixture',
        resolveId(id) {
          if (id === 'virtual:sdk-fixture') return '\0sdk-fixture';
        },
        load(id) {
          if (id === '\0sdk-fixture') return content;
        },
      },
    ],
    build: { write: false, minify: false, rolldownOptions: { input: 'virtual:sdk-fixture', output: { format: 'iife' } } },
  });
  return result.output.find((output) => output.type === 'chunk').code;
};
const [bootstrap, sdk] = await Promise.all([bundle(bootstrapEntry), bundle(sdkFixture)]);
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
  headless: true,
  args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking'],
});
/** Return whether this fixture route targets Sentry ingestion. */
const isIngest = (url) => {
  const host = new URL(url).hostname;
  return cdn ? host.endsWith('.ingest.us.sentry.io') : host === 'sentry.invalid';
};
try {
  for (const scenario of ['negative', 'buffer', 'clean', 'callback', 'failed-cleanup', 'callback-parse', 'blocked-sdk']) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const calls = [];
    await context.addInitScript(observeProjectLoaderInsertion, { loaderURL, expectedCleanURL: 'https://blog.example/' });
    const callback = ['callback', 'failed-cleanup', 'callback-parse'].includes(scenario);
    const malformed = ['negative', 'buffer', 'callback-parse'].includes(scenario);
    let observedParseError;
    const parseErrorSeen = new Promise((resolve) => {
      observedParseError = resolve;
    });
    await context.route('**/*', async (route) => {
      const req = route.request();
      const url = req.url();
      if (url === loaderURL || url === loaderBundleURL || isIngest(url)) {
        calls.push({ method: req.method(), url, body: req.postData() });
      }
      const script = (body) => route.fulfill({ status: 200, contentType: 'application/javascript', body });
      if (url === 'https://blog.example/fixture-bootstrap.js') {
        return script(bootstrap + '\nwindow.__prepare(' + (scenario === 'negative') + ');');
      }
      if (url === 'https://blog.example' + appPath) {
        if (malformed) return script('const broken = ;');
        if (callback) {
          return script('window.__BLOG_APP_STARTED__ = true; await window.__finishCallback(' + (scenario === 'failed-cleanup') + ');');
        }
        return script('window.__BLOG_APP_STARTED__ = true;');
      }
      if (url.startsWith('https://blog.example/') && req.isNavigationRequest()) {
        return route.fulfill({ status: 200, contentType: 'text/html', body: fixtureHTML });
      }
      if (url === loaderURL) {
        if (scenario === 'blocked-sdk') return route.abort();
        if (malformed) await parseErrorSeen;
        return script(cdn?.loader ?? sdk);
      }
      if (cdn && url === loaderBundleURL) {
        return script(Buffer.concat([cdn.sdk, Buffer.from('\n' + sdk)]));
      }
      if (isIngest(url)) return route.fulfill({ status: 200, body: '{}' });
      return route.abort();
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => {
      pageErrors.push(error.message);
      observedParseError();
    });
    await page.goto('https://blog.example/' + (callback ? '?sso_code' : ''), { waitUntil: 'load', timeout: 15000 });
    if (scenario === 'callback' || scenario === 'failed-cleanup') {
      await page.waitForFunction(() => window.__callbackDone === true, undefined, { timeout: 10000 });
    }
    const disabled = ['callback-parse', 'failed-cleanup', 'blocked-sdk'].includes(scenario);
    if (scenario === 'blocked-sdk') {
      await page.waitForFunction(() => window.__fixtureProjectLoader.loadErrors === 1, undefined, { timeout: 10000 });
    } else if (!disabled) {
      await page.waitForFunction(() => Boolean(window.Sentry?.getClient?.()), undefined, { timeout: 10000 });
    }
    const sdkCalls = calls.filter((c) => c.url === loaderURL);
    const bundleCalls = calls.filter((c) => c.url === loaderBundleURL);
    assert.equal(bundleCalls.length, cdn && !disabled ? 1 : 0);
    if (callback) assert.equal(await page.evaluate(() => window.__armedInHead), false);
    if (malformed)
      assert.ok(
        pageErrors.some((message) => message.includes('Unexpected token')),
        'expected real module syntax error'
      );
    if (scenario === 'callback' || scenario === 'failed-cleanup') {
      const state = await page.evaluate(() => [
        window.__callbackDone,
        window.__preCleanupReady,
        window.__preCleanupLoader,
        window.__cleanAfter,
      ]);
      assert.deepEqual(state, [true, false, false, scenario === 'callback']);
    }
    if (['callback-parse', 'failed-cleanup', 'blocked-sdk'].includes(scenario)) {
      assert.equal(sdkCalls.length, scenario === 'blocked-sdk' ? 1 : 0);
      assert.equal(await page.evaluate(() => Boolean(window.Sentry)), false);
      assert.equal(calls.filter((c) => c.method === 'POST').length, 0);
      if (scenario === 'blocked-sdk') assert.equal(await page.evaluate(() => window.__BLOG_APP_STARTED__), true);
      console.log(JSON.stringify({ scenario, telemetry: 'disabled' }));
      await context.close();
      continue;
    }
    assert.equal(sdkCalls.length, 1);
    assert.equal(await page.evaluate(() => window.__sdkVersion), sdkVersion);
    const options = await page.evaluate(() => {
      const { tracesSampleRate, replaysSessionSampleRate, replaysOnErrorSampleRate, integrations } = window.Sentry.getClient().getOptions();
      return {
        tracesSampleRate,
        replaysSessionSampleRate,
        replaysOnErrorSampleRate,
        integrationNames: integrations.map(({ name }) => name),
      };
    });
    for (const key of ['tracesSampleRate', 'replaysSessionSampleRate', 'replaysOnErrorSampleRate']) {
      assert.equal(options[key], 0);
    }
    for (const name of ['BrowserTracing', 'Replay']) assert.ok(!options.integrationNames.includes(name));
    if (scenario !== 'negative') {
      assert.equal(
        await page.evaluate(() => typeof window.__fixtureProjectLoader.firstOnLoad),
        'function',
        'expected a duplicate hook to test'
      );
      await page.evaluate(() => window.__fixtureProjectLoader.firstOnLoad.call(window));
    }
    await page.evaluate(async () => {
      window.__reportHandled();
      window.__emit();
      window.__emitNonErrors();
      await window.__flush();
    });
    assert.equal(await page.evaluate(() => window.__initCount), 1);
    const envelopes = calls.filter((c) => isIngest(c.url) && c.method === 'POST');
    assert.ok(envelopes.length, `${scenario}: SDK sent no envelope to intercepted transport`);
    const body = envelopes.map((request) => request.body).join('\n');
    for (const { body: envelope } of envelopes) {
      const items = envelope.trimEnd().split('\n').slice(1).map(JSON.parse);
      assert.ok(items.length > 0 && items.length % 2 === 0, 'expected header/payload pairs');
      for (let i = 0; i < items.length; i += 2) {
        assert.equal(items[i].type, 'event', 'only error-event items may leave the guarded transport');
        assert.equal(items[i + 1].release, 'blog@' + 'a'.repeat(40) + '+sha256.' + 'b'.repeat(64));
        assert.equal(items[i + 1].environment, 'staging');
      }
    }
    for (const canary of [
      'MESSAGE_CANARY',
      'USER_CANARY',
      'IP_CANARY',
      'QUERY_CANARY',
      'COOKIE_CANARY',
      'BODY_CANARY',
      'DOM_CANARY',
      'STORAGE_CANARY',
      'BREADCRUMB_CANARY',
      'TOKEN_CANARY',
      'TRANSACTION_CANARY',
      'ATTACHMENT_CANARY',
      'ERROR_CANARY',
      'HANDLED_CANARY',
    ])
      assert.ok(!body.includes(canary), `${scenario}: leaked ${canary}`);
    const startup = body
      .split('\n')
      .filter((line) => line.includes('application_bundle failed (not_started)'))
      .map(JSON.parse);
    assert.equal(startup.length, malformed ? 1 : 0, 'startup fallback must match the app state');
    if (malformed) {
      assert.equal(startup[0].level, 'error');
      assert.deepEqual(startup[0].fingerprint, ['blog-failure', 'application_bundle', 'not_started']);
    }
    if (scenario === 'negative') assert.ok(!body.includes('SyntaxError'), 'negative control must precede the SDK');
    if (scenario === 'buffer') {
      const events = body.split('\n').flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
      const syntaxEvents = events.filter((event) => event.exception?.values?.some((value) => value.type === 'SyntaxError'));
      assert.equal(syntaxEvents.length, 1, 'one buffered syntax event must be captured');
      const frames = syntaxEvents[0].exception.values[0].stacktrace.frames;
      assert.equal(frames[0].filename, 'https://blog.example' + appPath);
      assert.ok(frames[0].lineno > 0 && frames[0].colno > 0, 'buffered error keeps real source coordinates');
    }
    const handled = body
      .split('\n')
      .filter((line) => line.includes('article_load failed (TimeoutError)'))
      .map(JSON.parse);
    assert.equal(handled.length, 1);
    assert.equal(handled[0].level, 'warning');
    assert.deepEqual(handled[0].fingerprint, ['blog-failure', 'article_load', 'TimeoutError']);
    assert.ok(body.includes(appPath) && body.includes('"lineno":5') && body.includes('"colno":9'));
    console.log(
      JSON.stringify({
        scenario,
        sdk: sdkVersion,
        fixture: cdn ? 'project-cdn' : 'package',
        interceptedEnvelopes: envelopes.length,
        syntaxErrorCaptured: body.includes('SyntaxError'),
        canaries: 'absent',
        position: 'preserved',
      })
    );
    await context.close();
  }
} finally {
  await browser.close();
}
