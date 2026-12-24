export const HandledOperations = Object.freeze([
  'article_list',
  'article_load',
  'sidebar_categories',
  'sidebar_tags',
  'category_posts',
  'browser_storage',
  'language_preferences',
  'storage_subscriber',
]);
const CommonErrorTypes = ['Error', 'RangeError', 'SyntaxError', 'TypeError'];
const EarlyErrorTypes = new Set([...CommonErrorTypes, 'EvalError', 'ReferenceError', 'URIError']);
const ReportedErrorTypes = new Set([...CommonErrorTypes, 'TimeoutError']);
const HandledFailures = new Set([...ReportedErrorTypes, 'ClientError', 'Other']);

/** classifyEarlyException reduces a browser error to the early buffer's static exception vocabulary. */
export const classifyEarlyException = (name) => (EarlyErrorTypes.has(name) ? name : 'Error');

/** classifySentryException additionally preserves SDK TimeoutError events. */
export const classifySentryException = (name) => (ReportedErrorTypes.has(name) ? name : classifyEarlyException(name));

/** classifyHandledFailure chooses an existing reporter category without reading raw error messages. */
export const classifyHandledFailure = (error) => {
  if (error?.response) return 'ClientError';
  return ReportedErrorTypes.has(error?.name) ? error.name : 'Other';
};

/** handledDiagnostic builds the static message, tags and fingerprint shared by reporter and adapter. */
export const handledDiagnostic = (operation, failure) => {
  if (
    !(HandledOperations.includes(operation) && HandledFailures.has(failure)) &&
    !(operation === 'application_bundle' && failure === 'not_started')
  )
    return null;
  return {
    message: operation + ' failed (' + failure + ')',
    tags: { blog_operation: operation, blog_failure: failure },
    fingerprint: ['blog-failure', operation, failure],
  };
};
