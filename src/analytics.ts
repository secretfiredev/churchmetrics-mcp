// Calculations on Church Metrics data. Nothing here calls the API, so the same functions
// can back other front ends (a web dashboard, say) as well as the MCP tools.
//
// To keep CPU time low on the Workers free plan, grouping works on week_reference and never
// converts each record's time zone.

import type { Campus, Category, ChurchRecord, Region } from "./churchmetrics";

// ---------- numbers ----------

export function toNumber(value: unknown): number | null {
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value.replace(/[,$\s]/g, ""));
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

export function round(value: number, places = 2): number {
	const factor = 10 ** places;
	return Math.round(value * factor) / factor;
}

export function roundOrNull(value: number | null, places = 2): number | null {
	return value === null ? null : round(value, places);
}

export function percentChange(current: number, previous: number): number | null {
	return previous === 0 ? null : round(((current - previous) / previous) * 100, 1);
}

export function change(current: number | null, previous: number | null) {
	if (current === null || previous === null) return { change: null, percent_change: null };
	return { change: round(current - previous), percent_change: percentChange(current, previous) };
}

export function mean(values: number[]): number | null {
	return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

export function median(values: number[]): number | null {
	if (!values.length) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

// Least-squares slope through the points that have a value: the average change per step.
export function slope(values: (number | null)[]): number | null {
	const points = values.flatMap((value, index) => (value === null ? [] : [[index, value] as const]));
	if (points.length < 3) return null;
	const xMean = mean(points.map(([x]) => x)) ?? 0;
	const yMean = mean(points.map(([, y]) => y)) ?? 0;
	let numerator = 0;
	let denominator = 0;
	for (const [x, y] of points) {
		numerator += (x - xMean) * (y - yMean);
		denominator += (x - xMean) ** 2;
	}
	return denominator === 0 ? null : numerator / denominator;
}

// ---------- which records count ----------

// Regular services have no event. Event services (Easter, say) count toward the week only
// when they replace a regular service, which Church Metrics marks with `replaces`.
export function countsTowardWeekend(record: Pick<ChurchRecord, "event" | "replaces">): boolean {
	return record.event == null || record.replaces === true;
}

export interface Selection {
	categoryIds: Set<number>;
	campusIds: Set<number>;
	includeAllEvents?: boolean;
}

export interface Selected {
	records: ChurchRecord[];
	excludedCount: number;
	excludedEvents: string[];
}

export function selectRecords(records: ChurchRecord[], selection: Selection): Selected {
	const kept: ChurchRecord[] = [];
	const excludedEvents = new Set<string>();
	let excludedCount = 0;
	for (const record of records) {
		if (!selection.categoryIds.has(record.category?.id) || !selection.campusIds.has(record.campus?.id)) continue;
		if (!selection.includeAllEvents && !countsTowardWeekend(record)) {
			excludedCount++;
			if (record.event?.name) excludedEvents.add(record.event.name);
			continue;
		}
		kept.push(record);
	}
	return { records: kept, excludedCount, excludedEvents: [...excludedEvents].sort() };
}

// ---------- grouping ----------

export type GroupBy = "total" | "campus" | "region" | "category";

export interface Lookup {
	campuses: Map<number, Campus>;
	categories: Map<number, Category>;
	regionOfCampus: Map<number, Region>;
}

export function makeLookup(campuses: Campus[], categories: Category[], regions: Region[]): Lookup {
	const regionOfCampus = new Map<number, Region>();
	const regionById = new Map(regions.map((region) => [region.id, region]));
	for (const region of regions) for (const id of region.campus_ids ?? []) regionOfCampus.set(id, region);
	for (const campus of campuses) {
		const region = campus.region_id == null ? undefined : regionById.get(campus.region_id);
		if (region && !regionOfCampus.has(campus.id)) regionOfCampus.set(campus.id, region);
	}
	return {
		campuses: new Map(campuses.map((campus) => [campus.id, campus])),
		categories: new Map(categories.map((category) => [category.id, category])),
		regionOfCampus,
	};
}

export interface Group {
	key: string;
	label: string;
}

export function campusName(campus: (Pick<Campus, "id" | "description"> & { slug?: string }) | undefined, id?: number): string {
	return campus?.description || campus?.slug || `Campus ${campus?.id ?? id}`;
}

export function groupOf(record: ChurchRecord, by: GroupBy, lookup: Lookup): Group {
	switch (by) {
		case "campus":
			return { key: `campus:${record.campus.id}`, label: campusName(lookup.campuses.get(record.campus.id) ?? record.campus) };
		case "region": {
			const region = lookup.regionOfCampus.get(record.campus.id);
			return region ? { key: `region:${region.id}`, label: region.name } : { key: "region:none", label: "No region" };
		}
		case "category": {
			const category = lookup.categories.get(record.category.id) ?? record.category;
			return { key: `category:${category.id}`, label: category.name };
		}
		default:
			return { key: "total", label: "All" };
	}
}

export interface Bucket {
	total: number;
	records: number;
	services: Set<string>;
	campuses: Set<number>;
	events: Set<string>;
}

export function newBucket(): Bucket {
	return { total: 0, records: 0, services: new Set(), campuses: new Set(), events: new Set() };
}

export function addRecord(bucket: Bucket, record: ChurchRecord): void {
	bucket.total += toNumber(record.value) ?? 0;
	bucket.records++;
	bucket.services.add(`${record.campus?.id}@${record.service_date_time}`);
	bucket.campuses.add(record.campus?.id);
	if (record.event?.name) bucket.events.add(record.event.name);
}

export interface WeekGroups {
	// Every record of the week, whatever the group.
	all: Bucket;
	groups: Map<string, { label: string; bucket: Bucket }>;
}

// Totals for each week, and for each group within each week.
export function byWeek(records: ChurchRecord[], by: GroupBy, lookup: Lookup): Map<number, WeekGroups> {
	const weeks = new Map<number, WeekGroups>();
	for (const record of records) {
		let week = weeks.get(record.week_reference);
		if (!week) {
			week = { all: newBucket(), groups: new Map() };
			weeks.set(record.week_reference, week);
		}
		addRecord(week.all, record);
		const group = groupOf(record, by, lookup);
		let entry = week.groups.get(group.key);
		if (!entry) {
			entry = { label: group.label, bucket: newBucket() };
			week.groups.set(group.key, entry);
		}
		addRecord(entry.bucket, record);
	}
	return weeks;
}

// Sorted, unique labels for every group seen in any week.
export function groupLabels(weeks: Iterable<WeekGroups>): Map<string, string> {
	const labels = new Map<string, string>();
	for (const week of weeks) for (const [key, { label }] of week.groups) labels.set(key, label);
	return new Map([...labels].sort((a, b) => a[1].localeCompare(b[1])));
}

// ---------- data checks ----------

export interface Outlier {
	value: number;
	typical: number;
	ratio: number;
}

// Flags a value far from what's typical for the same campus and category, such as 3,000
// typed for 300. Small numbers are skipped, since they swing a lot on their own.
export function outlier(value: number, history: number[], minimumTypical = 10): Outlier | null {
	const typical = median(history);
	if (typical === null || history.length < 3 || typical < minimumTypical) return null;
	const ratio = value / typical;
	if (ratio >= 2.5 || ratio <= 0.4) return { value, typical: round(typical), ratio: round(ratio, 2) };
	return null;
}
