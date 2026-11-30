import { readFileSync } from 'node:fs';
import process from 'node:process';
import { parse } from 'espree';
import { Input } from 'postcss';
import tokenize from 'postcss/lib/tokenize';
import { SourceMapConsumer } from 'source-map-js';

const directive = /^\s*[#@]\s*sourceMappingURL\s*=/;

/** hasDirective detects annotation comments without treating quoted text as metadata. */
const hasDirective = (source, kind) => {
  if (kind === 'css') {
    const tokens = tokenize(new Input(source, { map: false }));
    while (!tokens.endOfFile()) {
      const [type, value] = tokens.nextToken();
      if (type === 'comment' && directive.test(value.slice(2, -2))) return true;
    }
    return false;
  }
  const options = { ecmaVersion: 'latest', comment: true };
  let parsed;
  try {
    parsed = parse(source, { ...options, sourceType: 'module' });
  } catch {
    parsed = parse(source, { ...options, sourceType: 'script' });
  }
  return parsed.comments.some(({ value }) => directive.test(value));
};

/** hasOriginalMapping checks every decoded position and requires at least one original source position. */
const hasOriginalMapping = (path) => {
  let valid = true;
  let original = false;
  const sourceMap = JSON.parse(readFileSync(path, 'utf8'));
  // A flat segment must contain exactly 1, 4 or 5 terminated VLQ fields.
  // The consumer handles decoding and resolves the source and name indexes.
  for (const line of sourceMap.mappings.split(';')) {
    if (!line) continue;
    for (const segment of line.split(',')) {
      if (!/^[g-z0-9+/]*[A-Za-f](?:(?:[g-z0-9+/]*[A-Za-f]){3,4})?$/.test(segment)) return false;
    }
  }
  const map = new SourceMapConsumer(sourceMap);
  map.eachMapping((position) => {
    if (
      !Number.isSafeInteger(position.generatedLine) ||
      position.generatedLine < 1 ||
      !Number.isSafeInteger(position.generatedColumn) ||
      position.generatedColumn < 0
    )
      valid = false;
    if (position.originalLine === null) return;
    original = true;
    if (
      typeof position.source !== 'string' ||
      !position.source ||
      !Number.isSafeInteger(position.originalLine) ||
      position.originalLine < 1 ||
      !Number.isSafeInteger(position.originalColumn) ||
      position.originalColumn < 0
    )
      valid = false;
  });
  return valid && original;
};

try {
  const { assets, maps } = JSON.parse(readFileSync(0, 'utf8'));
  if (assets.some(({ path, kind }) => hasDirective(readFileSync(path, 'utf8'), kind))) {
    process.exitCode = 2;
  } else if (!maps.every(hasOriginalMapping)) {
    process.exitCode = 3;
  }
} catch {
  // Do not emit parser errors, which can contain private paths and source data.
  process.exitCode = 3;
}
