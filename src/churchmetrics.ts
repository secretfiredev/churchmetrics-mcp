// A small, read-only client for the Church Metrics API (https://churchmetrics.com/api/v1/).
//
// Only GET requests exist here on purpose. A Church Metrics API key belongs to an admin
// account and can also create and delete data, so this server keeps every write path out
// of the code.

export const DEFAULT_BASE_URL = "https://churchmetrics.com/api/v1/";

// Workers Free allows 50 outbound requests per incoming request. Stay under it so a large
// query ends with a clear message instead of a runtime error.
export const DEFAULT_MAX_REQUESTS = 40;

export interface Campus {
	id: number;
	slug: string;
	description: string;
	region_id: number | null;
	timezone: string;
	active: boolean;
}

export interface Category {
	id: number;
	name: string;
	format: string;
	kind?: string;
}

export interface ChurchEvent {
	id: number;
	name: string;
}

export interface Region {
	id: number;
	name: string;
	campus_ids: number[];
}

export interface ServiceTime {
	id: number;
	// 0 is Sunday.
	day_of_week: number;
	// A time of day stored on the date 2000-01-01, such as "2000-01-01T16:00:00Z".
	time_of_day: string;
	timezone: string;
	// Whether the service falls before, on or after the Sunday of its week.
	relation_to_sunday: string;
	// Set only for event service times.
	date_start: string | null;
	date_end: string | null;
	replaces: boolean | null;
	campus: Campus;
	event: ChurchEvent | null;
}

export interface Note {
	id: number;
	week_reference: number;
	service_date_time: string;
	service_timezone: string;
	text: string;
	campus: Campus;
	event: ChurchEvent | null;
}

export interface Projection {
	id: number;
	value: number | string | null;
	week_reference: number;
	campus: Campus;
	category: Category;
}

export interface Organization {
	id: number;
	name: string;
	currency: string;
	street?: string;
	city?: string;
	state?: string;
	postal_code?: string;
	country?: string;
	phone?: string;
}

export interface GroupTag {
	id: number;
	name: string;
	churches: number[];
}

export interface ChurchRecord {
	id: number;
	week_reference: number;
	service_date_time: string;
	service_timezone: string;
	value: number | string | null;
	replaces: boolean | null;
	category: Category;
	campus: Campus;
	event: ChurchEvent | null;
}

export type ChurchMetricsErrorCode =
	| "not_configured"
	| "unauthorized"
	| "rate_limited"
	| "forbidden"
	| "not_found"
	| "upstream_error"
	| "request_budget";

export class ChurchMetricsError extends Error {
	constructor(
		readonly code: ChurchMetricsErrorCode,
		message: string,
		readonly status?: number,
	) {
		super(message);
		this.name = "ChurchMetricsError";
	}
}

export interface ClientOptions {
	email: string | undefined;
	apiKey: string | undefined;
	baseUrl?: string;
	fetch?: typeof fetch;
	maxRequests?: number;
	retryDelayMs?: number;
	// Leave out every giving category (kind Contributions, or currency format) and its
	// numbers and goals, for churches that don't want giving in Claude.
	hideGiving?: boolean;
}

export interface ListResult<T> {
	items: T[];
	// True when the request budget ran out before the last page.
	truncated: boolean;
}

type Params = Record<string, string | number | undefined>;

export interface ListOptions {
	// Stop after this many pages, for when a sample is enough.
	maxPages?: number;
}

export class ChurchMetricsClient {
	private readonly baseUrl: URL;
	private readonly doFetch: typeof fetch;
	private readonly maxRequests: number;
	private readonly retryDelayMs: number;
	private requestsMade = 0;
	private categories: Promise<ListResult<Category>> | null = null;

	constructor(private readonly options: ClientOptions) {
		this.baseUrl = new URL(options.baseUrl ?? DEFAULT_BASE_URL);
		this.doFetch = options.fetch ?? ((input, init) => fetch(input, init));
		this.maxRequests = options.maxRequests ?? DEFAULT_MAX_REQUESTS;
		this.retryDelayMs = options.retryDelayMs ?? 500;
	}

	get requestCount(): number {
		return this.requestsMade;
	}

	get requestsLeft(): number {
		return this.maxRequests - this.requestsMade;
	}

	listCampuses(): Promise<ListResult<Campus>> {
		return this.list<Campus>("campuses.json");
	}

	get hidesGiving(): boolean {
		return this.options.hideGiving === true;
	}

