<script lang="ts">
	import { getContext, onMount, untrack } from 'svelte';
	import {
		ArrowDownNarrowWide,
		ArrowUpNarrowWide,
		ChevronDownIcon,
		TrashIcon
	} from 'lucide-svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { getTotal, isFiniteNumberString, toApiDate } from '$lib/utils';
	import type { Alert } from '$lib/types/resources/alert';
	import { DEFAULT_ITEMS_PER_PAGE } from '$lib/config/api.config';
	import {
		ALERTS_CTX,
		type AlertRef,
		type AlertsContext
	} from '$lib/contexts/alerts.context.svelte';
	import { CASES_CTX, type CasesContext } from '$lib/contexts/cases.context.svelte';
	import {
		COMMENTS_PANEL_CTX,
		type CommentsPanelContext
	} from '$lib/contexts/comments-panel.context.svelte';
	import {
		INVESTIGATION_FLOW_PANEL_CTX,
		type InvestigationFlowPanelContext
	} from '$lib/contexts/investigation-flow-panel.context.svelte';
	import type { RequestResponse, Paginated } from '$lib/services/api.service';
	import {
		AlertService,
		type AlertSearchField,
		type CreateAlertBody,
		type FilterAlertsParams,
		type UpdateAlertBody
	} from '$lib/services/alerts.service';
	import { toast } from '$lib/components/ui/toast';
	import type { AlertQueueUnit } from '$lib/types/resources/alert-queue-unit';
	import { pruneAlertQueueUnits, replaceAlertInQueueUnits } from '$lib/utils/alert-queue';
	import { BULK_REQUEST_CONCURRENCY, mapWithConcurrency } from '$lib/utils/concurrency';
	import {
		AlertResolutionService,
		type AlertResolution
	} from '$lib/services/alert-resolutions.service';
	import { AlertStatusService, type AlertStatus } from '$lib/services/alert-status.service';
	import {
		CaseClassificationsService,
		type CaseClassification
	} from '$lib/services/case-classifications.service';
	import { SeveritiesService, type Severity } from '$lib/services/severities.service';
	import { CustomersService, type Customer } from '$lib/services/customers.service';
	import { UsersService, type MentionableUser } from '$lib/services/users.service';
	import AlertFilterLabels from './components/AlertFilters/AlertFilterLabels.svelte';
	import LuceneSearchBar from '$lib/components/common/SearchBar/LuceneSearchBar.svelte';
	import BulkHooksMenu from '$lib/components/common/BulkHooksMenu.svelte';
	import { alertHooks } from '$lib/stores/alert-hooks.store.svelte';
	import { current_user } from '$lib/stores/auth.store';
	import Button from '$lib/components/ui/button/button.svelte';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import ConfirmationDialog from '$lib/components/ui/dialog/ConfirmationDialog.svelte';
	import {
		DropdownMenu,
		DropdownMenuContent,
		DropdownMenuItem,
		DropdownMenuTrigger
	} from '$lib/components/ui/dropdown-menu';
	import { Loading } from '$lib/components/ui/loading';
	import { ScrollArea } from '$lib/components/ui/scroll-area';
	import { Select, SelectContent, SelectItem, SelectTrigger } from '$lib/components/ui/select';
	import { SearchableSelect } from '$lib/components/ui/searchable-select';
	import {
		AlertFilters,
		defaultFilters,
		savedFilterToUiFilters,
		uiFiltersToSavedFilterData,
		type Filters
	} from './components/AlertFilters';
	import { AlertCard } from './components/AlertCard';
	import {
		AlertsBoard,
		AlertsViewSwitcher,
		isAlertBoardGroup,
		isAlertViewMode,
		type AlertBoardGroup,
		type AlertViewMode
	} from './components/AlertsBoard';
	import { AlertsSplitView } from './components/AlertsSplitView';
	import AlertHistoryDialog from './components/alert-history-dialog.svelte';
	import AlertsPagination from './components/alerts-pagination.svelte';
	import AlertsReasignDialog from './components/alerts-reasign-dialog.svelte';
	import AlertsCloseDialog from './components/alerts-close-dialog.svelte';
	import AlertEditDialog from './components/alert-edit-dialog.svelte';
	import AlertCreateDialog from './components/alert-create-dialog.svelte';
	import AlertsMergeDialog, {
		type MergeAlertPayload,
		type MergeMode
	} from './components/alerts-merge-dialog.svelte';
	import {
		ALERTS_DEFAULT_VIEW,
		loadAlertsDefaultView,
		type AlertsDefaultView
	} from '$lib/utils/alerts-default-view';
	import type { SavedFilter } from '$lib/services/alerts-filters.service';
	import {
		applySimpleClauses,
		parseSimpleClauses,
		pickSimpleFilters,
		queueTabOf,
		withoutSimpleFilters,
		withQueueTab,
		type AlertQueryLookups,
		type QueueTab
	} from './helpers/alert-query';
	import { buildDefaultAlertFilters } from './helpers/alerts-default-view';
	import {
		ALERTS_LAYOUT,
		loadAlertsLayout,
		sameAlertsLayout,
		saveAlertsLayout,
		type AlertsLayout
	} from './helpers/alerts-layout';
	import { mergeAlerts, mergeFailureDescription } from './helpers/alerts-merge';
	import { closeAlerts, type ClosableAlert } from './helpers/alerts-close';
	import {
		alertSearchKey,
		isAlertSelected,
		resolveSelectedAlertIds
	} from './helpers/alerts-selection';
	import {
		assignAlertsToOwner,
		reassignAlertOwner,
		reassignAlertsOwner,
		unassignAlert
	} from './helpers/alerts-assign';
	import { unlinkAlertCase } from './helpers/alert-unlink';
	import {
		parseAlertSort,
		toggleAlertSort,
		type AlertSortColumn
	} from './helpers/alert-queue-columns';

	type QueryState = {
		page: number;
		per_page: number;
		expanded: boolean;
		/** `list` = the paginated alert cards, `board` = the triage kanban. */
		view: AlertViewMode;
		/** Which lookup the board lays its columns out by. Ignored in list view. */
		board_group: AlertBoardGroup;
		filters: Filters;
	};

	type FilterKey = keyof Filters;

	const FILTER_KEYS: readonly FilterKey[] = [
		'alert_title',
		'alert_description',
		'alert_source',
		'alert_tags',
		'alert_status_id',
		'alert_severity_id',
		'alert_classification_id',
		'alert_customer_id',
		'alert_start_date',
		'alert_end_date',
		'creation_start_date',
		'creation_end_date',
		'alert_assets',
		'alert_iocs',
		'alert_ids',
		'source_reference',
		'case_id',
		'cluster_id',
		'alert_owner_id',
		'resolution_status_id',
		'custom_conditions',
		'query',
		'sort',
		'order_by'
	];

	let query = $state<QueryState>({
		page: 1,
		per_page: DEFAULT_ITEMS_PER_PAGE,
		expanded: false,
		view: 'split',
		board_group: 'severity',
		filters: defaultFilters()
	});

	const alerts = getContext<AlertsContext>(ALERTS_CTX);
	const cases = getContext<CasesContext>(CASES_CTX);
	const commentsPanel = getContext<CommentsPanelContext>(COMMENTS_PANEL_CTX);
	const investigationFlowPanel = getContext<InvestigationFlowPanelContext>(
		INVESTIGATION_FLOW_PANEL_CTX
	);

	let status = $state<'initial' | 'loading' | 'ready'>('initial');

	// The user's default view, resolved once per page load before the
	// first query goes out. Firing an unfiltered request and then
	// immediately superseding it would flash every alert in the instance
	// and waste the round-trip, so the effect below holds until
	// `defaultViewResolved` flips.
	let defaultView = $state<AlertsDefaultView>(ALERTS_DEFAULT_VIEW);
	let defaultViewPreset = $state<SavedFilter | null>(null);
	let defaultViewResolved = $state(false);

	// The user's remembered layout (view, board grouping, page size,
	// expansion). Resolved behind the same gate as the default view, and
	// only consulted for whatever the URL leaves out — see `readQueryFromUrl`.
	let layout = $state<AlertsLayout>(ALERTS_LAYOUT);

	let filtersOpen = $state(false);
	let selectedSavedFilterId = $state<string>('');
	let savingFilter = $state(false);

	let selecting = $state(false);
	let selected = $state<Record<number, boolean>>({});
	// Set by "Select all N alerts matching this search": every alert the
	// search matched at that moment, and the key of that search so the
	// selection can be dropped once the search changes. See
	// `helpers/alerts-selection.ts` for how it combines with `selected`.
	let searchSelection = $state<{ key: string; alerts: AlertRef[] } | null>(null);
	let selectingSearch = $state(false);
	// Progress of the bulk action running, if any — over a whole search it
	// can take a while, and a second click must not start it twice.
	let bulkProgress = $state<{ done: number; total: number } | null>(null);
	let expanded = $state<Record<number, boolean>>({});

	let alertsData = $state<Paginated<Alert>>({
		data: [],
		total: 0,
		current_page: 1,
		last_page: 1,
		next_page: null
	});

	// Split view only: the queue rows, with clustered alerts folded into
	// their cluster. `null` in every other view, where the flat
	// `alertsData` is the whole story.
	let alertGroups = $state<AlertQueueUnit[] | null>(null);
	// Number of queue units, which is what the split view pages over —
	// `alertsData.total` still counts alerts, for the heading.
	let groupTotal = $state(0);

	// Reported by the board so the heading count stays truthful when the
	// list view's own `alertsData.total` is stale (or never fetched).
	let boardTotal = $state(0);

	// Bumped by the shared Refresh button. The board watches it as a
	// plain reactive dependency, which keeps the refetch trigger in the
	// same `$effect` as the filter/grouping ones instead of needing a
	// `bind:this` handle just for this.
	let boardRefreshKey = $state(0);

	let alertResolutions = $state<AlertResolution[]>([]);
	let alertStatuses = $state<AlertStatus[]>([]);
	let caseClassifications = $state<CaseClassification[]>([]);
	let severities = $state<Severity[]>([]);
	let customers = $state<Customer[]>([]);
	let owners = $state<MentionableUser[]>([]);

	// The `query` vocabulary, from `GET /api/v2/alerts/search-schema`.
	// Only autocomplete reads it — the bar submits its text verbatim, so an
	// empty catalogue costs suggestions and nothing else.
	let searchFields = $state<AlertSearchField[]>([]);

	/**
	 * Values to offer after `field:`.
	 *
	 * Served from the lookups this page already holds rather than a second
	 * round-trip — and, because those lookups are what the caller is
	 * entitled to see, autocomplete cannot name a tenant they cannot read.
	 */
	const searchValuesFor = (alias: string): string[] => {
		switch (alias) {
			case 'status':
				return alertStatuses.map((status) => status.status_name);
			case 'severity':
				return severities.map((severity) => severity.severity_name);
			case 'classification':
				return caseClassifications.map((classification) => classification.name);
			case 'resolution':
				return alertResolutions.map((resolution) => resolution.resolution_status_name);
			case 'customer':
				return customers.map((customer) => customer.customer_name);
			case 'owner':
				// `me` and `none` are resolved server-side and are what an
				// analyst reaches for first, so they lead the list.
				return ['me', 'none', ...owners.map((owner) => owner.user_name || owner.user_login)];
			default:
				return [];
		}
	};

	/** Whatever the bar is currently searching for, `''` when it is empty. */
	const searchQuery = $derived(query.filters.query ?? '');

	const submitSearchQuery = (expression: string) => {
		const trimmed = expression.trim();

		void commitQuery({
			...query,
			page: 1,
			filters: {
				...query.filters,
				// Undefined rather than '' so the key drops out of the URL and
				// the request instead of riding along as an empty param.
				query: trimmed === '' ? undefined : trimmed
			}
		});
	};

	/**
	 * The name⇄id tables the advanced panel translates through.
	 *
	 * The bar speaks names and the form stores ids, so every trip between
	 * them goes through these. They only affect what the form can *show* —
	 * the request always carries the name for the backend to resolve again.
	 */
	const queryLookups = $derived<AlertQueryLookups>({
		statuses: alertStatuses.map((status) => ({
			id: status.status_id,
			name: status.status_name
		})),
		severities: severities.map((severity) => ({
			id: severity.severity_id,
			name: severity.severity_name
		})),
		classifications: caseClassifications.map((classification) => ({
			id: classification.id,
			name: classification.name
		})),
		resolutions: alertResolutions.map((resolution) => ({
			id: resolution.resolution_status_id,
			name: resolution.resolution_status_name
		})),
		customers: customers.map((customer) => ({
			id: customer.customer_id,
			name: customer.customer_name
		})),
		owners: owners.map((owner) => ({
			id: Number(owner.user_id),
			name: owner.user_name || owner.user_login
		}))
	});

	/** The expression split into what the advanced panel can edit and what it cannot. */
	const panelClauses = $derived(parseSimpleClauses(query.filters.query, queryLookups));

	/**
	 * What the advanced panel's fields show.
	 *
	 * The expression wins over the scalar params of the same name: nothing
	 * writes those any more, so the only way one is still set is an old URL
	 * or a saved filter from before the bar existed.
	 */
	const panelFilters = $derived<Filters>({ ...query.filters, ...panelClauses.known });

	/**
	 * Stage an edit made in the advanced panel.
	 *
	 * The form's fields are written back into the expression and their
	 * scalar params dropped, which is what migrates an old saved filter the
	 * first time someone edits it. `custom_conditions` is left alone — it is
	 * its own parameter with its own builder, not part of the grammar.
	 */
	const changePanelFilters = (next: Filters) => {
		const expression = applySimpleClauses(
			query.filters.query,
			pickSimpleFilters(next),
			queryLookups
		);

		query = {
			...query,
			filters: {
				...withoutSimpleFilters(next),
				query: expression === '' ? undefined : expression
			}
		};
	};

	let reassignOpen = $state(false);
	let reassignAlert = $state<Alert | null>(null);
	let reassignOwnerId = $state<string>('');

	let showConfirmDelete = $state(false);
	let showConfirmDeletePreset = $state(false);

	let showAlertHistory = $state(false);
	let showAlertEdit = $state(false);
	let showAlertCreate = $state(false);
	let creatingAlert = $state(false);
	let showMerge = $state(false);
	// Which half of the merge dialog to land on: "Escalate" opens a new
	// case, "Merge" folds the alerts into an existing one.
	let mergeMode = $state<MergeMode>('new');
	let showClose = $state(false);

	const perPageOptions = [5, 10, 25, 50, 100, 200, 500].map((n) => ({
		value: String(n),
		label: `${n} entries`
	}));

	/**
	 * Which quick-filter tab the split cockpit shows as active.
	 *
	 * Read off the search expression — `is:open owner:me` and friends —
	 * rather than off the scalar params, because the bar is what the tabs
	 * now write. `null` is "All open", which is also what any expression
	 * the strip does not describe shows as.
	 */
	const queueTab = $derived(queueTabOf(query.filters.query));

	/**
	 * Switch queue, keeping whatever else is in the bar.
	 *
	 * Only the strip's own clauses are replaced, so picking "Unassigned"
	 * while searching for a host keeps searching for that host. The legacy
	 * owner / status / custom-condition params the tabs used to write are
	 * cleared, since the expression now says the same thing and leaving
	 * both would AND two copies of it together.
	 */
	const changeQueueTab = (tab: QueueTab) => {
		void commitQuery({
			...query,
			page: 1,
			filters: {
				...query.filters,
				alert_owner_id: undefined,
				alert_status_id: undefined,
				custom_conditions: undefined,
				query: withQueueTab(query.filters.query, tab)
			}
		});
	};

	const normalizeAlert = (value: unknown): Alert => {
		if (!value || typeof value !== 'object') return {} as Alert;

		return value as Alert;
	};

	const readQueryFromUrl = (url: URL): QueryState => {
		const filters = defaultFilters();

		for (const key of FILTER_KEYS) {
			const raw = url.searchParams.get(key);
			if (raw == null || raw.trim() === '') continue;

			if (
				key === 'alert_status_id' ||
				key === 'alert_severity_id' ||
				key === 'alert_classification_id' ||
				key === 'alert_customer_id' ||
				key === 'case_id' ||
				key === 'cluster_id' ||
				key === 'alert_owner_id' ||
				key === 'resolution_status_id'
			) {
				if (isFiniteNumberString(raw)) {
					(filters as Record<FilterKey, unknown>)[key] = Number(raw);
				}
				continue;
			}

			(filters as Record<FilterKey, unknown>)[key] = raw;
		}

		// Untracked: the effect that calls this must re-run on navigation,
		// not when a layout change is remembered — that one is followed by
		// its own navigation anyway.
		const fallback = untrack(() => layout);

		const pageRaw = Number(url.searchParams.get('page') ?? '1');
		const perPageRaw = Number(url.searchParams.get('per_page') ?? String(fallback.per_page));

		const viewRaw = url.searchParams.get('view');
		const groupRaw = url.searchParams.get('board_group');
		const expandedRaw = url.searchParams.get('expanded');

		return {
			page: Number.isFinite(pageRaw) && pageRaw >= 1 ? pageRaw : 1,
			per_page: Number.isFinite(perPageRaw) && perPageRaw >= 1 ? perPageRaw : fallback.per_page,
			expanded: expandedRaw === null ? fallback.expanded : expandedRaw === '1',
			view: isAlertViewMode(viewRaw) ? viewRaw : fallback.view,
			board_group: isAlertBoardGroup(groupRaw) ? groupRaw : fallback.board_group,
			filters
		};
	};

	/**
	 * Whether the URL already names a view of its own.
	 *
	 * `sort` counts: the page writes it on every commit, so its presence
	 * marks a URL this page (or a bookmark of one) produced — including
	 * the deliberately empty one left behind by "Clear". Only a bare
	 * `/alerts`, which is what the side-bar entry links to, is treated
	 * as "no view chosen" and gets the user's default applied.
	 */
	const urlCarriesFilters = (url: URL) => FILTER_KEYS.some((key) => url.searchParams.has(key));

	/**
	 * The URL `commitQuery` last wrote, whose query it loads itself. The URL
	 * effect skips that one navigation, or every page change, sort and
	 * filter would fetch the queue twice.
	 */
	let selfLoadedHref: string | null = null;

	/**
	 * Resolves to whether a navigation was actually issued. `selfLoaded`
	 * says the caller loads `queryState` itself — see `selfLoadedHref`.
	 */
	const writeQueryToUrl = async (
		queryState: QueryState,
		{ selfLoaded = false }: { selfLoaded?: boolean } = {}
	): Promise<boolean> => {
		const url = new URL(window.location.href);
		// Untracked for the same reason as in `readQueryFromUrl`: the
		// default-view branch of the URL effect calls this synchronously.
		const remembered = untrack(() => layout);

		if (queryState.page <= 1) url.searchParams.delete('page');
		else url.searchParams.set('page', String(queryState.page));

		// Same reasoning as `expanded` below: the default page size may only
		// go unsaid while the remembered one agrees with it.
		if (
			queryState.per_page === DEFAULT_ITEMS_PER_PAGE &&
			remembered.per_page === DEFAULT_ITEMS_PER_PAGE
		)
			url.searchParams.delete('per_page');
		else url.searchParams.set('per_page', String(queryState.per_page));

		// Absent means "use the remembered layout", so collapsing has to be
		// spelled out once a user's layout opens cards expanded.
		if (queryState.expanded) url.searchParams.set('expanded', '1');
		else if (remembered.expanded) url.searchParams.set('expanded', '0');
		else url.searchParams.delete('expanded');

		// Always written, even for the split view: a URL without `view`
		// opens on the reader's remembered view, so a link that should land
		// on a specific one has to say which.
		url.searchParams.set('view', queryState.view);

		// Only meaningful alongside `view=board`; keeping it out of the URL
		// otherwise stops a stale grouping from riding along on a shared
		// list-view link.
		if (
			queryState.view === 'board' &&
			(queryState.board_group !== 'severity' || remembered.board_group !== 'severity')
		) {
			url.searchParams.set('board_group', queryState.board_group);
		} else {
			url.searchParams.delete('board_group');
		}

		for (const key of FILTER_KEYS) {
			const raw = queryState.filters[key];

			if (raw == null) {
				url.searchParams.delete(key);
				continue;
			}

			if (typeof raw === 'number') {
				if (!Number.isFinite(raw)) url.searchParams.delete(key);
				else url.searchParams.set(key, String(raw));
				continue;
			}

			const value = String(raw).trim();
			if (value === '') url.searchParams.delete(key);
			else url.searchParams.set(key, value);
		}

		const nextHref = `${url.pathname}${url.search}`;
		const currentHref = `${window.location.pathname}${window.location.search}`;
		if (nextHref === currentHref) return false;

		if (selfLoaded) selfLoadedHref = nextHref;

		await goto(nextHref, {
			replaceState: true,
			keepFocus: true,
			noScroll: true
		});

		return true;
	};

	const toListParams = (next: QueryState): FilterAlertsParams => {
		// An order the queue cannot draw a header caret for is not one it
		// should ask the server for either — otherwise a hand-edited
		// `order_by` sorts the rows one way while the headers claim another.
		const sort = parseAlertSort(next.filters.order_by, next.filters.sort);

		return {
			...next.filters,
			order_by: sort.column,
			sort: sort.dir,
			alert_start_date: toApiDate(next.filters.alert_start_date),
			alert_end_date: toApiDate(next.filters.alert_end_date, true),
			creation_start_date: toApiDate(next.filters.creation_start_date),
			creation_end_date: toApiDate(next.filters.creation_end_date, true),
			page: next.page,
			per_page: next.per_page,
			// An alert can carry hundreds of assets and IOCs, and listing
			// them all for every row is most of the page's weight. Rows get
			// the first few; whatever shows an alert in full fetches the rest
			// (`fullAlertObservables`). Cards opened expanded show them all,
			// so that layout still asks for everything up front.
			observables: next.view === 'list' && next.expanded ? 'full' : 'summary'
		};
	};

	const loadAlerts = async (next: QueryState) => {
		// The board scopes and pages its own query (unassigned-only,
		// terminal statuses excluded, every page up front), so the list
		// request would be dead weight while it is on screen.
		if (next.view === 'board') {
			status = 'ready';
			return;
		}

		status = 'loading';

		const params = toListParams(next);

		// Every way the search can change ends up here — the filter panel,
		// the search bar, a saved filter, the browser's back button.
		if (searchSelection && searchSelection.key !== alertSearchKey(params)) {
			clearSelection();
		}

		try {
			// The split view's queue lists a cluster as one entry with its
			// alerts inside it, so it pages over *units* and needs the
			// grouped endpoint. The list view still wants a flat page.
			if (next.view === 'split') {
				await loadAlertGroups(params);
				return;
			}

			alertGroups = null;

			const response = await alerts.listPaginated(params);

			// A refused request empties the queue rather than leaving the
			// previous page on screen — the same rule the grouped path
			// follows. It matters most for a rejected search expression,
			// where the rows still shown would be the ones the analyst was
			// trying to narrow away from.
			if (response.ok === false) {
				alertsData = { data: [], total: 0, current_page: 1, last_page: 1, next_page: null };
				return;
			}

			const raw = response.data as Paginated<Alert>;
			const list = Array.isArray(raw.data) ? raw.data : [];

			alertsData = {
				...raw,
				data: list.map(normalizeAlert)
			};
		} finally {
			status = 'ready';
		}
	};

	const loadAlertGroups = async (params: FilterAlertsParams) => {
		const grouped = await alerts.listGroupedPaginated(params);

		// A failed request empties the queue rather than leaving the previous
		// page on screen, so nothing can be acted on that the server did not
		// just confirm.
		if (!grouped) {
			alertGroups = [];
			groupTotal = 0;
			alertsData = { data: [], total: 0, current_page: 1, last_page: 1, next_page: null };
			return;
		}

		alertGroups = grouped.units;

		// `alertsData` stays the flat, de-duplicated page so selection,
		// bulk actions and the "N Alerts" heading keep working untouched.
		// Only the pager reads `groupTotal`, because that is the one number
		// that counts units instead of alerts.
		groupTotal = grouped.totalUnits;
		alertsData = grouped.page;
	};

	const commitQuery = async (nextQuery: QueryState) => {
		if (status === 'loading') return;

		query = nextQuery;
		writeQueryToUrl(nextQuery, { selfLoaded: true });

		if (status !== 'initial') {
			status = 'loading';
		}

		try {
			await loadAlerts(nextQuery);
		} finally {
			status = 'ready';
		}
	};

	const refreshAlerts = async () => loadAlerts(query);

	const refreshCurrentView = () => {
		if (query.view === 'board') {
			boardRefreshKey += 1;
			return;
		}

		void refreshAlerts();
	};

	/**
	 * Remember the layout part of `next` in the user's profile.
	 *
	 * Only called from the toolbar controls — the user picking a layout —
	 * and never from navigation, so opening a colleague's list-view link
	 * does not quietly change the view the side-bar entry opens on. The
	 * local copy is updated first and synchronously: the URL write that
	 * follows re-reads the query, and any param it drops falls back to
	 * this value.
	 */
	const rememberLayout = (next: QueryState) => {
		// `commitQuery` drops the change while a load is in flight; the
		// profile must not remember a layout the page never switched to.
		if (status === 'loading') return;

		saveLayout({
			...layout,
			view: next.view,
			board_group: next.board_group,
			per_page: next.per_page,
			expanded: next.expanded
		});
	};

	const saveLayout = (nextLayout: AlertsLayout) => {
		if (sameAlertsLayout(nextLayout, layout)) return;

		layout = nextLayout;
		void saveAlertsLayout(nextLayout);
	};

	const changeView = (view: AlertViewMode) => {
		if (view === query.view) return;

		// Bulk selection is a list-view affordance; carrying it into the
		// board or split view would leave the action bar orphaned.
		cancelSelect();

		const next = { ...query, page: 1, view };
		rememberLayout(next);
		void commitQuery(next);
	};

	const changeBoardGroup = (board_group: AlertBoardGroup) => {
		if (board_group === query.board_group) return;

		const next = { ...query, board_group };
		rememberLayout(next);
		void commitQuery(next);
	};

	const changePage = (page: number) => {
		if (status === 'loading') return;

		void commitQuery({
			...query,
			page
		});
	};

	const activeSort = $derived(parseAlertSort(query.filters.order_by, query.filters.sort));

	/**
	 * Re-order the queue. Ordering is a server-side concern (`order_by` +
	 * `sort`), so the page has to go back to 1 — the rows that were on it
	 * are not the rows that come first any more.
	 */
	const toggleSort = async (column: AlertSortColumn) => {
		const next = toggleAlertSort(activeSort, column);

		await commitQuery({
			...query,
			page: 1,
			filters: { ...query.filters, order_by: next.column, sort: next.dir }
		});
	};

	const applyUpdatedAlert = (updated: Alert) => {
		const alertsList = Array.isArray(alertsData.data) ? alertsData.data : [];

		alertsData = {
			...alertsData,
			data: alertsList.map((alert) => (alert.alert_id === updated.alert_id ? updated : alert))
		};

		// Same reason as in `applyRemovedAlerts`: the split view's rows come
		// from `alertGroups`, so patching only the flat page would leave the
		// queue showing the old status until a reload.
		if (alertGroups) alertGroups = replaceAlertInQueueUnits(alertGroups, updated);

		if (reassignAlert?.alert_id === updated.alert_id) {
			reassignAlert = updated;
			reassignOwnerId = String(updated.alert_owner_id ?? '');
		}
	};

	const applyRemovedAlerts = (ids: number[]) => {
		const idSet = new Set(ids);
		const alertsList = Array.isArray(alertsData.data) ? alertsData.data : [];
		const nextAlerts = alertsList.filter((alert) => !idSet.has(alert.alert_id));
		const nextTotal = Math.max(0, (alertsData.total ?? 0) - ids.length);

		alertsData = {
			...alertsData,
			data: nextAlerts,
			total: nextTotal
		};

		// The split view renders `alertGroups`, not `alertsData`, so deleted
		// alerts would otherwise sit in the queue until the next reload.
		if (alertGroups) {
			const { units, removedUnits } = pruneAlertQueueUnits(alertGroups, idSet);
			alertGroups = units;
			groupTotal = Math.max(0, groupTotal - removedUnits);
		}
	};

	const getPagesCount = (): number => {
		const total = typeof alertsData.total === 'number' ? alertsData.total : 0;
		if (total <= 0) return 1;
		return Math.ceil(total / query.per_page);
	};

	const getAlertFromPage = (id: number): Alert | null => {
		for (const alert of alertsData.data) {
			if (alert.alert_id === id) return alert;
		}

		return null;
	};

	const searchSelectionIds = $derived(searchSelection?.alerts.map((alert) => alert.alert_id) ?? []);
	const searchSelectionScope = $derived(new Set(searchSelectionIds));
	const searchSelectionById = $derived(
		new Map<number, AlertRef>(searchSelection?.alerts.map((alert) => [alert.alert_id, alert]))
	);

	const isSelected = (id: number): boolean => isAlertSelected(id, selected, searchSelectionScope);

	// Derived rather than resolved on each call: a selected search can run
	// to thousands of alerts, and the template asks for these several times.
	const selectedAlertIds = $derived(resolveSelectedAlertIds(searchSelectionIds, selected));

	const getSelectedAlertIds = (): number[] => selectedAlertIds;

	const getSelectedCount = (): number => getSelectedAlertIds().length;

	/**
	 * The selected alerts themselves, for actions that need more than an id —
	 * closing reads each one's tags so it can keep them. For the ones no
	 * longer on screen, falls back to the context cache, then to what a
	 * selected search recorded of them; drops any that resolve to nothing.
	 */
	const getSelectedAlerts = (): ClosableAlert[] =>
		getSelectedAlertIds()
			.map(
				(id): ClosableAlert | null =>
					getAlertFromPage(id) ?? alerts.byId[id] ?? searchSelectionById.get(id) ?? null
			)
			.filter((alert): alert is ClosableAlert => alert !== null);

	const pageAlertIds = $derived(alertsData.data.map((alert) => alert.alert_id));

	// The split view reads the rows' state off a plain map.
	const pageSelection = $derived(
		Object.fromEntries(pageAlertIds.map((id) => [id, isSelected(id)]))
	);

	const matchingTotal = $derived(typeof alertsData.total === 'number' ? alertsData.total : 0);

	// Offered once the whole page is ticked and the search reaches past it.
	const canSelectWholeSearch = $derived(
		searchSelection === null &&
			pageAlertIds.length > 0 &&
			pageAlertIds.every((id) => isSelected(id)) &&
			matchingTotal > pageAlertIds.length
	);

	const showSelectionScope = $derived(
		bulkProgress !== null || searchSelection !== null || selectingSearch || canSelectWholeSearch
	);

	// The bulk actions wait for the selection to settle, and for each other.
	const bulkBusy = $derived(bulkProgress !== null || selectingSearch);

	// Bumped whenever the selection is thrown away, so that a search still
	// being gathered when that happens does not bring it back.
	let selectionEpoch = 0;

	const clearSelection = () => {
		selectionEpoch += 1;
		selected = {};
		searchSelection = null;
	};

	const cancelSelect = () => {
		selecting = false;
		clearSelection();
	};

	/**
	 * Makes the one alert the whole selection, for the row actions whose
	 * dialog works on the first selected alert (edit, history) or on all
	 * of them (delete) but are meant for that row alone.
	 */
	const selectOnly = (id: number) => {
		clearSelection();
		selected = { [id]: true };
	};

	/** Ticks every alert of the page, on top of whatever is already selected. */
	const selectPage = () => {
		selecting = true;
		selected = { ...selected, ...Object.fromEntries(pageAlertIds.map((id) => [id, true])) };
	};

	const selectWholeSearch = async () => {
		if (selectingSearch) return;

		const params = toListParams(query);
		const key = alertSearchKey(params);
		const epoch = selectionEpoch;

		selectingSearch = true;

		try {
			const matching = await alerts.listAllMatching(params);

			if (epoch !== selectionEpoch || alertSearchKey(toListParams(query)) !== key) return;

			if (!matching) {
				toast({
					title: 'Failed to select every alert matching this search',
					description: 'The selection still only holds what was ticked.',
					variant: 'destructive'
				});
				return;
			}

			selecting = true;
			searchSelection = { key, alerts: matching };
		} finally {
			selectingSearch = false;
		}
	};

	/**
	 * Runs a bulk action with its progress on screen; `action` calls `step`
	 * once per alert it is done with, and closes whatever dialog it was
	 * confirmed from. Resolves to `null` without running anything — and
	 * so with that dialog still open — while another one is still going.
	 */
	const runBulk = async <T,>(
		total: number,
		action: (step: () => void) => Promise<T>
	): Promise<T | null> => {
		if (bulkProgress) {
			toast({
				title: 'Another bulk action is still running',
				description: 'Try again once it is done.',
				variant: 'destructive'
			});
			return null;
		}

		bulkProgress = { done: 0, total };

		try {
			return await action(() => {
				if (bulkProgress) bulkProgress.done += 1;
			});
		} finally {
			bulkProgress = null;
		}
	};

	/** `updateAlert`, calling `step` once each update has settled. */
	const countingUpdates =
		(step: () => void) =>
		async (alert_id: number, changes: UpdateAlertBody): Promise<Alert | null> => {
			try {
				return await updateAlert(alert_id, changes);
			} finally {
				step();
			}
		};

	const toastBulkFailures = (action: string, failed: number, total: number) => {
		if (failed === 0) return;

		toast({
			title: `Failed to ${action} ${failed} of ${total} alert${total === 1 ? '' : 's'}`,
			description: 'The others went through.',
			variant: 'destructive'
		});
	};

	const applySavedFilter = async (id: number) => {
		const saved = await alerts.getSavedFilter(id);
		if (!saved) return;

		selectedSavedFilterId = String(id);

		const nextFilters = savedFilterToUiFilters(saved, defaultFilters());

		await commitQuery({
			...query,
			page: 1,
			filters: nextFilters
		});
	};

	const clearSavedFilterSelection = () => (selectedSavedFilterId = '');

	// The selected preset — resolved from the live list so the trash
	// affordance and its ownership check reflect the latest server
	// state (name change, ownership transfer, etc.).
	const selectedSavedFilter = $derived(
		selectedSavedFilterId === ''
			? null
			: (alerts.savedFilters.items.find((f) => String(f.filter_id) === selectedSavedFilterId) ??
					null)
	);

	// Only surface the delete button when the current user created the
	// preset; the backend rejects deletes from anyone else anyway, but
	// hiding the affordance avoids a confusing failure state.
	const canDeleteSelectedFilter = $derived(
		selectedSavedFilter !== null &&
			$current_user?.id != null &&
			selectedSavedFilter.created_by === $current_user.id
	);

	const deleteSelectedSavedFilter = async () => {
		if (!selectedSavedFilter) {
			showConfirmDeletePreset = false;
			return;
		}

		const removed = await alerts.removeSavedFilter(selectedSavedFilter.filter_id);

		showConfirmDeletePreset = false;

		if (!removed) {
			toast({
				title: 'Failed to delete saved filter',
				description: alerts.mutation.error ?? 'The filter is still available.',
				variant: 'destructive'
			});

			return;
		}

		clearSavedFilterSelection();
	};

	const saveAsFilter = async (
		current: Filters,
		meta: { name: string; description: string; isPrivate: boolean }
	) => {
		if (savingFilter) return;

		const name = meta.name.trim();
		if (name === '') return;

		savingFilter = true;

		const created = await alerts.createSavedFilter({
			filter_is_private: meta.isPrivate,
			filter_type: 'alerts',
			filter_name: name,
			filter_description: meta.description.trim(),
			filter_data: [uiFiltersToSavedFilterData(current)]
		});

		savingFilter = false;

		if (!created) return;

		selectedSavedFilterId = String(created.filter_id);
	};

	const openReassignDialog = (alert?: Alert) => {
		if (alert) {
			reassignAlert = alert;
			reassignOwnerId = String(alert.alert_owner_id ?? '');
		}

		reassignOpen = true;
	};

	const closeReassignDialog = () => {
		reassignOpen = false;
		reassignAlert = null;
		reassignOwnerId = '';
	};

	const updateAlert = async (alert_id: number, changes: UpdateAlertBody): Promise<Alert | null> => {
		const updated = await alerts.patch(alert_id, changes);

		if (updated) {
			applyUpdatedAlert(updated);
		}

		return updated;
	};

	const createAlert = async (body: CreateAlertBody) => {
		creatingAlert = true;

		try {
			const created = await alerts.create(body);

			if (!created) {
				// The API is the authority on who may write alerts for
				// which customer, so a refusal lands here rather than
				// being second-guessed by hiding the button.
				toast({
					title: 'Failed to create the alert',
					description: 'Check that you have write access for the selected customer.',
					variant: 'destructive'
				});
				return;
			}

			showAlertCreate = false;

			toast({ title: `Alert #${created.alert_id} created` });

			// Re-query rather than splicing the new alert in: it may not
			// belong in the current filter, page or board column at all,
			// and a row that vanishes on the next refresh is worse than
			// one that never appeared.
			refreshCurrentView();
		} finally {
			creatingAlert = false;
		}
	};

	const confirmReassign = async () => {
		// Opened from the bulk bar with several alerts selected.
		if (!reassignAlert) {
			await reassignSelected();
			return;
		}

		const updated = await reassignAlertOwner({ updateAlert }, reassignAlert.alert_id, {
			ownerId: reassignOwnerId
		});

		if (!updated) {
			await refreshAlerts();
		}

		closeReassignDialog();
		cancelSelect();
	};

	const assignToCurrentUser = async (alert: Alert) => {
		const nextOwnerId = $current_user?.id;

		const [updated] = await assignAlertsToOwner({ updateAlert }, [alert.alert_id], nextOwnerId);
		if (!updated) {
			await refreshAlerts();
		}
	};

	const unassign = async (alert: Alert) => {
		const updated = await unassignAlert({ updateAlert }, alert.alert_id);
		if (!updated) {
			await refreshAlerts();
		}
	};

	const assign = async (alert: Alert) => {
		if (!$current_user) return;

		if (alert.alert_owner_id) {
			openReassignDialog(alert);
			return;
		}

		await assignToCurrentUser(alert);
	};

	const assignSelectedToCurrentUser = async () => {
		const alertIds = getSelectedAlertIds();

		const updates = await runBulk(alertIds.length, (step) =>
			assignAlertsToOwner({ updateAlert: countingUpdates(step) }, alertIds, $current_user?.id)
		);

		if (!updates) return;

		const failed = updates.filter((updated) => !updated).length;

		if (failed > 0) {
			await refreshAlerts();
		}

		toastBulkFailures('assign', failed, alertIds.length);
		cancelSelect();
	};

	const reassignSelected = async () => {
		const alertIds = getSelectedAlertIds();
		const ownerId = reassignOwnerId;

		const updates = await runBulk(alertIds.length, (step) => {
			closeReassignDialog();

			return reassignAlertsOwner({ updateAlert: countingUpdates(step) }, alertIds, { ownerId });
		});

		if (!updates) return;

		const failed = updates.filter((updated) => !updated).length;

		if (failed > 0) {
			await refreshAlerts();
		}

		toastBulkFailures('assign', failed, alertIds.length);
		cancelSelect();
	};

	const setStatus = async (alert_status_id: number) => {
		const alertIds = getSelectedAlertIds();

		const updates = await runBulk(alertIds.length, (step) => {
			const update = countingUpdates(step);

			return mapWithConcurrency(alertIds, BULK_REQUEST_CONCURRENCY, (alert_id) =>
				update(alert_id, { alert_status_id })
			);
		});

		if (!updates) return;

		const failed = updates.filter((updated) => !updated).length;

		if (failed > 0) {
			await refreshAlerts();
		}

		toastBulkFailures('update', failed, alertIds.length);
		cancelSelect();
	};

	/**
	 * Sets the status of the one alert, leaving the selection alone: rows
	 * that act on themselves must not sweep up what else is ticked —
	 * possibly a whole search — nor throw that selection away.
	 */
	const setAlertStatus = async (alert: Alert, alert_status_id: number) => {
		const updated = await updateAlert(alert.alert_id, { alert_status_id });

		if (!updated) {
			await refreshAlerts();
		}
	};

	const confirmMergeAlerts = async (mergeAlertPayload: MergeAlertPayload) => {
		const selectedIds = getSelectedAlertIds();

		const result = await runBulk(selectedIds.length, (step) => {
			showMerge = false;

			return mergeAlerts({ alerts, cases }, selectedIds, mergeAlertPayload, step);
		});

		if (!result) return;

		const { merged, failed, reasons } = result;

		if (merged.length > 0) {
			await refreshAlerts();
		}

		if (failed.length > 0) {
			toast({
				title: `Failed to merge ${failed.length} of ${selectedIds.length} alert${selectedIds.length === 1 ? '' : 's'}`,
				description: mergeFailureDescription(
					reasons,
					merged.length > 0
						? `${merged.length} merged successfully; the rest were left unchanged.`
						: 'No alerts were merged.'
				),
				variant: 'destructive'
			});
		} else {
			toast({
				title: `Merged ${merged.length} alert${merged.length === 1 ? '' : 's'}`,
				variant: 'success'
			});
		}

		cancelSelect();
	};

	const closeWithNote = async (changes: UpdateAlertBody) => {
		const selectedAlerts = getSelectedAlerts();

		const updates = await runBulk(selectedAlerts.length, (step) => {
			showClose = false;

			return closeAlerts(
				{ updateAlert: countingUpdates(step) },
				selectedAlerts,
				alertStatuses,
				changes
			);
		});

		if (!updates) return;

		const failed = updates.filter((updated) => !updated).length;

		if (failed > 0) {
			await refreshAlerts();
		}

		toastBulkFailures('close', failed, selectedAlerts.length);
		cancelSelect();
	};

	/**
	 * The card's quick close: this alert alone, as there is no dialog to
	 * say how many alerts a selection would have taken with it.
	 */
	const closeAlert = async (alert: Alert) => {
		const [updated] = await closeAlerts({ updateAlert }, [alert], alertStatuses, {});

		if (!updated) {
			await refreshAlerts();
		}
	};

	const unlinkCase = async (case_id: number) => {
		const updates = await unlinkAlertCase({ updateAlert }, selectedAlert, case_id);

		if (updates) {
			await refreshAlerts();
		}

		cancelSelect();
	};

	// Spelled out in the confirmation: a selection can reach well past the
	// rows on screen.
	const deleteTargetLabel = (): string => {
		const count = getSelectedCount();

		return count === 1 ? 'this alert' : `these ${count.toLocaleString()} alerts`;
	};

	const deleteSelected = async () => {
		const alertIds = getSelectedAlertIds();

		if (!alertIds.length) {
			showConfirmDelete = false;
			return;
		}

		const onPage = new Set(pageAlertIds);

		const results = await runBulk(alertIds.length, (step) => {
			showConfirmDelete = false;

			return mapWithConcurrency(alertIds, BULK_REQUEST_CONCURRENCY, async (alertId) => {
				try {
					return await alerts.remove(alertId);
				} finally {
					step();
				}
			});
		});

		if (!results) return;

		const deletedIds = alertIds.filter((_, index) => results[index]);

		if (deletedIds.length) {
			applyRemovedAlerts(deletedIds);
		}

		cancelSelect();

		toastBulkFailures('delete', alertIds.length - deletedIds.length, alertIds.length);

		if (deletedIds.length === alertIds.length && deletedIds.every((id) => onPage.has(id))) {
			if (alertsData.data.length === 0 && query.page > 1) {
				await commitQuery({
					...query,
					page: query.page - 1
				});
			}

			return;
		}

		// Alerts gone from other pages move the rest of the search up, so
		// this page is read again — and given up for the last one if the
		// search no longer reaches it.
		await refreshAlerts();

		if (alertsData.data.length === 0 && query.page > 1) {
			await commitQuery({
				...query,
				page: Math.max(1, Math.min(query.page - 1, alertsData.last_page ?? 1))
			});
		}
	};

	let selectedAlertId = $derived(getSelectedAlertIds()[0] ?? 0);
	let selectedAlert = $derived(
		getAlertFromPage(selectedAlertId) ?? alerts.byId[selectedAlertId] ?? null
	);

	const removeFilter = async (key: keyof Filters) => {
		clearSavedFilterSelection();

		await commitQuery({
			...query,
			page: 1,
			filters: {
				...query.filters,
				[key]: undefined
			}
		});
	};

	$effect(() => {
		const url = new URL(page.url);
		const nextQuery = readQueryFromUrl(url);

		if (selfLoadedHref !== null && selfLoadedHref === `${url.pathname}${url.search}`) {
			selfLoadedHref = null;
			return;
		}
		selfLoadedHref = null;

		// Nothing is fetched until the default view is known — see the
		// declaration of `defaultViewResolved`. The query still lands so
		// the toolbar renders against the URL rather than against stale
		// state once the spinner clears.
		if (!defaultViewResolved) {
			query = nextQuery;
			return;
		}

		if (!urlCarriesFilters(url)) {
			const next = {
				...nextQuery,
				page: 1,
				filters: buildDefaultAlertFilters(defaultView, { preset: defaultViewPreset })
			};

			query = next;

			// A preset default is still a preset: name it in the toolbar
			// so the chips, the delete affordance and the dropdown agree
			// with what the queue is actually showing.
			if (defaultView.mode === 'preset' && defaultViewPreset) {
				selectedSavedFilterId = String(defaultViewPreset.filter_id);
			}

			// Writing the URL re-enters this effect, and *that* pass does
			// the loading: going through `commitQuery` here would fetch
			// once now and once again on the resulting navigation. If the
			// href happens not to change there is no second pass, so load
			// directly instead.
			void (async () => {
				const navigated = await writeQueryToUrl(next);
				if (!navigated) await loadAlerts(next);
			})();

			return;
		}

		query = nextQuery;

		void loadAlerts(nextQuery);
	});

	onMount(async () => {
		// The status lookup and the default-view and layout preferences
		// gate the first alerts query, so they are fetched together and up
		// front; every other lookup only feeds the filter panel and can follow.
		try {
			const [alertStatusResult, storedView, storedLayout] = await Promise.all([
				AlertStatusService.list(),
				loadAlertsDefaultView(),
				loadAlertsLayout()
			]);

			layout = storedLayout;

			const alertStatusResponse = alertStatusResult.data as unknown as RequestResponse<
				AlertStatus[]
			>;

			alertStatuses = (alertStatusResponse?.data ?? []) as AlertStatus[];

			defaultView = storedView;

			if (storedView.mode === 'preset' && storedView.filter_id != null) {
				// A preset the user has since lost access to (or deleted)
				// resolves to null; `buildDefaultAlertFilters` then falls
				// back to an unfiltered view rather than an empty one.
				defaultViewPreset = await alerts.getSavedFilter(storedView.filter_id);
			}
		} finally {
			// Even a failed lookup has to release the gate, or the page
			// would sit on the spinner forever.
			defaultViewResolved = true;
		}

		const alertResolutionResponse = (await AlertResolutionService.list())
			.data as unknown as RequestResponse<AlertResolution[]>;

		alertResolutions = alertResolutionResponse.data as AlertResolution[];

		const caseClassificationsResponse = (await CaseClassificationsService.list())
			.data as unknown as RequestResponse<CaseClassification[]>;

		caseClassifications = caseClassificationsResponse.data as CaseClassification[];

		const severitiesResponse = (await SeveritiesService.list()).data as unknown as RequestResponse<
			Severity[]
		>;

		severities = severitiesResponse.data as Severity[];

		const customersResponse = await CustomersService.list();

		customers = customersResponse.data;

		const mentionableResponse = await UsersService.listMentionable();
		const mentionable = (mentionableResponse?.data as { data?: MentionableUser[] })?.data;

		owners = Array.isArray(mentionable)
			? mentionable
			: Array.isArray(mentionableResponse?.data)
				? (mentionableResponse.data as unknown as MentionableUser[])
				: [];

		// The search bar's vocabulary. Fetched rather than hard-coded so an
		// alias the backend gained is offered without a frontend release; a
		// failure just means autocomplete stays quiet, since the bar submits
		// the raw string either way.
		// `response_api_success` serialises its argument as the whole body, so
		// the route's `{'fields': …}` *is* the payload — there is no outer
		// `data` envelope here, unlike the `response_success` routes.
		const schemaResponse = await AlertService.searchSchema();
		const schema = schemaResponse.data as { fields?: AlertSearchField[] } | null;
		searchFields = schema?.fields ?? [];

		await alerts.loadSavedFilters();
	});
