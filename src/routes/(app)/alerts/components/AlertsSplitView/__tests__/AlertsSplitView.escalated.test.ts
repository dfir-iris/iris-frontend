/**
 * #1169: the split view offered to escalate an alert already in a case,
 * and nothing in it led to that case.
 */

import { describe, expect, it, vi } from 'vitest';
import type { Alert } from '$lib/types/resources/alert';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/state', () => ({ page: { url: new URL('https://iris.test/alerts'), params: {} } }));
vi.mock('$lib/stores/alert-hooks.store.svelte', () => ({
	alertHooks: { options: [], load: vi.fn() }
}));

const { fireEvent, render, screen } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { ALERTS_CTX } = await import('$lib/contexts/alerts.context.svelte');
const { default: AlertsSplitView } = await import('../AlertsSplitView.svelte');

const alertInCases = (cases: number[]) =>
	({
		alert_id: 15,
		alert_uuid: 'uuid-15',
		alert_title: 'Beacon to a known C2',
		alert_description: '',
		alert_creation_time: '2026-12-01T10:00:00',
		alert_note: '',
		alert_tags: '',
		alert_owner_id: 1,
		owner: null,
		alert_severity_id: 4,
		severity: { severity_id: 4, severity_name: 'High' },
		alert_status_id: 2,
		status: { status_id: 2, status_name: 'Escalated' },
		alert_customer_id: 1,
		customer: { customer_id: 1, customer_name: 'IrisInitialClient' },
		alert_classification_id: null,
		classification: null,
		alert_resolution_status_id: null,
		resolution_status: null,
		assets: [],
		cases,
		comments: [],
		clusters: [],
		alert_investigation_flow_id: null,
		investigation_flow: null,
		alert_context: null,
		alert_source: 'EDR',
		alert_source_ref: '',
		alert_source_link: '',
		alert_source_content: {},
		alert_source_event_time: '2026-12-01T10:00:00',
		iocs: [],
		modification_history: {}
	}) as unknown as Alert;

const renderSplitView = async (alert: Alert) => {
	const onEscalate = vi.fn();
	render(AlertsSplitView, {
		props: {
			alerts: [alert],
			alertStatuses: [],
			total: 1,
			page: 1,
			perPage: 25,
			selected: {},
			sort: { column: 'event_time', dir: 'desc' },
			queueTab: null,
			onToggleSort: vi.fn(),
			onSelect: vi.fn(),
			onSelectMany: vi.fn(),
			onSelectAll: vi.fn(),
			onAssignToMe: vi.fn(),
			onAssign: vi.fn(),
			onUnassign: vi.fn(),
			onEscalate,
			onMerge: vi.fn(),
			onClose: vi.fn(),
			onSetStatus: vi.fn(),
			onOpenCluster: vi.fn(),
			onPageChange: vi.fn(),
			onQueueTabChange: vi.fn()
		},
		context: new Map([
			[
				ALERTS_CTX,
				{
					get: vi.fn(async () => alert),
					getRelatedAlerts: vi.fn(async () => ({ nodes: [], edges: [] })),
					listPaginated: vi.fn(async () => null)
				}
			]
		])
	});
	for (let i = 0; i < 5; i++) await tick();
	return { onEscalate };
};

describe('AlertsSplitView on an escalated alert', () => {
	it('links to its case instead of offering to escalate it again', async () => {
		await renderSplitView(alertInCases([7]));

		const link = screen.getByRole('link', { name: 'Escalated to case #7' });
		expect(link.getAttribute('href')).toBe('/case/7');
		expect(screen.queryByRole('button', { name: 'Escalate to case' })).toBeNull();
	});

	it('ignores the escalate shortcut', async () => {
		const { onEscalate } = await renderSplitView(alertInCases([7]));

		await fireEvent.keyDown(window, { key: 'e' });

		expect(onEscalate).not.toHaveBeenCalled();
	});

	it('still escalates an alert in no case', async () => {
		const { onEscalate } = await renderSplitView(alertInCases([]));

		expect(screen.getByRole('button', { name: 'Escalate to case' })).toBeTruthy();
		await fireEvent.keyDown(window, { key: 'e' });
		expect(onEscalate).toHaveBeenCalledOnce();
	});
});
