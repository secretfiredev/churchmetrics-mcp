import type {
	Campus,
	Category,
	ChurchEvent,
	ChurchRecord,
	GroupTag,
	Note,
	Organization,
	Projection,
	Region,
	ServiceTime,
} from "../src/churchmetrics";
import { addDays } from "../src/time";

export const BASE = "https://churchmetrics.com/api/v1/";

export const campuses: Campus[] = [
	{ id: 1, slug: "north", description: "North", region_id: null, timezone: "Central Time (US & Canada)", active: true },
	{ id: 2, slug: "south", description: "South", region_id: null, timezone: "Central Time (US & Canada)", active: true },
	{ id: 3, slug: "old", description: "Old Campus", region_id: null, timezone: "Central Time (US & Canada)", active: false },
];

export const categories: Category[] = [
	{ id: 10, name: "Adult Attendance", format: "number", kind: "Attendance" },
	{ id: 11, name: "Kids Attendance", format: "number", kind: "Attendance" },
	{ id: 20, name: "Giving", format: "currency", kind: "Contributions" },
];

// In these tests week 50 is the weekend ending Sunday 13 December 2026.
export const WEEK_50_SUNDAY = "2026-12-13";
export function sundayOfWeek(week: number): string {
	return addDays(WEEK_50_SUNDAY, (week - 50) * 7);
}

let nextId = 1000;

// A record at a local Central time, written as UTC the way Church Metrics stores it.
export function record(opts: {
	utc: string;
	week: number;
	campus: number;
	category: number;
	value: number | string;
	event?: string;
	replaces?: boolean;
}): ChurchRecord {
	const campus = campuses.find((c) => c.id === opts.campus)!;
	const category = categories.find((c) => c.id === opts.category)!;
	return {
		id: nextId++,
		week_reference: opts.week,
		service_date_time: opts.utc,
		service_timezone: "Central Time (US & Canada)",
		value: opts.value,
		replaces: opts.replaces ?? null,
		category,
		campus,
		event: opts.event ? { id: 99, name: opts.event } : null,
	};
}

// A Sunday 10am service (16:00 UTC) in the given week.
export function sunday(week: number, campus: number, category: number, value: number, extra: { event?: string; replaces?: boolean } = {}) {
	return record({ utc: `${sundayOfWeek(week)}T16:00:00Z`, week, campus, category, value, ...extra });
}

// A Saturday 5pm service (23:00 UTC) in the given week.
export function saturday(week: number, campus: number, category: number, value: number) {
	return record({ utc: `${addDays(sundayOfWeek(week), -1)}T23:00:00Z`, week, campus, category, value });
}

export interface FakeData {
	records?: ChurchRecord[];
	regions?: Region[];
	events?: ChurchEvent[];
	serviceTimes?: ServiceTime[];
	notes?: Note[];
	projections?: Projection[];
	organization?: Organization;
	groupRecords?: ChurchRecord[];
	groupChurches?: Organization[];
	groupTags?: GroupTag[];
	// Answer the regions endpoint with this status instead, as an account without regions might.
	regionsStatus?: number;
}

export interface FakeCall {
	url: URL;
	headers: Headers;
	method: string;
}

