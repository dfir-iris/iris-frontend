import { describe, expect, it } from 'vitest';
import type { ScopeIoc, ScopeRoomIoc } from '$lib/services/war-room-scope.service';
import {
	CASE_COLUMNS_MAX,
	buildIocRows,
	emptyIocForm,
	filterCases,
	iocChangesForCase,
	iocFormChanges,
	iocRowCopies,
	iocTypeNames,
	limitedList,
	missingCaseIds,
	pageCount,
	pageSlice,
	showCaseColumns,
	type IocForm
} from '../helpers';

describe('showCaseColumns()', () => {
	it('collapses the per-case columns past the cap', () => {
		expect(showCaseColumns(CASE_COLUMNS_MAX)).toBe(true);
		expect(showCaseColumns(CASE_COLUMNS_MAX + 1)).toBe(false);
	});
});

describe('pageCount() / pageSlice()', () => {
	it('counts at least one page', () => {
		expect(pageCount(0, 50)).toBe(1);
		expect(pageCount(50, 50)).toBe(1);
		expect(pageCount(51, 50)).toBe(2);
	});

	it('slices a 1-based page', () => {
		const items = Array.from({ length: 120 }, (_, i) => i);
		expect(pageSlice(items, 1, 50)).toEqual(items.slice(0, 50));
		expect(pageSlice(items, 3, 50)).toEqual(items.slice(100));
		expect(pageSlice(items, 9, 50)).toEqual(items.slice(100));
		expect(pageSlice(items, 0, 50)).toEqual(items.slice(0, 50));
	});
});

describe('limitedList()', () => {
	it('bounds long lists', () => {
		expect(limitedList(['a', 'b'])).toBe('a, b');
		expect(limitedList(['a', 'b', 'c', 'd'], 2)).toBe('a, b and 2 more');
	});
});

describe('missingCaseIds()', () => {
	it('keeps the order of the cases', () => {
		const cases = [3, 1, 2].map((id) => ({ case_id: id }));
		expect(missingCaseIds(new Set([1]), cases)).toEqual([3, 2]);
	});
});

describe('filterCases()', () => {
	const cases = [
		{ case_id: 12, case_name: 'Ransomware ACME', customer_name: 'Acme' },
		{ case_id: 7, case_name: 'Phishing', customer_name: 'Globex' }
	];

	it('matches id, name or customer', () => {
		expect(filterCases(cases, '')).toBe(cases);
		expect(filterCases(cases, '#12').map((c) => c.case_id)).toEqual([12]);
		expect(filterCases(cases, 'phish').map((c) => c.case_id)).toEqual([7]);
		expect(filterCases(cases, 'globex').map((c) => c.case_id)).toEqual([7]);
		expect(filterCases(cases, 'nothing')).toEqual([]);
	});
});

const caseIoc = (value: string, caseId: number, extra: Partial<ScopeIoc> = {}): ScopeIoc => ({
	ioc_id: caseId * 100,
	case_id: caseId,
	case_name: `#${caseId} - Case`,
	customer_id: 1,
	customer_name: 'Acme',
	ioc_value: value,
	ioc_type_id: 1,
	ioc_type_name: 'domain',
	ioc_tlp_id: 2,
	tlp_name: 'amber',
	ioc_description: null,
	ioc_tags: null,
	group_key: `ioc:${value.trim().toLowerCase()}`,
	...extra
});

const roomIoc = (value: string, extra: Partial<ScopeRoomIoc> = {}): ScopeRoomIoc => ({
	room_ioc_id: 7,
	created_at: null,
	updated_at: null,
	created_by_name: 'analyst',
	ioc_value: value,
	ioc_type_id: 1,
	ioc_type_name: 'domain',
	ioc_tlp_id: null,
	tlp_name: null,
	ioc_description: null,
	ioc_tags: null,
	group_key: `ioc:${value.trim().toLowerCase()}`,
	...extra
});

