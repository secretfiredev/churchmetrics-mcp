// Helpers shared by the tools: choosing campuses and categories, turning dates into week
// numbers, and fetching records for a set of weeks with as few requests as possible.

import {
	type Campus,
	type Category,
	type ChurchMetricsClient,
	ChurchMetricsError,
	type ChurchRecord,
	type Region,
} from "../churchmetrics";
import { type Lookup, makeLookup } from "../analytics";
import { addDays, daysBetween, isIsoDate, todayIn } from "../time";
import {
	findAnchor,
	firstSundayFrom,
	lastSundayBy,
	mostRecentWeekend,
	type WeekAnchor,
	weekFor,
} from "../weeks";

export const MAX_RANGE_DAYS = 366;

export class ToolInputError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ToolInputError";
	}
}

export function requireDate(value: string | undefined, name: string): void {
	if (value !== undefined && !isIsoDate(value)) {
		throw new ToolInputError(`${name} must be a real date written as YYYY-MM-DD.`);
	}
}

export function clamp(value: number, min: number, max: number): number {
	return Math.min(max, Math.max(min, Math.trunc(value)));
}

// ---------- campuses, categories and regions ----------

export interface Context {
	categories: Category[];
	campuses: Campus[];
	regions: Region[];
	lookup: Lookup;
	truncated: boolean;
}

export async function loadContext(client: ChurchMetricsClient): Promise<Context> {
	const [categories, campuses, regions] = await Promise.all([
		client.listCategories(),
		client.listCampuses(),
		listRegionsOrNone(client),
	]);
	return {
		categories: categories.items,
		campuses: campuses.items,
		regions: regions.items,
		lookup: makeLookup(campuses.items, categories.items, regions.items),
		truncated: categories.truncated || campuses.truncated || regions.truncated,
	};
}

// Regions are optional in Church Metrics; an account without them may refuse the request.
export async function listRegionsOrNone(client: ChurchMetricsClient) {
	try {
		return await client.listRegions();
	} catch (error) {
		if (error instanceof ChurchMetricsError && (error.code === "not_found" || error.code === "forbidden")) {
			return { items: [] as Region[], truncated: false };
		}
		throw error;
	}
}

export function isAttendance(category: Category): boolean {
	return category.kind ? category.kind.toLowerCase() === "attendance" : /attendance/i.test(category.name);
}

export function chooseCategories(all: Category[], ids?: number[]): Category[] {
	if (ids?.length) {
		const unknown = ids.filter((id) => !all.some((category) => category.id === id));
		if (unknown.length) {
			throw new ToolInputError(`Unknown category id: ${unknown.join(", ")}. Call list_categories to see them.`);
		}
		return all.filter((category) => ids.includes(category.id));
	}
	const byKind = all.filter((category) => category.kind?.toLowerCase() === "attendance");
	if (byKind.length) return byKind;
	const byName = all.filter((category) => /attendance/i.test(category.name));
	if (byName.length) return byName;
	throw new ToolInputError("No attendance categories were found. Call list_categories and pass category_ids.");
}

export function chooseCampuses(all: Campus[], ids?: number[]): Campus[] {
	if (ids?.length) {
		const unknown = ids.filter((id) => !all.some((campus) => campus.id === id));
		if (unknown.length) {
			throw new ToolInputError(`Unknown campus id: ${unknown.join(", ")}. Call list_campuses to see them.`);
		}
		return all.filter((campus) => ids.includes(campus.id));
	}
	const active = all.filter((campus) => campus.active !== false);
	if (!active.length) throw new ChurchMetricsError("not_found", "Church Metrics has no active campuses.");
	return active;
}

export function zoneOf(campuses: Campus[]): string {
	return campuses[0]?.timezone ?? "Etc/UTC";
}

export function describeCategories(categories: Category[]) {
	return categories.map((category) => ({ id: category.id, name: category.name, format: category.format }));
}

// ---------- weeks ----------

export interface WindowArgs {
	start_date?: string;
	end_date?: string;
	weeks?: number;
	now?: Date;
}

export interface WeekWindow {
	anchor: WeekAnchor;
	firstSunday: string;
	lastSunday: string;
	firstWeek: number;
	lastWeek: number;
	count: number;
}

