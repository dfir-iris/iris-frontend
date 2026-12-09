/**
 * War-room Scope — the assets and IOCs of every attached case the caller
 * can read, in one place, plus the war-room staging inbox (objects spotted
 * at war-room level that do not belong to a case yet).
 *
 * Every write fans out per case on the server and reports one result row
 * per (object, case) pair, so a partial failure (a case the caller only
 * has read access to, a duplicate…) never aborts the rest of the batch.
 */
import { browser } from '$app/environment';
import { ApiService } from './api.service';
import type { ApiOptions, RequestResponse } from './api.service';
import type {
	ExploitationStatus,
	RemediationStatus,
	VulnerabilitySeverity,
	VulnerabilityShort
} from './vulnerabilities.service';
import { auth } from '$lib/stores/auth.store';
import { SCOPE_MAX_TARGET_CASES, chunkIds, mergeCaseBatchResults } from './war-room-scope-batches';
import { AuthService } from './auth.service';

/** An attached case the caller can read (the server never lists the others). */
export interface ScopeCase {
	case_id: number;
	case_name: string;
	customer_id: number | null;
	customer_name: string | null;
	accessible: true;
}

export interface ScopeCustomer {
	customer_id: number;
	customer_name: string;
}

/** One vulnerability finding recorded on a scope asset. */
export interface ScopeAssetVulnerability {
	finding_id: number;
	vulnerability_id: number;
	identifier: string;
	severity: VulnerabilitySeverity;
	kev: boolean;
	remediation_status: RemediationStatus;
	exploitation_status: ExploitationStatus;
}

/** A status flag set on a scope asset; resolve the flag itself by id. */
export interface ScopeAssetFlag {
	flag_id: number;
	reason: string | null;
	decision_id: number | null;
	set_at: string | null;
}

export interface ScopeAsset {
	asset_id: number;
	asset_uuid: string | null;
	asset_name: string;
	asset_type_id: number;
	asset_type_name: string | null;
	asset_ip: string | null;
	asset_domain: string | null;
	asset_description: string | null;
	asset_tags: string | null;
	asset_compromise_status_id: number | null;
	analysis_status_id: number | null;
	analysis_status_name: string | null;
	/** Status flags set on the asset, in no particular order. */
	flags: ScopeAssetFlag[];
	case_id: number;
	case_name: string;
	customer_id: number | null;
	customer_name: string | null;
	ioc_count: number;
	date_update: string | null;
	/** Vulnerability findings of this case asset. */
	vuln_open_count: number;
	vuln_total_count: number;
	vuln_exploited_count: number;
	vuln_exploited_open_count: number;
	/** Worst severity among the open findings, `null` without any. */
	vuln_max_severity: VulnerabilitySeverity | null;
	/** Every finding of the asset (any status), worst severity first. */
	vulnerabilities: ScopeAssetVulnerability[];
	/** `${asset_type_id}:${lowercased name}` — same asset seen in several cases. */
	group_key: string;
	/**
	 * Paginated listing only: the other readable attached cases holding an
	 * asset of the same type and name (capped list, full count).
	 */
	sighting_case_ids?: number[];
	sighting_count?: number;
}

/** What an IOC of a case and an IOC of the room have in common. */
export interface ScopeIocFields {
	ioc_value: string;
	ioc_type_id: number;
	ioc_type_name: string | null;
	ioc_tlp_id: number | null;
	tlp_name: string | null;
	ioc_description: string | null;
	ioc_tags: string | null;
	/** `ioc:${trimmed lowercased value}` — same indicator in several cases or in the room. */
	group_key: string;
}

export interface ScopeIoc extends ScopeIocFields {
	ioc_id: number;
	case_id: number;
	case_name: string;
	customer_id: number | null;
	customer_name: string | null;
}

/** An IOC the war room holds itself, without any case (one per indicator). */
export interface ScopeRoomIoc extends ScopeIocFields {
	room_ioc_id: number;
	created_at: string | null;
	updated_at: string | null;
	created_by_name: string | null;
}

export interface ScopeList<T> {
	data: T[];
	truncated: boolean;
	limit: number;
	cases: ScopeCase[];
	/** Set when a `page` was requested. */
	total?: number;
	page?: number;
	per_page?: number;
	sort?: string;
}

/** Totals of one case over every asset matching the filters. */
export interface ScopeAssetCaseTotals {
	case_id: number;
	assets: number;
	done: number;
	vuln_open: number;
	vuln_exploited_open: number;
}

