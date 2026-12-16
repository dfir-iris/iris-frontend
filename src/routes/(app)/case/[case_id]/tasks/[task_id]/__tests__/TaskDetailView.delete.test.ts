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
 * Deleting a task fetched it again while the DELETE was in flight: the load
 * effect read `byId[taskId]` through `getTask`, so the optimistic removal
 * re-ran it and put the task back in the store.
 *
 * The comments requested when a task opened could also come back after the
 * task was deleted, and read `task.id` off the now undefined prop — the same
 * unhandled rejection as #1177 for assets.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '$lib/types/resources/task';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/state', () => ({
	page: { url: new URL('https://iris.test/case/1/tasks/7'), params: { case_id: '1' } }
}));

vi.mock('$lib/stores/custom-attributes.store.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/stores/custom-attributes.store.svelte')>()),
	ensureHasCustomAttributes: vi.fn(async () => ({}))
}));

const { render } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { CaseTasksService } = await import('$lib/services/case-tasks.service');
const { CommentsService } = await import('$lib/services/comments.service');
const { CASE_TASKS_CTX, createCaseTasksContext } = await import(
	'$lib/contexts/case-tasks.context.svelte'
);
const { CASE_ACCESS_CTX } = await import('$lib/contexts/case-access.context.svelte');
const { USER_CTX } = await import('$lib/contexts/user-context.context.svelte');
const { default: TaskDetailView } = await import('../TaskDetailView.svelte');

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

const task = {
	id: 7,
	task_uuid: 'uuid-7',
	task_title: 'Collect the memory dump',
	task_description: '',
	task_open_date: '2026-12-01T10:00:00',
	task_tags: '',
	task_status_id: 1,
	status: { id: 1, status_name: 'To do', status_description: '', status_bscolor: '' },
	task_assignees: [],
	task_assignees_id: [],
	case: null,
	custom_attributes: {},
	modification_history: null
} as unknown as Task;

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
	const caseTasks = createCaseTasksContext(() => 1);
	render(TaskDetailView, {
		props: { caseId: 1, taskId: task.id },
		context: new Map<symbol, unknown>([
			[CASE_TASKS_CTX, caseTasks],
			[CASE_ACCESS_CTX, { canEdit: () => true }],
			[USER_CTX, { can: () => false, ctx: null, ready: true }]
		])
	});
	await flush();
	return caseTasks;
};

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('TaskDetailView on delete', () => {
	it('does not fetch the task again while it is being deleted', async () => {
		// Every other tab's request: an empty, successful page.
		stubEmptyFetch();
		const get = vi.spyOn(CaseTasksService, 'get').mockResolvedValue(ok(task));
		vi.spyOn(CaseTasksService, 'list').mockResolvedValue(
			ok({ data: [], total: 0, current_page: 1, next_page: null, last_page: 1 })
		);
		let finishDelete = () => {};
		vi.spyOn(CaseTasksService, 'remove').mockReturnValue(
			new Promise((resolve) => (finishDelete = () => resolve(ok('', 204))))
		);

		const caseTasks = await renderView();
		expect(get).toHaveBeenCalledOnce();

		const commentsList = vi.spyOn(CommentsService, 'list');
		const removed = caseTasks.removeTask(task.id);
		await flush();
		finishDelete();
		expect(await removed).toBe(true);
		await flush();

		expect(get).toHaveBeenCalledOnce();
		expect(caseTasks.byId[task.id]).toBeUndefined();
		expect(commentsList).not.toHaveBeenCalled();
	});

	it('ignores the comments that land after the delete', async () => {
		stubEmptyFetch();
		// Once the task is deleted the server no longer has it.
		vi.spyOn(CaseTasksService, 'get').mockResolvedValueOnce(ok(task)).mockResolvedValue(notFound());
		vi.spyOn(CaseTasksService, 'list').mockResolvedValue(
			ok({ data: [], total: 0, current_page: 1, next_page: null, last_page: 1 })
		);
		vi.spyOn(CaseTasksService, 'remove').mockResolvedValue(ok('', 204));
		const comments = deferred<never>();
		const commentsCall = vi.spyOn(CommentsService, 'list').mockReturnValue(comments.promise);

		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		try {
			const caseTasks = await renderView();
			expect(commentsCall).toHaveBeenCalled();

			expect(await caseTasks.removeTask(task.id)).toBe(true);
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
