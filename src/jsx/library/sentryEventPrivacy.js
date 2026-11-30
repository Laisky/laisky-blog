import { trustedAssetPosition, validatePrivacyAssets } from './sentryPrivacyConfig.js';

const ErrorTypes = new Set(['Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'TimeoutError']);
const Operations = new Set(['article_list', 'article_load', 'browser_storage', 'language_preferences', 'storage_subscriber']);
const Failures = new Set([...ErrorTypes, 'ClientError', 'Other']);
const Levels = new Set(['fatal', 'error', 'warning', 'info', 'debug', 'log']);

/**
 * safeFrame returns only a frame whose URL is a known build asset, with its source position and no query or fragment.
 *
 * @param {object} frame - The untrusted SDK frame.
 * @param {object} config - The trusted build asset list and origin.
 * @returns {object|null} The sanitized frame, or null for an unrecognized asset.
 */
const safeFrame = (frame, config) => {
  const position = trustedAssetPosition(frame?.abs_path ?? frame?.filename, frame?.lineno, frame?.colno, config);
  if (!position) return null;
  const result = { ...position, abs_path: position.filename };
  if (typeof frame.in_app === 'boolean') result.in_app = frame.in_app;
  return result;
};

/**
 * sanitizeSentryEvent constructs an error event from allowlisted fields and trusted build configuration.
 *
 * @param {object} event - The SDK error event, whose fields are untrusted.
 * @param {object} config - The validated build identity, environment, origin, and asset set.
 * @returns {object|null} A diagnostic error event or null; untrusted fields omitted.
 */
export const sanitizeSentryEvent = (event, config) => {
  const result = { platform: 'javascript', release: config.release, environment: config.environment };
  if (typeof event?.event_id === 'string' && /^[0-9a-f]{32}$/.test(event.event_id)) result.event_id = event.event_id;
  if (typeof event?.timestamp === 'number' && Number.isFinite(event.timestamp)) result.timestamp = event.timestamp;
  if (Levels.has(event?.level)) result.level = event.level;
  const operation = event?.tags?.blog_operation;
  const failure = event?.tags?.blog_failure;
  if ((Operations.has(operation) && Failures.has(failure)) || (operation === 'application_bundle' && failure === 'not_started')) {
    result.message = `${operation} failed (${failure})`;
    result.tags = { blog_operation: operation, blog_failure: failure };
    result.fingerprint = ['blog-failure', operation, failure];
  }
  if (Array.isArray(event?.exception?.values)) {
    result.exception = {
      values: event.exception.values.slice(0, 10).flatMap((exception) => {
        const clean = { type: ErrorTypes.has(exception?.type) ? exception.type : 'Error' };
        if (typeof exception?.mechanism?.handled === 'boolean') {
          clean.mechanism = { type: 'generic', handled: exception.mechanism.handled };
        }
        if (!Array.isArray(exception?.stacktrace?.frames)) return [];
        const frames = exception.stacktrace.frames
          .slice(-100)
          .map((frame) => safeFrame(frame, config))
          .filter(Boolean);
        if (!frames.length) return [];
        clean.stacktrace = { frames };
        return [clean];
      }),
    };
    if (!result.exception.values.length) delete result.exception;
  }
  return result.tags || result.exception ? result : null;
};

/**
 * makeGuardedTransport wraps an SDK transport and forwards only reconstructed error event envelope items.
 *
 * @param {Function} factory - The SDK transport factory.
 * @param {object} options - The transport options supplied by the SDK.
 * @param {object} config - The validated build identity and asset list.
 * @returns {object} An SDK-compatible transport that delegates flushing.
 */
const makeGuardedTransport = (factory, options, config) => {
  const underlying = factory(options);
  if (typeof underlying?.send !== 'function' || typeof underlying?.flush !== 'function') {
    throw new Error('Invalid SDK transport');
  }
  return {
    send: (envelope) => {
      if (!Array.isArray(envelope) || !Array.isArray(envelope[1])) return Promise.resolve();
      const items = envelope[1]
        .filter(
          (item) =>
            Array.isArray(item) &&
            item[0]?.type === 'event' &&
            item[1] &&
            typeof item[1] === 'object' &&
            !Array.isArray(item[1]) &&
            (item[1].type === undefined || item[1].type === 'event' || item[1].type === 'error')
        )
        .map((item) => sanitizeSentryEvent(item[1], config))
        .filter(Boolean)
        .map((event) => [{ type: 'event' }, event]);
      if (!items.length) return Promise.resolve();
      const headers = {};
      if (typeof envelope[0]?.event_id === 'string' && /^[0-9a-f]{32}$/.test(envelope[0].event_id)) {
        headers.event_id = envelope[0].event_id;
      }
      return underlying.send([headers, items]);
    },
    flush: (timeout) => underlying.flush(timeout),
  };
};

/**
 * createOfflineSentryAdapter validates explicit local configuration and builds an opt-in loader callback.
 * Its guarded transport only forwards sanitized error events; other envelope items are discarded.
 *
 * @param {object} input - Trusted commit SHA, manifest digest, environment, origin and generated asset paths.
 * @returns {Function} A callback for assignment to window.sentryOnLoad before adding the loader.
 */
export const createOfflineSentryAdapter = (input) => {
  if (
    typeof input?.commit !== 'string' ||
    !/^[0-9a-f]{40}$/.test(input.commit) ||
    input.commit.length !== 40 ||
    typeof input?.build !== 'string' ||
    !/^[0-9a-f]{64}$/.test(input.build) ||
    input.build.length !== 64 ||
    !['production', 'staging', 'development'].includes(input?.environment)
  ) {
    throw new Error('Invalid build identity or environment');
  }
  const config = {
    release: 'blog@' + input.commit + '+sha256.' + input.build,
    environment: input.environment,
    ...validatePrivacyAssets(input),
  };
  return (sentry) => {
    const transportFactory = sentry?.makeFetchTransport || sentry?.makeXHRTransport;
    if (typeof transportFactory !== 'function') throw new Error('Missing SDK transport factory');
    sentry.init({
      release: config.release,
      environment: config.environment,
      sendDefaultPii: false,
      autoSessionTracking: false,
      sendClientReports: false,
      tracesSampleRate: 0,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
      beforeSend: (event) => sanitizeSentryEvent(event, config),
      transport: (options) => makeGuardedTransport(transportFactory, options, config),
    });
  };
};

/**
 * installOfflineSentryAdapter installs an opt-in loader callback before a caller adds the CDN script.
 *
 * @param {object} target - The window-like object that will receive the loader and SDK.
 * @param {object} input - The trusted configuration accepted by createOfflineSentryAdapter.
 * @returns {void} No return value.
 */
export const installOfflineSentryAdapter = (target, input) => {
  const initialize = createOfflineSentryAdapter(input);
  if (target.sentryOnLoad) throw new Error('Sentry loader callback already installed');
  target.sentryOnLoad = () => initialize(target.Sentry);
};
