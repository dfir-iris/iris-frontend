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
 * The chat usage strip's cache chip: prompt tokens count the cached part
 * of the prompt, so the hit rate is cached / prompt. It used to divide by
 * cached + prompt, which halved it and capped it at 50%.
 */

import { describe, expect, it, vi } from 'vitest';
import type { ChatUsage } from '$lib/services/chat.service';

const { svelteClient } = vi.hoisted(() => ({
	svelteClient: '/node_modules/svelte/src/index-client.js'
}));

// The unit-test run resolves `svelte` to its server build, which cannot
// mount components. Swap in the client build for this file.
vi.mock('svelte', async () => await import(/* @vite-ignore */ svelteClient));

const { render, screen } = await import('@testing-library/svelte');
const { default: ChatUsageBar } = await import('../ChatUsageBar.svelte');

const usage = (prompt: number, cached: number): ChatUsage => ({
	prompt_tokens_total: prompt,
	completion_tokens_total: 500,
	cache_read_tokens_total: cached,
	cache_creation_tokens_total: 0,
	total_tokens: prompt + 500,
	avg_context_size: prompt / 4,
	last_context_size: prompt / 4,
	turn_count: 4
});

describe('ChatUsageBar cache chip', () => {
	it('shows the share of the prompt read from the cache', () => {
		render(ChatUsageBar, { usage: usage(40_000, 36_000) });
		expect(screen.getByText('⚡ 90% cached')).toBeTruthy();
	});

	it('stays hidden when the provider reports no cache reads', () => {
		render(ChatUsageBar, { usage: usage(40_000, 0) });
		expect(screen.queryByText(/cached/)).toBeNull();
	});
});
