<script lang="ts">
	import { getContext, onMount, untrack } from 'svelte';
	import * as Dialog from '$lib/components/ui/dialog';
	import Button from '$lib/components/ui/button/button.svelte';
	import Input from '$lib/components/ui/input/input.svelte';
	import Label from '$lib/components/ui/label/label.svelte';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import SearchSelect, {
		type SelectOption
	} from '$lib/components/common/selects/SearchSelect.svelte';
	import { SegmentedSelect, type SegmentedSelectOption } from '$lib/components/ui/segmented-select';
	import TagInput from '$lib/components/common/tag/TagInput.svelte';
	import {
		CASE_TEMPLATES_CTX,
		type CaseTemplatesContext
	} from '$lib/contexts/case-templates.context.svelte';
	import { AlertClustersService } from '$lib/services/alert-clusters.service';
	import { AlertService } from '$lib/services/alerts.service';
	import { CaseService } from '$lib/services/case.service';
	import type { Alert } from '$lib/types/resources/alert';
	import type { AlertCluster } from '$lib/types/resources/alert-cluster';
	import type { Case } from '$lib/types/resources/case';
	import { BULK_REQUEST_CONCURRENCY, mapWithConcurrency } from '$lib/utils/concurrency';
	import { groupImportableObservables, type ImportGroup } from '../../alerts/helpers/alerts-merge';

	// The dialog collects everything the caller needs to hit either
	// `POST /api/v2/alert-clusters/{id}/escalate` (new case) or
	// `POST /api/v2/alert-clusters/{id}/merge` (existing case). Bodies are
	// shaped for those two endpoints — the parent handler picks which
	// service call to fire based on `mode`. An absent import list means
	// every IOC/asset of the cluster's alerts.
	export type AlertClusterEscalatePayload =
		| {
				mode: 'new';
				case_title: string;
				template_id: number | null;
				note: string;
				case_tags: string;
				import_as_event: boolean;
				iocs_import_list?: string[];
				assets_import_list?: string[];
		  }
		| {
				mode: 'existing';
				target_case_id: number;
				note: string;
				case_tags: string;
				import_as_event: boolean;
				iocs_import_list?: string[];
				assets_import_list?: string[];
		  };

	type Props = {
		open: boolean;
		alertClusterId: number;
		alertClusterTitle: string;
		alertClusterDescription: string;
		alertClusterCustomerId: number | null;
		onClose: () => void;
		onConfirm: (payload: AlertClusterEscalatePayload) => void;
	};

	let {
		open = $bindable(),
		alertClusterId,
		alertClusterTitle,
		alertClusterDescription,
		alertClusterCustomerId,
		onClose,
		onConfirm
	}: Props = $props();

	const caseTemplates = getContext<CaseTemplatesContext>(CASE_TEMPLATES_CTX);

	type Mode = 'new' | 'existing';
	let mode = $state<Mode>('new');
	let targetCaseId = $state('');
	let caseTitle = $state('');
	let caseTemplateId = $state('');
	let note = $state('');
	let tags = $state('');
	let importAsEvent = $state(true);

	// Existing-case list is fetched lazily on dialog open. Scoped to the
	// alert cluster's customer so analysts can't accidentally merge a tenant's
	// alert cluster into another tenant's case (the backend also enforces this,
	// but filtering the picker prevents 400s at submit time).
	let cases = $state<Case[]>([]);
	let loadingCases = $state(false);

	const modeOptions = $derived.by<SegmentedSelectOption[]>(() => [
		{ value: 'new', label: 'Escalate into a new case' },
		{ value: 'existing', label: 'Merge into existing case' }
	]);

	const caseOptions = $derived.by<SelectOption[]>(() =>
		cases.map((c) => ({ value: String(c.case_id), label: c.case_name }))
	);

	const caseTemplateOptions = $derived.by<SelectOption[]>(() =>
		caseTemplates.caseTemplates.map((t) => ({
			value: String(t.id),
			label: t.display_name || t.name
		}))
	);

	// --- IOCs / assets to import ---
	type ImportKind = 'iocs' | 'assets';

	let importGroups = $state<Record<ImportKind, ImportGroup[]>>({ iocs: [], assets: [] });
	let selectedImportKeys = $state<Record<ImportKind, string[]>>({ iocs: [], assets: [] });
	let importLoading = $state(false);
	let importError = $state<string | null>(null);
	let importSeq = 0;

	// Read on open rather than taken from the page, which may have loaded
	// before more alerts joined the cluster.
	const loadImportables = async () => {
		const seq = ++importSeq;
		importLoading = true;
		importError = null;
		importGroups = { iocs: [], assets: [] };
		selectedImportKeys = { iocs: [], assets: [] };
		try {
			const clusterRes = await AlertClustersService.get(alertClusterId);
			if (!clusterRes.ok || !clusterRes.data || typeof clusterRes.data !== 'object') {
				throw new Error(clusterRes.error?.message ?? 'Failed to load the alert cluster');
			}
			const alertIds = (clusterRes.data as AlertCluster).alert_ids ?? [];
			const responses = await mapWithConcurrency(alertIds, BULK_REQUEST_CONCURRENCY, (id) =>
				AlertService.get(id)
			);
			if (seq !== importSeq) return;
			const loaded = responses
				.map((res) => (res.ok ? res.data : null))
				.filter((data): data is Alert => typeof data === 'object' && data !== null);
			if (loaded.length !== responses.length) {
				const failed = responses.find((res) => !res.ok);
				throw new Error(failed?.error?.message ?? 'Failed to load alerts');
			}
			const groups = groupImportableObservables(loaded);
			importGroups = groups;
			selectedImportKeys = {
				iocs: groups.iocs.map((g) => g.key),
				assets: groups.assets.map((g) => g.key)
			};
		} catch (e) {
			if (seq !== importSeq) return;
			importError = e instanceof Error ? e.message : String(e);
		} finally {
			if (seq === importSeq) importLoading = false;
		}
	};

	const toggleImport = (kind: ImportKind, key: string, checked: boolean) => {
		const current = selectedImportKeys[kind];
		selectedImportKeys[kind] = checked ? [...current, key] : current.filter((k) => k !== key);
	};

	const setAllImports = (kind: ImportKind, checked: boolean) => {
		selectedImportKeys[kind] = checked ? importGroups[kind].map((g) => g.key) : [];
	};

	// `undefined` leaves it to the server to import everything: when the
	// alerts could not be loaded, and when nothing was left out, so alerts
	// joining the cluster while the dialog is open are imported too.
	const getImportList = (kind: ImportKind): string[] | undefined => {
		if (importError) return undefined;
		const selected = new Set(selectedImportKeys[kind]);
		if (importGroups[kind].every((g) => selected.has(g.key))) return undefined;
		return importGroups[kind].filter((g) => selected.has(g.key)).flatMap((g) => g.uuids);
	};

	// ---

	const getTitle = () =>
		mode === 'existing'
			? 'Merge alert cluster into an existing case'
			: 'Escalate alert cluster to a new case';

	const resetForm = () => {
		mode = 'new';
		targetCaseId = '';
		caseTitle = alertClusterTitle;
		caseTemplateId = '';
		note = alertClusterDescription ?? '';
		tags = '';
		importAsEvent = true;
	};

	const loadCases = async () => {
		loadingCases = true;
		try {
			const params: Record<string, unknown> = { per_page: 200 };
			if (alertClusterCustomerId != null) params.case_customer_id = alertClusterCustomerId;
			const res = await CaseService.list(params);
			if (res.ok && res.data && typeof res.data === 'object') {
				const body = res.data as { data?: Case[] };
				cases = Array.isArray(body.data) ? body.data : [];
			} else {
				cases = [];
			}
		} finally {
			loadingCases = false;
		}
	};

	// Fire once per open→true transition. `$effect` re-runs on any reactive
	// read inside its body, so calling `loadCases()` (which mutates
	// `cases`/`loadingCases`) directly here caused an infinite fetch loop —
	// the mutations extended the tracking scope through the function call
	// and every fetch resolution retriggered the effect. `untrack()` scopes
	// the resetForm+load work outside the reactive graph so we only re-fire
	// when `open` actually flips. `lastOpen` prevents re-firing when other
	// prop reads (unlikely, but the `alert cluster*` props are captured on read)
	// happen while the dialog is open.
	let lastOpen = false;
	$effect(() => {
		if (open && !lastOpen) {
			lastOpen = true;
			untrack(() => {
				resetForm();
				void loadCases();
				// The app layout loads the templates once; pick up any
				// added from Settings since.
				void caseTemplates.refresh();
				void loadImportables();
			});
		} else if (!open) {
			lastOpen = false;
		}
	});

	onMount(async () => {});
