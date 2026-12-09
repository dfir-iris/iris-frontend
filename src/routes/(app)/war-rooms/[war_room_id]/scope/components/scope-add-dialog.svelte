<!--
  "Add asset" / "Add IOC" — create one object in several attached cases at
  once (each case is written through the regular case create path, so
  hooks and history fire), or without any case: an IOC kept by the war
  room itself, an asset created in the Assets Manager for a customer and
  attached to the scope. Parking it in the war-room staging inbox is
  always an explicit choice.
-->
<script lang="ts">
	import { caseNameWithoutNumber } from '$lib/utils/case-name';
	import { untrack } from 'svelte';
	import { Bug, Inbox, Loader2, Plus, Server } from 'lucide-svelte';
	import { Button } from '$lib/components/ui/button';
	import { Textarea } from '$lib/components/ui/textarea';
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle
	} from '$lib/components/ui/dialog';
	import { toast } from '$lib/components/ui/toast';
	import SearchSelect from '$lib/components/common/selects/SearchSelect.svelte';
	import AssetFlagChip from '$lib/components/common/assets/AssetFlagChip.svelte';
	import type { RequestResponse } from '$lib/services/api.service';
	import type { AssetFlag } from '$lib/services/asset-flags.service';
	import type { AssetType } from '$lib/services/asset-types.service';
	import type { AnalysisStatusItem } from '$lib/services/analysis-status.service';
	import { CustomersService } from '$lib/services/customers.service';
	import type { IocType } from '$lib/services/ioc-types.service';
	import type { TlpItem } from '$lib/services/tlp.service';
	import {
		WarRoomScopeService,
		type ScopeAssetInput,
		type ScopeCase,
		type ScopeCustomer
	} from '$lib/services/war-room-scope.service';
	import { SCOPE_MAX_TARGET_CASES } from '$lib/services/war-room-scope-batches';
	import ScopeAssetFields from './scope-asset-fields.svelte';
	import ScopeIocFields from './scope-ioc-fields.svelte';
	import ScopeCasePicker from './scope-case-picker.svelte';
	import ScopeCustomerWarning from './scope-customer-warning.svelte';
	import ScopeOutcomes from './scope-outcomes.svelte';
	import {
		assetFormToInput,
		assetFormValid,
		distinctCustomers,
		emptyAssetForm,
		emptyIocForm,
		errorMessage,
		iocFormToInput,
		iocFormValid,
		outcomesFailed,
		summariseOutcomes,
		type AssetForm,
		type IocForm,
		type ScopeOutcome
	} from './helpers';

	/** `room`: an IOC of the war room; `registry`: an Assets Manager asset of a customer. */
	export type AddTarget = 'cases' | 'room' | 'registry';

	type Props = {
		open: boolean;
		kind: 'asset' | 'ioc';
		warRoomId: number;
		cases: ScopeCase[];
		flags: AssetFlag[];
		assetTypes: AssetType[];
		analysisStatuses: AnalysisStatusItem[];
		iocTypes: IocType[];
		tlps: TlpItem[];
		/** Assets can be created in the Assets Manager (registry read + write). */
		canCreateRegistry?: boolean;
		/** Customers already in the scope, offered first. */
		scopeCustomers?: ScopeCustomer[];
		/** Every customer can be listed (`customers_read`). */
		canListCustomers?: boolean;
		onDone?: (target: AddTarget) => void;
		onStaged?: () => void;
	};

	let {
		open = $bindable(),
		kind,
		warRoomId,
		cases,
		flags,
		assetTypes,
		analysisStatuses,
		iocTypes,
		tlps,
		canCreateRegistry = false,
		scopeCustomers = [],
		canListCustomers = false,
		onDone,
		onStaged
	}: Props = $props();

	const MAX_REASON = 4000;
	const MAX_NOTE = 2000;

	let assetForm = $state<AssetForm>(emptyAssetForm());
	let iocForm = $state<IocForm>(emptyIocForm());
	let target = $state<AddTarget>('cases');
	let selected = $state<number[]>([]);
	let flagIds = $state<number[]>([]);
	let flagReason = $state('');
	let customerId = $state('');
	let note = $state('');
	let submitting = $state(false);
	let outcomes = $state<ScopeOutcome[] | null>(null);

	// Every customer, read once when an Assets Manager asset is first
	// created; without the permission, the customers of the scope only.
	let allCustomers = $state<ScopeCustomer[] | null>(null);
	let loadingCustomers = $state(false);
	const loadAllCustomers = async () => {
		if (allCustomers !== null || loadingCustomers || !canListCustomers) return;
		loadingCustomers = true;
		const res = await CustomersService.list();
		allCustomers = res.ok
			? res.data.map((c) => ({ customer_id: c.customer_id, customer_name: c.customer_name }))
			: [];
		loadingCustomers = false;
	};

	const customerOptions = $derived(
		[
			...new Map(
				[...scopeCustomers, ...(allCustomers ?? [])].map((c) => [c.customer_id, c.customer_name])
			)
		]
			.sort((a, b) => a[1].localeCompare(b[1]))
			.map(([id, name]) => ({ value: String(id), label: name }))
	);

	const pickTarget = (next: AddTarget) => {
		target = next;
		if (next === 'registry') {
			void loadAllCustomers();
			if (customerId === '' && scopeCustomers.length === 1) {
				customerId = String(scopeCustomers[0].customer_id);
			}
		}
	};

	$effect(() => {
		if (open) {
			untrack(() => {
				assetForm = emptyAssetForm();
				iocForm = emptyIocForm();
				selected = cases.length === 1 ? [cases[0].case_id] : [];
				flagIds = [];
				flagReason = '';
				customerId = '';
				note = '';
				outcomes = null;
				submitting = false;
				// Without any attached case, straight to what works without one.
				const caseless: AddTarget = kind === 'ioc' ? 'room' : 'registry';
				pickTarget(
					cases.length === 0 && (kind === 'ioc' || canCreateRegistry) ? caseless : 'cases'
				);
			});
		}
	});

	const isAsset = $derived(kind === 'asset');
	const targets = $derived<{ value: AddTarget; label: string }[]>(
		isAsset
			? canCreateRegistry
				? [
						{ value: 'cases', label: 'In cases' },
						{ value: 'registry', label: 'Assets Manager (no case)' }
					]
				: []
			: [
					{ value: 'cases', label: 'In cases' },
					{ value: 'room', label: 'War room only (no case)' }
				]
	);
	const inCases = $derived(target === 'cases');
	const pickedFlags = $derived(flags.filter((f) => flagIds.includes(f.id)));
	const reasonRequired = $derived(pickedFlags.some((f) => f.requires_reason));
	const formValid = $derived(isAsset ? assetFormValid(assetForm) : iocFormValid(iocForm));
	const reasonMissing = $derived(inCases && isAsset && reasonRequired && !flagReason.trim());
	// A flag that needs a decision cannot be picked at creation time:
	// set it afterwards from the table, where a decision can be linked.
	const pickableFlags = $derived(flags.filter((f) => !f.requires_decision));

	const toggleFlag = (id: number) => {
		flagIds = flagIds.includes(id) ? flagIds.filter((x) => x !== id) : [...flagIds, id];
	};
	const customers = $derived.by(() => {
		const picked = new Set(selected);
		return distinctCustomers(cases.filter((c) => picked.has(c.case_id)));
	});
	// Creating fans out in batches; a staged object keeps its proposed
	// targets in one row, capped by the server.
	const tooManyToStage = $derived(inCases && selected.length > SCOPE_MAX_TARGET_CASES);
	const caseNames = $derived(
		Object.fromEntries(cases.map((c) => [c.case_id, caseNameWithoutNumber(c.case_name)]))
	);
	const noteTooLong = $derived(note.length > MAX_NOTE);
	const canSubmit = $derived(
		formValid &&
			!reasonMissing &&
			(target === 'cases'
				? selected.length > 0
				: target === 'registry'
					? customerId !== '' && !noteTooLong
					: true)
	);
	const label = $derived(
		isAsset ? assetForm.asset_name.trim() || 'Asset' : iocForm.ioc_value.trim() || 'IOC'
	);

	/** The server message, plus its per-field details when it sent some. */
	const refusal = (res: RequestResponse<unknown>): string => {
		const message = errorMessage(res, 'The server refused the request.');
		const body = res.data as { data?: unknown } | string | null;
		const details = body && typeof body === 'object' ? body.data : null;
		if (!details || typeof details !== 'object' || Array.isArray(details)) return message;
		const fields = Object.entries(details as Record<string, unknown>).map(
			([field, value]) => `${field}: ${[value].flat().join(', ')}`
		);
		return fields.length ? `${message} — ${fields.join('; ')}` : message;
	};

	const submitToCases = async () => {
		const reason = flagReason.trim();
		const res = isAsset
			? await WarRoomScopeService.createAsset(warRoomId, {
					asset: assetFormToInput(assetForm),
					case_ids: [...selected],
					...(flagIds.length ? { flag_ids: [...flagIds] } : {}),
					...(flagIds.length && reason ? { flag_reason: reason } : {})
				})
			: await WarRoomScopeService.createIoc(warRoomId, {
					ioc: iocFormToInput(iocForm),
					case_ids: [...selected]
				});

		if (!res.ok || !res.data || typeof res.data === 'string') {
			toast({
				title: isAsset ? 'Could not add the asset' : 'Could not add the IOC',
				description: errorMessage(res, 'The server refused the request.'),
				variant: 'destructive'
			});
			return;
		}

		const rows: ScopeOutcome[] = res.data.results.map((r) => ({
			case_id: r.case_id,
			status: r.status,
			label,
			message: r.message
		}));

		if (!outcomesFailed(rows)) {
			toast({
				title: isAsset ? 'Asset added' : 'IOC added',
				description: summariseOutcomes(rows),
				variant: 'success'
			});
			open = false;
			onDone?.('cases');
			return;
		}
		outcomes = rows;
	};

	const submitToRoom = async () => {
		const res = await WarRoomScopeService.createRoomIoc(warRoomId, iocFormToInput(iocForm));
		if (!res.ok || !res.data || typeof res.data === 'string') {
			toast({
				title: 'Could not add the IOC',
				description: errorMessage(res, 'The server refused the request.'),
				variant: 'destructive'
			});
			return;
		}
		const created = res.data.status === 'created';
		toast({
			title: created ? 'IOC added to the war room' : 'The war room already holds this IOC',
			description: res.data.room_ioc.ioc_value,
			variant: created ? 'success' : 'default'
		});
		open = false;
		onDone?.('room');
	};

	// The Assets Manager has no compromise / analysis status.
	const registryAsset = (): ScopeAssetInput => {
		const asset = assetFormToInput(assetForm);
		delete asset.asset_compromise_status_id;
		delete asset.analysis_status_id;
		return asset;
	};

	const submitToRegistry = async () => {
		const trimmedNote = note.trim();
		const res = await WarRoomScopeService.createRegistryAsset(warRoomId, {
			customer_id: Number(customerId),
			asset: registryAsset(),
			...(trimmedNote ? { note: trimmedNote } : {})
		});
		if (!res.ok || !res.data || typeof res.data === 'string') {
			// A 403 is already reported by the API layer.
			if (res.status !== 403) {
				toast({
					title: 'Could not add the asset',
					description: refusal(res),
					variant: 'destructive'
				});
			}
			return;
		}
		const customer = customerOptions.find((o) => o.value === customerId)?.label ?? 'the customer';
		const { asset, attachment } = res.data;
		toast({
			title:
				attachment === 'existing'
					? 'Already in scope'
					: asset === 'created'
						? 'Asset created in the Assets Manager'
						: 'Existing asset attached',
			description:
				asset === 'existing'
					? `${customer} already had ${label} in the Assets Manager.`
					: `${label} — ${customer}`,
			variant: attachment === 'existing' ? 'default' : 'success'
		});
		open = false;
		onDone?.('registry');
	};

	const submit = async () => {
		if (!canSubmit || submitting) return;
		submitting = true;
		try {
			if (target === 'room') await submitToRoom();
			else if (target === 'registry') await submitToRegistry();
			else await submitToCases();
		} finally {
			submitting = false;
		}
	};

	// Park the object in the war-room inbox; the selected cases become the
	// proposed targets for a later push.
	const stageForLater = async () => {
		if (!formValid || submitting) return;
		submitting = true;
		const res = await WarRoomScopeService.createStaged(warRoomId, {
			object_type: kind,
			payload: isAsset ? assetFormToInput(assetForm) : iocFormToInput(iocForm),
			proposed_case_ids: inCases ? [...selected] : []
		});
		submitting = false;
		if (!res.ok || !res.data || typeof res.data === 'string') {
			toast({
				title: 'Could not stage the object',
				description: errorMessage(res, 'The server refused the request.'),
				variant: 'destructive'
			});
			return;
		}
		toast({ title: 'Added to staging', description: label, variant: 'success' });
		open = false;
		onStaged?.();
	};

	const close = () => {
		const hadResults = outcomes !== null;
		open = false;
		if (hadResults) onDone?.('cases');
	};
