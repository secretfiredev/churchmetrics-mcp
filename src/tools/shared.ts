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
	sundayFor,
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
	// True when even the newest weeks were cut short, so their totals may be too low.
	truncated: boolean;
	// Weeks that were asked for but not fetched, oldest first. They may well have numbers, so
	// never treat them as empty.
	missing: number[];
}

// Small, in case a week takes many requests, but enough for compare_weekends to get
// everything it needs in one go.
const FIRST_BLOCK_WEEKS = 5;

// Fetches the records for one or more ranges of weeks, inclusive. With three categories or
// fewer it asks for each category on its own, which is far fewer pages than every category.
//
// It works back from the newest weeks in blocks, so if the request budget runs out it's the
// oldest weeks that are missing. Each block is sized from what the last one cost. Separate
// ranges go back side by side; `paired` keeps two ranges separate even if they touch, so
// both lose the same weeks.
export async function fetchWeeks(
	client: ChurchMetricsClient,
	ranges: [number, number][],
	scope: FetchScope,
	options: { paired?: boolean } = {},
): Promise<Fetched> {
	const perCategory = scope.categories.length <= 3 && scope.categories.length < scope.allCategoryCount;
	const categoryFilters: (number | undefined)[] = perCategory
		? scope.categories.map((category) => category.id)
		: [undefined];
	const campusId = scope.campuses.length === 1 ? scope.campuses[0].id : undefined;

	const lanes = (options.paired ? ranges : mergeRanges(ranges)).map(([first, last]) => ({ first, next: last }));
	const records = new Map<number, ChurchRecord>();
	const done = new Set<number>();
	// Ranges are padded by a week at each end in case Church Metrics leaves the end weeks out,
	// until a result shows that it includes them.
	const pad = { start: 1, end: 1 };
	let size = Math.max(1, Math.floor(FIRST_BLOCK_WEEKS / lanes.length));
	let truncated = false;

	while (size >= 1) {
		const blocks = lanes
			.filter((lane) => lane.next >= lane.first)
			.map((lane) => {
				const first = Math.max(lane.first, lane.next - size + 1);
				const last = lane.next;
				const one = first === last;
				return { lane, first, last, from: one ? first : first - pad.start, to: one ? last : last + pad.end };
			});
		if (!blocks.length) break;

		const before = client.requestsLeft;
		const results = await Promise.all(
			blocks.flatMap(({ from, to }) =>
				categoryFilters.map((categoryId) =>
					client.listRecords({
						...(from === to ? { week_reference: from } : { start_week: from, end_week: to }),
						category_id: categoryId,
						campus_id: campusId,
					}),
				),
			),
		);

		// A week that was only partly read would look like a low week, so an unfinished block is
		// dropped, unless it's the first and there's nothing else to show.
		truncated = results.some((result) => result.truncated);
		if (truncated && done.size) {
			truncated = false;
			break;
		}

		const weeksSeen = new Set<number>();
		const inBlock = (week: number) => blocks.some(({ first, last }) => week >= first && week <= last);
		results.forEach(({ items }, index) => {
			const { from, to } = blocks[Math.floor(index / categoryFilters.length)];
			for (const record of items) {
				weeksSeen.add(record.week_reference);
				if (inBlock(record.week_reference)) records.set(record.id, record);
				if (from !== to && record.week_reference === from) pad.start = 0;
				if (from !== to && record.week_reference === to) pad.end = 0;
			}
		});
		for (const { lane, first, last } of blocks) {
			for (let week = first; week <= last; week++) done.add(week);
			lane.next = first - 1;
		}
		if (truncated) break;

		// Size the next block to fit the requests left, keeping a tenth spare because some weeks
		// have more records than others.
		const open = lanes.filter((lane) => lane.next >= lane.first).length;
		if (!open) break;
		const weeksAsked = blocks.reduce((sum, { first, last }) => sum + last - first + 1, 0);
		const perWeek = Math.max(before - client.requestsLeft, 1) / Math.max(weeksAsked, weeksSeen.size);
		const spare = client.requestsLeft * 0.9 - open * categoryFilters.length;
		size = Math.min(size * 4, Math.floor(spare / perWeek / open));
	}

	const missing = new Set<number>();
	for (const [first, last] of ranges) {
		for (let week = Math.min(first, last); week <= Math.max(first, last); week++) if (!done.has(week)) missing.add(week);
	}
	return { records: [...records.values()], truncated, missing: [...missing].sort((a, b) => a - b) };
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

// Says which weekends weren't fetched, so they aren't mistaken for weekends without numbers.
export function missingNote(anchor: WeekAnchor, missing: number[]): string[] {
	if (!missing.length) return [];
	const spans = mergeRanges(missing.map((week) => [week, week])).map(([first, last]) =>
		first === last ? sundayFor(anchor, first) : `${sundayFor(anchor, first)} to ${sundayFor(anchor, last)}`,
	);
	return [
		`Not fetched: ${spans.join(", ")}. There was more data than one call can read, so these weekends are left out of every figure here. That doesn't mean they have no numbers. Ask for those dates on their own, or for fewer campuses or categories.`,
	];
}

export const INCOMPLETE_NOTE =
	"Church Metrics had more data than one call can fetch, so these numbers may be incomplete. Ask for fewer weeks, campuses or categories.";
