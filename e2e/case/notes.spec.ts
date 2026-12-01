import type { Page } from '@playwright/test';
import { test, expect } from '../helpers/fixtures';
import { login } from '../helpers/auth';
import { adminApi, apiJson, seed, cleanup } from '../helpers/api';

const rand = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 8)}`;

// Resolves with the parent_id the backend stored for the next folder the
// UI creates in this case.
const nextCreatedFolderParent = (page: Page, caseId: number) =>
	page
		.waitForResponse(
			(res) =>
				res.request().method() === 'POST' &&
				new URL(res.url()).pathname === `/api/v2/cases/${caseId}/notes-directories`
		)
		.then((res) => apiJson<{ parent_id: number | null }>(res))
		.then((folder) => folder.parent_id ?? null);

test.describe('Case · notes', () => {
	test('seeded note shows up in the case notes tree', async ({ page }) => {
		const api = await adminApi();
		const caseId = await seed.case(api, { case_name: 'e2e notes' });
		const noteTitle = `note-${Math.random().toString(36).slice(2, 8)}`;

		try {
			await seed.note(api, caseId, { note_title: noteTitle, note_content: '# hello' });

			await login(page);
			await page.goto(`/case/${caseId}/notes`);
			await expect(page.getByText(noteTitle).first()).toBeVisible({ timeout: 10_000 });
		} finally {
			await cleanup.case(api, caseId);
			await api.dispose();
		}
	});

	test('new folder can be created at the top level while another folder is selected', async ({
		page
	}) => {
		const api = await adminApi();
		const caseId = await seed.case(api, { case_name: 'e2e notes root folder' });
		const existing = rand('existing');
		const created = rand('root');

		try {
			await seed.noteDirectory(api, caseId, existing);

			await login(page);
			await page.goto(`/case/${caseId}/notes`);

			// Selecting a folder used to force every new folder underneath it.
			await page.getByRole('button', { name: existing }).first().click();
			await page.getByRole('button', { name: 'Add folder' }).click();

			const dialog = page.getByRole('dialog');
			await expect(dialog).toBeVisible();
			await expect(dialog.getByRole('button', { name: existing })).toHaveClass(/bg-accent/);

			await dialog.getByRole('textbox').fill(created);
			await dialog.getByRole('button', { name: 'Top level' }).click();

			const parentId = nextCreatedFolderParent(page, caseId);
			await dialog.getByRole('button', { name: 'Create' }).click();

			expect(await parentId).toBeNull();
			await expect(page.getByRole('button', { name: created })).toBeVisible();
		} finally {
			await cleanup.case(api, caseId);
			await api.dispose();
		}
	});

	test('new folder can be created under a parent picked in the dialog', async ({ page }) => {
		const api = await adminApi();
		const caseId = await seed.case(api, { case_name: 'e2e notes nested folder' });
		const parentName = rand('parent');
		const created = rand('child');

		try {
			const parentFolderId = await seed.noteDirectory(api, caseId, parentName);

			await login(page);
			await page.goto(`/case/${caseId}/notes`);
			await expect(page.getByRole('button', { name: parentName })).toBeVisible({
				timeout: 10_000
			});

			await page.getByRole('button', { name: 'Add folder' }).click();

			const dialog = page.getByRole('dialog');
			await expect(dialog).toBeVisible();
			await expect(dialog.getByRole('button', { name: 'Top level' })).toHaveClass(/bg-accent/);

			await dialog.getByRole('textbox').fill(created);
			await dialog.getByRole('button', { name: parentName }).click();

			const parentId = nextCreatedFolderParent(page, caseId);
			await dialog.getByRole('button', { name: 'Create' }).click();

			expect(await parentId).toBe(parentFolderId);
		} finally {
			await cleanup.case(api, caseId);
			await api.dispose();
		}
	});
});
