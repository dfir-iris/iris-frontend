/*
 * IRIS Source Code
 * Copyright (C) 2026 - DFIR-IRIS
 * contact@dfir-iris.org
 *
 * This program is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Lesser General Public
 * License as published by the Free Software Foundation; either
 * version 3 of the License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public License
 * along with this program; if not, write to the Free Software Foundation,
 * Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301, USA.
 */

/**
 * Deleting an evidence item fetched it again while the DELETE was in flight:
 * the load effect read `byId[evidenceId]` through `getEvidence`, so the
 * optimistic removal re-ran it and put the evidence back in the store.
 *
 * The comments requested when an evidence item opened could also come back
 * after it was deleted, and read `evidence.id` off the now undefined prop —
 * the same unhandled rejection as #1177 for assets.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Evidence } from '$lib/types/resources/evidence';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/state', () => ({
	page: { url: new URL('https://iris.test/case/1/evidence/3'), params: { case_id: '1' } }
}));

vi.mock('$lib/stores/custom-attributes.store.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/stores/custom-attributes.store.svelte')>()),
	ensureHasCustomAttributes: vi.fn(async () => ({}))
}));

const { render } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { CaseEvidencesService } = await import('$lib/services/case-evidences.service');
const { CommentsService } = await import('$lib/services/comments.service');
const { CASE_EVIDENCES_CTX, createCaseEvidencesContext } = await import(
	'$lib/contexts/case-evidences.context.svelte'
);
const { CASE_ACCESS_CTX } = await import('$lib/contexts/case-access.context.svelte');
const { USER_CTX } = await import('$lib/contexts/user-context.context.svelte');
const { default: EvidenceDetailView } = await import('../EvidenceDetailView.svelte');

// jsdom has no layout: the tab strip watches its size, and the view fades in.
globalThis.ResizeObserver = class {
	observe() {}
	unobserve() {}
	disconnect() {}
};
Element.prototype.animate = function () {
	const animation = {
		playState: 'finished',
		effect: null,
		cancel: () => {},
		set onfinish(done: () => void) {
			queueMicrotask(done);
		}
	};
	return animation as unknown as Animation;
};

const evidence = {
	id: 3,
	file_uuid: 'uuid-3',
	filename: 'memory.raw',
	date_added: '2026-12-01T10:00:00',
	acquisition_date: null,
	file_hash: null,
	file_description: '',
	file_size: null,
	start_date: null,
	end_date: null,
	case_id: 1,
	user_id: 1,
	type_id: null,
	type: null,
	user: null,
	custom_attributes: {},
	chain_of_custody: null,
	modification_history: null
} as unknown as Evidence;

const ok = <T>(data: T, status = 200) => ({ ok: true, status, data, error: null }) as never;
const notFound = () =>
	({ ok: false, status: 404, data: null, error: { message: 'Not found' } }) as never;

const flush = async () => {
	for (let i = 0; i < 10; i++) await tick();
};

// A request the test answers when it chooses.
const deferred = <T>() => {
	let resolve = (_: T) => {};
	const promise = new Promise<T>((done) => (resolve = done));
	return { promise, resolve };
};

const stubEmptyFetch = () =>
	vi.stubGlobal(
		'fetch',
		vi.fn(
			async () =>
				new Response(JSON.stringify({ data: [] }), {
					status: 200,
					headers: { 'Content-Type': 'application/json' }
				})
		)
	);

const renderView = async () => {
	const caseEvidences = createCaseEvidencesContext(() => 1);
	render(EvidenceDetailView, {
		props: { caseId: 1, evidenceId: evidence.id },
		context: new Map<symbol, unknown>([
			[CASE_EVIDENCES_CTX, caseEvidences],
			[CASE_ACCESS_CTX, { canEdit: () => true }],
			[USER_CTX, { can: () => false, ctx: null, ready: true }]
		])
	});
	await flush();
	return caseEvidences;
};

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('EvidenceDetailView on delete', () => {
	it('does not fetch the evidence again while it is being deleted', async () => {
		// Every other tab's request: an empty, successful page.
		stubEmptyFetch();
		const get = vi.spyOn(CaseEvidencesService, 'get').mockResolvedValue(ok(evidence));
		vi.spyOn(CaseEvidencesService, 'list').mockResolvedValue(
			ok({ data: [], total: 0, current_page: 1, next_page: null, last_page: 1 })
		);
		let finishDelete = () => {};
		vi.spyOn(CaseEvidencesService, 'remove').mockReturnValue(
			new Promise((resolve) => (finishDelete = () => resolve(ok('', 204))))
		);

		const caseEvidences = await renderView();
		expect(get).toHaveBeenCalledOnce();

		const commentsList = vi.spyOn(CommentsService, 'list');
		const removed = caseEvidences.removeEvidence(evidence.id);
		await flush();
		finishDelete();
		expect(await removed).toBe(true);
		await flush();

		expect(get).toHaveBeenCalledOnce();
		expect(caseEvidences.byId[evidence.id]).toBeUndefined();
		expect(commentsList).not.toHaveBeenCalled();
	});

	it('ignores the comments that land after the delete', async () => {
		stubEmptyFetch();
		// Once the evidence is deleted the server no longer has it.
		vi.spyOn(CaseEvidencesService, 'get')
			.mockResolvedValueOnce(ok(evidence))
			.mockResolvedValue(notFound());
		vi.spyOn(CaseEvidencesService, 'list').mockResolvedValue(
			ok({ data: [], total: 0, current_page: 1, next_page: null, last_page: 1 })
		);
		vi.spyOn(CaseEvidencesService, 'remove').mockResolvedValue(ok('', 204));
		const comments = deferred<never>();
		const commentsCall = vi.spyOn(CommentsService, 'list').mockReturnValue(comments.promise);

		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		try {
			const caseEvidences = await renderView();
			expect(commentsCall).toHaveBeenCalled();

			expect(await caseEvidences.removeEvidence(evidence.id)).toBe(true);
			await flush();
			comments.resolve(ok({ data: [] }));
			await flush();
			// Node reports unhandled rejections once the microtasks drain.
			await new Promise((resolve) => setTimeout(resolve, 0));
		} finally {
			process.off('unhandledRejection', onUnhandled);
		}

		expect(unhandled).toEqual([]);
	});
});
