import { describe, expect, it } from 'vitest';
import { alertSearchKey, isAlertSelected, resolveSelectedAlertIds } from '../alerts-selection';

describe('resolveSelectedAlertIds', () => {
	describe('rows ticked one by one, or a whole page at once', () => {
		it('returns only the ticked alerts', () => {
			expect(resolveSelectedAlertIds([], { 2: true, 3: false, 4: true })).toEqual([2, 4]);
		});

		it('leaves out an alert unticked after its page was selected', () => {
			expect(resolveSelectedAlertIds([], { 1: false, 2: true, 3: true })).toEqual([2, 3]);
		});

		it('returns nothing when nothing is ticked', () => {
			expect(resolveSelectedAlertIds([], {})).toEqual([]);
		});
	});

	describe('a whole search selected', () => {
		const search = [1, 2, 3, 4, 5];

		it('returns every alert the search matched', () => {
			expect(resolveSelectedAlertIds(search, {})).toEqual([1, 2, 3, 4, 5]);
		});

		it('leaves out the alerts unticked since', () => {
			expect(resolveSelectedAlertIds(search, { 1: false, 4: false })).toEqual([2, 3, 5]);
		});

		it('returns nothing once every alert has been unticked', () => {
			const noneTicked = Object.fromEntries(search.map((id) => [id, false]));

			expect(resolveSelectedAlertIds(search, noneTicked)).toEqual([]);
		});

		it('adds an alert ticked outside the search', () => {
			expect(resolveSelectedAlertIds(search, { 9: true })).toEqual([1, 2, 3, 4, 5, 9]);
		});

		it('does not list twice an alert both matched and ticked', () => {
			expect(resolveSelectedAlertIds(search, { 1: true, 2: true })).toEqual([1, 2, 3, 4, 5]);
		});
	});
});

describe('isAlertSelected', () => {
	const scope = new Set([1, 2]);

	it('follows the scope when the row has no entry of its own', () => {
		expect(isAlertSelected(1, {}, scope)).toBe(true);
		expect(isAlertSelected(3, {}, scope)).toBe(false);
	});

	it("lets the row's own entry win over the scope", () => {
		expect(isAlertSelected(1, { 1: false }, scope)).toBe(false);
		expect(isAlertSelected(3, { 3: true }, scope)).toBe(true);
	});
});

describe('alertSearchKey', () => {
	const search = { query: 'is:open', alert_severity_id: 3 };

	it('ignores paging and ordering', () => {
		expect(
			alertSearchKey({
				...search,
				page: 4,
				per_page: 50,
				order_by: 'severity',
				sort: 'desc',
				observables: 'summary'
			})
		).toBe(alertSearchKey(search));
	});

	it('changes with the filters', () => {
		expect(alertSearchKey({ ...search, alert_severity_id: 4 })).not.toBe(alertSearchKey(search));
		expect(alertSearchKey({ ...search, query: 'is:open owner:me' })).not.toBe(
			alertSearchKey(search)
		);
	});

	it('treats an empty filter as no filter', () => {
		expect(alertSearchKey({ ...search, alert_title: '', alert_tags: undefined })).toBe(
			alertSearchKey(search)
		);
	});

	it('does not depend on the order the filters were set in', () => {
		expect(alertSearchKey({ alert_severity_id: 3, query: 'is:open' })).toBe(alertSearchKey(search));
	});
});