/**
 * Assets carrying one flag. An asset with several flags counts under each,
 * so the entries do not add up to the total.
 */
export interface ScopeAssetFlagTotals {
	/** null = assets without any flag. */
	flag_id: number | null;
	assets: number;
}

export interface ScopeAssetPage extends ScopeList<ScopeAsset> {
	total?: number;
	case_totals?: ScopeAssetCaseTotals[];
	flag_totals?: ScopeAssetFlagTotals[];
}

/**
 * A customer of the readable attached cases, with its cases and the
 * totals over them. `customer_id` is null for the cases without a
 * customer. The vulnerability totals are absent without the permission.
 * With Assets Manager read access, `registry_assets` counts the registry
 * assets of the customer attached to the room, and the customers known
 * only through those assets are listed too (with no case).
 */
export interface ScopeCustomerSummary {
	customer_id: number | null;
	customer_name: string | null;
	cases: { case_id: number; case_name: string }[];
	assets: number;
	done: number;
	compromised: number;
	iocs: number;
	vuln_open?: number;
	vuln_exploited_open?: number;
	registry_assets?: number;
}

export interface ScopeIocPage extends ScopeList<ScopeIoc> {
	/** Distinct indicators per case. */
	case_totals?: { case_id: number; iocs: number }[];
	/**
	 * The IOCs the room holds itself, under the same indicator keys. Without
	 * a case filter they are indicators of the listing like the others
	 * (paginated, counted in `total`); with one, only those sharing an
	 * indicator with `data` are returned.
	 */
	room_iocs?: ScopeRoomIoc[];
	/** With `page`: how many IOCs the room holds, matching the search. */
	room_total?: number;
	/** With `page`: the indicators of the page, in order. */
	group_keys?: string[];
}

export interface ScopePageQuery {
	/** 1-based; omitted = unpaginated listing capped at the server limit. */
	page?: number;
	per_page?: number;
}

export interface ScopeAssetsQuery extends ScopePageQuery {
	q?: string;
	/** Assets carrying this flag, or `'none'` for assets without any flag. */
	flag_id?: number | 'none';
	/** Assets not carrying this flag. */
	without_flag_id?: number;
	case_id?: number;
	/** Assets of the attached cases of this customer. */
	customer_id?: number;
	compromised?: boolean;
	/** Open findings, exploited findings, or no open finding. */
	vulnerable?: 'open' | 'exploited' | 'none';
	/** A vulnerability identifier or alias: assets with a finding on it. */
	vulnerability?: string;
	/** With `page`: by name (default) or by case. */
	sort?: 'name' | 'case';
}

export interface ScopeIocsQuery extends ScopePageQuery {
	q?: string;
	case_id?: number;
	/** With `page`: by value (default) or seen in the most cases first. */
	sort?: 'value' | 'spread';
}

export interface ScopeAssetInput {
	asset_name: string;
	asset_type_id: number;
	asset_description?: string;
	asset_ip?: string;
	asset_domain?: string;
	asset_tags?: string;
	asset_compromise_status_id?: number;
	analysis_status_id?: number;
}

export interface ScopeIocInput {
	ioc_value: string;
	ioc_type_id: number;
	ioc_tlp_id?: number;
	ioc_description?: string;
	ioc_tags?: string;
}

export type ScopeResultStatus = 'created' | 'exists' | 'error' | 'denied';

export interface ScopeCreateResult {
	case_id: number;
	status: ScopeResultStatus;
	asset_id?: number;
	ioc_id?: number;
	message?: string;
}

export interface ScopeCreateResponse {
	results: ScopeCreateResult[];
	customers: ScopeCustomer[];
}

export interface ScopePushResult {
	case_id: number;
	status: ScopeResultStatus;
	asset_id?: number;
	ioc_id?: number;
	/** Pushes of the IOCs of the room carry this instead of `ioc_id`. */
	room_ioc_id?: number;
	new_asset_id?: number;
	new_ioc_id?: number;
	message?: string;
}

export interface ScopePushResponse {
	results: ScopePushResult[];
	customers: ScopeCustomer[];
}

export interface ScopeCreateAssetBody {
	asset: ScopeAssetInput;
	case_ids: number[];
	/** Flags set on every created asset. */
	flag_ids?: number[];
	flag_reason?: string;
}

export interface ScopeCreateIocBody {
	ioc: ScopeIocInput;
	case_ids: number[];
}

