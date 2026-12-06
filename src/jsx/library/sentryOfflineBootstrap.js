import { installEarlyErrorBuffer } from './sentryEarlyErrorBuffer.js';
import { createOfflineSentryAdapter } from './sentryEventPrivacy.js';

/**
 * Prepare the opt-in hook in a standalone script outside the application module graph.
 * Arm before inserting the loader, never before callback cleanup. Stop if the loader fails.
 * A preview routes events to an inert reserved test hostname, never to the project DSN.
 */
export const prepareOfflineSentryBootstrap = (target, config, hasCallbackMarkers, preview = false) => {
  const initialize = createOfflineSentryAdapter(config);
  let buffer;
  let attempted = false;
  let stopped = false;

  const stop = () => {
    stopped = true;
    buffer?.stop();
  };
  const arm = () => {
    if (stopped || hasCallbackMarkers()) return false;
    if (buffer) return true;
    if (target.sentryOnLoad) return false;
    buffer = installEarlyErrorBuffer(target, { ...config, cleanUrl: true });
    target.sentryOnLoad = () => {
      if (attempted) return;
      attempted = true;
      buffer.stop();
      try {
        const sdk = target.Sentry;
        if (typeof sdk?.init !== 'function') return;
        const init = sdk.init.bind(sdk);
        // The project loader calls init() with its own defaults when no client is present.
        // Keep its fallback inert even if cleanup became unsafe or our initialization fails.
        sdk.init = () => undefined;
        if (stopped || hasCallbackMarkers()) return;
        if (typeof sdk.getClient !== 'function' || typeof sdk.captureEvent !== 'function') return;
        initialize({
          init: (options) => init(preview ? { ...options, dsn: 'https://preview@sentry.invalid/1' } : options),
          makeFetchTransport: sdk.makeFetchTransport,
          makeXHRTransport: sdk.makeXHRTransport,
        });
        if (sdk.getClient()) buffer.flush(sdk);
      } catch {
        // Optional diagnostics must not interrupt app startup.
      }
    };
    return true;
  };
  return { arm, stop };
};
