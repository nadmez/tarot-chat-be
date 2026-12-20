// @ts-check

/**
 * Passes outgoing requests through without recording URLs, bodies, or errors.
 *
 * @param {typeof fetch} [baseFetch]
 * @returns {typeof fetch}
 */
export function createLoggingFetch(baseFetch = fetch) {
   return (input, init) => baseFetch(input, init);
}