export type ScopeFlagAction = 'set' | 'clear';

/** One flag (`flag_id`) or several (`flag_ids`), never both. */
export interface ScopeBulkFlagBody {
	asset_ids: number[];
	flag_id?: number;
	flag_ids?: number[];
	action: ScopeFlagAction;
	reason?: string;
	/** Ignored when removing. */
	decision_id?: number | null;
}

export type ScopeFlagResultStatus = 'updated' | 'unchanged' | 'denied' | 'error';

export interface ScopeFlagResult {
	asset_id: number;
	/** null when the asset does not exist. */
	case_id: number | null;
	status: ScopeFlagResultStatus;
	message?: string;
}

export interface ScopeBulkFlagResponse {
	results: ScopeFlagResult[];
}

/** At least one of the two statuses must be set. */
export interface ScopeStatusChange {
	asset_compromise_status_id?: number;
	analysis_status_id?: number;
}

export interface ScopeBulkStatusBody extends ScopeStatusChange {
	asset_ids: number[];
}

export type StagedObjectType = 'asset' | 'ioc';

export interface StagedObject {
	id: number;
	object_type: StagedObjectType;
	payload: Record<string, unknown>;
	proposed_case_ids: number[] | null;
	note: string | null;
	source_message_id: number | null;
	created_at: string | null;
	created_by_id: number | null;
	created_by_name: string | null;
}

export interface StagedObjectCreateBody {
	object_type: StagedObjectType;
	payload: ScopeAssetInput | ScopeIocInput;
	proposed_case_ids?: number[];
	note?: string;
	source_message_id?: number;
}

export interface StagedObjectUpdateBody {
	payload?: ScopeAssetInput | ScopeIocInput;
	proposed_case_ids?: number[];
	note?: string | null;
}

/** Minimal decision reference, used to link a flag change to a decision. */
export interface ScopeDecisionRef {
	decision_id: number;
	ref: string;
	title: string;
	status: string;
}

/**
 * A registry asset (Assets Manager) attached to the room's scope without
 * being created in a case. It can be linked to an attached case, to a
 * catalogue vulnerability, to both or to neither; the same asset can be
 * attached several times with different links.
 */
export interface ScopeRegistryAsset {
	id: number;
	managed_asset_id: number;
	asset_name: string;
	asset_type_id: number;
	asset_type_name: string | null;
	asset_ip: string | null;
	asset_domain: string | null;
	asset_description: string | null;
	asset_tags: string | null;
	criticality: string | null;
	environment: string | null;
	owner: string | null;
	is_active: boolean;
	customer_id: number | null;
	customer_name: string | null;
	case_id: number | null;
	case_name: string | null;
	note: string | null;
	added_at: string | null;
	added_by_id: number | null;
	added_by_name: string | null;
	/** Absent without the vulnerabilities permission. */
	vulnerability?: VulnerabilityShort | null;
	/** Registry findings of the asset; absent without the permission. */
	vulnerabilities?: ScopeAssetVulnerability[];
}

export interface ScopeRegistryAssetList {
	data: ScopeRegistryAsset[];
	truncated: boolean;
	limit: number;
	/** False when the caller cannot read the Assets Manager. */
	allowed: boolean;
}

export interface ScopeRegistryAttachBody {
	managed_asset_ids: number[];
	case_id?: number | null;
	vulnerability_id?: number | null;
	note?: string;
}

/** Managed asset ids, by outcome. */
export interface ScopeRegistryAttachResult {
	created: number[];
	existing: number[];
	not_found: number[];
}

/**
 * A registry asset created from the room for a customer, then attached.
 * Only the name, type, description, IP, domain and tags of `asset` are
 * kept: the registry has no compromise / analysis status.
 */
export interface ScopeRegistryCreateBody {
	customer_id: number;
	asset: ScopeAssetInput;
	case_id?: number | null;
	note?: string;
}

/** `existing`: the customer already had this asset / the room already held the attachment. */
export interface ScopeRegistryCreateResult {
	managed_asset_id: number;
	attachment_id: number;
	asset: 'created' | 'existing';
	attachment: 'created' | 'existing';
}

/** Absent keys are left untouched; null clears a link. */
export interface ScopeRegistryUpdateBody {
	case_id?: number | null;
	vulnerability_id?: number | null;
	note?: string | null;
}

export type ScopeExportFormat = 'txt' | 'csv' | 'stix';

