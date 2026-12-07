/**
 * How many requests a bulk action keeps in flight. Bulk actions write one
 * alert per request, and over a whole search that is thousands of them.
 */
export const BULK_REQUEST_CONCURRENCY = 6;

/**
 * `Promise.all(items.map(fn))` with at most `limit` calls of `fn` running
 * at once. Results keep the order of `items`.
 *
 * Firing a whole search's worth of requests in one go queues them all in
 * the browser and lands them on the API in a single burst; this keeps the
 * same results with a steady trickle instead.
 */
export const mapWithConcurrency = async <T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T, index: number) => Promise<R>
): Promise<R[]> => {
	const results = new Array<R>(items.length);
	let next = 0;

	const worker = async () => {
		while (next < items.length) {
			const index = next++;
			results[index] = await fn(items[index], index);
		}
	};

	const workers = Math.min(Math.max(1, limit), items.length);
	await Promise.all(Array.from({ length: workers }, worker));

	return results;
};
