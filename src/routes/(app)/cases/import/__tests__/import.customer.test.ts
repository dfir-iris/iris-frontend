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
 * An import may only put the case in a customer the operator can use. When
 * the bundle's customer is not one — missing, or someone else's — and they may
 * not create customers, the server marks it `requires_decision`; the wizard
 * then has to ask for a customer instead of dead-ending on the resolve step.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BundleInspection } from '$lib/types/resources/case-transfer';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

vi.mock('$lib/services/case-transfer.service', () => ({
	CaseTransferService: { inspect: vi.fn(), apply: vi.fn(), discard: vi.fn() }
}));
vi.mock('$lib/services/users.service', () => ({ UsersService: { listMentionable: vi.fn() } }));
vi.mock('$lib/services/groups.service', () => ({ GroupsService: { list: vi.fn() } }));
vi.mock('$lib/services/case-states.service', () => ({ CaseStatesService: { list: vi.fn() } }));
vi.mock('$lib/services/analysis-status.service', () => ({
	AnalysisStatusService: { list: vi.fn() }
}));
vi.mock('$lib/services/customers.service', () => ({ CustomersService: { search: vi.fn() } }));

const { fireEvent, render, screen } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { CaseTransferService } = await import('$lib/services/case-transfer.service');
const { UsersService } = await import('$lib/services/users.service');
const { CaseStatesService } = await import('$lib/services/case-states.service');
const { AnalysisStatusService } = await import('$lib/services/analysis-status.service');
const { CustomersService } = await import('$lib/services/customers.service');
const { USER_CTX } = await import('$lib/contexts/user-context.context.svelte');
const { default: ImportPage } = await import('../+page.svelte');

const ok = <T>(data: T) => ({ ok: true, status: 200, data, error: undefined }) as never;

const inspection = (customer: { matched_id: number | null; requires_decision: boolean }) =>
	({
		staging_token: 'staged',
		manifest: {
			format_version: 1,
			source_organisation: null,
			source_iris_version: null,
			source_case_uuid: null,
			exported_at: null,
			exported_by: null,
			include_blobs: true
		},
		case: { name: 'Beacons to evil.example', soc_id: null, description: null },
		counts: {},
		datastore_blobs: 0,
		principals: [],
		lookups: {
			customer: [{ ref: 'customer:1', name: 'Acme', will_create: false, ...customer }]
		},
		warnings: []
	}) satisfies BundleInspection;

beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(UsersService.listMentionable).mockResolvedValue(ok({ data: [] }));
	vi.mocked(CaseStatesService.list).mockResolvedValue(ok([]));
	vi.mocked(AnalysisStatusService.list).mockResolvedValue(ok([]));
	vi.mocked(CustomersService.search).mockResolvedValue(
		ok({ data: [{ customer_id: 7, customer_name: 'Mine' }], next_page: null })
	);
	vi.mocked(CaseTransferService.apply).mockResolvedValue(
		ok({ case_id: 3, import_report: { created_lookups: [], principals: [], blobs_restored: 0 } })
	);
});

const settle = async () => {
	for (let i = 0; i < 10; i++) await tick();
};

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

// Upload, inspect and continue to the confirm step.
const reachConfirm = async (report: BundleInspection) => {
	vi.mocked(CaseTransferService.inspect).mockResolvedValue({ ok: true, value: report } as never);
	const { container } = render(ImportPage, {
		context: new Map([[USER_CTX, { can: () => false }]])
	});

	const input = container.querySelector('input[type="file"]') as HTMLInputElement;
	const archive = new File(['bundle'], 'case.iris');
	await fireEvent.change(input, { target: { files: [archive] } });
	await fireEvent.click(button(/Inspect archive/));
	await settle();

	expect(button('Continue').disabled).toBe(false);
	await fireEvent.click(button('Continue'));
	await settle();
};

describe('case import — customer', () => {
	it('asks for a customer when the bundle names one the operator cannot use', async () => {
		await reachConfirm(inspection({ matched_id: null, requires_decision: true }));

		expect(screen.getByText(/is not one you can use on this instance/)).toBeTruthy();
		expect(button('Import case').disabled).toBe(true);

		await fireEvent.click(button('Choose a customer'));
		await fireEvent.click(await screen.findByRole('button', { name: 'Mine' }));
		await settle();

		expect(button('Import case').disabled).toBe(false);
		await fireEvent.click(button('Import case'));
		await settle();

		expect(CaseTransferService.apply).toHaveBeenCalledWith(
			expect.objectContaining({ staging_token: 'staged', customer_id: 7 })
		);
	});

	it("keeps the bundle's customer when the operator can use it", async () => {
		await reachConfirm(inspection({ matched_id: 4, requires_decision: false }));

		expect(screen.queryByText(/is not one you can use on this instance/)).toBeNull();
		expect(button('Import case').disabled).toBe(false);

		await fireEvent.click(button('Import case'));
		await settle();

		const body = vi.mocked(CaseTransferService.apply).mock.calls[0][0];
		expect(body).not.toHaveProperty('customer_id');
	});
});
