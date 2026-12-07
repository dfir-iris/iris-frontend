import type { FilterAlertsParams } from '$lib/services/alerts.service';

/*
 * The alerts queue's selection is two things:
 *
 *  - `selected`, the rows the analyst ticked or unticked themselves, and
 *  - a scope — every alert a search matched, once the analyst picked
 *    "Select all N alerts matching this search" (empty otherwise).
 *
 * A row's own entry always wins over the scope. That is what lets an
 * analyst select a whole search and then untick a few alerts out of it,
 * and it is the same rule the checkboxes are drawn from, so a bulk action
 * applies to exactly the rows shown ticked.
 */

export const isAlertSelected = (
	alertId: number,
	selected: Record<number, boolean>,
	scope: ReadonlySet<number>
): boolean => selected[alertId] ?? scope.has(alertId);

/**
 * The alerts a bulk action applies to: the scope less what was unticked,
 * plus whatever was ticked outside it — an alert that showed up in the
 * queue after the search was selected, say.
 */
export const resolveSelectedAlertIds = (
	scope: readonly number[],
	selected: Record<number, boolean>
): number[] => {
	const ids = scope.filter((id) => selected[id] !== false);
	const included = new Set(ids);

	for (const [key, checked] of Object.entries(selected)) {
		const id = Number(key);
		if (!checked || included.has(id)) continue;

		ids.push(id);
		included.add(id);
	}

	return ids;
};

// What changes how the matches are paged, ordered or dumped, and not which
// alerts match.
const NOT_THE_SEARCH = new Set(['page', 'per_page', 'order_by', 'sort', 'observables', 'fields']);

/**
 * Identifies the set of alerts `params` matches, so a selected search can
 * be dropped the moment the search changes — the selection says "every
 * alert matching this search", which stops being true of any other one.
 * Paging and ordering leave it alone: the analyst pages through a selected
 * search to untick alerts out of it.
 */
export const alertSearchKey = (params: FilterAlertsParams): string =>
	JSON.stringify(
		Object.entries(params)
			.filter(
				([key, value]) =>
					!NOT_THE_SEARCH.has(key) && value !== undefined && value !== null && value !== ''
			)
			.sort(([a], [b]) => a.localeCompare(b))
	);
