/**
 * #1167: a refused merge or escalation keeps the server's reason, which
 * comes in the body of a 400, not in `response.error`.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('$lib/services/alerts.service', () => ({
	AlertService: {
		list: vi.fn(),
		merge: vi.fn(),
		escalate: vi.fn()
	},
	alertSearchQueryError: () => null
}));

vi.mock('$lib/services/alerts-filters.service', () => ({
	AlertsFiltersService: {}
}));

import { AlertService } from '$lib/services/alerts.service';
import { createAlertsContext } from '../alerts.context.svelte';

const service = AlertService as unknown as Record<
	'list' | 'merge' | 'escalate',
	ReturnType<typeof vi.fn>
>;

const refused = (message: string) => ({ ok: false, status: 400, data: { message } });

const accepted = { ok: true, status: 200, error: null, data: { case_id: 7 } };

const context = () => createAlertsContext((a) => a.alert_id);

describe('alerts context — merge and escalate', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		service.list.mockResolvedValue({
			ok: true,
			status: 200,
			error: null,
			data: { total: 0, current_page: 1, last_page: 1, next_page: null, data: [] }
		});
	});

	it("keeps the server's reason for a refused merge", async () => {
		service.merge.mockResolvedValue(refused('User not entitled to merge alerts for the case'));
		const alerts = context();

		expect(await alerts.merge(1, { target_case_id: 7 })).toBeNull();
		expect(alerts.mutation.error).toBe('User not entitled to merge alerts for the case');
	});

	it("keeps the server's reason for a refused escalation", async () => {
		service.escalate.mockResolvedValue(refused('Case template not found'));
		const alerts = context();

		expect(await alerts.escalate(1, { case_title: 'x' })).toBeNull();
		expect(alerts.mutation.error).toBe('Case template not found');
	});

	it('clears the reason on the next merge that goes through', async () => {
		service.merge
			.mockResolvedValueOnce(refused('User not entitled to merge alerts for the case'))
			.mockResolvedValueOnce(accepted);
		const alerts = context();

		await alerts.merge(1, { target_case_id: 7 });
		expect(await alerts.merge(2, { target_case_id: 7 })).toEqual({ case_id: 7 });

		expect(alerts.mutation.error).toBeNull();
	});
});
