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
export const isSSOMarker = (key) => SSOCallbackParameters.includes(key.toLowerCase());
/**
 * markerKeys snapshots reserved names before deletion to avoid skipping duplicate entries.
 *
 * @param {URLSearchParams} parameters - The untrusted URL parameters.
 * @returns {string[]} The reserved parameter names.
 */
export const markerKeys = (parameters) => [...parameters.keys()].filter(isSSOMarker);
/**
 * MaxFragmentLength bounds the current page fragment, in characters after "#", that marker checks read.
 *
 * The query reaches the page in a request line that nginx bounds, but the browser never sends the
 * fragment, so only the browser's own URL limit (2 MB in Chrome) applies to it. A longer fragment is
 * not read: the checks treat it as carrying a marker and cleanup drops it, so padding cannot hide a
 * credential and hostile input cannot make parsing exhaust the engine. The bound is eight times the
 * 2,048-character return route, so no fragment that the blog or the issuer writes comes near it.
 */
export const MaxFragmentLength = 16384;
/**
 * someName reports whether any parameter name satisfies a predicate, stopping at the first match.
 *
 * It iterates instead of spreading the names into call arguments, whose count engines limit
 * (JavaScriptCore at 65,536; V8 by stack size), so a long parameter list cannot throw.
 *
 * @param {URLSearchParams} parameters - The parsed parameters.
 * @param {function(string): boolean} matches - The name predicate.
 * @returns {boolean} True when a name matches.
 */
export const someName = (parameters, matches) => {
  for (const name of parameters.keys()) if (matches(name)) return true;
  return false;
};
/**
 * fragmentShowsName reports whether a standard fragment reader can see a matching parameter name.
 *
 * A fragment is opaque to URL parsing, but OAuth-style fragment responses read it as form
 * data and hash routers read it as an RFC 3986 relative reference, whose query follows the
 * first "?" and whose nested fragment follows the first "#". Reading every "#"-delimited
 * segment both ways covers both encodings and nested fragments in one linear pass. Names
 * inside values stay ordinary data, matching top-level query parsing. The issuer applies
 * the identical reading (see blog-sso-protocol.v1.json). The reading stops at the first match.
 *
 * @param {string} hash - A URL hash or fragment entry, including a leading "#" when present.
 * @param {function(string): boolean} matches - The name predicate.
 * @returns {boolean} True when a name under either reading matches.
 */
export const fragmentShowsName = (hash, matches) =>
  hash
    .replace(/^#/, '')
    .split('#')
    .some((segment) => {
      if (someName(new URLSearchParams(segment), matches)) return true;
      const queryStart = segment.indexOf('?');
      return queryStart >= 0 && someName(new URLSearchParams(segment.slice(queryStart + 1)), matches);
    });
/**
 * isOversizedFragment reports whether a fragment exceeds MaxFragmentLength and must fail closed unread.
 *
 * @param {string} hash - A URL hash or serialized fragment, including a leading "#" when present.
 * @returns {boolean} True when the fragment is too long to read.
 */
export const isOversizedFragment = (hash) => hash.replace(/^#/, '').length > MaxFragmentLength;
/**
 * pageFragmentShowsMarker reports whether the current page fragment may carry a reserved name.
 *
 * @param {string} hash - The page URL hash, including its leading "#" when present.
 * @param {function(string): boolean} [matches] - The reserved-name predicate; any marker by default.
 * @returns {boolean} True for a visible match or for a fragment too long to read.
 */
export const pageFragmentShowsMarker = (hash, matches = isSSOMarker) => isOversizedFragment(hash) || fragmentShowsName(hash, matches);
/**
 * hasCallbackMarkers detects reserved query and fragment names before enabling third-party telemetry.
 * @param {string} href - Absolute browser URL.
 * @returns {boolean} True while any callback protocol field may be present.
 */
export const hasCallbackMarkers = (href) => {
  const url = new URL(href);
  return someName(url.searchParams, isSSOMarker) || pageFragmentShowsMarker(url.hash);
};