export interface ScopeDownload {
	blob: Blob;
	filename: string;
}

export interface ScopeDownloadFailure {
	message: string;
	status: number;
}

export type ScopeDownloadResult =
	| { ok: true; value: ScopeDownload }
	| { ok: false; error: ScopeDownloadFailure };

const base = (warRoomId: number) => `/war-rooms/${warRoomId}/scope`;

/**
 * Send a per-case fan-out in batches of SCOPE_MAX_TARGET_CASES, one after
 * the other, and merge the per-case results. A batch refused as a whole
 * (network, 400…) does not lose the batches already applied: its cases
 * come back as `error` rows carrying the server message, and the next
 * batches are not sent.
 */
const runInCaseBatches = async <
	T extends { results: { case_id: number }[]; customers: ScopeCustomer[] }
>(
	caseIds: number[],
	send: (caseIds: number[]) => Promise<RequestResponse<T>>
): Promise<RequestResponse<T>> => {
	const batches = chunkIds(caseIds, SCOPE_MAX_TARGET_CASES);
	if (batches.length <= 1) return send(caseIds);
	const done: T[] = [];
	for (let i = 0; i < batches.length; i++) {
		const res = await send(batches[i]);
		if (res.ok && res.data && typeof res.data === 'object') {
			done.push(res.data as T);
			continue;
		}
		if (done.length === 0) return res;
		const message = res.error?.message || 'The server refused the request.';
		const failed = batches.slice(i).flat();
		const merged = mergeCaseBatchResults(done) as T;
		merged.results = [
			...merged.results,
			...failed.map((case_id) => ({ case_id, status: 'error' as const, message }))
		] as T['results'];
		return { status: 200, ok: true, data: merged };
	}
	return { status: 200, ok: true, data: mergeCaseBatchResults(done) as T };
};

const EXPORT_FALLBACK_NAME: Record<ScopeExportFormat, string> = {
	txt: 'blocklist.txt',
	csv: 'iocs.csv',
	stix: 'iocs-stix.json'
};

// The export is a file, which ApiService cannot hand back (it parses JSON or
// text). Auth is reproduced the same way as managed-assets.service.ts so the
// download goes through the bearer token instead of an unauthenticated link.
// `null` = no response at all (offline, DNS, TLS) — fetch rejects then.
const authorizedFetch = async (
	url: string,
	init: RequestInit & { headers: Record<string, string> }
): Promise<Response | null> => {
	try {
		if (auth.isTokenExpired() && !auth.isRefreshTokenExpired()) {
			await AuthService.refreshToken();
		}

		const token = auth.getAccessToken();
		if (token) init.headers.Authorization = `Bearer ${token}`;

		const origin = browser ? (ApiService.baseUrl ?? '').replace(/\/$/, '') : '';
		return await fetch(`${origin}${url}`, init);
	} catch {
		return null;
	}
};

const readFailure = async (response: Response): Promise<ScopeDownloadFailure> => {
	let message = `Request failed (HTTP ${response.status})`;
	try {
		if ((response.headers.get('content-type') ?? '').includes('application/json')) {
			const body = (await response.json()) as { message?: string };
			if (body?.message) message = body.message;
		}
	} catch {
		// Keep the generic message.
	}
	return { message, status: response.status };
};

const filenameFrom = (response: Response, fallback: string): string => {
	const disposition = response.headers.get('Content-Disposition');
	if (!disposition) return fallback;
	const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
	if (!match) return fallback;
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return match[1];
	}
};

