/**
 * The alerts a bulk action applies to.
 *
 * "Select All" raises `selectedAll` *and* ticks every row of the page, and
 * the analyst can still untick some afterwards. A row's own entry in
 * `selected` therefore wins over `selectedAll` — the same
 * `selected[id] ?? selectedAll` the checkboxes are drawn from. Returning the
 * whole page whenever `selectedAll` was up closed, merged or deleted the
 * alerts the analyst had just unticked along with the rest.
 */
export const resolveSelectedAlertIds = (
	pageIds: number[],
	selected: Record<number, boolean>,
	selectedAll: boolean
): number[] => {
	if (selectedAll) {
		return pageIds.filter((id) => selected[id] ?? true);
	}

	return Object.entries(selected)
		.filter(([, checked]) => checked)
		.map(([id]) => Number(id));
};
