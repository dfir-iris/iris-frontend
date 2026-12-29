/**
 * #1170: detail views stay mounted while another object is selected, and
 * the Custom attributes tab kept showing (and would have saved) the
 * previously selected object's values.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { schema, svelteClient } = vi.hoisted(() => ({
	schema: { Encryption: { 'Recovery key': { type: 'input_string' as const, value: '' } } },
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$lib/stores/custom-attributes.store.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/stores/custom-attributes.store.svelte')>()),
	loadCustomAttributeSchema: vi.fn(async () => schema),
	ensureHasCustomAttributes: vi.fn(async () => schema)
}));

const { fireEvent, render, screen } = await import('@testing-library/svelte');
const { flushSync, tick } = await import('svelte');
const { hasCustomAttributes } = await import('$lib/stores/custom-attributes.store.svelte');
const { default: CustomAttributesTab } = await import('../CustomAttributesTab.svelte');

const valuesOf = (key: string) => ({ Encryption: { 'Recovery key': { value: key } } });

const settle = async () => {
	// The section seeds after its async schema load in onMount.
	for (let i = 0; i < 5; i++) await tick();
	flushSync();
};

const recoveryKey = () => (screen.getByRole('textbox') as HTMLInputElement).value;

describe('CustomAttributesTab', () => {
	beforeEach(() => {
		hasCustomAttributes.evidence = true;
	});

	it('shows the newly selected object values', async () => {
		const { rerender } = render(CustomAttributesTab, {
			objectType: 'evidence',
			existing: valuesOf('key-of-A'),
			onSave: vi.fn()
		});
		await settle();
		expect(recoveryKey()).toBe('key-of-A');

		await rerender({ existing: null });
		await settle();

		expect(recoveryKey()).toBe('');
	});

	it('leaves edit mode when another object is selected', async () => {
		const onSave = vi.fn(async () => {});
		const { rerender } = render(CustomAttributesTab, {
			objectType: 'evidence',
			existing: valuesOf('key-of-A'),
			onSave
		});
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		await settle();

		await rerender({ existing: valuesOf('key-of-B') });
		await settle();

		expect(recoveryKey()).toBe('key-of-B');
		expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
	});

	it.each([
		['equal', valuesOf('same-key')],
		['no', null]
	])('drops the edit when the other object holds %s values', async (_label, existing) => {
		const { rerender } = render(CustomAttributesTab, {
			objectType: 'evidence',
			objectId: 1,
			existing,
			onSave: vi.fn()
		});
		await settle();
		const persisted = recoveryKey();
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		await settle();
		await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'draft-for-A' } });

		await rerender({ objectId: 2, existing });
		await settle();

		expect(recoveryKey()).toBe(persisted);
		expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
	});

	it('keeps an edit in progress when an equal copy of the values comes in', async () => {
		const { rerender } = render(CustomAttributesTab, {
			objectType: 'evidence',
			objectId: 1,
			existing: valuesOf('key-of-A'),
			onSave: vi.fn()
		});
		await settle();
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		await settle();
		await fireEvent.input(screen.getByRole('textbox'), { target: { value: 'draft' } });

		await rerender({ existing: valuesOf('key-of-A') });
		await settle();

		expect(recoveryKey()).toBe('draft');
		expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
	});
});
