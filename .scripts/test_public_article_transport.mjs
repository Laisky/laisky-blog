import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchPublicArticle } from '../src/jsx/library/publicArticleTransport.js';

test('a transient GET transport failure recovers once without changing request options', async () => {
  const input = 'https://example.invalid/graphql?query=public';
  const options = { method: 'GET', headers: { 'Cache-Control': 'no-cache' } };
  let attempts = 0;
  const response = await fetchPublicArticle(input, options, async (url, init) => {
    assert.equal(url, input);
    assert.equal(init, options);
    if (++attempts === 1) throw new TypeError('Failed to fetch');
    return new Response('success');
  });
  assert.equal(attempts, 2);
  assert.equal(await response.text(), 'success');
});

test('failed retries retain their error and never make a third request', async () => {
  const final = new TypeError('Load failed');
  let attempts = 0;
  await assert.rejects(
    fetchPublicArticle('https://example.invalid/', { method: 'GET' }, async () => {
      if (++attempts === 1) throw new TypeError('Failed to fetch');
      throw final;
    }),
    (error) => error === final
  );
  assert.equal(attempts, 2);
});

test('HTTP responses, non-network errors, canceled reads, and writes are not retried', async () => {
  const denied = new Response(null, { status: 403 });
  let requests = 0;
  assert.equal(
    await fetchPublicArticle('https://example.invalid/', { method: 'GET' }, async () => {
      requests++;
      return denied;
    }),
    denied
  );
  for (const [method, abort, error] of [
    ['POST', false, new TypeError('Failed to fetch')],
    ['GET', true, new TypeError('Failed to fetch')],
    ['GET', false, new RangeError('non-network')],
  ]) {
    const owner = new AbortController();
    await assert.rejects(
      fetchPublicArticle('https://example.invalid/', { method, signal: owner.signal }, async () => {
        requests++;
        if (abort) owner.abort();
        throw error;
      }),
      (actual) => actual === error
    );
  }
  assert.equal(requests, 4);
});
