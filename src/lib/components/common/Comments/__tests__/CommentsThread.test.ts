/**
 * The comments thread composer: a long comment must not push its buttons
 * out of reach (#1165).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { list, svelteClient } = vi.hoisted(() => ({
	list: vi.fn(),
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

vi.mock('$lib/services/comments.service', () => ({
	CommentsService: { list, create: vi.fn(), update: vi.fn(), remove: vi.fn() }
}));

const { render } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { default: CommentsThread } = await import('../CommentsThread.svelte');

const settle = async () => {
	for (let i = 0; i < 5; i++) await tick();
};

const composer = (container: HTMLElement) => {
	const editor = container.querySelector('footer .cm-editor');
	if (!editor) throw new Error('no composer');
	return editor as HTMLElement;
};

describe('CommentsThread', () => {
	beforeEach(() => {
		list.mockReset();
		list.mockResolvedValue({ ok: true, data: { data: [] } });
	});

	it('caps the composer so its buttons stay in reach', async () => {
		const { container } = render(CommentsThread, {
			entity: { type: 'events', id: 1, label: 'Event 1' }
		});
		await settle();

		const editor = composer(container);
		const scroller = editor.querySelector('.cm-scroller') as HTMLElement;
		expect(getComputedStyle(editor).maxHeight).toBe('40vh');
		expect(getComputedStyle(scroller).overflow).toBe('auto');
	});
});
