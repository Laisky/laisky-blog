const assetPattern = /^\/assets\/[A-Za-z0-9_.-]+\.js$/;
const originPattern = /^(https?):\/\/(\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::[1-9][0-9]{0,4})?$/;
const dnsPattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** isOfflinePreviewOrigin accepts only localhost or a DNS name reserved for offline testing. */
export const isOfflinePreviewOrigin = (origin) => {
  try {
    const parsed = new URL(origin);
    return (
      parsed.origin === origin &&
      ['http:', 'https:'].includes(parsed.protocol) &&
      (parsed.hostname === 'localhost' || /\.(?:example|test|invalid)$/.test(parsed.hostname))
    );
  } catch {
    return false;
  }
};

/** validatePrivacyAssets validates and snapshots the exact allowlist of deployable JavaScript paths. */
export const validatePrivacyAssets = (input) => {
  const candidate = input?.origin;
  const match = typeof candidate === 'string' && candidate.length <= 2048 && originPattern.exec(candidate);
  try {
    if (!match || new URL(candidate).origin !== candidate) throw new Error();
    const host = match[2];
    if (!host.startsWith('[') && !/^[0-9.]+$/.test(host) && (host.length > 253 || !dnsPattern.test(host))) {
      throw new Error();
    }
  } catch {
    throw new Error('Invalid origin');
  }
  const paths = input.assets;
  if (
    !Array.isArray(paths) ||
    !paths.length ||
    paths.length > 10000 ||
    Array.from(paths).some((asset) => typeof asset !== 'string' || asset.length > 256 || !assetPattern.test(asset) || /\s/.test(asset))
  ) {
    throw new Error('Invalid build asset list');
  }
  const assets = new Set(paths);
  if (assets.size !== paths.length) throw new Error('Invalid build asset list');
  return { origin: candidate, assets };
};

/** trustedAssetPosition returns the clean filename and bounded location of a trusted static asset. */
export const trustedAssetPosition = (candidate, line, column, config) => {
  if (typeof candidate !== 'string' || candidate.length > 2048) return null;
  if (!Number.isSafeInteger(line) || line < 1 || line > 100000000) return null;
  try {
    const url = new URL(candidate, config.origin);
    if (url.origin !== config.origin || url.username || url.password || !config.assets.has(url.pathname)) return null;
    const position = { filename: config.origin + url.pathname, lineno: line };
    if (Number.isSafeInteger(column) && column >= 0 && column <= 100000000) position.colno = column;
    return position;
  } catch {
    return null;
  }
};
