import { trustedAssetPosition, validatePrivacyAssets } from './sentryPrivacyConfig.js';

const ErrorTypes = new Set(['Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError']);
const MaxEarlyErrors = 8;

/**
 * installEarlyErrorBuffer records bounded static error details until a clean-page caller starts the SDK.
 * The caller must establish callback cleanup before passing cleanUrl and must stop before SDK initialization.
 *
 * @param {Window} target - The window whose early error events are observed.
 * @param {object} input - A clean URL assertion, trusted origin, and exact built asset paths.
 * @returns {object} Stop and one-shot flush operations for the buffered events.
 */
export const installEarlyErrorBuffer = (target, input) => {
  if (input?.cleanUrl !== true || typeof target?.addEventListener !== 'function' || typeof target?.removeEventListener !== 'function') {
    throw new Error('A clean callback-free URL is required');
  }
  const config = validatePrivacyAssets(input);
  const pending = [];
  const seen = new Set();
  let stopped = false;
  let flushed = false;

  /**
   * onError captures only a trusted asset location and static error type from an untrusted browser event.
   *
   * @param {ErrorEvent} event - The early browser error event.
   * @returns {void} No return value.
   */
  const onError = (event) => {
    try {
      if (pending.length >= MaxEarlyErrors) return;
      const position = trustedAssetPosition(event?.filename, event?.lineno, event?.colno, config);
      if (!position || position.colno === undefined) return;
      const { filename, lineno, colno } = position;
      const name = ErrorTypes.has(event.error?.name) ? event.error.name : 'Error';
      const key = `${name}:${filename}:${event.lineno}:${event.colno}`;
      if (seen.has(key)) return;
      seen.add(key);
      pending.push({ type: name, filename, lineno, colno });
    } catch {
      // A hostile browser event must not disrupt page startup.
    }
  };
  target.addEventListener('error', onError);

  return {
    /** stop removes the early listener before the SDK installs its own global handler. */
    stop: () => {
      if (!stopped) target.removeEventListener('error', onError);
      stopped = true;
    },
    /** flush sends each retained static event once after stop and SDK initialization. */
    flush: (sentry) => {
      if (!stopped) throw new Error('Stop the early listener before flushing');
      if (flushed) return 0;
      if (typeof sentry?.captureEvent !== 'function') throw new Error('SDK captureEvent is unavailable');
      flushed = true;
      const reports = pending.splice(0);
      let sent = 0;
      reports.forEach(({ type, filename, lineno, colno }) => {
        try {
          sentry.captureEvent({
            level: 'error',
            exception: { values: [{ type, stacktrace: { frames: [{ filename, abs_path: filename, lineno, colno, in_app: true }] } }] },
          });
          sent += 1;
        } catch {
          // A reporting failure must not prevent page startup or later reports.
        }
      });
      return sent;
    },
  };
};