	async listCategories(): Promise<ListResult<Category>> {
		const all = await this.allCategories();
		return this.hidesGiving ? { ...all, items: all.items.filter((c) => !isGiving(c)) } : all;
	}

	listEvents(): Promise<ListResult<ChurchEvent>> {
		return this.list<ChurchEvent>("events.json");
	}

	listRegions(): Promise<ListResult<Region>> {
		return this.list<Region>("regions.json");
	}

	// Accepts event_id.
	listServiceTimes(params: Params = {}): Promise<ListResult<ServiceTime>> {
		return this.list<ServiceTime>("service_times.json", params);
	}

	// Records accept start_time, end_time, start_week, end_week, category_id, event_id,
	// campus_id and week_reference.
	listRecords(params: Params, options?: ListOptions): Promise<ListResult<ChurchRecord>> {
		return this.withoutGiving(this.list<ChurchRecord>("records.json", params, options));
	}

	async getRecord(id: number): Promise<ChurchRecord> {
		const record = await this.getOne<ChurchRecord>(`records/${encodeId(id)}.json`);
		if (this.hidesGiving && (await this.isHidden(record.category))) {
			throw new ChurchMetricsError("not_found", "Church Metrics could not find that item.");
		}
		return record;
	}

	// Notes accept the same filters as records, except category_id.
	listNotes(params: Params): Promise<ListResult<Note>> {
		return this.list<Note>("notes.json", params);
	}

	// Projections (goals) accept category_id, campus_id, start_week and end_week.
	listProjections(params: Params): Promise<ListResult<Projection>> {
		return this.withoutGiving(this.list<Projection>("projections.json", params));
	}

	getOrganization(): Promise<Organization> {
		return this.getOne<Organization>("organizations/me.json");
	}

	// Group accounts (networks and denominations) only. These accept church_id and tag_id,
	// and group records also accept the record filters.
	listGroupRecords(params: Params): Promise<ListResult<ChurchRecord>> {
		return this.withoutGiving(this.list<ChurchRecord>("groups/records.json", params));
	}

	// Fetched once per client and shared, so hiding giving costs at most one extra request.
	private allCategories(): Promise<ListResult<Category>> {
		if (!this.categories) {
			this.categories = this.list<Category>("categories.json");
			this.categories.catch(() => {
				this.categories = null;
			});
		}
		return this.categories;
	}

	// A category is hidden if it's giving by its own fields, or by the church's category list
	// (records don't always say what kind their category is).
	private async isHidden(category: Category | undefined): Promise<boolean> {
		if (!category) return false;
		if (isGiving(category)) return true;
		const { items } = await this.allCategories();
		return items.some((c) => c.id === category.id && isGiving(c));
	}

	private async withoutGiving<T extends { category: Category }>(pending: Promise<ListResult<T>>): Promise<ListResult<T>> {
		if (!this.hidesGiving) return pending;
		const [result, all] = await Promise.all([pending, this.allCategories()]);
		const hidden = new Set(all.items.filter(isGiving).map((c) => c.id));
		return { ...result, items: result.items.filter((item) => !hidden.has(item.category?.id) && !isGiving(item.category)) };
	}

	listGroupChurches(params: Params = {}): Promise<ListResult<Organization>> {
		return this.list<Organization>("groups/churches.json", params);
	}

	listGroupTags(params: Params = {}): Promise<ListResult<GroupTag>> {
		return this.list<GroupTag>("groups/tags.json", params);
	}

	async getOne<T>(path: string): Promise<T> {
		const response = await this.get(this.buildUrl(path, {}));
		const body = (await response.json()) as unknown;
		if (!body || typeof body !== "object" || Array.isArray(body)) {
			throw new ChurchMetricsError(
				"upstream_error",
				`Church Metrics returned an unexpected response for ${path}.`,
			);
		}
		return body as T;
	}