describe('buildIocRows()', () => {
	it('merges the room IOC with the case IOCs of the same indicator', () => {
		const rows = buildIocRows(
			[caseIoc('evil.com', 1), caseIoc('EVIL.com ', 2)],
			[roomIoc('evil.com', { ioc_description: 'from the room' })]
		);
		expect(rows).toHaveLength(1);
		expect(rows[0].key).toBe('ioc:evil.com');
		expect(rows[0].room?.room_ioc_id).toBe(7);
		// The room's copy is the one shown.
		expect(rows[0].first.ioc_description).toBe('from the room');
		expect([...rows[0].caseIds]).toEqual([1, 2]);
	});

	it('lists the indicators only the room holds, with no case', () => {
		const rows = buildIocRows([caseIoc('a.com', 1)], [roomIoc('b.com')]);
		expect(rows.map((r) => r.key)).toEqual(['ioc:a.com', 'ioc:b.com']);
		expect(rows[1].items).toEqual([]);
		expect(rows[1].caseIds.size).toBe(0);
		expect(rows[1].first.ioc_value).toBe('b.com');
		expect(rows[0].room).toBeNull();
	});

	it('follows the page order when given', () => {
		const rows = buildIocRows(
			[caseIoc('a.com', 1), caseIoc('c.com', 1)],
			[roomIoc('b.com')],
			['ioc:b.com', 'ioc:c.com', 'ioc:a.com']
		);
		expect(rows.map((r) => r.key)).toEqual(['ioc:b.com', 'ioc:c.com', 'ioc:a.com']);
	});
});

describe('iocRowCopies() / iocTypeNames()', () => {
	it('puts the room copy first and lists each type once', () => {
		const room = roomIoc('1.2.3.4', { ioc_type_name: 'ip-dst' });
		const items = [
			caseIoc('1.2.3.4', 1, { ioc_type_name: 'ip-src' }),
			caseIoc('1.2.3.4', 2, { ioc_type_name: 'ip-dst' })
		];
		const copies = iocRowCopies({ room, items });
		expect(copies[0]).toBe(room);
		expect(copies).toHaveLength(3);
		expect(iocTypeNames(copies)).toBe('ip-dst / ip-src');
		expect(iocRowCopies({ room: null, items })).toBe(items);
	});
});

describe('iocFormChanges() / iocChangesForCase()', () => {
	const before: IocForm = {
		ioc_value: 'evil.com',
		ioc_type_id: '1',
		ioc_tlp_id: '2',
		ioc_description: 'C2',
		ioc_tags: 'apt, c2'
	};

	it('keeps only the changed fields', () => {
		expect(iocFormChanges(before, { ...before })).toEqual({});
		// Same tags once normalised: unchanged.
		expect(iocFormChanges(before, { ...before, ioc_tags: 'apt,c2 ' })).toEqual({});
		expect(
			iocFormChanges(before, { ...before, ioc_value: ' evil.org ', ioc_type_id: '3' })
		).toEqual({ ioc_value: 'evil.org', ioc_type_id: 3 });
	});

	it('clears an emptied optional field with null', () => {
		expect(
			iocFormChanges(before, { ...before, ioc_tlp_id: '', ioc_description: ' ', ioc_tags: '' })
		).toEqual({ ioc_tlp_id: null, ioc_description: null, ioc_tags: null });
		expect(iocFormChanges(emptyIocForm(), { ...emptyIocForm(), ioc_tlp_id: '4' })).toEqual({
			ioc_tlp_id: 4
		});
	});

	it('clears case texts with an empty string and keeps the case TLP', () => {
		expect(iocChangesForCase({ ioc_tlp_id: null, ioc_description: null, ioc_tags: null })).toEqual({
			ioc_description: '',
			ioc_tags: ''
		});
		expect(iocChangesForCase({ ioc_value: 'x', ioc_type_id: 3, ioc_tlp_id: 4 })).toEqual({
			ioc_value: 'x',
			ioc_type_id: 3,
			ioc_tlp_id: 4
		});
		expect(iocChangesForCase({ ioc_tlp_id: null })).toEqual({});
	});
});
