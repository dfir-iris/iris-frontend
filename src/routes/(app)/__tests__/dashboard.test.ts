/**
 * The dashboard's "My open alerts" (and "My open cases"): loaded before
 * whoami resolved, it fetched everyone's alerts, and when that answer came
 * in after the user's own it stayed on screen until a reload.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Writable } from 'svelte/store';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

vi.mock('$lib/stores/auth.store', async (importOriginal) => {
	const { writable } = await import('svelte/store');
	return {
		...(await importOriginal<typeof import('$lib/stores/auth.store')>()),
		current_user: writable(null)
	};
});

vi.mock('$lib/services/dashboard.service', () => ({
	DashboardService: { get: vi.fn(async () => ({ ok: false, data: null })) }
}));
vi.mock('$lib/services/activities.service', () => ({
	ActivitiesService: { list: vi.fn(async () => ({ ok: true, data: { data: [] } })) }
}));
vi.mock('$lib/services/followed-cases.service', () => ({
	FollowedCasesService: { listMine: vi.fn(async () => ({ ok: true, data: [] })) }
}));

// No layout in jsdom: the activity feeds' infinite scroll never fires.
globalThis.IntersectionObserver = class {
	observe() {}
	unobserve() {}
	disconnect() {}
} as unknown as typeof IntersectionObserver;

const { fireEvent, render, screen } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { current_user } = (await import('$lib/stores/auth.store')) as unknown as {
	current_user: Writable<unknown>;
};
const { ApiService } = await import('$lib/services/api.service');
const { ALERTS_CTX } = await import('$lib/contexts/alerts.context.svelte');
const { CASES_CTX } = await import('$lib/contexts/cases.context.svelte');
const { default: Dashboard } = await import('../+page.svelte');

const settle = async () => {
	for (let i = 0; i < 5; i++) await tick();
};

const page = (...titles: string[]) => ({
	data: {
		total: titles.length,
		data: titles.map((alert_title, i) => ({
			alert_id: i + 1,
			alert_title,
			alert_source: '',
			alert_creation_time: null
		}))
	}
});

let listPaginated: ReturnType<typeof vi.fn>;
let listCases: ReturnType<typeof vi.fn>;

const renderDashboard = () =>
	render(Dashboard, {
		context: new Map<symbol, unknown>([
			[ALERTS_CTX, { listPaginated }],
			[
				CASES_CTX,
				{
					loadStates: vi.fn(async () => []),
					listPaginated: listCases
				}
			]
		])
	});

describe('dashboard "My open" panels', () => {
	beforeEach(() => {
		current_user.set(null);
		listCases = vi.fn(async () => ({ data: { total: 0, data: [] } }));
		vi.spyOn(ApiService, 'get').mockResolvedValue({ ok: true, status: 200, data: [] });
	});

	it('waits for the user to load only their alerts and cases', async () => {
		listPaginated = vi.fn(async () => page('Assigned to me'));
		renderDashboard();
		await settle();

		expect(listPaginated).not.toHaveBeenCalled();
		expect(listCases).not.toHaveBeenCalled();

		current_user.set({ user_id: 5, user_name: 'Ana' });
		await screen.findByText('Assigned to me');

		expect(listPaginated).toHaveBeenCalledOnce();
		expect(listPaginated).toHaveBeenCalledWith(expect.objectContaining({ alert_owner_id: 5 }));
		expect(listCases).toHaveBeenCalledOnce();
		expect(listCases).toHaveBeenCalledWith(expect.objectContaining({ case_owner_id: 5 }));
	});

	it('keeps the latest answer when an earlier load answers after it', async () => {
		const answers: ((value: unknown) => void)[] = [];
		listPaginated = vi.fn(() => new Promise((resolve) => answers.push(resolve)));
		current_user.set({ user_id: 5, user_name: 'Ana' });
		renderDashboard();
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh dashboard' }));
		await settle();

		answers[1](page('Latest'));
		await screen.findByText('Latest');
		answers[0](page('Earlier'));
		await settle();

		expect(screen.queryByText('Earlier')).toBeNull();
		expect(screen.getByText('Latest')).toBeTruthy();
	});
});
