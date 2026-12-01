<script lang="ts">
	import { tick } from 'svelte';
	import { FolderRootIcon } from 'lucide-svelte';
	import Button from '$lib/components/ui/button/button.svelte';
	import Input from '$lib/components/ui/input/input.svelte';
	import * as Dialog from '$lib/components/ui/dialog';
	import type { NoteFolder } from '$lib/types/resources/note';
	import NotesTree from './notes-tree.svelte';

	type Props = {
		open: boolean;
		tree: NoteFolder[];
		/** Parent preselected when the dialog opens; `null` means top level. */
		initialParentId?: number | null;
		onSubmit: (value: string, parentId: number | null) => void;
		onCancel: () => void;
	};

	let { open = $bindable(), tree, initialParentId = null, onSubmit, onCancel }: Props = $props();

	let value = $state('');
	let parentId = $state<number | null>(null);
	let submitting = $state(false);
	let inputEl = $state<HTMLInputElement | null>(null);
	let wasOpen = $state(false);

	const focusInput = async () => {
		await tick();

		inputEl?.focus();
		inputEl?.select();
	};

	const handleSubmit = async () => {
		submitting = true;

		try {
			onSubmit(value.trim(), parentId);
		} finally {
			submitting = false;
		}
	};

	$effect(() => {
		if (!open) {
			value = '';
			wasOpen = false;

			return;
		}

		if (!wasOpen) {
			value = '';
			parentId = initialParentId;
			wasOpen = true;

			focusInput();
		}
	});
</script>

<Dialog.Root
	bind:open
	onOpenChange={(open) => {
		if (!open) {
			onCancel();
		}
	}}
>
	<Dialog.Content class="p-0 sm:rounded-2xl">
		<div class="flex min-w-0 flex-col p-4">
			<Dialog.Header class="items-center text-center">
				<Dialog.Title class="text-2xl font-semibold tracking-tight">
					Name the new folder
				</Dialog.Title>

				<Dialog.Description class="text-lg text-muted-foreground">
					Enter a new name for the folder
				</Dialog.Description>
			</Dialog.Header>

			<div class="mt-2">
				<Input
					bind:ref={inputEl}
					{value}
					oninput={(event) => (value = event.currentTarget.value)}
					onkeydown={(event) => {
						if (event.key === 'Enter') {
							event.preventDefault();
							void handleSubmit();
						}
					}}
				/>
			</div>

			<div class="mt-4 text-sm text-muted-foreground">Parent folder</div>

			<div class="mt-1 max-h-64 overflow-auto rounded-md border border-border/50 p-1">
				<Button
					variant="ghost"
					size="sm"
					class="h-8 w-full justify-start gap-x-1.5 px-2 text-sm font-medium {parentId === null
						? 'bg-accent'
						: ''}"
					onclick={() => (parentId = null)}
				>
					<FolderRootIcon class="h-4 w-4 shrink-0 text-muted-foreground" />
					<span class="min-w-0 truncate">Top level</span>
				</Button>

				{#each tree as folder (folder.id)}
					<NotesTree
						{folder}
						selectable
						selectedFolderId={parentId ?? undefined}
						onSelectFolder={(id) => (parentId = id)}
						onClickFolder={() => {}}
						onContextMenu={() => {}}
					/>
				{/each}
			</div>

			<Dialog.Footer class="mt-4 justify-end gap-2">
				<Button variant="outline" onclick={onCancel}>Cancel</Button>

				<Button variant="destructive" disabled={!value.trim() || submitting} onclick={handleSubmit}>
					Create
				</Button>
			</Dialog.Footer>
		</div>
	</Dialog.Content>
</Dialog.Root>
