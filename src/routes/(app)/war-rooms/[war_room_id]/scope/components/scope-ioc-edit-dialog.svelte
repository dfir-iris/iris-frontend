<!--
  Edit an IOC of the scope matrix. A row is one indicator, held by the
  room itself and / or by several cases, each with its own copy: the
  analyst picks the copy to edit (the room's first), and can apply the
  same changes to the other copies. Only the changed fields are sent, so
  what differs on purpose between copies (a type, a TLP) is kept.
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { Loader2 } from 'lucide-svelte';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogFooter,
		DialogHeader,
		DialogTitle
	} from '$lib/components/ui/dialog';
	import { toast } from '$lib/components/ui/toast';
	import type { RequestResponse } from '$lib/services/api.service';
	import { CaseIocsService } from '$lib/services/case-iocs.service';
	import type { IocType } from '$lib/services/ioc-types.service';
	import type { TlpItem } from '$lib/services/tlp.service';
	import { WarRoomScopeService, type ScopeIocFields } from '$lib/services/war-room-scope.service';
	import ScopeIocFieldsForm from './scope-ioc-fields.svelte';
	import {
		caseLabel,
		emptyIocForm,
		errorMessage,
		iocChangesForCase,
		iocFormChanges,
		iocFormFromPayload,
		iocFormValid,
		summariseOutcomes,
		type IocChanges,
		type IocForm,
		type IocRow
	} from './helpers';

	type Props = {
		open: boolean;
		warRoomId: number;
		row: IocRow | null;
		iocTypes: IocType[];
		tlps: TlpItem[];
		onSaved?: () => void;
	};

	let { open = $bindable(), warRoomId, row, iocTypes, tlps, onSaved }: Props = $props();

	interface Copy {
		key: string;
		label: string;
		fields: ScopeIocFields;
		/** null when the changes leave nothing to send to this copy. */
		save: (changes: IocChanges) => Promise<RequestResponse<unknown>> | null;
	}

	const copies = $derived.by((): Copy[] => {
		if (!row) return [];
		const out: Copy[] = [];
		const room = row.room;
		if (room) {
			out.push({
				key: 'room',
				label: 'War room',
				fields: room,
				save: (changes) => WarRoomScopeService.updateRoomIoc(warRoomId, room.room_ioc_id, changes)
			});
		}
		for (const item of row.items) {
			out.push({
				key: `case:${item.ioc_id}`,
				label: caseLabel(item),
				fields: item,
				save: (changes) => {
					const body = iocChangesForCase(changes);
					return Object.keys(body).length
						? CaseIocsService.update(item.case_id, item.ioc_id, body)
						: null;
				}
			});
		}
		return out;
	});

	let targetKey = $state('');
	let original = $state<IocForm>(emptyIocForm());
	let form = $state<IocForm>(emptyIocForm());
	let applyToAll = $state(false);
	let saving = $state(false);

	const target = $derived(copies.find((c) => c.key === targetKey) ?? null);
	const others = $derived(copies.filter((c) => c.key !== targetKey));

	const pick = (key: string) => {
		const copy = copies.find((c) => c.key === key);
		if (!copy) return;
		targetKey = key;
		original = iocFormFromPayload({ ...copy.fields });
		form = { ...original };
	};

	$effect(() => {
		if (open) {
			untrack(() => {
				applyToAll = false;
				saving = false;
				pick(copies[0]?.key ?? '');
			});
		}
	});

	const changes = $derived(iocFormChanges(original, form));
	const changed = $derived(Object.keys(changes).length > 0);
	const canSave = $derived(!!target && changed && iocFormValid(form) && !saving);

	const save = async () => {
		if (!canSave || !target) return;
		saving = true;
		const targets = applyToAll ? [target, ...others] : [target];
		const outcomes: { status: string; message?: string; forbidden?: boolean }[] = [];
		try {
			for (const copy of targets) {
				const request = copy.save(changes);
				if (!request) {
					outcomes.push({ status: 'unchanged' });
					continue;
				}
				const res = await request;
				outcomes.push(
					res.ok
						? { status: 'updated' }
						: {
								status: 'error',
								message: `${copy.label}: ${errorMessage(res, 'The server refused the change.')}`,
								forbidden: res.status === 403
							}
				);
			}
		} finally {
			saving = false;
		}

		const failed = outcomes.filter((o) => o.status === 'error');
		if (targets.length === 1 && failed.length) {
			// A 403 is already reported by the API layer.
			if (!failed[0].forbidden) {
				toast({
					title: 'Could not save the IOC',
					description: failed[0].message,
					variant: 'destructive'
				});
			}
			return;
		}
		const updated = outcomes.some((o) => o.status === 'updated');
		toast({
			title: failed.length ? 'IOC partly updated' : updated ? 'IOC updated' : 'IOC unchanged',
			description:
				targets.length > 1
					? [summariseOutcomes(outcomes), failed[0]?.message].filter(Boolean).join(' — ')
					: undefined,
			variant: failed.length ? 'destructive' : updated ? 'success' : undefined
		});
		open = false;
		if (updated) onSaved?.();
	};

	const selectClass = 'mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm';
</script>

<Dialog bind:open>
	<DialogContent class="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
		<DialogHeader class="border-b px-6 py-4">
			<DialogTitle>Edit IOC</DialogTitle>
			<DialogDescription>
				{#if copies.length > 1}
					This indicator has {copies.length} copies, the room's and the cases' own. Pick the one to edit.
				{:else if target?.key === 'room'}
					The IOC the war room holds itself, without any case.
				{:else if target}
					The IOC of {target.label}.
				{/if}
			</DialogDescription>
		</DialogHeader>

		<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-4">
			{#if copies.length > 1}
				<div>
					<label class="text-xs font-medium text-muted-foreground" for="scope-ioc-edit-copy">
						Copy to edit
					</label>
					<select
						id="scope-ioc-edit-copy"
						class={selectClass}
						value={targetKey}
						onchange={(e) => pick((e.target as HTMLSelectElement).value)}
						disabled={saving}
						data-testid="scope-ioc-edit-copy"
					>
						{#each copies as c (c.key)}
							<option value={c.key}>{c.label}</option>
						{/each}
					</select>
				</div>
			{/if}

			{#if target}
				{#key targetKey}
					<ScopeIocFieldsForm bind:form {iocTypes} {tlps} idPrefix="scope-ioc-edit" />
				{/key}
			{/if}

			{#if others.length}
				<label class="flex items-start gap-2 text-xs" for="scope-ioc-edit-all">
					<Checkbox
						id="scope-ioc-edit-all"
						checked={applyToAll}
						onCheckedChange={(v) => (applyToAll = !!v)}
						disabled={saving}
					/>
					<span>
						Apply the changed fields to the {others.length} other
						{others.length === 1 ? 'copy' : 'copies'} too
						<span class="block text-2xs text-muted-foreground">
							{others.map((c) => c.label).join(', ')}. Each case checks your access to it.
						</span>
					</span>
				</label>
			{/if}
		</div>

		<DialogFooter class="border-t px-6 py-3">
			<Button variant="ghost" onclick={() => (open = false)} disabled={saving}>Cancel</Button>
			<Button onclick={save} disabled={!canSave} class="gap-1.5" data-testid="scope-ioc-edit-save">
				{#if saving}
					<Loader2 class="h-3.5 w-3.5 animate-spin" />
				{/if}
				Save
			</Button>
		</DialogFooter>
	</DialogContent>
</Dialog>
