/**
 * Retry one rejected fetch for a public article GET. Successful HTTP responses, including errors,
 * are left for GraphQL to interpret. Both attempts share the caller's cancellation and deadline.
 */
export async function fetchPublicArticle(input, init, fetch = globalThis.fetch.bind(globalThis)) {
  try {
    return await fetch(input, init);
  } catch (error) {
    if (init?.method !== 'GET' || init.signal?.aborted || error?.name !== 'TypeError') throw error;
    return fetch(input, init);
  }
}
