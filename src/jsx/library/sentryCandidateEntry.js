import { prepareOfflineSentryBootstrap } from './sentryOfflineBootstrap.js';
import { isOfflinePreviewOrigin } from './sentryPrivacyConfig.js';
import { hasCallbackMarkers } from './ssoCallbackMarkers.js';

/**
 * installSentryCandidate installs the first-party diagnostics lifecycle for a qualified preview.
 * @param {object} target - The browser window.
 * @param {object} configuration - The trusted, exact preview build configuration.
 * @returns {void} Sets a fail-closed lifecycle even if the candidate cannot arm.
 */
export const installSentryCandidate = (target, configuration) => {
  let diagnostics = { arm: () => false, stop: () => {} };
  try {
    if (
      ['staging', 'development'].includes(configuration?.environment) &&
      target.location.origin === configuration?.origin &&
      isOfflinePreviewOrigin(configuration.origin)
    ) {
      diagnostics = prepareOfflineSentryBootstrap(target, configuration, () => hasCallbackMarkers(target.location.href), true);
    }
  } catch {
    // A candidate configuration error must not fall back to the unguarded loader.
  }
  target.__BLOG_DIAGNOSTICS_CANDIDATE__ = Object.freeze(diagnostics);
};
