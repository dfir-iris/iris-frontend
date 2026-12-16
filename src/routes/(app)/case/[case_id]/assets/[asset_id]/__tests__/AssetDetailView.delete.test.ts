/**
 * Deleting an asset toasted "Failed to load comments — JSON.parse: unexpected
 * end of data". The load effect read `byId[assetId]` through `getAsset`, so
 * the optimistic removal re-ran it: the asset was fetched again while the
 * DELETE was in flight, put back in the store, and every tab re-fetched an
 * asset that no longer existed.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Asset } from '$lib/types/resources/asset';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('$app/state', () => ({
	page: { url: new URL('https://iris.test/case/1/assets/5'), params: { case_id: '1' } }
}));

vi.mock('$lib/stores/custom-attributes.store.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/stores/custom-attributes.store.svelte')>()),
	ensureHasCustomAttributes: vi.fn(async () => ({}))
}));

const { render } = await import('@testing-library/svelte');
const { tick } = await import('svelte');
const { CaseAssetsService } = await import('$lib/services/case-assets.service');
const { AssetFlagsService } = await import('$lib/services/asset-flags.service');
const { CommentsService } = await import('$lib/services/comments.service');
const { CASE_ASSETS_CTX, createCaseAssetsContext } = await import(
	'$lib/contexts/case-assets.context.svelte'
);
const { CASE_ACCESS_CTX } = await import('$lib/contexts/case-access.context.svelte');
const { USER_CTX } = await import('$lib/contexts/user-context.context.svelte');
const { default: AssetDetailView } = await import('../AssetDetailView.svelte');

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

const asset = {
	asset_id: 5,
	asset_uuid: 'uuid-5',
	asset_name: 'WKS-042',
	asset_description: '',
	asset_domain: '',
	asset_ip: '',
	asset_info: '',
	asset_tags: '',
	asset_type_id: 1,
	asset_type: {
		asset_id: 1,
		asset_name: 'Windows - Computer',
		asset_description: '',
		asset_icon_compromised: '',
		asset_icon_not_compromised: ''
	},
	analysis_status_id: 1,
	analysis_status: { id: 1, name: 'Unspecified' },
	asset_compromise_status_id: 0,
	asset_enrichment: null,
	alerts: [],
	case_id: 1,
	date_added: '2026-12-01T10:00:00',
	date_update: '2026-12-01T10:00:00',
	user_id: 1,
	custom_attributes: {},
	modification_history: null,
	iocs: [],
	link: []
} as unknown as Asset;

const ok = <T>(data: T, status = 200) => ({ ok: true, status, data, error: null }) as never;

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
	const caseAssets = createCaseAssetsContext(() => 1);
	render(AssetDetailView, {
		props: { assetId: asset.asset_id },
		context: new Map<symbol, unknown>([
			[CASE_ASSETS_CTX, caseAssets],
			[CASE_ACCESS_CTX, { canEdit: () => true }],
			[USER_CTX, { can: () => false, ctx: null, ready: true }]
		])
	});
	await flush();
	return caseAssets;
};

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('AssetDetailView on delete', () => {
	it('does not fetch the asset again while it is being deleted', async () => {
		// Every other tab's request: an empty, successful page.
		stubEmptyFetch();
		const get = vi.spyOn(CaseAssetsService, 'get').mockResolvedValue(ok(asset));
		vi.spyOn(CaseAssetsService, 'list').mockResolvedValue(
			ok({ data: [], total: 0, current_page: 1, next_page: null, last_page: 1 })
		);
		let finishDelete = () => {};
		vi.spyOn(CaseAssetsService, 'remove').mockReturnValue(
			new Promise((resolve) => (finishDelete = () => resolve(ok('', 204))))
		);

		const caseAssets = await renderView();
		expect(get).toHaveBeenCalledOnce();

		const commentsList = vi.spyOn(CommentsService, 'list');
		const removed = caseAssets.removeAsset(asset.asset_id);
		await flush();
		finishDelete();
		expect(await removed).toBe(true);
		await flush();

		expect(get).toHaveBeenCalledOnce();
		expect(caseAssets.byId[asset.asset_id]).toBeUndefined();
		expect(commentsList).not.toHaveBeenCalled();
	});

	// #1177: the flag history and comments requests sent on load came back
	// after the asset was gone and read `asset.asset_id` off the now
	// undefined prop, leaving two unhandled rejections.
	it('ignores the flag history and comments that land after the delete', async () => {
		stubEmptyFetch();
		vi.spyOn(CaseAssetsService, 'get').mockResolvedValue(ok(asset));
		vi.spyOn(CaseAssetsService, 'list').mockResolvedValue(
			ok({ data: [], total: 0, current_page: 1, next_page: null, last_page: 1 })
		);
		vi.spyOn(CaseAssetsService, 'remove').mockResolvedValue(ok('', 204));
		const history = deferred<never>();
		const historyCall = vi.spyOn(AssetFlagsService, 'history').mockReturnValue(history.promise);
		const comments = deferred<never>();
		const commentsCall = vi.spyOn(CommentsService, 'list').mockReturnValue(comments.promise);

		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => unhandled.push(reason);
		process.on('unhandledRejection', onUnhandled);
		try {
			const caseAssets = await renderView();
			expect(historyCall).toHaveBeenCalled();
			expect(commentsCall).toHaveBeenCalled();

			expect(await caseAssets.removeAsset(asset.asset_id)).toBe(true);
			await flush();
			history.resolve(ok([]));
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