// The weekends from start_date to end_date. Without start_date it counts back `weeks`
// weekends; without end_date it ends at the most recent weekend.
export async function resolveWindow(
	client: ChurchMetricsClient,
	args: WindowArgs,
	options: { defaultWeeks: number; maxWeeks: number; zone: string; categoryId?: number; campusId?: number },
): Promise<WeekWindow> {
	requireDate(args.start_date, "start_date");
	requireDate(args.end_date, "end_date");
	if (args.start_date && args.end_date && args.start_date > args.end_date) {
		throw new ToolInputError("end_date is before start_date.");
	}
	const latest = mostRecentWeekend(todayIn(options.zone, args.now));
	const lastSunday = args.end_date ? lastSundayBy(args.end_date) : latest;
	const weeks = clamp(args.weeks ?? options.defaultWeeks, 1, options.maxWeeks);
	const firstSunday = args.start_date ? firstSundayFrom(args.start_date) : addDays(lastSunday, -7 * (weeks - 1));
	if (firstSunday > lastSunday) throw new ToolInputError("That range doesn't include a weekend.");
	const count = daysBetween(firstSunday, lastSunday) / 7 + 1;
	if (count > options.maxWeeks) {
		throw new ToolInputError(`Ask for at most ${options.maxWeeks} weeks at a time.`);
	}
	const anchor = await findAnchor(client, {
		near: [lastSunday, latest],
		categoryId: options.categoryId,
		campusId: options.campusId,
	});
	return {
		anchor,
		firstSunday,
		lastSunday,
		firstWeek: weekFor(anchor, firstSunday),
		lastWeek: weekFor(anchor, lastSunday),
		count,
	};
}

export function anchorNotes(anchor: WeekAnchor): string[] {
	return anchor.estimated
		? [
				"No numbers were found near these dates, so the dates for Church Metrics' week numbers are estimated.",
			]
		: [];
}

// ---------- fetching records by week ----------

export interface FetchScope {
	categories: Category[];
	allCategoryCount: number;
	campuses: Campus[];
}

export interface Fetched {
	records: ChurchRecord[];
	truncated: boolean;
}

// Fetches the records for one or more ranges of weeks, inclusive. With three categories or
// fewer it asks for each category on its own, which is far fewer pages than every category.
export async function fetchWeeks(
	client: ChurchMetricsClient,
	ranges: [number, number][],
	scope: FetchScope,
): Promise<Fetched> {
	const perCategory = scope.categories.length <= 3 && scope.categories.length < scope.allCategoryCount;
	const categoryFilters: (number | undefined)[] = perCategory
		? scope.categories.map((category) => category.id)
		: [undefined];
	const campusId = scope.campuses.length === 1 ? scope.campuses[0].id : undefined;

	const requests = mergeRanges(ranges).flatMap(([first, last]) =>
		categoryFilters.map((categoryId) =>
			client.listRecords({
				...(first === last
					? { week_reference: first }
					: // Padded by a week each side and filtered below, in case either end is exclusive.
						{ start_week: first - 1, end_week: last + 1 }),
				category_id: categoryId,
				campus_id: campusId,
			}),
		),
	);
	const results = await Promise.all(requests);

	const inRange = (week: number) => ranges.some(([first, last]) => week >= first && week <= last);
	const seen = new Set<number>();
	const records: ChurchRecord[] = [];
	for (const result of results) {
		for (const record of result.items) {
			if (seen.has(record.id) || !inRange(record.week_reference)) continue;
			seen.add(record.id);
			records.push(record);
		}
	}
	return { records, truncated: results.some((result) => result.truncated) };
}

export function mergeRanges(ranges: [number, number][]): [number, number][] {
	const sorted = ranges.map(([a, b]) => [Math.min(a, b), Math.max(a, b)] as [number, number]).sort((x, y) => x[0] - y[0]);
	const merged: [number, number][] = [];
	for (const range of sorted) {
		const last = merged[merged.length - 1];
		if (last && range[0] <= last[1] + 1) last[1] = Math.max(last[1], range[1]);
		else merged.push([...range]);
	}
	return merged;
}

export const INCOMPLETE_NOTE =
	"Church Metrics had more data than one call can fetch, so these numbers may be incomplete. Ask for fewer weeks, campuses or categories.";
