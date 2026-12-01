export const SSOCallbackParameters = [
  'sso_token',
  'sso_code',
  'sso_state',
  'sso_flow',
  'sso_challenge',
  'sso_challenge_method',
  'code_verifier',
  'sso_verifier',
  'sso_start',
  'sso_return',
  'sso_issuer',
];
/**
 * isSSOMarker recognizes only known protocol parameters, including ambiguous case aliases.
 *
 * @param {string} key - A query or fragment parameter name.
 * @returns {boolean} True for a reserved protocol name.
 */
const isSSOMarker = (key) => SSOCallbackParameters.includes(key.toLowerCase());
/**
 * markerKeys snapshots reserved names before deletion to avoid skipping duplicate entries.
 *
 * @param {URLSearchParams} parameters - The untrusted URL parameters.
 * @returns {string[]} The reserved parameter names.
 */
export const markerKeys = (parameters) => [...parameters.keys()].filter(isSSOMarker);
/**
 * hasCallbackMarkers detects reserved query and fragment names before enabling third-party telemetry.
 * @param {string} href - Absolute browser URL.
 * @returns {boolean} True while any callback protocol field remains present.
 */
export const hasCallbackMarkers = (href) => {
  const url = new URL(href);
  return markerKeys(url.searchParams).length > 0 || markerKeys(new URLSearchParams(url.hash.slice(1))).length > 0;
};