// A fake Church Metrics API that answers from in-memory data and applies the same
// filters the real one documents.
export function fakeChurchMetrics(input: ChurchRecord[] | FakeData, pageSize = 100) {
	const data: FakeData = Array.isArray(input) ? { records: input } : input;
	const calls: FakeCall[] = [];
	const fetchImpl = (async (request: RequestInfo | URL, init?: RequestInit) => {
		const url = new URL(String(request));
		calls.push({ url, headers: new Headers(init?.headers), method: init?.method ?? "GET" });
		const path = url.pathname.replace("/api/v1/", "");
		const q = url.searchParams;
		const num = (name: string) => (q.get(name) ? Number(q.get(name)) : undefined);

		const timed = <T extends { service_date_time: string; week_reference: number; campus: Campus; event: ChurchEvent | null }>(
			items: T[],
			category?: (item: T) => number,
		) =>
			items.filter((r) => {
				const t = Date.parse(r.service_date_time);
				if (q.get("start_time") && t < Date.parse(q.get("start_time")!)) return false;
				if (q.get("end_time") && t > Date.parse(q.get("end_time")!)) return false;
				if (num("start_week") !== undefined && r.week_reference < num("start_week")!) return false;
				if (num("end_week") !== undefined && r.week_reference > num("end_week")!) return false;
				if (num("week_reference") !== undefined && r.week_reference !== num("week_reference")) return false;
				if (num("campus_id") !== undefined && r.campus.id !== num("campus_id")) return false;
				if (num("event_id") !== undefined && r.event?.id !== num("event_id")) return false;
				if (category && num("category_id") !== undefined && category(r) !== num("category_id")) return false;
				return true;
			});

		let items: unknown[];
		const single = path.match(/^records\/(\d+)\.json$/);
		if (single) {
			const found = (data.records ?? []).find((r) => r.id === Number(single[1]));
			return found ? Response.json(found) : new Response("not found", { status: 404 });
		}
		if (path === "organizations/me.json") {
			return data.organization ? Response.json(data.organization) : new Response("not found", { status: 404 });
		}
		if (path === "campuses.json") items = campuses;
		else if (path === "categories.json") items = categories;
		else if (path === "regions.json") {
			if (data.regionsStatus) return new Response("no", { status: data.regionsStatus });
			items = data.regions ?? [];
		} else if (path === "events.json") items = data.events ?? [{ id: 99, name: "Easter" }];
		else if (path === "service_times.json") {
			items = (data.serviceTimes ?? []).filter((t) => num("event_id") === undefined || t.event?.id === num("event_id"));
		} else if (path === "records.json") items = timed(data.records ?? [], (r) => r.category.id);
		else if (path === "notes.json") items = timed(data.notes ?? []);
		else if (path === "projections.json") {
			items = (data.projections ?? []).filter((p) => {
				if (num("start_week") !== undefined && p.week_reference < num("start_week")!) return false;
				if (num("end_week") !== undefined && p.week_reference > num("end_week")!) return false;
				if (num("campus_id") !== undefined && p.campus.id !== num("campus_id")) return false;
				if (num("category_id") !== undefined && p.category.id !== num("category_id")) return false;
				return true;
			});
		} else if (path === "groups/records.json") items = timed(data.groupRecords ?? [], (r) => r.category.id);
		else if (path === "groups/churches.json") items = data.groupChurches ?? [];
		else if (path === "groups/tags.json") items = data.groupTags ?? [];
		else return new Response("not found", { status: 404 });

		const size = Math.min(Number(q.get("per_page") ?? 30), pageSize);
		const page = Number(q.get("page") ?? 1);
		// Like the real API, a full page carries one item more than per_page. Here that item
		// comes again on the next page, the worst case for double counting.
		const slice = items.slice((page - 1) * size, page * size + 1);
		const headers = new Headers({ "Content-Type": "application/json" });
		if (page * size < items.length) {
			const next = new URL(url);
			next.searchParams.set("page", String(page + 1));
			headers.set("Link", `<${next}>; rel='next'`);
		}
		return new Response(JSON.stringify(slice), { headers });
	}) as typeof fetch;
	return { fetch: fetchImpl, calls };
}

export function projection(week: number, campus: number, category: number, value: number): Projection {
	return {
		id: nextId++,
		week_reference: week,
		value,
		campus: campuses.find((c) => c.id === campus)!,
		category: categories.find((c) => c.id === category)!,
	};
}

export function serviceTime(opts: Partial<Omit<ServiceTime, "campus">> & { campus: number }): ServiceTime {
	return {
		id: nextId++,
		day_of_week: 0,
		time_of_day: "2000-01-01T10:00:00Z",
		timezone: "Central Time (US & Canada)",
		relation_to_sunday: "Current",
		date_start: null,
		date_end: null,
		replaces: null,
		event: null,
		...opts,
		campus: campuses.find((c) => c.id === opts.campus)!,
	};
}
