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
 * #1176: saving a task's custom attributes answered 400 "task_assignee_id is
 * not valid anymore since v1.5.0". The task PUT replaces the whole task and
 * requires its title, status and assignees, but `patchTask` sent only the
 * custom attributes. On that failure it also returned the cached task, so
 * the tab could not tell the save had been rejected.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '$lib/types/resources/task';

vi.mock('$lib/services/case-tasks.service', () => ({
	CaseTasksService: { list: vi.fn(), get: vi.fn(), update: vi.fn() }
}));

const { CaseTasksService } = await import('$lib/services/case-tasks.service');
const { createCaseTasksContext } = await import('../case-tasks.context.svelte');

const list = vi.mocked(CaseTasksService.list);
const get = vi.mocked(CaseTasksService.get);
const update = vi.mocked(CaseTasksService.update);

const stored: Task = {
	id: 42,
	task_uuid: 'uuid-42',
	task_title: 'Check the timeline',
	task_description: 'Review the logs',
	task_open_date: '2026-12-01T10:00:00',
	task_tags: 'timeline',
	task_status_id: 2,
	status: null,
	task_assignees: [{ id: 3, user: 'alice', name: 'Alice' }],
	task_assignees_id: [3],
	case: null,
	custom_attributes: null,
	modification_history: null
};

const attributes = { custom_attributes: { triage: { phase: 'review' } } };

const ok = <T>(data: T) => ({ ok: true, status: 200, data, error: undefined }) as never;
const rejected = () =>
	({ ok: false, status: 400, data: null, error: { message: 'Data error' } }) as never;

beforeEach(() => {
	vi.resetAllMocks();
	get.mockResolvedValue(ok(stored));
	update.mockImplementation(async (_caseId, _id, body) => ok({ ...stored, ...body }));
	list.mockResolvedValue(
		ok({ data: [stored], total: 1, current_page: 1, next_page: null, last_page: 1 })
	);
});

describe('case tasks context — patchTask', () => {
	it('sends the title, status and assignees along with the custom attributes', async () => {
		const tasks = createCaseTasksContext(() => 7);

		const saved = await tasks.patchTask(42, attributes, { fetch });

		expect(get).toHaveBeenCalledWith(7, 42, { fetch });
		expect(update).toHaveBeenCalledWith(
			7,
			42,
			{
				...attributes,
				task_title: 'Check the timeline',
				task_status_id: 2,
				task_assignees_id: [3]
			},
			{ fetch }
		);
		expect(saved?.custom_attributes).toEqual(attributes.custom_attributes);
		expect(tasks.byId[42]).toEqual(saved);
	});

	it('fills the required fields from the server, not from a stale cached task', async () => {
		const tasks = createCaseTasksContext(() => 7);
		tasks.byId[42] = { ...stored, task_title: 'Old title', task_assignees_id: [] };

		await tasks.patchTask(42, attributes);

		expect(update).toHaveBeenCalledWith(
			7,
			42,
			expect.objectContaining({ task_title: 'Check the timeline', task_assignees_id: [3] }),
			{}
		);
	});

	it('reads the assignees off the assignee objects when the id list is missing', async () => {
		get.mockResolvedValue(ok({ ...stored, task_assignees_id: null }));
		const tasks = createCaseTasksContext(() => 7);

		await tasks.patchTask(42, attributes);

		expect(update).toHaveBeenCalledWith(
			7,
			42,
			expect.objectContaining({ task_assignees_id: [3] }),
			{}
		);
	});

	// The sidebar's bulk actions send one field each and hit the same 400.
	it('completes a bulk status change', async () => {
		const tasks = createCaseTasksContext(() => 7);

		await tasks.patchTask(42, { task_status_id: 4 });

		expect(update).toHaveBeenCalledWith(
			7,
			42,
			{ task_status_id: 4, task_title: 'Check the timeline', task_assignees_id: [3] },
			{}
		);
	});

	it('completes a bulk assignment, keeping the new assignee', async () => {
		const tasks = createCaseTasksContext(() => 7);

		await tasks.patchTask(42, { task_assignees_id: [8] });

		expect(update).toHaveBeenCalledWith(
			7,
			42,
			{ task_assignees_id: [8], task_title: 'Check the timeline', task_status_id: 2 },
			{}
		);
	});

	it('does not read the task again for a complete edit', async () => {
		const tasks = createCaseTasksContext(() => 7);
		const body = { task_title: 'New title', task_status_id: 1, task_assignees_id: [] };

		await tasks.patchTask(42, body);

		expect(get).not.toHaveBeenCalled();
		expect(update).toHaveBeenCalledWith(7, 42, body, {});
	});

	it('does not write when the task cannot be read', async () => {
		get.mockResolvedValue(rejected());
		const tasks = createCaseTasksContext(() => 7);

		expect(await tasks.patchTask(42, attributes)).toBeNull();
		expect(update).not.toHaveBeenCalled();
	});

	it('does not unassign everyone when the assignees are unknown', async () => {
		get.mockResolvedValue(ok({ ...stored, task_assignees_id: null, task_assignees: null }));
		const tasks = createCaseTasksContext(() => 7);

		expect(await tasks.patchTask(42, attributes)).toBeNull();
		expect(update).not.toHaveBeenCalled();
	});

	it('reports a rejected save even though the task is still listed', async () => {
		update.mockResolvedValue(rejected());
		const tasks = createCaseTasksContext(() => 7);
		tasks.byId[42] = stored;

		expect(await tasks.patchTask(42, attributes)).toBeNull();
		expect(tasks.byId[42].custom_attributes).toBeNull();
	});

	it('restores the cached task when both the save and the refresh fail', async () => {
		update.mockResolvedValue(rejected());
		list.mockResolvedValue(rejected());
		const tasks = createCaseTasksContext(() => 7);
		tasks.byId[42] = stored;

		expect(await tasks.patchTask(42, attributes)).toBeNull();
		expect(tasks.byId[42]).toEqual(stored);
	});
});