</script>

<svelte:head>
	<title>Alerts</title>
</svelte:head>

<!--
  The bulk-action buttons, defined once and rendered by both the list
  view and the split view's selection bar. Sharing the snippet rather
  than copying the markup is what keeps "same as the list view" true
  as these actions change.
-->
{#snippet bulkActions()}
	<Button
		variant="outline"
		size="xs"
		disabled={bulkBusy}
		onclick={() => {
			mergeMode = 'new';
			showMerge = true;
		}}>Escalate</Button
	>

	<Button
		variant="outline"
		size="xs"
		disabled={bulkBusy}
		onclick={() => {
			mergeMode = 'existing';
			showMerge = true;
		}}>Merge</Button
	>

	<DropdownMenu>
		<!--
		  `child` so <Button> is the trigger rather than a second <button>
		  nested inside the one the trigger renders — the parser splits that
		  pair into siblings and the menu loses its anchor.
		-->
		<DropdownMenuTrigger disabled={bulkBusy}>
			{#snippet child({ props })}
				<Button {...props} variant="outline" size="xs" disabled={bulkBusy}>
					Assign
					<ChevronDownIcon size="14" />
				</Button>
			{/snippet}
		</DropdownMenuTrigger>

		<DropdownMenuContent align="end">
			<DropdownMenuItem onclick={assignSelectedToCurrentUser}>Assign to me</DropdownMenuItem>

			<DropdownMenuItem
				onclick={() =>
					openReassignDialog(
						getSelectedAlertIds().length === 1
							? (getAlertFromPage(getSelectedAlertIds()[0]) ?? undefined)
							: undefined
					)}>Assign</DropdownMenuItem
			>
		</DropdownMenuContent>
	</DropdownMenu>

	<DropdownMenu>
		<DropdownMenuTrigger disabled={bulkBusy}>
			{#snippet child({ props })}
				<Button {...props} variant="outline" size="xs" disabled={bulkBusy}>
					Set status
					<ChevronDownIcon size="14" />
				</Button>
			{/snippet}
		</DropdownMenuTrigger>

		<DropdownMenuContent align="end">
			{#each alertStatuses as alertStatus}
				<DropdownMenuItem onclick={() => setStatus(alertStatus.status_id)}>
					{alertStatus.status_name}</DropdownMenuItem
				>
			{/each}
		</DropdownMenuContent>
	</DropdownMenu>

	<!-- The cards load the shared alert hooks; this reuses them. -->
	<BulkHooksMenu
		hookType="alert"
		targets={getSelectedAlertIds()}
		options={alertHooks.options}
		disabled={bulkBusy}
		onDone={cancelSelect}
		align="end"
	/>

	<Button variant="destructive" size="xs" disabled={bulkBusy} onclick={() => (showClose = true)}
		>Close with note</Button
	>

	<Button
		variant="destructive"
		size="xs"
		disabled={bulkBusy}
		onclick={() => (showConfirmDelete = true)}><TrashIcon /> Delete</Button
	>
{/snippet}

<!--
  What the selection reaches, under the bulk actions in both views: the
  offer to carry a fully ticked page over to every alert the search
  matches, then that selection itself, and the progress of a bulk
  action while one runs. A selected search is a snapshot taken when the
  offer is accepted; it is dropped as soon as the search changes.
-->
{#snippet selectionScope()}
	<div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
		{#if bulkProgress}
			<span>
				Working on {bulkProgress.done.toLocaleString()} of {bulkProgress.total.toLocaleString()} alerts…
			</span>
		{:else if selectingSearch}
			<span>Selecting all {matchingTotal.toLocaleString()} alerts matching this search…</span>
		{:else if searchSelection}
			{@const count = getSelectedCount()}
			<span>
				{#if count === searchSelection.alerts.length}
					All {count.toLocaleString()} alerts matching this search are selected.
				{:else}
					{count.toLocaleString()} of the {searchSelection.alerts.length.toLocaleString()} alerts matching
					this search are selected.
				{/if}
			</span>
			<Button variant="link" size="xs" class="h-auto p-0" onclick={clearSelection}
				>Clear selection</Button
			>
		{:else if canSelectWholeSearch}
			<span>All {pageAlertIds.length.toLocaleString()} alerts on this page are selected.</span>
			<Button variant="link" size="xs" class="h-auto p-0" onclick={selectWholeSearch}
				>Select all {matchingTotal.toLocaleString()} alerts matching this search</Button
			>
		{/if}
	</div>
{/snippet}

<!--
  The queue's header strip, shared by all three views.

  Split, list and board rendered three near-copies of this row before,
  which is how the split view ended up without the per-page selector and
  the board without the sort toggle. The view-specific controls are the
  `{#if}` blocks inside; in split and board view they simply don't render,
  so one snippet covers all three without a view parameter.
-->
{#snippet queueToolbar()}
	<div class="flex shrink-0 items-center justify-between gap-4">
		<div class="flex items-center gap-3">
			<h2 class="whitespace-nowrap text-lg font-semibold">
				{query.view === 'board'
					? boardTotal
					: getTotal({ data: alertsData } as RequestResponse<Paginated<Alert>>)} Alerts
			</h2>

			<Button
				size="xs"
				variant={filtersOpen ? 'default' : 'outline'}
				onclick={() => (filtersOpen = !filtersOpen)}
			>
				Filter
			</Button>

			{#if alerts.savedFilters.items.length}
				<div class="flex items-center gap-1">
					<div
						class="w-48 [&_button[role=combobox]]:!h-7 [&_button[role=combobox]]:!rounded-md [&_button[role=combobox]]:!px-2.5 [&_button[role=combobox]]:!py-0 [&_button[role=combobox]]:!text-xs [&_button[role=combobox]]:!font-normal"
					>
						<SearchableSelect
							value={selectedSavedFilterId}
							placeholder="Select preset filter"
							searchPlaceholder="Search preset filters..."
							emptyMessage="No preset filters found."
							items={alerts.savedFilters.items.map((filter) => ({
								value: String(filter.filter_id),
								label: filter.filter_name
							}))}
							onValueChange={(v) => {
								if (v === '') {
									clearSavedFilterSelection();
									return;
								}

								selectedSavedFilterId = v;

								const id = Number(v);
								if (!Number.isFinite(id)) return;

								applySavedFilter(id);
							}}
						/>
					</div>

					{#if canDeleteSelectedFilter}
						<Button
							variant="outline"
							size="xs"
							title="Delete preset filter"
							aria-label="Delete preset filter"
							onclick={() => (showConfirmDeletePreset = true)}
						>
							<TrashIcon class="h-4 w-4" />
						</Button>
					{/if}
				</div>
			{/if}
		</div>

		<div class="flex items-center gap-2">
			{#if query.view === 'list' || query.view === 'split'}
				{#if selecting}
					<Button variant="outline" size="xs" onclick={cancelSelect}>Cancel</Button>

					<Button variant="outline" size="xs" onclick={selectPage}>Select All</Button>
				{:else}
					<Button variant="outline" size="xs" onclick={() => (selecting = true)}>Select</Button>
				{/if}
			{/if}

			{#if query.view === 'list'}
				<Button
					variant="outline"
					size="xs"
					onclick={() => {
						expanded = {};

						const next = { ...query, expanded: !query.expanded };
						rememberLayout(next);
						commitQuery(next);
					}}
				>
					{query.expanded ? 'Collapse All' : 'Expand All'}
				</Button>
			{/if}

			<Button size="xs" onclick={() => (showAlertCreate = true)}>New alert</Button>

			<Button
				variant="outline"
				size="xs"
				onclick={refreshCurrentView}
				disabled={status === 'loading'}
			>
				Refresh
			</Button>

			{#if query.view === 'list'}
				<!-- The card list has no column headers to sort from, so it
				     keeps the newest/oldest toggle it has always had. -->
				<Button
					variant="outline"
					size="xs"
					onclick={() => toggleSort('event_time')}
					disabled={status === 'loading'}
				>
					{#if activeSort.column === 'event_time' && activeSort.dir === 'asc'}
						<ArrowDownNarrowWide class="h-4 w-4" />
					{:else}
						<ArrowUpNarrowWide class="h-4 w-4" />
					{/if}
				</Button>

				<Select
					value={String(query.per_page)}
					onValueChange={(value) => {
						const next = { ...query, page: 1, per_page: Number(value) };
						rememberLayout(next);
						commitQuery(next);
					}}
					type="single"
				>
					<SelectTrigger class="h-7 px-2.5 py-0">{query.per_page} entries per page</SelectTrigger>

					<SelectContent>
						{#each perPageOptions as perPageOption}
							<SelectItem value={perPageOption.value}>{perPageOption.label}</SelectItem>
						{/each}
					</SelectContent>
				</Select>
			{/if}

			<AlertsViewSwitcher
				view={query.view}
				group={query.board_group}
				onViewChange={changeView}
				onGroupChange={changeBoardGroup}
			/>
		</div>
	</div>
{/snippet}

<!--
  The search bar, rendered identically in every view so a query typed in
  one survives switching to another — which it does, because the
  expression lives in `query.filters` and rides the URL like every other
  filter.
-->
{#snippet searchBar()}
	<LuceneSearchBar
		class="shrink-0"
		value={searchQuery}
		onSubmit={submitSearchQuery}
		fields={searchFields}
		valuesFor={searchValuesFor}
		serverError={alerts.list.searchError}
		historyKey="iris.alerts.recent-queries"
		disabled={status === 'loading'}
	/>
{/snippet}

<!--
  The advanced panel — the same grid as before, now an editor for the
  search bar rather than a second set of parameters. Every field writes a
  clause into the expression; the clauses it has no field for come back as
  `residue` and are shown, read-only, at the bottom of the form.
-->
{#snippet advancedFilters()}
	{#if filtersOpen}
		<AlertFilters
			value={panelFilters}
			onChange={changePanelFilters}
			residue={panelClauses.residue}
			onApply={() => {
				filtersOpen = false;
				commitQuery({ ...query, page: 1 });
			}}
			onClear={() => {
				filtersOpen = false;
				clearSavedFilterSelection();
				commitQuery({ ...query, page: 1, filters: defaultFilters() });
			}}
			presets={alerts.savedFilters.items}
			onSaveAsFilter={saveAsFilter}
			saving={savingFilter}
			{alertResolutions}
			{alertStatuses}
			{caseClassifications}
			{severities}
			{customers}
			{owners}
		/>
	{/if}
{/snippet}

<!--
  One chip per scalar param an old URL or saved filter still carries. The
  expression is chipped inside the bar itself, so it is deliberately absent
  from here.
-->
{#snippet filterChips()}
	<AlertFilterLabels
		value={query.filters}
		onRemove={(key) => void removeFilter(key)}
		{alertResolutions}
		{alertStatuses}
		{caseClassifications}
		{severities}
		{customers}
		{owners}
	/>
{/snippet}

<!--
  Page layout: the outer container is height-bounded so the alert list
  can scroll on its own (`min-h-0 overflow-hidden`). The header /
  filter strip / bulk-action bar / pagination all live in a
  `shrink-0` section above the scrollable `<ul>` — the header stays
  put while the user scrolls through alerts. The comments side panel
  (mounted in the alerts +layout.svelte) sits as a sibling outside of
  this scrolling region and stays full-height alongside.
-->
<div
	class="mx-auto flex h-full min-h-0 w-full grow flex-col overflow-hidden"
	class:max-w-9xl={query.view !== 'split'}
	class:p-6={query.view !== 'split'}
	class:pb-0={query.view !== 'split'}
>
	{#if status === 'initial'}
		<div class="flex h-full w-full items-center justify-center">
			<Loading size={32} />
		</div>
	{:else if query.view === 'split'}
		<!-- Split view: same toolbar as list/board, cockpit fills the remaining space -->
		<div class:opacity-60={status === 'loading'} class="flex min-h-0 grow flex-col gap-3 px-6 pt-6">
			{@render queueToolbar()}

			{@render searchBar()}

			{@render advancedFilters()}

			<AlertsSplitView
				class="-mx-6 min-h-0 grow"
				alerts={alertsData.data}
				{alertStatuses}
				groups={alertGroups}
				loading={status === 'loading'}
				total={groupTotal}
				page={query.page}
				perPage={query.per_page}
				selected={pageSelection}
				selectionTotal={getSelectedCount()}
				selectionScope={showSelectionScope ? selectionScope : undefined}
				{selecting}
				sort={activeSort}
				shortcutsEnabled={!showMerge &&
					!showClose &&
					!showAlertEdit &&
					!showAlertHistory &&
					!showConfirmDelete &&
					!reassignOpen}
				onToggleSort={toggleSort}
				onSelect={(alert_id, checked) => {
					// The `x` shortcut selects without the Select button
					selecting = true;
					selected = { ...selected, [alert_id]: checked };
				}}
				onSelectMany={(alertIds, checked) => {
					selecting = true;
					const next = { ...selected };
					for (const alertId of alertIds) next[alertId] = checked;
					selected = next;
				}}
				onSelectAll={(checked) => (checked ? selectPage() : clearSelection())}
				onEscalate={(alert) => {
					selected = { ...selected, [alert.alert_id]: true };
					mergeMode = 'new';
					showMerge = true;
				}}
				onMerge={(alert) => {
					selected = { ...selected, [alert.alert_id]: true };
					mergeMode = 'existing';
					showMerge = true;
				}}
				onClose={(alert) => {
					selected = { ...selected, [alert.alert_id]: true };
					showClose = true;
				}}
				onSetStatus={setAlertStatus}
				onEdit={(alert) => {
					// Replaces the selection rather than extending it, like
					// Delete below: the edit dialog writes to whichever alert is
					// first in the selection, so "edit this one" must not depend
					// on what else happens to be ticked in the queue.
					selectOnly(alert.alert_id);
					showAlertEdit = true;
				}}
				onDelete={(alert) => {
					// Replaces the selection instead of extending it, unlike the
					// other single-alert actions here. The split view keeps a
					// checkbox on every row, so "delete this alert" must not sweep
					// up whatever else is ticked in the queue — a whole search,
					// possibly.
					selectOnly(alert.alert_id);
					showConfirmDelete = true;
				}}
				onCommentsChanged={async (alert) => {
					// Keeps the Comments tab's count in step with the thread the
					// user just wrote in — the alert payload carries the comment
					// ids, so only a re-fetch can move it.
					const updated = await alerts.get(alert.alert_id);
					if (updated) applyUpdatedAlert(updated);
				}}
				onOpenCluster={(cluster_id) => goto(`/alert-clusters/${cluster_id}`)}
				onPageChange={changePage}
				{queueTab}
				onQueueTabChange={changeQueueTab}
				queueWidth={layout.split_queue_width}
				onQueueWidthChange={(split_queue_width) => saveLayout({ ...layout, split_queue_width })}
				onAssignToMe={assignToCurrentUser}
				onAssign={openReassignDialog}
				onUnassign={unassign}
			>
				{#snippet filterBar()}
					{@render filterChips()}
				{/snippet}

				{#snippet selectionBar()}
					{@render bulkActions()}
				{/snippet}
			</AlertsSplitView>
		</div>
	{:else}
		<div class:opacity-60={status === 'loading'} class="flex min-h-0 grow flex-col gap-5">
			<!--
			  Fixed header strip: title, filter toggle / saved-filter
			  selector, action buttons, filter panel, applied-filter
			  labels, bulk-action bar, and top pagination all stay
			  pinned while the alert list below scrolls.
			-->
			<div class="flex shrink-0 flex-col gap-5">
				{@render queueToolbar()}

				{@render searchBar()}

				{#if query.view === 'list' && getPagesCount() > 1}
					<AlertsPagination page={query.page} pages={getPagesCount()} onPageChange={changePage} />
				{/if}

				{@render advancedFilters()}

				{@render filterChips()}

				{#if query.view === 'list' && getSelectedCount() > 0}
					<div class="flex flex-col gap-2">
						<div class="flex flex-wrap gap-2">{@render bulkActions()}</div>

						{#if showSelectionScope}
							{@render selectionScope()}
						{/if}
					</div>
				{/if}
			</div>

			{#if query.view === 'board'}
				<!--
				  The board brings its own column scrolling, so it opts
				  out of the fade-shrouded vertical scroller below and
				  just fills the remaining height.
				-->
				<div class="flex min-h-0 min-w-0 flex-1 flex-col pb-4">
					<AlertsBoard
						filters={query.filters}
						group={query.board_group}
						{severities}
						{alertStatuses}
						refreshKey={boardRefreshKey}
						onCountChange={(count) => (boardTotal = count)}
					/>
				</div>
			{:else}
				<!--
			  Scrollable alert list wrapped in a fade-shroud. The outer
			  `relative` div carries two `pointer-events-none`
			  pseudo-fades top and bottom so cards melt into the page
			  background instead of getting hard-clipped by the
			  viewport edge. The inner `<ul>` is the actual scroll
			  container — its own padding gives the fade some real
			  card content to fade over (without the padding the first
			  / last card sits flush against the fade and looks half-
			  obscured at rest).
			-->
				<div class="relative -mx-6 flex min-h-0 min-w-0 flex-1 flex-col">
					<ScrollArea class="min-h-0 min-w-0 flex-1">
						<ul class="flex min-w-0 flex-col gap-4 pb-6 pl-16 pr-16 pt-4">
							{#each alertsData.data as alert (alert.alert_id)}
								<li class="flex min-w-0 items-center gap-4">
									{#if selecting}
										<Checkbox
											checked={isSelected(alert.alert_id)}
											onCheckedChange={(v) => (selected = { ...selected, [alert.alert_id]: v })}
										/>
									{/if}

									<AlertCard
										{alert}
										{alertStatuses}
										expanded={expanded[alert.alert_id] ?? query.expanded}
										onExpandedChange={(v) => (expanded = { ...expanded, [alert.alert_id]: v })}
										onAssign={() => assign(alert)}
										onAssignToCurrentUser={() => assignToCurrentUser(alert)}
										onUnassign={() => unassign(alert)}
										onSetStatus={(status) => setAlertStatus(alert, status)}
										onShowEdit={() => {
											// The card's own alert, not the first of the
											// selection — see the split view's `onEdit`.
											selectOnly(alert.alert_id);
											showAlertEdit = true;
										}}
										onShowHistory={() => {
											selectOnly(alert.alert_id);
											showAlertHistory = true;
										}}
										onShowComments={() => {
											// Don't flag the alert as "bulk-selected" here — the
											// side panel is single-alert UX and doesn't occlude the
											// page, so toggling `selected` would surface the bulk
											// action bar (Merge / Assign / …) underneath the panel.
											commentsPanel.open({
												type: 'alerts',
												id: alert.alert_id,
												label: alert.alert_title ?? `Alert #${alert.alert_id}`
											});
										}}
										onShowInvestigationFlow={() =>
											investigationFlowPanel.open({
												id: alert.alert_id,
												label: alert.alert_title ?? `Alert #${alert.alert_id}`
											})}
										onShowMerge={() => {
											selected = { ...selected, [alert.alert_id]: true };
											// `mergeMode` is sticky, so every entry point sets it.
											// This button has always opened on a new case.
											mergeMode = 'new';
											showMerge = true;
										}}
										onShowClose={(withNote: boolean) => {
											if (!withNote) {
												void closeAlert(alert);
												return;
											}

											// The dialog spells out how many alerts it closes.
											selected = { ...selected, [alert.alert_id]: true };
											showClose = true;
										}}
										onUnlinkCase={(case_id: number) => {
											selectOnly(alert.alert_id);
											unlinkCase(case_id);
										}}
										onDelete={() => {
											selectOnly(alert.alert_id);
											showConfirmDelete = true;
										}}
									/>
								</li>
							{/each}
						</ul>
					</ScrollArea>

					<!--
				  Frosted fade-out strips so cards melt into the page
				  background at the top/bottom of the scroll viewport
				  instead of getting hard-clipped at the edge.
				  `pointer-events-none` keeps them click-through;
				  subtle `backdrop-blur` softens card text passing
				  under the fade.
				-->
					<div
						class="pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-gradient-to-b from-background via-background/85 to-transparent backdrop-blur-[1px]"
					></div>
					<div
						class="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-8 bg-gradient-to-t from-background via-background/85 to-transparent backdrop-blur-[1px]"
					></div>
				</div>
			{/if}
		</div>
	{/if}
</div>

<!--
	Outside the `selectedAlert` block: a selected search can start on an
	alert that is on no page loaded so far, so there may be no first
	alert to show — merging only needs the ids.
-->
<AlertsMergeDialog
	bind:open={showMerge}
	defaultMode={mergeMode}
	selectedAlertIds={getSelectedAlertIds()}
	selectedAlert={getSelectedAlertIds().length === 1 ? (selectedAlert ?? undefined) : undefined}
	onConfirm={confirmMergeAlerts}
	onClose={cancelSelect}
/>

{#if selectedAlert}
	<AlertHistoryDialog bind:open={showAlertHistory} onClose={cancelSelect} alert={selectedAlert} />

	<AlertEditDialog
		bind:open={showAlertEdit}
		onClose={cancelSelect}
		onSave={async (changes) => {
			await updateAlert(selectedAlertId, changes);
			showAlertEdit = false;
			cancelSelect();
		}}
		alert={selectedAlert}
	/>
{/if}

<!--
	Outside the `selectedAlert` block on purpose: creating an alert is
	the one alert action that does not need one to already exist.
-->
<AlertCreateDialog
	bind:open={showAlertCreate}
	onClose={() => (showAlertCreate = false)}
	onCreate={createAlert}
	saving={creatingAlert}
	{alertStatuses}
	{caseClassifications}
	{severities}
	{customers}
/>

<AlertsReasignDialog
	bind:open={reassignOpen}
	alert={reassignAlert}
	ownerId={reassignOwnerId}
	onOwnerIdChange={(ownerId) => (reassignOwnerId = ownerId)}
	onConfirm={confirmReassign}
/>

<AlertsCloseDialog
	bind:open={showClose}
	selectedAlerts={getSelectedAlerts()}
	onConfirm={closeWithNote}
/>

<ConfirmationDialog
	bind:open={showConfirmDelete}
	title="Are you sure?"
	message={`You are about to delete ${deleteTargetLabel()} forever. This cannot be reverted. All associated data will be deleted.`}
	onConfirm={deleteSelected}
	onCancel={() => (showConfirmDelete = false)}
/>

<ConfirmationDialog
	bind:open={showConfirmDeletePreset}
	title="Delete preset filter?"
	message={`Are you sure you want to delete "${selectedSavedFilter?.filter_name ?? ''}"? This cannot be undone.`}
	onConfirm={deleteSelectedSavedFilter}
	onCancel={() => (showConfirmDeletePreset = false)}
/>