</script>

<Dialog
	bind:open
	onOpenChange={(v) => {
		if (!v && outcomes !== null) onDone?.('cases');
	}}
>
	<DialogContent class="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
		<DialogHeader class="border-b px-6 py-4">
			<DialogTitle class="flex items-center gap-2">
				{#if isAsset}
					<Server class="h-4 w-4 text-primary" aria-hidden="true" />
					Add asset
				{:else}
					<Bug class="h-4 w-4 text-primary" aria-hidden="true" />
					Add IOC
				{/if}
			</DialogTitle>
			<DialogDescription>
				{#if target === 'room'}
					Kept by the war room itself, without any case: listed in the IOCs table and exported with
					the others. Push it to cases when needed.
				{:else if target === 'registry'}
					Created in the Assets Manager for the customer and put in scope, without any case. An
					asset the customer already has with this name and type is attached instead.
				{:else}
					Created in every selected case. Cases that already hold it are skipped.
				{/if}
			</DialogDescription>
		</DialogHeader>

		<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
			{#if outcomes}
				<ScopeOutcomes rows={outcomes} {caseNames} />
			{:else}
				{#if targets.length}
					<div
						class="flex w-fit items-center gap-0.5 rounded-md border p-0.5"
						role="radiogroup"
						aria-label={isAsset ? 'Where to add the asset' : 'Where to add the IOC'}
					>
						{#each targets as t (t.value)}
							<button
								type="button"
								role="radio"
								aria-checked={target === t.value}
								class={[
									'inline-flex h-7 items-center rounded px-2.5 text-xs font-medium transition-colors',
									target === t.value
										? 'bg-secondary text-secondary-foreground'
										: 'text-muted-foreground hover:text-foreground'
								]}
								onclick={() => pickTarget(t.value)}
								data-testid={`scope-add-target-${t.value}`}
							>
								{t.label}
							</button>
						{/each}
					</div>
				{/if}

				{#if isAsset}
					{#if target === 'registry'}
						<div>
							<span class="text-xs font-medium text-muted-foreground" id="scope-add-customer-label">
								Customer (required)
							</span>
							<div class="mt-1" aria-labelledby="scope-add-customer-label">
								<SearchSelect
									value={customerId}
									options={customerOptions}
									placeholder={loadingCustomers ? 'Loading customers…' : 'Select a customer…'}
									searchPlaceholder="Search customers…"
									onChange={(v) => (customerId = Array.isArray(v) ? (v[0] ?? '') : v)}
								/>
							</div>
							{#if !loadingCustomers && customerOptions.length === 0}
								<p class="mt-1 text-2xs text-muted-foreground">
									No customer to offer: attach a case of the customer first, or ask for the
									customers read permission.
								</p>
							{/if}
						</div>
					{/if}

					<ScopeAssetFields
						bind:form={assetForm}
						{assetTypes}
						{analysisStatuses}
						withStatuses={target !== 'registry'}
					/>

					{#if inCases && pickableFlags.length}
						<fieldset>
							<legend class="text-xs font-medium text-muted-foreground">
								Initial flags (optional)
							</legend>
							<div class="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="Initial flags">
								{#each pickableFlags as f (f.id)}
									{@const active = flagIds.includes(f.id)}
									<button
										type="button"
										aria-pressed={active}
										class={[
											'inline-flex items-center rounded-lg border p-1 transition-colors',
											active
												? 'border-primary bg-primary/10 ring-1 ring-primary/40'
												: 'border-transparent hover:bg-muted'
										]}
										onclick={() => toggleFlag(f.id)}
									>
										<AssetFlagChip flag={f} size="sm" />
									</button>
								{/each}
							</div>
						</fieldset>
					{/if}

					{#if inCases && pickedFlags.length}
						<div>
							<label class="text-xs font-medium text-muted-foreground" for="scope-add-reason">
								Flag reason {reasonRequired ? '(required)' : '(optional)'}
							</label>
							<Textarea
								id="scope-add-reason"
								value={flagReason}
								oninput={(e) => (flagReason = (e.target as HTMLTextAreaElement).value)}
								rows={2}
								maxlength={MAX_REASON}
								class="mt-1"
								aria-invalid={reasonMissing}
								aria-required={reasonRequired}
							/>
							{#if reasonMissing}
								<p class="mt-1 text-2xs text-destructive">
									{pickedFlags
										.filter((f) => f.requires_reason)
										.map((f) => f.name)
										.join(', ')} requires a reason.
								</p>
							{/if}
						</div>
					{/if}

					{#if target === 'registry'}
						<div>
							<label class="text-xs font-medium text-muted-foreground" for="scope-add-note">
								Note (optional)
							</label>
							<Textarea
								id="scope-add-note"
								value={note}
								oninput={(e) => (note = (e.target as HTMLTextAreaElement).value)}
								rows={2}
								class="mt-1"
								aria-invalid={noteTooLong}
							/>
							{#if noteTooLong}
								<p class="mt-1 text-2xs text-destructive">At most {MAX_NOTE} characters.</p>
							{/if}
						</div>
					{/if}
				{:else}
					<ScopeIocFields bind:form={iocForm} {iocTypes} {tlps} />
				{/if}

				{#if inCases}
					<ScopeCasePicker
						{cases}
						{selected}
						onChange={(next) => (selected = next)}
						idPrefix={`scope-add-${kind}-target`}
					/>
					<ScopeCustomerWarning {customers} />
				{/if}
			{/if}
		</div>

		<DialogFooter class="border-t px-6 py-3">
			{#if outcomes}
				<Button onclick={close}>Done</Button>
			{:else}
				<Button variant="ghost" onclick={() => (open = false)} disabled={submitting}>Cancel</Button>
				<Button
					variant="outline"
					onclick={stageForLater}
					disabled={!formValid || submitting || tooManyToStage}
					class="gap-1.5"
					title={tooManyToStage
						? `A staged object proposes at most ${SCOPE_MAX_TARGET_CASES} target cases`
						: 'Keep it in the war-room staging inbox and push it later'}
				>
					<Inbox class="h-3.5 w-3.5" />
					Stage for later
				</Button>
				<Button
					onclick={submit}
					disabled={!canSubmit || submitting}
					class="gap-1.5"
					data-testid="scope-add-submit"
				>
					{#if submitting}
						<Loader2 class="h-3.5 w-3.5 animate-spin" />
					{:else}
						<Plus class="h-3.5 w-3.5" />
					{/if}
					{#if target === 'room'}
						Add to the war room
					{:else if target === 'registry'}
						Add to the scope
					{:else}
						Add to {selected.length}
						{selected.length === 1 ? 'case' : 'cases'}
					{/if}
				</Button>
			{/if}
		</DialogFooter>
	</DialogContent>
</Dialog>