	// Fetches every page by following the Link header, as the API docs ask, until the
	// request budget (or maxPages) runs out.
	async list<T>(path: string, params: Params = {}, options: ListOptions = {}): Promise<ListResult<T>> {
		let url: URL | null = this.buildUrl(path, { per_page: 100, ...params });
		const items: T[] = [];
		// Church Metrics can send one more item than per_page, which may come again on the
		// next page, so each id is kept once.
		const seen = new Set<unknown>();
		for (let pages = 0; url; pages++) {
			if (this.requestsLeft <= 0 || pages >= (options.maxPages ?? Number.POSITIVE_INFINITY)) {
				return { items, truncated: true };
			}
			const response = await this.get(url);
			const page = (await response.json()) as unknown;
			if (!Array.isArray(page)) {
				throw new ChurchMetricsError(
					"upstream_error",
					`Church Metrics returned an unexpected response for ${path}.`,
				);
			}
			for (const item of page as T[]) {
				const id = (item as { id?: unknown } | null)?.id;
				if (id !== undefined && id !== null) {
					if (seen.has(id)) continue;
					seen.add(id);
				}
				items.push(item);
			}
			url = this.nextPage(response.headers.get("Link"));
		}
		return { items, truncated: false };
	}

	private buildUrl(path: string, params: Params): URL {
		const url = new URL(path, this.baseUrl);
		for (const [key, value] of Object.entries(params)) {
			if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
		}
		return url;
	}

	// Follow only links on the Church Metrics host, so the credentials never go anywhere else.
	private nextPage(link: string | null): URL | null {
		if (!link) return null;
		for (const part of link.split(",")) {
			// Church Metrics sends rel='next' with single quotes, though its docs show double.
			const match = part.match(/<([^>]+)>\s*;\s*rel=["']?next\b/i);
			if (!match) continue;
			const next = new URL(match[1], this.baseUrl);
			if (next.origin !== this.baseUrl.origin || next.protocol !== "https:") return null;
			return next;
		}
		return null;
	}

	private async get(url: URL): Promise<Response> {
		const { email, apiKey } = this.options;
		if (!email || !apiKey) {
			throw new ChurchMetricsError(
				"not_configured",
				"This server has no Church Metrics credentials. Set the CM_EMAIL and CM_API_KEY secrets on the Worker.",
			);
		}

		// Two retries for Church Metrics outages (5xx), as its docs ask clients to retry.
		for (let attempt = 0; ; attempt++) {
			if (this.requestsLeft <= 0) {
				throw new ChurchMetricsError(
					"request_budget",
					"This question needs more Church Metrics requests than one call allows. Ask for a shorter date range or one campus or category at a time.",
				);
			}
			this.requestsMade++;
			const response = await this.doFetch(url.toString(), {
				method: "GET",
				headers: {
					"X-Auth-User": email,
					"X-Auth-Key": apiKey,
					Accept: "application/json",
					"Content-Type": "application/json; charset=utf-8",
				},
				redirect: "manual",
			});

			if (response.ok) return response;

			if (response.status >= 500 && attempt < 2) {
				await response.body?.cancel();
				await sleep(this.retryDelayMs * (attempt + 1));
				continue;
			}
			throw await toError(response);
		}
	}
}

async function toError(response: Response): Promise<ChurchMetricsError> {
	const body = (await response.text().catch(() => "")).slice(0, 300);
	const status = response.status;
	if (status === 401) {
		return new ChurchMetricsError(
			"unauthorized",
			"Church Metrics rejected the credentials. Check CM_EMAIL and CM_API_KEY. Only admin accounts have API keys.",
			status,
		);
	}
	if (status === 403 && /rate limit/i.test(body)) {
		return new ChurchMetricsError(
			"rate_limited",
			"Church Metrics' limit of 5,000 requests an hour was reached. Try again later.",
			status,
		);
	}
	if (status === 403) {
		return new ChurchMetricsError(
			"forbidden",
			"Church Metrics refused the request. The account behind CM_EMAIL may not be an admin.",
			status,
		);
	}
	if (status === 404) {
		return new ChurchMetricsError("not_found", "Church Metrics could not find that item.", status);
	}
	if (status >= 300 && status < 400) {
		return new ChurchMetricsError(
			"upstream_error",
			`Church Metrics answered with a redirect (${status}), which this server does not follow.`,
			status,
		);
	}
	return new ChurchMetricsError(
		"upstream_error",
		`Church Metrics returned an error (${status}). Try again later.`,
		status,
	);
}

export function isGiving(category: Pick<Category, "kind" | "format"> | undefined): boolean {
	if (!category) return false;
	return category.kind?.toLowerCase() === "contributions" || category.format?.toLowerCase() === "currency";
}

function encodeId(id: number): string {
	if (!Number.isSafeInteger(id) || id <= 0) {
		throw new ChurchMetricsError("not_found", "That id isn't valid.");
	}
	return String(id);
}

function sleep(ms: number): Promise<void> {
	return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}
