/**
 * #1153: an image pasted into a timeline event's description goes to the
 * case datastore, like one pasted into a note.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

const { io, svelteClient } = vi.hoisted(() => ({
	io: vi.fn(() => new Proxy({}, { get: () => () => {} })),
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

// Only reached when the editor joins a shared document.
vi.mock('socket.io-client', () => ({ io }));

vi.mock('$lib/stores/custom-attributes.store.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/stores/custom-attributes.store.svelte')>()),
	ensureHasCustomAttributes: vi.fn(async () => ({}))
}));

const { render } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { ApiService } = await import('$lib/services/api.service');
const { default: TimelineEventForm } = await import('./timeline-event-form.svelte');

// CodeMirror measures text after an insert; jsdom has no layout.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const data = {
	event_title: 'Initial access',
	event_date: '2026-12-01',
	event_time: '10:00:00.000',
	event_tz: '+00:00',
	event_content: '',
	event_raw: '',
	event_source: '',
	event_tags: '',
	event_category_id: null,
	parent_event_id: null,
	event_assets: [],
	event_iocs: [],
	event_assets_roles: {},
	event_iocs_roles: {},
	event_in_summary: false,
	event_in_graph: true,
	event_sync_iocs_assets: true,
	event_color: null,
	timeline_ids: [],
	custom_attributes: {}
};

const renderForm = async () => {
	const result = render(TimelineEventForm, {
		data,
		parentEvents: [],
		eventCategories: [],
		assets: [],
		iocs: [],
		caseId: 7,
		onUpdateField: vi.fn()
	});
	for (let i = 0; i < 5; i++) await tick();
	return result;
};

const pasteImage = (container: HTMLElement) => {
	const file = new File(['png'], 'shot.png', { type: 'image/png' });
	const event = new Event('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', {
		value: {
			items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
			getData: () => ''
		}
	});
	container.querySelector('.cm-content')!.dispatchEvent(event);
};

describe('TimelineEventForm description', () => {
	afterEach(() => {
		vi.restoreAllMocks();
		io.mockClear();
	});

	it('uploads a pasted image to the case datastore', async () => {
		const post = vi.spyOn(ApiService, 'post').mockResolvedValue({
			ok: true,
			status: 200,
			data: { file_url: '/api/v2/cases/7/datastore/files/3' }
		} as Awaited<ReturnType<typeof ApiService.post>>);
		const { container } = await renderForm();

		pasteImage(container);

		await vi.waitFor(() =>
			expect(post).toHaveBeenCalledWith(
				'/api/v2/cases/7/datastore/files/interactive',
				expect.objectContaining({ file_original_name: 'shot.png' })
			)
		);
	});

	it("stays out of the case summary's shared document", async () => {
		await renderForm();

		expect(io).not.toHaveBeenCalled();
	});
});
