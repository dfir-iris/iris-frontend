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
 * #1175: escalating an alert cluster offered neither a case template nor
 * a choice of the IOCs and assets to import, unlike escalating several
 * alerts from the queue.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Alert } from '$lib/types/resources/alert';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$lib/services/alert-clusters.service', () => ({
	AlertClustersService: { get: vi.fn() }
}));
vi.mock('$lib/services/alerts.service', () => ({ AlertService: { get: vi.fn() } }));
vi.mock('$lib/services/case.service', () => ({ CaseService: { list: vi.fn() } }));

const { fireEvent, render, screen } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { AlertClustersService } = await import('$lib/services/alert-clusters.service');
const { AlertService } = await import('$lib/services/alerts.service');
const { CaseService } = await import('$lib/services/case.service');
const { CASE_TEMPLATES_CTX } = await import('$lib/contexts/case-templates.context.svelte');
const { default: AlertClusterEscalateDialog } = await import(
	'../AlertClusterEscalateDialog.svelte'
);

const ok = <T>(data: T) => ({ ok: true, status: 200, data, error: undefined }) as never;
const failed = () =>
	({ ok: false, status: 500, data: null, error: { message: 'Server error' } }) as never;

const ioc = (uuid: string, value: string) => ({
	ioc_uuid: uuid,
	ioc_value: value,
	ioc_type_id: 2,
	ioc_type: { type_name: 'domain' }
});

const asset = (uuid: string, name: string) => ({
	asset_uuid: uuid,
	asset_name: name,
	asset_type_id: 1,
	asset_type: { asset_name: 'Windows - Computer' },
	asset_ip: ''
});

// Each alert carries its own copy of what it shares with the other one.
const alerts = {
	11: {
		alert_id: 11,
		iocs: [ioc('ioc-11-shared', 'evil.example'), ioc('ioc-11-own', 'only-on-11.example')],
		assets: [asset('asset-11-shared', 'WKS-042')]
	},
	12: {
		alert_id: 12,
		iocs: [ioc('ioc-12-shared', 'evil.example')],
		assets: [asset('asset-12-shared', 'WKS-042'), asset('asset-12-own', 'SRV-007')]
	}
} as unknown as Record<number, Alert>;

beforeEach(() => {
	vi.resetAllMocks();
	vi.mocked(AlertClustersService.get).mockResolvedValue(ok({ cluster_id: 4, alert_ids: [11, 12] }));
	vi.mocked(AlertService.get).mockImplementation(async (id) => ok(alerts[Number(id)]));
	vi.mocked(CaseService.list).mockResolvedValue(
		ok({ data: [{ case_id: 9, case_name: 'Phishing wave' }] })
	);
});

const settle = async () => {
	for (let i = 0; i < 10; i++) await tick();
};

const renderDialog = async () => {
	const onConfirm = vi.fn();
	render(AlertClusterEscalateDialog, {
		props: {
			open: true,
			alertClusterId: 4,
			alertClusterTitle: 'Beacons to evil.example',
			alertClusterDescription: '',
			alertClusterCustomerId: 1,
			onClose: vi.fn(),
			onConfirm
		},
		context: new Map([
			[
				CASE_TEMPLATES_CTX,
				{
					caseTemplates: [{ id: 3, name: 'ransomware', display_name: 'Ransomware' }],
					refresh: vi.fn(async () => {})
				}
			]
		])
	});
	await settle();
	return { onConfirm };
};

const untick = async (name: RegExp) => {
	await fireEvent.click(screen.getByRole('checkbox', { name }));
	await settle();
};

const confirm = async (label: 'Escalate' | 'Merge') => {
	await fireEvent.click(screen.getByRole('button', { name: label }));
};

describe('AlertClusterEscalateDialog', () => {
	it("lists each IOC and asset of the cluster's alerts once", async () => {
		await renderDialog();

		expect(AlertClustersService.get).toHaveBeenCalledWith(4);
		expect(screen.getAllByRole('checkbox', { name: /evil\.example/ })).toHaveLength(1);
		expect(screen.getAllByRole('checkbox', { name: /WKS-042/ })).toHaveLength(1);
		expect(screen.getByText('IOCs (2/2)')).toBeTruthy();
		expect(screen.getByText('Assets (2/2)')).toBeTruthy();
	});

	it('imports everything when nothing was left out', async () => {
		const { onConfirm } = await renderDialog();

		await confirm('Escalate');

		expect(onConfirm).toHaveBeenCalledWith(
			expect.objectContaining({
				mode: 'new',
				template_id: null,
				iocs_import_list: undefined,
				assets_import_list: undefined
			})
		);
	});

	it('sends every copy of the selected IOCs and nothing of the others', async () => {
		const { onConfirm } = await renderDialog();

		await untick(/only-on-11\.example/);
		await confirm('Escalate');

		const payload = onConfirm.mock.calls[0][0];
		expect(payload.iocs_import_list).toEqual(['ioc-11-shared', 'ioc-12-shared']);
		expect(payload.assets_import_list).toBeUndefined();
	});

	it('imports no asset when none is selected', async () => {
		const { onConfirm } = await renderDialog();

		await fireEvent.click(screen.getAllByRole('button', { name: 'None' })[1]);
		await settle();
		await confirm('Escalate');

		expect(onConfirm.mock.calls[0][0].assets_import_list).toEqual([]);
	});

	it('sends the chosen case template', async () => {
		const { onConfirm } = await renderDialog();

		await fireEvent.click(screen.getByRole('button', { name: /Select a template/ }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Ransomware' }));
		await settle();
		await confirm('Escalate');

		expect(onConfirm.mock.calls[0][0].template_id).toBe(3);
	});

	it('sends the selection when merging into an existing case', async () => {
		const { onConfirm } = await renderDialog();

		await fireEvent.click(screen.getByRole('button', { name: 'Merge into existing case' }));
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: /Select a case/ }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Phishing wave' }));
		await settle();
		await untick(/SRV-007/);
		await confirm('Merge');

		expect(onConfirm).toHaveBeenCalledWith(
			expect.objectContaining({
				mode: 'existing',
				target_case_id: 9,
				iocs_import_list: undefined,
				assets_import_list: ['asset-11-shared', 'asset-12-shared']
			})
		);
	});

	it('imports everything when the alerts cannot be loaded', async () => {
		vi.mocked(AlertService.get).mockResolvedValue(failed());
		const { onConfirm } = await renderDialog();

		expect(screen.getByText(/every IOC and asset of the alerts will be imported/)).toBeTruthy();
		await confirm('Escalate');

		expect(onConfirm).toHaveBeenCalledWith(
			expect.objectContaining({ iocs_import_list: undefined, assets_import_list: undefined })
		);
	});
});
