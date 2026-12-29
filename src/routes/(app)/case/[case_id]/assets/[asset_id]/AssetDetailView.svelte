<!--
  Asset detail panel. Renders the tabs (Details / IOCs / History / Comments)
  plus the metadata footer for one asset. Used by:
    - the asset route page  (/case/:case_id/assets/:asset_id)
    - the AssetDetailDialog (modal opened from mention chips)

  All editing/saving/deleting state lives here so the surrounding shell stays
  dumb. The `onAfterDelete` callback lets the host decide what to do once the
  asset is gone (navigate back to the list, close the dialog, etc).
-->
<script lang="ts">
	import { getContext, untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import {
		ChevronDownIcon,
		ClockIcon,
		HistoryIcon,
		InfoIcon,
		MessagesSquareIcon,
		MoreHorizontalIcon,
		SearchIcon,
		ShieldAlertIcon,
		ShieldXIcon,
		WaypointsIcon
	} from 'lucide-svelte';
	import CustomAttributesTabWrapper from '$lib/components/common/CustomAttributes/CustomAttributesTab.svelte';
	import {
		ensureHasCustomAttributes,
		hasCustomAttributes
	} from '$lib/stores/custom-attributes.store.svelte';
	import { onMount } from 'svelte';
	import type { Asset } from '$lib/types/resources/asset';
	import type { Tag } from '$lib/types/resources/tag';
	import {
		CASE_ASSETS_CTX,
		type CaseAssetsContext
	} from '$lib/contexts/case-assets.context.svelte';
	import {
		CASE_ACCESS_CTX,
		type CaseAccessContext
	} from '$lib/contexts/case-access.context.svelte';
	import type { UpdateCaseAssetBody } from '$lib/services/case-assets.service';
	import { CommentsService, type Comment } from '$lib/services/comments.service';
	import { cn } from '$lib/utils';
	import { normalizeTags, stringToTags, tagsToString } from '$lib/utils/tags';
	import { Tabs, TabsContent, TabsList, TabsTrigger } from '$lib/components/ui/tabs';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { toast } from '$lib/components/ui/toast';
	import { page } from '$app/state';
	import { CaseTimelineService } from '$lib/services/case-timeline.service';
	import EntityDetailHeader from '$lib/components/common/EntityDetailHeader.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import { getAssetTypeIcon } from '$lib/components/common/assets/asset-type-icon';
	import { getAssetUrl } from '../helpers';
	import CommentsTab from './comments-tab.svelte';
	import DetailsTab from './details-tab.svelte';
	import HistoryTab from './history-tab.svelte';
	import IOCTab from './ioc-tab.svelte';
	import TimelineTab from './timeline-tab.svelte';
	import VulnerabilitiesTab from './vulnerabilities-tab.svelte';
	import { VulnerabilitiesService } from '$lib/services/vulnerabilities.service';
	import {
		canReadVulnerabilities,
		vulnerabilityTabFallback
	} from '$lib/components/vulnerabilities/permissions';
	import { USER_CTX, type UserCtx } from '$lib/contexts/user-context.context.svelte';
	import SeenElsewhereBadge from '$lib/components/common/SeenElsewhereBadge.svelte';
	import { collapseTabLabels } from '$lib/actions/collapse-tab-labels';
	import { CaseAssetsService } from '$lib/services/case-assets.service';

	type EditData = {
		asset_name: string;
		asset_description: string;
		asset_ip: string;
		asset_domain: string;
		asset_type_id: number | undefined;
		analysis_status_id: number | undefined;
		asset_compromise_status_id: number | undefined;
		asset_tags: string;
	};

	let {
		assetId,
		onAfterDelete
	}: {
		assetId: number;
		onAfterDelete?: () => void;
	} = $props();

	const caseAssets = getContext<CaseAssetsContext>(CASE_ASSETS_CTX);
	const caseAccess = getContext<CaseAccessContext>(CASE_ACCESS_CTX);
	const canEdit = $derived(caseAccess?.canEdit() ?? false);
	const userCtx = getContext<UserCtx>(USER_CTX);
	// Without `vulnerabilities_read` the tab, its precount and its
	// content are dropped (the API would 403 them).
	const canReadVulns = $derived(canReadVulnerabilities(userCtx));

	const asset = $derived(caseAssets.byId[assetId]);
	const AssetTypeIcon = $derived(getAssetTypeIcon(asset?.asset_type?.asset_name));
	const isCompromised = $derived(asset?.asset_compromise_status_id === 1);
	// Component-level caseId reactive on the route param. Used by the
	// "seen elsewhere" badge below; we read it from URL state so the
	// detail view works equally well when mounted as a dialog (no
	// `case_id` prop available) and when rendered as a route.
	const caseId = $derived(Number(page.params.case_id));

	// `?tab=<value>` opens the view on that tab (e.g. links to an asset's
	// vulnerabilities). Mounted as a dialog the URL never carries `tab`.
	const URL_TABS = ['details', 'ioc', 'timeline', 'vulnerabilities', 'history', 'comments'];
	const urlTab = page.url.searchParams.get('tab');
	let activeTab = $state(urlTab !== null && URL_TABS.includes(urlTab) ? urlTab : 'details');

	type TabDef = {
		value: string;
		label: string;
		icon: typeof InfoIcon;
		/** Undefined: no counter; null: not loaded yet (hidden too). */
		count?: number | null;
		tour?: string;
	};
	const tabs = $derived.by<TabDef[]>(() => [
		{ value: 'details', label: 'Details', icon: InfoIcon },
		// Zero renders dimmed rather than hidden: "checked, none" and "not
		// loaded yet" have to look different, and these counts are the only
		// place the link totals appear.
		{ value: 'ioc', label: 'IOCs', icon: ShieldAlertIcon, count: asset?.iocs?.length ?? 0 },
		{ value: 'timeline', label: 'Timeline', icon: ClockIcon, count: timelineCount },
		...(canReadVulns
			? [
					{
						value: 'vulnerabilities',
						label: 'Vulnerabilities',
						icon: ShieldXIcon,
						count: vulnerabilityCount,
						tour: 'asset-tab-vulnerabilities'
					}
				]
			: []),
		{ value: 'history', label: 'History', icon: HistoryIcon },
		{ value: 'comments', label: 'Comments', icon: MessagesSquareIcon, count: comments.length },
		...(hasCustomAttributes.asset === true
			? [{ value: 'custom_attributes', label: 'Custom attributes', icon: WaypointsIcon }]
			: [])
	]);

	// Labels give way first, then the trailing tabs move into "More".
	let tabList = $state<HTMLElement | null>(null);
	let overflowCount = $state(0);
	const overflowTabs = $derived(overflowCount > 0 ? tabs.slice(tabs.length - overflowCount) : []);
	const activeInOverflow = $derived(overflowTabs.some((t) => t.value === activeTab));
	$effect(() => {
		if (!tabList) return;
		return collapseTabLabels(tabList, { onOverflow: (n) => (overflowCount = n) }).destroy;
	});
	$effect(() => {
		const next = vulnerabilityTabFallback(activeTab, canReadVulns, userCtx.ready);
		if (next !== activeTab) activeTab = next;
	});
	let isEditing = $state(false);
	let isSaving = $state(false);

	let currentTags = $state<Tag[]>([]);
	let comments = $state<Comment[]>([]);

	// Lightweight precount so the Timeline tab trigger can show a badge
	// without forcing the user to click the tab first. We request a single
	// page-of-one row purely for `pagination.total`. Null means "not yet
	// known"; render the tab without a number in that case.
	let timelineCount = $state<number | null>(null);

	const loadTimelineCount = async () => {
		const caseId = Number(page.params.case_id);
		if (!Number.isFinite(caseId)) return;
		const res = await CaseTimelineService.listEvents(
			caseId,
			{ asset_id: [assetId] },
			{ fetch },
			{ page: 1, per_page: 1 }
		);
		if (!res.ok || res.error || res.data === null || typeof res.data === 'string') return;
		timelineCount = res.data.pagination?.total ?? res.data.timeline?.length ?? 0;
	};

	// Same precount for the Vulnerabilities tab (findings on this asset).
	let vulnerabilityCount = $state<number | null>(null);

	const loadVulnerabilityCount = async () => {
		if (!canReadVulns) return;
		const caseId = Number(page.params.case_id);
		if (!Number.isFinite(caseId)) return;
		const res = await VulnerabilitiesService.listCase(caseId, { asset_id: assetId }, { fetch });
		if (!res.ok || res.data === null || typeof res.data !== 'object') return;
		vulnerabilityCount = res.data.findings.length;
	};

	let editData = $state<EditData>({
		asset_name: '',
		asset_description: '',
		asset_ip: '',
		asset_domain: '',
		asset_type_id: undefined,
		analysis_status_id: undefined,
		asset_compromise_status_id: undefined,
		asset_tags: ''
	});

	const syncTagsFromAsset = (currentAsset: Asset | undefined) => {
		currentTags = normalizeTags(currentAsset?.asset_tags);
	};

	const resetEditData = (currentAsset: Asset) => {
		editData = {
			asset_name: currentAsset.asset_name,
			asset_description: currentAsset.asset_description || '',
			asset_ip: currentAsset.asset_ip || '',
			asset_domain: currentAsset.asset_domain || '',
			asset_type_id: currentAsset.asset_type_id ?? currentAsset.asset_type?.asset_id,
			analysis_status_id: currentAsset.analysis_status_id ?? currentAsset.analysis_status?.id,
			asset_compromise_status_id: currentAsset.asset_compromise_status_id,
			asset_tags: currentAsset.asset_tags || ''
		};
	};

	const loadComments = async () => {
		if (!asset) return;
		const res = await CommentsService.list('assets', asset.asset_id);

		const data = res.data;
		comments = data && typeof data === 'object' && Array.isArray(data.data) ? data.data : [];
	};

	const loadAsset = async () => {
		await caseAssets.getAsset(assetId, { fetch });
		await loadComments();
		syncTagsFromAsset(caseAssets.byId[assetId]);
	};

	const handleUpdateEditData = (field: string, value: string | number | Tag[]) => {
		if (field === 'asset_tags') {
			if (Array.isArray(value)) {
				currentTags = [...value];
				editData.asset_tags = tagsToString(value);
			} else if (typeof value === 'string') {
				currentTags = stringToTags(value);
				editData.asset_tags = value;
			}
			return;
		}

		if (field === 'asset_type_id') {
			editData.asset_type_id = typeof value === 'number' ? value : undefined;
			return;
		}

		if (field === 'analysis_status_id') {
			editData.analysis_status_id = typeof value === 'number' ? value : undefined;
			return;
		}

		if (field === 'asset_compromise_status_id') {
			editData.asset_compromise_status_id = typeof value === 'number' ? value : undefined;
			return;
		}

		if (field === 'asset_name' && typeof value === 'string') {
			editData.asset_name = value;
			return;
		}

		if (field === 'asset_description' && typeof value === 'string') {
			editData.asset_description = value;
			return;
		}

		if (field === 'asset_ip' && typeof value === 'string') {
			editData.asset_ip = value;
			return;
		}

		if (field === 'asset_domain' && typeof value === 'string') {
			editData.asset_domain = value;
		}
	};

	const startEditing = () => {
		if (!asset) return;
		syncTagsFromAsset(asset);
		resetEditData(asset);
		// Edit lives in the header strip now, so it can be hit from any tab —
		// send the user to the form they just asked for.
		activeTab = 'details';
		isEditing = true;
	};

	const cancelEditing = () => {
		if (asset) {
			syncTagsFromAsset(asset);
			resetEditData(asset);
		}
		isEditing = false;
	};

	const saveChanges = async () => {
		if (!asset) return;

		isSaving = true;

		try {
			const payload: UpdateCaseAssetBody = {
				asset_name: editData.asset_name,
				asset_description: editData.asset_description,
				asset_ip: editData.asset_ip,
				asset_domain: editData.asset_domain,
				asset_type_id: editData.asset_type_id,
				analysis_status_id: editData.analysis_status_id,
				asset_compromise_status_id: editData.asset_compromise_status_id,
				asset_tags: tagsToString(currentTags)
			};

			const updated = await caseAssets.patchAsset(assetId, payload, { fetch });

			if (!updated) throw new Error('Failed to update asset');

			syncTagsFromAsset(updated);
			isEditing = false;

			toast({
				title: 'Asset updated',
				description: 'Asset details have been successfully updated.',
				variant: 'success'
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unknown error';
			toast({
				title: 'Update failed',
				description: `There was a problem updating the asset. Error: ${message}`,
				variant: 'destructive'
			});
		} finally {
			isSaving = false;
		}
	};

	const handleAssetDeleted = async () => {
		if (!(await caseAssets.removeAsset(assetId, { fetch }))) {
			toast({
				title: 'Failed to delete asset',
				description: caseAssets.mutation.error ?? 'The asset is still in this case.',
				variant: 'destructive'
			});

			return;
		}

		toast({ title: 'Asset deleted', variant: 'success' });
		onAfterDelete?.();
	};

	// Re-fetch whenever the assetId prop changes (covers route param changes
	// and dialog reuse where the same component instance switches assets).
	// Only on that: getAsset reads byId[assetId], so a tracked load re-ran
	// when a delete dropped the asset from the store, fetched it again
	// mid-DELETE and put it back, and every tab re-fetched a deleted asset.
	$effect(() => {
		void assetId;
		untrack(() => {
			loadAsset();
			timelineCount = null;
			void loadTimelineCount();
		});
	});

	// Separate from the effect above so permissions landing after mount
	// fetch the precount without reloading the asset.
	$effect(() => {
		void assetId;
		vulnerabilityCount = null;
		if (canReadVulns) void loadVulnerabilityCount();
	});

	onMount(() => {
		void ensureHasCustomAttributes('asset');
	});
</script>

{#if asset?.asset_id}
	<div in:fade={{ duration: 150 }} class="flex h-full min-h-0 flex-col">
		<div class="flex h-full min-h-0 flex-col overflow-hidden">
			<EntityDetailHeader
				Icon={AssetTypeIcon}
				title={asset.asset_name}
				subtitle={`${asset.asset_type?.asset_name ?? 'Unknown type'} · #${asset.asset_id}`}
				accent={isCompromised ? 'danger' : 'none'}
				{isEditing}
				{isSaving}
				{canEdit}
				editLabel="Edit Asset"
				onStartEditing={startEditing}
				onCancelEditing={cancelEditing}
				onSaveChanges={saveChanges}
				onDelete={handleAssetDeleted}
				deletePrompt={`Are you sure you want to delete the asset "${asset.asset_name}"? This action cannot be undone.`}
				shareUrl={getAssetUrl(asset.case_id, String(asset.asset_id))}
				hookType="asset"
				{caseId}
				objectId={asset.asset_id}
			>
				{#snippet badges()}
					{#if isCompromised}
						<Badge variant="compromised" class="px-2 py-0 text-2xs">Compromised</Badge>
					{/if}
				{/snippet}
			</EntityDetailHeader>

			<div class="flex min-h-0 flex-1 flex-col p-0">
				<Tabs bind:value={activeTab} class="flex min-h-0 flex-1 flex-col">
					<!--
					  VISUAL TEST (lighter chrome): keeps `border-b` — the active
					  tab's underline needs a baseline to sit on — but drops the
					  `bg-muted/20` tint, so this is a rule instead of a band.
					-->
					<div class="flex shrink-0 items-center border-b">
						<TabsList
							bind:ref={tabList}
							class="h-auto min-w-0 flex-1 justify-start overflow-hidden rounded-none border-0 bg-transparent p-0"
						>
							{#each tabs as t (t.value)}
								{@const Icon = t.icon}
								<TabsTrigger
									value={t.value}
									title={t.label}
									aria-label={t.label}
									data-tour={t.tour}
									class="relative flex shrink-0 items-center gap-2 rounded-none px-4 py-3 transition-colors hover:bg-muted/40 data-[state=active]:border-b-2 data-[state=active]:border-primary data-[state=active]:bg-background/80"
								>
									<Icon class="h-4 w-4 shrink-0" />
									<span data-tab-label>{t.label}</span>
									{#if t.count !== undefined && t.count !== null}
										<span
											class={cn(
												'inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1.5 text-[10px] leading-none text-muted-foreground transition-colors',
												t.count === 0 && 'opacity-40'
											)}
										>
											{t.count}
										</span>
									{/if}
								</TabsTrigger>
							{/each}
						</TabsList>

						<!--
						  Tabs that no longer fit even as icons. While the active
						  tab sits in the menu, the trigger shows its icon and the
						  active underline, so the current view stays visible.
						-->
						{#if overflowTabs.length}
							<DropdownMenu.Root>
								<DropdownMenu.Trigger
									class={cn(
										'flex shrink-0 items-center gap-1 self-stretch px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground',
										activeInOverflow && 'border-b-2 border-primary text-foreground'
									)}
									aria-label="More tabs"
									title="More tabs"
									data-testid="asset-tabs-more"
								>
									{#if activeInOverflow}
										{@const current = overflowTabs.find((t) => t.value === activeTab)}
										{#if current}
											{@const CurrentIcon = current.icon}
											<CurrentIcon class="h-4 w-4 shrink-0" />
										{/if}
									{:else}
										<MoreHorizontalIcon class="h-4 w-4" />
									{/if}
									<ChevronDownIcon class="h-3 w-3" />
								</DropdownMenu.Trigger>
								<DropdownMenu.Content align="end" class="min-w-[180px]">
									{#each overflowTabs as t (t.value)}
										{@const Icon = t.icon}
										<DropdownMenu.Item
											onclick={() => (activeTab = t.value)}
											class={cn('gap-2', activeTab === t.value && 'bg-accent font-medium')}
										>
											<Icon class="h-4 w-4 shrink-0" />
											<span class="flex-1">{t.label}</span>
											{#if t.count !== undefined && t.count !== null}
												<span class="text-2xs tabular-nums text-muted-foreground">{t.count}</span>
											{/if}
										</DropdownMenu.Item>
									{/each}
								</DropdownMenu.Content>
							</DropdownMenu.Root>
						{/if}

						<!--
						  Cross-case pivot. Lights up when this asset (name +
						  type, same customer) has been seen on another case
						  the analyst can read; clicking the badge opens a
						  popover with the matching case list.

						  Beside the tabs, not over them: the tabs are left-aligned,
						  so the badge appearing asynchronously shifts nothing.
						  When the row runs short, the tab labels give way one at
						  a time from the last tab (icon + count, name in the
						  tooltip), then the trailing tabs move into "More", so
						  it never clips.
						-->
						<div class="shrink-0 px-4">
							<SeenElsewhereBadge
								objectLabel="asset"
								objectId={asset.asset_id}
								load={async () => {
									const res = await CaseAssetsService.listOtherCaseLinks(caseId, asset.asset_id);
									return res.ok && Array.isArray(res.data) ? res.data : null;
								}}
							/>
						</div>
					</div>

					<!--
					  No padding here: the Details tab opens on a full-bleed field
					  board that must reach both pane edges. Tabs that render
					  ordinary content bring their own padding.
					-->
					<div class="min-h-0 flex-1 overflow-y-auto">
						<TabsContent value="details" class="mt-0 min-h-full">
							<DetailsTab
								{asset}
								{isEditing}
								{editData}
								onUpdateEditData={handleUpdateEditData}
								{currentTags}
							/>
						</TabsContent>

						<TabsContent value="ioc" class="mt-0 p-4">
							<IOCTab bind:asset={caseAssets.byId[assetId]} />
						</TabsContent>

						<TabsContent value="timeline" class="mt-0 p-4">
							<TimelineTab {assetId} onCountChange={(c) => (timelineCount = c)} />
						</TabsContent>

						{#if canReadVulns}
							<TabsContent value="vulnerabilities" class="mt-0 p-4">
								<VulnerabilitiesTab {assetId} onCountChange={(c) => (vulnerabilityCount = c)} />
							</TabsContent>
						{/if}

						<TabsContent value="history" class="mt-0 p-4">
							<HistoryTab {asset} />
						</TabsContent>

						<TabsContent value="comments" class="mt-0 p-4">
							<CommentsTab {asset} {caseId} onRefresh={() => loadComments()} />
						</TabsContent>

						{#if hasCustomAttributes.asset === true}
							<TabsContent value="custom_attributes" class="mt-0 p-4">
								<CustomAttributesTabWrapper
									objectType="asset"
									objectId={asset.asset_id}
									existing={(asset.custom_attributes ?? null) as Record<
										string,
										Record<string, unknown>
									> | null}
									{canEdit}
									onSave={async (values) => {
										const updated = await caseAssets.patchAsset(
											assetId,
											{ custom_attributes: values },
											{ fetch }
										);
										if (!updated) throw new Error('Failed to update asset');
									}}
								/>
							</TabsContent>
						{/if}
					</div>
				</Tabs>
			</div>
		</div>
	</div>
{:else}
	<div in:fade class="flex h-full flex-col items-center justify-center text-center">
		<SearchIcon class="mb-4 h-16 w-16 text-muted-foreground/50" />

		<h2 class="mb-2 text-xl font-semibold text-muted-foreground">Asset Not Found</h2>

		<p class="text-muted-foreground">
			The asset with ID #{assetId} could not be found or loaded.
		</p>
	</div>
{/if}
