// Tools that list how a church is set up in Church Metrics: campuses, categories, regions,
// events, service times and the organization itself.

import type { ChurchMetricsClient, ServiceTime } from "../churchmetrics";
import { campusName, countsTowardWeekend } from "../analytics";
import { todayIn } from "../time";
import { listRegionsOrNone } from "./shared";

const truncatedWarning = (what: string) => ({ warning: `The ${what} list was cut short. Some are missing.` });

// ---------- list_campuses ----------

export async function listCampuses(client: ChurchMetricsClient, args: { include_inactive?: boolean }) {
	const [{ items, truncated }, regions] = await Promise.all([client.listCampuses(), listRegionsOrNone(client)]);
	const regionNames = new Map(regions.items.map((region) => [region.id, region.name]));
	const campuses = items
		.filter((campus) => args.include_inactive || campus.active !== false)
		.map((campus) => ({
			id: campus.id,
			name: campusName(campus),
			code: campus.slug,
			region_id: campus.region_id ?? null,
			region: campus.region_id == null ? null : (regionNames.get(campus.region_id) ?? null),
			timezone: campus.timezone,
			active: campus.active,
		}));
	return { campuses, count: campuses.length, ...(truncated ? truncatedWarning("campus") : {}) };
}

// ---------- list_categories ----------

export async function listCategories(client: ChurchMetricsClient) {
	const { items, truncated } = await client.listCategories();
	const categories = items.map((category) => ({
		id: category.id,
		name: category.name,
		kind: category.kind ?? null,
		format: category.format,
	}));
	return {
		categories,
		count: categories.length,
		...(client.hidesGiving
			? { note: "This server is set up to leave giving out, so giving categories and numbers aren't available." }
			: {}),
		...(truncated ? truncatedWarning("category") : {}),
	};
}

// ---------- list_regions ----------

export async function listRegions(client: ChurchMetricsClient) {
	const [regions, campuses] = await Promise.all([listRegionsOrNone(client), client.listCampuses()]);
	const byId = new Map(campuses.items.map((campus) => [campus.id, campus]));
	const rows = regions.items.map((region) => ({
		id: region.id,
		name: region.name,
		campuses: (region.campus_ids ?? []).map((id) => ({ id, name: campusName(byId.get(id), id) })),
	}));
	const grouped = new Set(rows.flatMap((row) => row.campuses.map((campus) => campus.id)));
	const ungrouped = campuses.items
		.filter((campus) => campus.active !== false && !grouped.has(campus.id))
		.map((campus) => ({ id: campus.id, name: campusName(campus) }));
	return {
		regions: rows,
		count: rows.length,
		...(ungrouped.length ? { campuses_without_region: ungrouped } : {}),
		...(rows.length ? {} : { note: "This church doesn't use regions in Church Metrics." }),
		...(regions.truncated || campuses.truncated ? truncatedWarning("region") : {}),
	};
}

// ---------- list_events ----------

export async function listEvents(client: ChurchMetricsClient) {
	const { items, truncated } = await client.listEvents();
	const events = items
		.map((event) => ({ id: event.id, name: event.name }))
		.sort((a, b) => a.name.localeCompare(b.name));
	return { events, count: events.length, ...(truncated ? truncatedWarning("event") : {}) };
}

// ---------- list_service_times ----------

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export interface ServiceTimeArgs {
	campus_id?: number;
	event_id?: number;
	include_past_events?: boolean;
	now?: Date;
}

export async function listServiceTimes(client: ChurchMetricsClient, args: ServiceTimeArgs) {
	const { items, truncated } = await client.listServiceTimes({ event_id: args.event_id });
	const today = todayIn(items[0]?.campus?.timezone ?? "Etc/UTC", args.now);
	const rows = items
		.filter((time) => args.campus_id === undefined || time.campus?.id === args.campus_id)
		.filter((time) => args.include_past_events || !time.date_end || time.date_end >= today)
		.map(serviceTimeRow)
		.sort(
			(a, b) =>
				a.campus.localeCompare(b.campus) ||
				Number(a.event !== null) - Number(b.event !== null) ||
				(a.date_start ?? "").localeCompare(b.date_start ?? "") ||
				a.day_order - b.day_order ||
				a.time.localeCompare(b.time),
		)
		.map(({ day_order, ...row }) => row);
	return {
		service_times: rows,
		count: rows.length,
		notes: [
			"Times are shown as Church Metrics stores them.",
			"Regular services have no event. An event service counts toward the weekend only when counts_toward_weekend is true.",
		],
		...(truncated ? truncatedWarning("service time") : {}),
	};
}

export function serviceTimeRow(time: ServiceTime) {
	return {
		id: time.id,
		campus_id: time.campus?.id,
		campus: campusName(time.campus),
		day: DAYS[time.day_of_week] ?? String(time.day_of_week),
		time: typeof time.time_of_day === "string" ? time.time_of_day.slice(11, 16) : "",
		relation_to_sunday: time.relation_to_sunday ?? null,
		event: time.event?.name ?? null,
		date_start: time.date_start ?? null,
		date_end: time.date_end ?? null,
		counts_toward_weekend: countsTowardWeekend(time),
		day_order: dayOrder(time),
	};
}

// Orders a weekend's services: Saturday before Sunday, and services after Sunday last.
function dayOrder(time: ServiceTime): number {
	const relation = (time.relation_to_sunday ?? "").toLowerCase();
	const shift = relation === "before" ? -7 : relation === "after" ? 7 : 0;
	return time.day_of_week + shift;
}

// ---------- get_organization ----------

export async function getOrganization(client: ChurchMetricsClient) {
	const org = await client.getOrganization();
	return {
		id: org.id,
		name: org.name,
		currency: org.currency ?? null,
		city: org.city ?? null,
		state: org.state ?? null,
		country: org.country ?? null,
	};
}
