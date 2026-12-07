import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('$lib/services/alerts.service', () => ({
	AlertService: {
		list: vi.fn()
	},
	alertSearchQueryError: () => null
}));

vi.mock('$lib/services/alerts-filters.service', () => ({
	AlertsFiltersService: {}
}));

import { AlertService } from '$lib/services/alerts.service';
import { createAlertsContext } from '../alerts.context.svelte';

const list = AlertService.list as unknown as ReturnType<typeof vi.fn>;

const page = (data: unknown[], next_page: number | null) => ({
	ok: true,
	status: 200,
	error: null,
	data: { total: 3, current_page: 1, last_page: 2, next_page, data }
});

const context = () => createAlertsContext((a) => a.alert_id);

describe('alerts context — listAllMatching', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('walks every page of the search', async () => {
		list
			.mockResolvedValueOnce(
				page(
					[
						{ alert_id: 1, alert_tags: 'a' },
						{ alert_id: 2, alert_tags: '' }
					],
					2
				)
			)
			.mockResolvedValueOnce(page([{ alert_id: 3, alert_tags: 'b,c' }], null));

		const matching = await context().listAllMatching({ query: 'is:open', page: 4, per_page: 25 });

		expect(matching).toEqual([
			{ alert_id: 1, alert_tags: 'a' },
			{ alert_id: 2, alert_tags: '' },
			{ alert_id: 3, alert_tags: 'b,c' }
		]);
		expect(list).toHaveBeenCalledTimes(2);
	});

	it('asks for the same search with only the id and tags of each alert', async () => {
		list.mockResolvedValueOnce(page([], null));

		await context().listAllMatching({ query: 'is:open', page: 4, per_page: 25 });

		expect(list.mock.calls[0][0]).toMatchObject({
			query: 'is:open',
			page: 1,
			fields: 'alert_id,alert_tags',
			observables: 'summary'
		});
	});

	it('lists once an alert two pages both handed out', async () => {
		list
			.mockResolvedValueOnce(page([{ alert_id: 1, alert_tags: '' }], 2))
			.mockResolvedValueOnce(page([{ alert_id: 1, alert_tags: '' }], null));

		expect(await context().listAllMatching({})).toEqual([{ alert_id: 1, alert_tags: '' }]);
	});

	it('returns null rather than part of the search when a page fails', async () => {
		list
			.mockResolvedValueOnce(page([{ alert_id: 1, alert_tags: '' }], 2))
			.mockResolvedValueOnce({ ok: false, status: 500, error: { message: 'boom' }, data: null });

		expect(await context().listAllMatching({})).toBeNull();
	});

	it('leaves the displayed list alone', async () => {
		list.mockResolvedValueOnce(page([{ alert_id: 1, alert_tags: '' }], null));

		const alerts = context();
		await alerts.listAllMatching({});

		expect(alerts.list.ids).toEqual([]);
		expect(alerts.byId[1]).toBeUndefined();
	});
});
