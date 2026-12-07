import { describe, expect, it } from 'vitest';
import { mapWithConcurrency } from '../concurrency';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('mapWithConcurrency', () => {
	it('returns the results in the order of the items', async () => {
		// Later items finish first, so completion order is not item order.
		const results = await mapWithConcurrency([30, 20, 10], 3, async (delay) => {
			await new Promise((resolve) => setTimeout(resolve, delay));
			return delay * 2;
		});

		expect(results).toEqual([60, 40, 20]);
	});

	it('never has more than `limit` calls running at once', async () => {
		let running = 0;
		let peak = 0;

		await mapWithConcurrency(
			Array.from({ length: 20 }, (_, index) => index),
			4,
			async () => {
				running += 1;
				peak = Math.max(peak, running);
				await tick();
				running -= 1;
			}
		);

		expect(peak).toBe(4);
	});

	it('calls every item exactly once', async () => {
		const seen: number[] = [];

		await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (item) => {
			seen.push(item);
			await tick();
		});

		expect(seen.sort()).toEqual([1, 2, 3, 4, 5]);
	});

	it('resolves to an empty list for no items', async () => {
		expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
	});
});
