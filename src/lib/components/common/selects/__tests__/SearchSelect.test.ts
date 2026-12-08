/**
 * #1166: a timeline event's parent could be changed but never removed,
 * because the picker only listed other events.
 */

import { describe, expect, it, vi } from 'vitest';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

const { fireEvent, render, screen } = await import('@testing-library/svelte');
const { default: SearchSelect } = await import('../SearchSelect.svelte');

const events = [
	{ value: '1', label: '1 - Initial access' },
	{ value: '2', label: '2 - Lateral movement' }
];

const open = async () => {
	await fireEvent.click(screen.getByRole('button'));
};

describe('SearchSelect', () => {
	it('clears the selection with the clear entry', async () => {
		const onChange = vi.fn();
		render(SearchSelect, {
			value: '1',
			options: events,
			placeholder: 'Select parent event',
			searchPlaceholder: 'Search event...',
			clearLabel: 'None',
			onChange
		});

		await open();
		await fireEvent.click(await screen.findByRole('button', { name: 'None' }));

		expect(onChange).toHaveBeenCalledWith('');
	});

	it('lists no clear entry unless asked to', async () => {
		render(SearchSelect, {
			value: '1',
			options: events,
			placeholder: 'Select parent event',
			searchPlaceholder: 'Search event...',
			onChange: vi.fn()
		});

		await open();
		await screen.findByRole('button', { name: '2 - Lateral movement' });

		expect(screen.queryByRole('button', { name: 'None' })).toBeNull();
	});
});
