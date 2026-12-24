import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const script = html.match(/<script id="failure-reporting">([\s\S]*?)<\/script>/)[1];

function loadInline(href, existingHook) {
  const recorded = [];
  const elements = [];
  const window = {
    location: { href },
    sentryOnLoad: existingHook,
    addEventListener() {},
    Sentry: { init: (options) => recorded.push({ ...options }) },
  };
  const document = {
    createElement: () => ({}),
    head: {
      append: (node) => elements.push({ ...node, hook: window.sentryOnLoad }),
    },
  };
  runInNewContext(script, { URL, URLSearchParams, window, document });
  return { window, elements, recorded };
}

test('the clean-page loader opts out of ordinary replays before script insertion', () => {
  const { elements, recorded } = loadInline('https://blog.example/');
  assert.equal(elements.length, 1);
  elements[0].hook();
  assert.deepEqual(recorded, [{ replaysSessionSampleRate: 0 }]);
});

test('a valueless callback marker delays registration until the optional loader path prepares it', () => {
  const { window, elements, recorded } = loadInline('https://blog.example/?sso_code');
  assert.equal(elements.length, 0);
  assert.equal(window.sentryOnLoad, undefined);
  window.history = {
    replaceState: () => {
      window.location.href = 'https://blog.example/';
    },
  };
  window.history.replaceState();
  window.__BLOG_PREPARE_SENTRY_LOADER__();
  window.sentryOnLoad();
  assert.deepEqual(recorded, [{ replaysSessionSampleRate: 0 }]);
});

test('the qualification hook remains untouched', () => {
  const qualificationHook = () => {};
  const { elements } = loadInline('https://blog.example/', qualificationHook);
  assert.equal(elements[0].hook, qualificationHook);
});