</script>

{#snippet importList(kind: ImportKind, title: string)}
	{@const groups = importGroups[kind]}
	{@const selected = selectedImportKeys[kind]}
	<div class="flex flex-col gap-1.5">
		<div class="flex items-center justify-between gap-2">
			<span class="text-sm text-muted-foreground">
				{title} ({selected.length}/{groups.length})
			</span>
			{#if groups.length > 0}
				<div class="flex gap-1">
					<Button variant="ghost" size="xs" onclick={() => setAllImports(kind, true)}>All</Button>
					<Button variant="ghost" size="xs" onclick={() => setAllImports(kind, false)}>None</Button>
				</div>
			{/if}
		</div>

		<div class="max-h-48 overflow-auto rounded-md border bg-background">
			{#if groups.length === 0}
				<div class="p-3 text-sm text-muted-foreground">
					No {title} on the alerts of this cluster.
				</div>
			{:else}
				<ul class="py-1">
					{#each groups as group, index (group.key)}
						{@const id = `cluster-import-${kind}-${index}`}
						<li class="flex items-center gap-2 px-3 py-1.5">
							<Checkbox
								{id}
								checked={selected.includes(group.key)}
								onCheckedChange={(checked) => toggleImport(kind, group.key, checked === true)}
							/>
							<Label for={id} class="flex min-w-0 flex-1 flex-col text-sm font-normal">
								<span class="truncate font-mono" title={group.label}>{group.label}</span>
								{#if group.detail || group.uuids.length > 1}
									<span class="truncate text-xs text-muted-foreground">
										{group.detail}{#if group.uuids.length > 1}{group.detail ? ' · ' : ''}on {group
												.uuids.length} alerts{/if}
									</span>
								{/if}
							</Label>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>
{/snippet}

<Dialog.Root
	bind:open
	onOpenChange={(nextOpen) => {
		if (!nextOpen) onClose();
	}}
>
	<Dialog.Content class="flex max-h-[80vh] max-w-[820px] flex-col p-0">
		<Dialog.Header class="border-b px-6 py-4">
			<Dialog.Title class="text-base font-medium">{getTitle()}</Dialog.Title>
		</Dialog.Header>

		<div class="flex-1 overflow-auto px-6 py-5">
			<div class="space-y-5">
				<div class="space-y-2">
					<Label class="text-sm font-medium">Destination</Label>
					<SegmentedSelect
						options={modeOptions}
						value={mode}
						onChange={(v) => (mode = v as Mode)}
					/>
				</div>

				{#if mode === 'new'}
					<div class="space-y-2">
						<p class="text-sm text-muted-foreground">
							A new case will be created from this cluster. Every alert on the alert cluster is
							linked to the new case along with the IOCs and assets selected below.
						</p>
					</div>
					<div class="space-y-2">
						<Label for="cluster-escalate-case-title" class="block text-sm font-medium">
							New case title *
						</Label>
						<Input id="cluster-escalate-case-title" bind:value={caseTitle} />
					</div>
					<div class="space-y-2">
						<Label class="block text-sm font-medium">Select case template</Label>
						<SearchSelect
							value={caseTemplateId}
							options={caseTemplateOptions}
							placeholder="Select a template"
							searchPlaceholder="Search template..."
							onChange={(value) => (caseTemplateId = value as string)}
						/>
					</div>
				{:else}
					<div class="space-y-2">
						<p class="text-sm text-muted-foreground">
							Merge every alert on this alert cluster into the selected case, along with the IOCs
							and assets selected below. IOCs and assets are deduped against what the case already
							holds.
						</p>
					</div>
					<div class="space-y-2">
						<Label class="block text-sm font-medium">Existing case *</Label>
						<SearchSelect
							value={targetCaseId}
							options={caseOptions}
							placeholder={loadingCases ? 'Loading cases…' : 'Select a case'}
							searchPlaceholder="Search case..."
							onChange={(value) => (targetCaseId = value as string)}
						/>
					</div>
				{/if}

				<div class="space-y-2">
					<Label class="block text-sm font-medium">IOCs and assets to import</Label>

					{#if importLoading}
						<p class="text-sm text-muted-foreground">Loading IOCs and assets…</p>
					{:else if importError}
						<p class="text-sm text-destructive">
							{importError} — every IOC and asset of the alerts will be imported.
						</p>
					{:else}
						<div class="grid gap-4 md:grid-cols-2">
							{@render importList('iocs', 'IOCs')}
							{@render importList('assets', 'Assets')}
						</div>
					{/if}
				</div>

				<div class="space-y-2">
					<Label for="cluster-escalate-note" class="block text-sm font-medium">
						Escalation note
					</Label>
					<textarea
						id="cluster-escalate-note"
						class="min-h-28 w-full rounded-md border bg-background px-3 py-2 text-sm outline-none ring-0 placeholder:text-muted-foreground focus:border-ring"
						bind:value={note}
					></textarea>
				</div>

				<div class="space-y-2">
					<Label for="cluster-escalate-tags" class="block text-sm font-medium">Case tags</Label>
					<TagInput bind:tags outputFormat="string" placeholder="Add tags..." maxTags={20} />
				</div>

				<div class="flex items-center gap-2">
					<Checkbox
						id="cluster-escalate-add-event"
						checked={importAsEvent}
						onCheckedChange={(checked) => (importAsEvent = checked === true)}
					/>
					<Label for="cluster-escalate-add-event" class="text-sm font-normal">
						Add alerts as events in the case timeline
					</Label>
				</div>
			</div>
		</div>

		<div class="flex items-center justify-end gap-2 border-t px-6 py-4">
			<Button
				variant="outline"
				onclick={() => {
					open = false;
					onClose();
				}}
			>
				Cancel
			</Button>

			<Button
				onclick={() => {
					if (mode === 'new') {
						onConfirm({
							mode: 'new',
							case_title: caseTitle.trim(),
							template_id: caseTemplateId ? Number(caseTemplateId) : null,
							note,
							case_tags: tags,
							import_as_event: importAsEvent,
							iocs_import_list: getImportList('iocs'),
							assets_import_list: getImportList('assets')
						});
					} else {
						onConfirm({
							mode: 'existing',
							target_case_id: Number(targetCaseId),
							note,
							case_tags: tags,
							import_as_event: importAsEvent,
							iocs_import_list: getImportList('iocs'),
							assets_import_list: getImportList('assets')
						});
					}
				}}
				disabled={importLoading ||
					(mode === 'new' && caseTitle.trim().length === 0) ||
					(mode === 'existing' && targetCaseId === '')}
			>
				{mode === 'existing' ? 'Merge' : 'Escalate'}
			</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>
