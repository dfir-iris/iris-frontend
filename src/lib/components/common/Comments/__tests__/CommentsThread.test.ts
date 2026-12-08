/**
 * The comments thread: a long comment must not push the composer's buttons
 * out of reach (#1165), an image pasted into a case object's comment goes
 * to the case datastore (#1153), and a quick switch between entities never
 * shows the previous one's comments (#1162).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { io, list, svelteClient } = vi.hoisted(() => ({
	io: vi.fn(() => new Proxy({}, { get: () => () => {} })),
	list: vi.fn(),
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

// Only reached when the editor joins a shared document.
vi.mock('socket.io-client', () => ({ io }));

vi.mock('$lib/services/comments.service', () => ({
	CommentsService: { list, create: vi.fn(), update: vi.fn(), remove: vi.fn() }
}));

const { render, screen } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { ApiService } = await import('$lib/services/api.service');
const { default: CommentsThread } = await import('../CommentsThread.svelte');

// CodeMirror measures text after an insert; jsdom has no layout.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const entity = { type: 'events' as const, id: 1, label: 'Event 1' };

const settle = async () => {
	for (let i = 0; i < 5; i++) await tick();
};

const composer = (container: HTMLElement) => {
	const editor = container.querySelector('footer .cm-editor');
	if (!editor) throw new Error('no composer');
	return editor as HTMLElement;
};

const pasteImage = (editor: HTMLElement) => {
	const file = new File(['png'], 'shot.png', { type: 'image/png' });
	const event = new Event('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', {
		value: {
			items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
			getData: () => ''
		}
	});
	editor.querySelector('.cm-content')!.dispatchEvent(event);
};

describe('CommentsThread', () => {
	beforeEach(() => {
		list.mockReset();
		list.mockResolvedValue({ ok: true, data: { data: [] } });
		io.mockClear();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('caps the composer so its buttons stay in reach', async () => {
		const { container } = render(CommentsThread, { entity });
		await settle();

		const editor = composer(container);
		const scroller = editor.querySelector('.cm-scroller') as HTMLElement;
		expect(getComputedStyle(editor).maxHeight).toBe('40vh');
		expect(getComputedStyle(scroller).overflow).toBe('auto');
	});

	it('uploads an image pasted into a case comment to the case datastore', async () => {
		const post = vi.spyOn(ApiService, 'post').mockResolvedValue({
			ok: true,
			status: 200,
			data: { file_url: '/api/v2/cases/7/datastore/files/3' }
		} as Awaited<ReturnType<typeof ApiService.post>>);
		const { container } = render(CommentsThread, { entity, caseId: 7 });
		await settle();

		pasteImage(composer(container));

		await vi.waitFor(() =>
			expect(post).toHaveBeenCalledWith(
				'/api/v2/cases/7/datastore/files/interactive',
				expect.objectContaining({ file_original_name: 'shot.png' })
			)
		);
	});

	it("keeps a case comment out of the case summary's shared document", async () => {
		render(CommentsThread, { entity, caseId: 7 });
		await settle();

		expect(io).not.toHaveBeenCalled();
	});

	it('drops the comments of the previous entity answered after a switch', async () => {
		const answers: Record<number, (text: string) => void> = {};
		list.mockImplementation(
			(_type: string, id: number) =>
				new Promise((resolve) => {
					answers[id] = (text) => resolve({ ok: true, data: { data: [commentSaying(id, text)] } });
				})
		);
		const { rerender } = render(CommentsThread, { entity: alert(15) });
		await settle();
		await rerender({ entity: alert(18) });
		await settle();

		answers[18]('Comment on alert 18');
		await screen.findByText('Comment on alert 18');
		answers[15]('Comment on alert 15');
		await settle();

		expect(screen.queryByText('Comment on alert 15')).toBeNull();
		expect(screen.getByText('Comment on alert 18')).toBeTruthy();
	});
});

const alert = (id: number) => ({ type: 'alerts' as const, id, label: `Alert ${id}` });

const commentSaying = (id: number, text: string) => ({
	comment_id: id,
	comment_text: text,
	comment_date: '2026-12-01T10:00:00',
	comment_update_date: '2026-12-01T10:00:00',
	comment_uuid: `uuid-${id}`,
	name: 'analyst',
	user: { id: 1, user_name: 'analyst', user_login: 'analyst', user_email: '' }
});
