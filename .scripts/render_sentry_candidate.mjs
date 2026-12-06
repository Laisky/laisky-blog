/* global process, console */
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { isOfflinePreviewOrigin } from '../src/jsx/library/sentryPrivacyConfig.js';
import { createOfflineSentryAdapter } from '../src/jsx/library/sentryEventPrivacy.js';

const marker = '<!-- blog-diagnostics-candidate -->';
const previewOnly = new Set(['staging', 'development']);
const scriptPath = /^assets\/[A-Za-z0-9_.-]+\.js$/;

/** digest returns the SHA-256 of an exact script or canonical script receipt. */
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** readScriptSet reads only regular Vite scripts under a real assets directory and returns sorted path/digest pairs. */
const readScriptSet = async (dist) => {
  const root = path.resolve(dist);
  if (!(await lstat(root)).isDirectory()) throw new Error('Invalid build tree');
  const entries = [];
  const pending = [''];
  while (pending.length) {
    const relative = pending.pop();
    for (const entry of await readdir(path.join(root, relative), { withFileTypes: true })) {
      const name = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) pending.push(name);
      else if (entry.isSymbolicLink() || !entry.isFile()) throw new Error('Unexpected build entry');
      else if (/\.(?:js|mjs|cjs)$/i.test(name)) {
        if (!scriptPath.test(name) || entries.length >= 10000) throw new Error('Unexpected script asset');
        entries.push([name, digest(await readFile(path.join(root, name)))]);
      } else if (/\.(?:map|sourcemap)$/i.test(name)) {
        throw new Error('Unexpected public map');
      }
    }
  }
  if (!entries.length) throw new Error('Unexpected script count');
  return entries.sort(([a], [b]) => (a < b ? -1 : a === b ? 0 : 1));
};

/** renderSentryCandidate returns staging-only built HTML without mutating any existing artifact. */
export const renderSentryCandidate = async (dist, receipt) => {
  if (
    receipt?.status !== 'build-qualified-candidate' ||
    !/^sha256:[0-9a-f]{64}$/.test(receipt?.image_digest) ||
    !/^linux\/(amd64|arm64)(\/v[0-9]+)?$/.test(receipt?.platform)
  )
    throw new Error('A qualified build receipt is required');
  const { commit, build: sha, environment, origin, assets } = receipt.config;
  const config = { commit, build: sha, environment, origin, assets };
  createOfflineSentryAdapter(config);
  if (!previewOnly.has(environment) || !isOfflinePreviewOrigin(origin)) {
    throw new Error('Only offline preview origins are allowed');
  }
  const entries = await readScriptSet(dist);
  if (digest(JSON.stringify(entries)) !== sha || JSON.stringify(entries.map(([name]) => '/' + name)) !== JSON.stringify(assets)) {
    throw new Error('Preview build does not match its approved script set');
  }
  const index = path.join(dist, 'index.html');
  if (!(await lstat(index)).isFile()) throw new Error('Invalid built HTML');
  const html = await readFile(index, 'utf8');
  if (
    html.split(marker).length !== 2 ||
    !html.includes('<script id="failure-reporting">') ||
    html.indexOf(marker) > html.indexOf('<script id="failure-reporting">')
  ) {
    throw new Error('Expected a single candidate slot preceding the ordinary loader');
  }
  const entry = path.resolve('src/jsx/library/sentryCandidateEntry.js');
  const virtual = 'virtual:blog-sentry-candidate';
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'blog-sentry-candidate',
        resolveId: (id) => (id === virtual ? '\0' + id : undefined),
        load: (id) =>
          id === '\0' + virtual
            ? 'import { installSentryCandidate } from ' +
              JSON.stringify(entry) +
              '; installSentryCandidate(window,' +
              JSON.stringify(config) +
              ');'
            : undefined,
      },
    ],
    build: {
      target: 'es2018',
      write: false,
      sourcemap: false,
      rolldownOptions: { input: virtual, output: { format: 'iife' } },
    },
  });
  const code = result.output.length === 1 && result.output[0].type === 'chunk' && result.output[0].code;
  if (!code || /<\/script|<!--/i.test(code)) throw new Error('Unexpected generated bootstrap');
  // The first statement closes the candidate gate even if the following bootstrap cannot run.
  const enable = '<script>window.__BLOG_DIAGNOSTICS_CANDIDATE__={arm:function(){return false;}};</script>';
  return html.replace(marker, () => enable + '<script>' + code + '</script>');
};

/** resolvePreviewOutput keeps the preview outside the served build, even when its parent is an alias. */
export const resolvePreviewOutput = async (dist, output) => {
  const [buildRoot, outputParent] = await Promise.all([realpath(dist), realpath(path.dirname(output))]);
  const relative = path.relative(buildRoot, outputParent);
  if (!relative || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))) {
    throw new Error('Preview output must be outside the build tree');
  }
  return path.join(outputParent, path.basename(output));
};

/** main renders a separate, new file; no in-place modification or production activation is supported. */
const main = async () => {
  const [, , dist, configuration, output] = process.argv;
  if (!dist || !configuration || !output || process.argv.length !== 5) {
    throw new Error('Usage: node .scripts/render_sentry_candidate.mjs DIST QUALIFIED_CONFIG OUTPUT_HTML');
  }
  const metadata = await lstat(configuration);
  if (!metadata.isFile() || metadata.size > 3000000) throw new Error('Invalid candidate configuration file');
  const receipt = JSON.parse(await readFile(configuration, 'utf8'));
  const html = await renderSentryCandidate(dist, receipt);
  await writeFile(await resolvePreviewOutput(dist, output), html, { flag: 'wx', mode: 0o600 });
};

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    await main();
  } catch {
    console.error('Candidate rendering rejected; check input paths, qualified receipt and preview origin.');
    process.exitCode = 1;
  }
}
