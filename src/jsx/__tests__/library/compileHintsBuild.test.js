// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { expect, test } from 'vitest';

test('the production blog hint precedes Vite preload code and skips non-blog entries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'blog-compile-hints-'));
  try {
    const index = join(root, 'index.html');
    const other = join(root, 'other.html');
    await Promise.all([
      writeFile(index, '<script type="module" src="/index.js"></script>'),
      writeFile(other, '<script type="module" src="/other.js"></script>'),
      writeFile(join(root, 'index.js'), 'window.openArticle = () => import("./article.js");'),
      writeFile(join(root, 'article.js'), 'import "./article.css"; export const article = "Post";'),
      writeFile(join(root, 'article.css'), 'article { color: red; }'),
      writeFile(join(root, 'other.js'), 'document.title = "Other entry";'),
    ]);
    const buildEntries = async (sourcemap) => {
      const result = await build({
        root,
        configFile: fileURLToPath(new URL('../../../../vite.config.js', import.meta.url)),
        mode: 'production',
        logLevel: 'silent',
        build: { write: false, sourcemap, rolldownOptions: { input: { index, other } } },
      });
      const outputs = Array.isArray(result) ? result : [result];
      return outputs.flatMap((o) => o.output).filter((asset) => asset.type === 'chunk');
    };
    const hint = '//# allFunctionsCalledOnLoad';
    const chunks = await buildEntries(false);
    const blogEntry = chunks.find((chunk) => chunk.isEntry && chunk.name === 'index');
    expect(blogEntry.code).toContain('__vite__mapDeps');
    expect(blogEntry.code.split('\n')[0]).toBe(hint);
    expect(chunks.filter((chunk) => chunk.code.includes(hint))).toEqual([blogEntry]);
    expect((await buildEntries('hidden')).some((chunk) => chunk.code.includes(hint))).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