export class WarRoomScopeService {
	static listAssets(
		warRoomId: number,
		query: ScopeAssetsQuery = {},
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeAssetPage>> {
		const q = query.q?.trim();
		return ApiService.get(
			ApiService.withQuery(`${base(warRoomId)}/assets`, {
				q: q ? q : undefined,
				flag_id: query.flag_id,
				without_flag_id: query.without_flag_id,
				case_id: query.case_id,
				customer_id: query.customer_id,
				compromised: query.compromised ? 1 : undefined,
				vulnerable: query.vulnerable,
				vulnerability: query.vulnerability?.trim() || undefined,
				page: query.page,
				per_page: query.page ? query.per_page : undefined,
				sort: query.page ? query.sort : undefined
			}),
			options
		);
	}

	static listCustomers(
		warRoomId: number,
		options: ApiOptions = {}
	): Promise<RequestResponse<{ data: ScopeCustomerSummary[] }>> {
		return ApiService.get(`${base(warRoomId)}/customers`, options);
	}

	static listIocs(
		warRoomId: number,
		query: ScopeIocsQuery = {},
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeIocPage>> {
		const q = query.q?.trim();
		return ApiService.get(
			ApiService.withQuery(`${base(warRoomId)}/iocs`, {
				q: q ? q : undefined,
				case_id: query.case_id,
				page: query.page,
				per_page: query.page ? query.per_page : undefined,
				sort: query.page ? query.sort : undefined
			}),
			options
		);
	}

	// The server takes at most SCOPE_MAX_TARGET_CASES target cases per
	// request: larger fan-outs are sent as sequential batches and the
	// per-case results concatenated (see runInCaseBatches).
	static createAsset(
		warRoomId: number,
		body: ScopeCreateAssetBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeCreateResponse>> {
		return runInCaseBatches(body.case_ids, (case_ids) =>
			ApiService.post<ScopeCreateResponse>(
				`${base(warRoomId)}/assets`,
				{ ...body, case_ids },
				options
			)
		);
	}

	static pushAssets(
		warRoomId: number,
		body: { asset_ids: number[]; case_ids: number[] },
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopePushResponse>> {
		return runInCaseBatches(body.case_ids, (case_ids) =>
			ApiService.post<ScopePushResponse>(
				`${base(warRoomId)}/assets/push`,
				{ ...body, case_ids },
				options
			)
		);
	}

	static createIoc(
		warRoomId: number,
		body: ScopeCreateIocBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeCreateResponse>> {
		return runInCaseBatches(body.case_ids, (case_ids) =>
			ApiService.post<ScopeCreateResponse>(
				`${base(warRoomId)}/iocs`,
				{ ...body, case_ids },
				options
			)
		);
	}

	static pushIocs(
		warRoomId: number,
		body: { ioc_ids: number[]; case_ids: number[] },
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopePushResponse>> {
		return runInCaseBatches(body.case_ids, (case_ids) =>
			ApiService.post<ScopePushResponse>(
				`${base(warRoomId)}/iocs/push`,
				{ ...body, case_ids },
				options
			)
		);
	}

	/**
	 * Add an IOC to the room itself — no case, no staging. The room holds
	 * one IOC per indicator: when it already holds this one, the server
	 * answers `exists` with the IOC untouched.
	 */
	static createRoomIoc(
		warRoomId: number,
		ioc: ScopeIocInput,
		options: ApiOptions = {}
	): Promise<RequestResponse<{ status: 'created' | 'exists'; room_ioc: ScopeRoomIoc }>> {
		return ApiService.post(`${base(warRoomId)}/room-iocs`, { ioc }, options);
	}

	/** Absent fields are kept, `null` clears an optional one. */
	static updateRoomIoc(
		warRoomId: number,
		roomIocId: number,
		ioc: Partial<{ [K in keyof ScopeIocInput]: ScopeIocInput[K] | null }>,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeRoomIoc>> {
		return ApiService.patch(`${base(warRoomId)}/room-iocs/${roomIocId}`, { ioc }, options);
	}

	/** The copies already pushed to cases are kept. */
	static deleteRoomIoc(
		warRoomId: number,
		roomIocId: number,
		options: ApiOptions = {}
	): Promise<RequestResponse<null>> {
		return ApiService.delete<null>(`${base(warRoomId)}/room-iocs/${roomIocId}`, options);
	}

	/** Copy IOCs of the room to cases; the room keeps them. Rows carry `room_ioc_id`. */
	static pushRoomIocs(
		warRoomId: number,
		body: { room_ioc_ids: number[]; case_ids: number[] },
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopePushResponse>> {
		return runInCaseBatches(body.case_ids, (case_ids) =>
			ApiService.post<ScopePushResponse>(
				`${base(warRoomId)}/room-iocs/push`,
				{ ...body, case_ids },
				options
			)
		);
	}

	/** Set or remove one flag on many assets; one result row per asset. */
	static bulkFlag(
		warRoomId: number,
		body: ScopeBulkFlagBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeBulkFlagResponse>> {
		return ApiService.post(`${base(warRoomId)}/assets/flags`, body, options);
	}

	/** Set the compromise and / or analysis status of many assets; one result row per asset. */
	static bulkStatus(
		warRoomId: number,
		body: ScopeBulkStatusBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeBulkFlagResponse>> {
		return ApiService.post(`${base(warRoomId)}/assets/status`, body, options);
	}

	static listStaging(
		warRoomId: number,
		options: ApiOptions = {}
	): Promise<RequestResponse<StagedObject[]>> {
		return ApiService.get(`${base(warRoomId)}/staging`, options);
	}

	static createStaged(
		warRoomId: number,
		body: StagedObjectCreateBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<StagedObject>> {
		return ApiService.post(`${base(warRoomId)}/staging`, body, options);
	}

	static updateStaged(
		warRoomId: number,
		stagedId: number,
		body: StagedObjectUpdateBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<StagedObject>> {
		return ApiService.patch(`${base(warRoomId)}/staging/${stagedId}`, body, options);
	}

	static removeStaged(
		warRoomId: number,
		stagedId: number,
		options: ApiOptions = {}
	): Promise<RequestResponse<null>> {
		return ApiService.delete<null>(`${base(warRoomId)}/staging/${stagedId}`, options);
	}

	/** Push a staged row; without `case_ids` the server uses its proposed targets. */
	static pushStaged(
		warRoomId: number,
		stagedId: number,
		caseIds?: number[],
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeCreateResponse>> {
		return ApiService.post(
			`${base(warRoomId)}/staging/${stagedId}/push`,
			caseIds ? { case_ids: caseIds } : {},
			options
		);
	}

	static listRegistryAssets(
		warRoomId: number,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeRegistryAssetList>> {
		return ApiService.get(`${base(warRoomId)}/registry-assets`, options);
	}

	static attachRegistryAssets(
		warRoomId: number,
		body: ScopeRegistryAttachBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeRegistryAttachResult>> {
		return ApiService.post(`${base(warRoomId)}/registry-assets`, body, options);
	}

	/**
	 * Create a registry asset for a customer and attach it, without any
	 * case. An asset the customer already has with this name and type is
	 * attached instead.
	 */
	static createRegistryAsset(
		warRoomId: number,
		body: ScopeRegistryCreateBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeRegistryCreateResult>> {
		return ApiService.post(`${base(warRoomId)}/registry-assets/create`, body, options);
	}

	static updateRegistryAsset(
		warRoomId: number,
		attachmentId: number,
		body: ScopeRegistryUpdateBody,
		options: ApiOptions = {}
	): Promise<RequestResponse<{ id: number }>> {
		return ApiService.patch(`${base(warRoomId)}/registry-assets/${attachmentId}`, body, options);
	}

	static detachRegistryAsset(
		warRoomId: number,
		attachmentId: number,
		options: ApiOptions = {}
	): Promise<RequestResponse<null>> {
		return ApiService.delete<null>(`${base(warRoomId)}/registry-assets/${attachmentId}`, options);
	}

	/** Decisions of the room, to link a flag change to one. */
	static listDecisionRefs(
		warRoomId: number,
		options: ApiOptions = {}
	): Promise<RequestResponse<ScopeDecisionRef[]>> {
		return ApiService.get(`/war-rooms/${warRoomId}/decisions`, options);
	}

	static exportIocsPath(warRoomId: number, format: ScopeExportFormat, includeRed = false): string {
		return ApiService.withQuery(`/api/v2${base(warRoomId)}/iocs/export`, {
			format,
			include_red: includeRed ? 1 : undefined
		});
	}

	/** Download the blocklist of every IOC the caller can see (deduplicated). */
	static async exportIocs(
		warRoomId: number,
		format: ScopeExportFormat,
		includeRed = false
	): Promise<ScopeDownloadResult> {
		const response = await authorizedFetch(
			WarRoomScopeService.exportIocsPath(warRoomId, format, includeRed),
			{ method: 'GET', headers: { Accept: '*/*' } }
		);

		if (!response) return { ok: false, error: { message: 'Network request failed', status: 0 } };
		if (!response.ok) return { ok: false, error: await readFailure(response) };

		return {
			ok: true,
			value: {
				blob: await response.blob(),
				filename: filenameFrom(response, EXPORT_FALLBACK_NAME[format])
			}
		};
	}

	/** Hand a downloaded file to the browser's downloader. */
	static saveFile({ blob, filename }: ScopeDownload): void {
		const url = URL.createObjectURL(blob);
		const anchor = document.createElement('a');
		anchor.href = url;
		anchor.download = filename;
		document.body.appendChild(anchor);
		anchor.click();
		anchor.remove();
		URL.revokeObjectURL(url);
	}
}
