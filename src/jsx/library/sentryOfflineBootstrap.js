import { installEarlyErrorBuffer } from './sentryEarlyErrorBuffer.js';
import { createOfflineSentryAdapter } from './sentryEventPrivacy.js';

/**
 * Prepare the opt-in hook in a standalone script outside the application module graph.
 * Arm before inserting the loader, never before callback cleanup. Stop if the loader fails.
 */
export const prepareOfflineSentryBootstrap = (target, config, hasCallbackMarkers) => {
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
      if (attempted || stopped) return;
      attempted = true;
      buffer.stop();
      if (hasCallbackMarkers()) return;
      try {
        const sdk = target.Sentry;
        if (typeof sdk?.getClient !== 'function' || typeof sdk?.captureEvent !== 'function') return;
        initialize(sdk);
        if (sdk.getClient()) buffer.flush(sdk);
      } catch {
        // Optional diagnostics must not interrupt app startup.
      }
    };
    return true;
  };
  return { arm, stop };
};
