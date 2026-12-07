import { describe, expect, it } from 'vitest';
import { resolveSelectedAlertIds } from '../alerts-selection';

const page = [1, 2, 3, 4, 5];
const allTicked = { 1: true, 2: true, 3: true, 4: true, 5: true };

describe('resolveSelectedAlertIds', () => {
	describe('after Select All', () => {
		it('returns the whole page', () => {
			expect(resolveSelectedAlertIds(page, allTicked, true)).toEqual([1, 2, 3, 4, 5]);
		});

		it('leaves out an alert unticked afterwards', () => {
			expect(resolveSelectedAlertIds(page, { ...allTicked, 1: false }, true)).toEqual([2, 3, 4, 5]);
		});

		it('returns nothing once every alert has been unticked', () => {
			const noneTicked = Object.fromEntries(page.map((id) => [id, false]));

			expect(resolveSelectedAlertIds(page, noneTicked, true)).toEqual([]);
		});

		it('counts a row with no entry of its own as ticked, as its checkbox shows it', () => {
			expect(resolveSelectedAlertIds([...page, 6], allTicked, true)).toEqual([1, 2, 3, 4, 5, 6]);
		});
	});

	describe('without Select All', () => {
		it('returns only the ticked alerts', () => {
			expect(resolveSelectedAlertIds(page, { 2: true, 3: false, 4: true }, false)).toEqual([2, 4]);
		});

		it('returns nothing when nothing is ticked', () => {
			expect(resolveSelectedAlertIds(page, {}, false)).toEqual([]);
		});
	});
});
