// Tools that look across many weeks: weekly_trend, compare_periods and calculate_ratio.

import type { Category, ChurchMetricsClient } from "../churchmetrics";
import {
	byWeek,
	campusName,
	change,
	type GroupBy,
	groupLabels,
	mean,
	median,
	round,
	roundOrNull,
	selectRecords,
	slope,
	toNumber,
	type WeekGroups,
} from "../analytics";
import { sundayFor } from "../weeks";
import {
	anchorNotes,
	chooseCampuses,
	chooseCategories,
	type Context,
	describeCategories,
	fetchWeeks,
	INCOMPLETE_NOTE,
	loadContext,
	missingNote,
	resolveWindow,
	ToolInputError,
	zoneOf,
} from "./shared";

export const MAX_TREND_WEEKS = 104;
export const MAX_PERIOD_WEEKS = 53;

interface ScopeArgs {
	category_ids?: number[];
	campus_ids?: number[];
	include_all_events?: boolean;
	now?: Date;
}

function eventNote(excludedCount: number, excludedEvents: string[]): string[] {
	return excludedCount
		? [
				`Left out ${excludedCount} records from events that don't replace weekend services (${excludedEvents.join(", ")}). Set include_all_events to count them.`,
			]
		: [];
}

function categoryNote(categories: Category[]): string[] {
	return categories.length > 1
		? [
				`Totals add up ${categories.length} categories (${categories.map((c) => c.name).join(", ")}). If one already includes another, pass category_ids to choose.`,
			]
		: [];
}

function checkGroupBy(groupBy: GroupBy, context: Context): void {
	if (groupBy === "region" && !context.regions.length) {
		throw new ToolInputError("This church doesn't use regions in Church Metrics. Group by campus instead.");
	}
}

// ---------- weekly_trend ----------

export interface TrendArgs extends ScopeArgs {
	start_date?: string;
	end_date?: string;
	weeks?: number;
	group_by?: GroupBy;
}

export async function weeklyTrend(client: ChurchMetricsClient, args: TrendArgs) {
	const groupBy = args.group_by ?? "total";
	const context = await loadContext(client);
	checkGroupBy(groupBy, context);
	const categories = chooseCategories(context.categories, args.category_ids);
	const campuses = chooseCampuses(context.campuses, args.campus_ids);
	const window = await resolveWindow(client, args, {
		defaultWeeks: 12,
		maxWeeks: MAX_TREND_WEEKS,
		zone: zoneOf(campuses),
		categoryId: categories[0].id,
		campusId: campuses.length === 1 ? campuses[0].id : undefined,
	});

	const fetched = await fetchWeeks(client, [[window.firstWeek, window.lastWeek]], {
		categories,
		allCategoryCount: context.categories.length,
		campuses,
	});
	const selected = selectRecords(fetched.records, {
		categoryIds: new Set(categories.map((c) => c.id)),
		campusIds: new Set(campuses.map((c) => c.id)),
		includeAllEvents: args.include_all_events,
	});
	const weeks = byWeek(selected.records, groupBy, context.lookup);
	const labels = groupLabels(weeks.values());

	const missing = new Set(fetched.missing);
	const weekNumbers = range(window.firstWeek, window.lastWeek).filter((w) => !missing.has(w));
	const totals = weekNumbers.map((w) => (weeks.has(w) ? round(weeks.get(w)!.all.total) : null));
	const mostCampuses = Math.max(0, ...[...weeks.values()].map((w) => w.all.campuses.size));

	const rows = weekNumbers.map((w, index) => {
		const data = weeks.get(w);
		const recent = totals.slice(Math.max(0, index - 3), index + 1).filter((v): v is number => v !== null);
		return {
			weekend: sundayFor(window.anchor, w),
			week_reference: w,
			total: totals[index],
			campuses_reporting: data?.all.campuses.size ?? 0,
			rolling_4_week_average: data ? roundOrNull(mean(recent), 1) : null,
			...(data?.all.events.size ? { events: [...data.all.events].sort() } : {}),
			...(groupBy !== "total" ? { groups: groupValues(data, labels) } : {}),
		};
	});

	const notes = [...anchorNotes(window.anchor), ...categoryNote(categories)];
	const partial = rows.filter((row) => row.total !== null && row.campuses_reporting < mostCampuses);
	if (partial.length) {
		notes.push(
			`Fewer campuses reported on ${partial.map((row) => `${row.weekend} (${row.campuses_reporting} of ${mostCampuses})`).join(", ")}, so those totals may be low.`,
		);
	}
	const empty = rows.filter((row) => row.total === null);
	if (empty.length) notes.push(`No numbers for: ${empty.map((row) => row.weekend).join(", ")}.`);
	notes.push(...missingNote(window.anchor, fetched.missing));
	notes.push(...eventNote(selected.excludedCount, selected.excludedEvents));
	if (fetched.truncated || context.truncated) notes.push(INCOMPLETE_NOTE);

	return {
		first_weekend: sundayFor(window.anchor, weekNumbers[0]),
		last_weekend: window.lastSunday,
		group_by: groupBy,
		categories: describeCategories(categories),
		summary: seriesSummary(totals, rows.map((row) => row.weekend)),
		...(groupBy !== "total"
			? {
					groups: [...labels].map(([key, label]) => ({
						group: label,
						...seriesSummary(
							weekNumbers.map((w) => {
								const bucket = weeks.get(w)?.groups.get(key)?.bucket;
								return bucket ? round(bucket.total) : null;
							}),
							rows.map((row) => row.weekend),
							false,
						),
					})),
				}
			: {}),
		weeks: rows,
		...(notes.length ? { notes } : {}),
	};
}

function groupValues(data: WeekGroups | undefined, labels: Map<string, string>) {
	const values: Record<string, number | null> = {};
	for (const [key, label] of labels) {
		const bucket = data?.groups.get(key)?.bucket;
		values[label] = bucket ? round(bucket.total) : null;
	}
	return values;
}

// Average, highs and lows, and whether the series is rising or falling: the average of the
// first few weeks with numbers against the last few, plus the average change per week.
export function seriesSummary(values: (number | null)[], weekends: string[], withExtremes = true) {
	const points = values.flatMap((value, index) => (value === null ? [] : [{ value, weekend: weekends[index] }]));
	const numbers = points.map((p) => p.value);
	const span = Math.min(4, Math.floor(points.length / 2));
	const earlier = span ? mean(numbers.slice(0, span)) : null;
	const recent = span ? mean(numbers.slice(-span)) : null;
	const highest = points.reduce<(typeof points)[number] | null>((best, p) => (!best || p.value > best.value ? p : best), null);
	const lowest = points.reduce<(typeof points)[number] | null>((best, p) => (!best || p.value < best.value ? p : best), null);
	return {
		weeks_with_data: points.length,
		weekly_average: roundOrNull(mean(numbers), 1),
		...(withExtremes
			? {
					median: roundOrNull(median(numbers), 1),
					highest: highest ? { weekend: highest.weekend, total: highest.value } : null,
					lowest: lowest ? { weekend: lowest.weekend, total: lowest.value } : null,
				}
			: {}),
		...(span
			? {
					earlier_average: roundOrNull(earlier, 1),
					recent_average: roundOrNull(recent, 1),
					compares: `first ${span} vs last ${span} weeks with numbers`,
					...change(roundOrNull(recent, 1), roundOrNull(earlier, 1)),
				}
			: {}),
		trend_per_week: roundOrNull(slope(values), 1),
	};
}

// ---------- compare_periods ----------

export interface PeriodArgs extends ScopeArgs {
	start_date: string;
	end_date: string;
	compare_to?: "same_period_last_year" | "previous_period";
	group_by?: GroupBy;
}

export async function comparePeriods(client: ChurchMetricsClient, args: PeriodArgs) {
	if (!args.start_date || !args.end_date) throw new ToolInputError("start_date and end_date are required.");
	const groupBy = args.group_by ?? "campus";
	const compareTo = args.compare_to ?? "same_period_last_year";
	const context = await loadContext(client);
	checkGroupBy(groupBy, context);
	const categories = chooseCategories(context.categories, args.category_ids);
	const campuses = chooseCampuses(context.campuses, args.campus_ids);
	const window = await resolveWindow(client, args, {
		defaultWeeks: 1,
		maxWeeks: MAX_PERIOD_WEEKS,
		zone: zoneOf(campuses),
		categoryId: categories[0].id,
		campusId: campuses.length === 1 ? campuses[0].id : undefined,
	});
	const offset = compareTo === "previous_period" ? -window.count : -52;
	const base: [number, number] = [window.firstWeek + offset, window.lastWeek + offset];

	const fetched = await fetchWeeks(
		client,
		[[window.firstWeek, window.lastWeek], base],
		{ categories, allCategoryCount: context.categories.length, campuses },
		{ paired: true },
	);
	const selected = selectRecords(fetched.records, {
		categoryIds: new Set(categories.map((c) => c.id)),
		campusIds: new Set(campuses.map((c) => c.id)),
		includeAllEvents: args.include_all_events,
	});
	const weeks = byWeek(selected.records, groupBy, context.lookup);
	// A week counts only if its partner in the other period was fetched too.
	const missing = new Set(fetched.missing);
	const current = range(window.firstWeek, window.lastWeek).filter((w) => !missing.has(w) && !missing.has(w + offset));
	const previous = current.map((w) => w + offset);

	const period = (numbers: number[], pick: (w: WeekGroups) => number | undefined) => {
		const values = numbers.flatMap((w) => {
			const week = weeks.get(w);
			const value = week ? pick(week) : undefined;
			return value === undefined ? [] : [value];
		});
		const total = values.reduce((sum, v) => sum + v, 0);
		return {
			total: round(total),
			weeks_with_data: values.length,
			weekly_average: values.length ? round(total / values.length, 1) : null,
		};
	};
	const row = (pick: (w: WeekGroups) => number | undefined) => {
		const now = period(current, pick);
		const then = period(previous, pick);
		return { this_period: now, comparison_period: then, ...change(now.weekly_average, then.weekly_average) };
	};

	const labels = groupLabels(weeks.values());
	const notes = [
		...anchorNotes(window.anchor),
		"Change is in the weekly average, so a period with a missing week isn't penalized for it.",
		...categoryNote(categories),
		...missingNote(window.anchor, fetched.missing),
		...eventNote(selected.excludedCount, selected.excludedEvents),
	];
	if (fetched.truncated || context.truncated) notes.push(INCOMPLETE_NOTE);

	return {
		this_period: {
			first_weekend: sundayFor(window.anchor, current[0]),
			last_weekend: window.lastSunday,
			weekends: current.length,
		},
		comparison_period: {
			kind: compareTo,
			first_weekend: sundayFor(window.anchor, previous[0]),
			last_weekend: sundayFor(window.anchor, base[1]),
			weekends: previous.length,
		},
		group_by: groupBy,
		categories: describeCategories(categories),
		total: row((w) => w.all.total),
		...(groupBy !== "total"
			? {
					groups: [...labels].map(([key, label]) => ({
						group: label,
						...row((w) => w.groups.get(key)?.bucket.total),
					})),
				}
			: {}),
		notes,
	};
}

// ---------- calculate_ratio ----------

export interface RatioArgs {
	numerator_category_ids: number[];
	denominator_category_ids: number[];
	start_date?: string;
	end_date?: string;
	weeks?: number;
	campus_ids?: number[];
	group_by?: "total" | "campus";
	include_all_events?: boolean;
	now?: Date;
}

export async function calculateRatio(client: ChurchMetricsClient, args: RatioArgs) {
	if (!args.numerator_category_ids?.length || !args.denominator_category_ids?.length) {
		throw new ToolInputError("Pass at least one numerator and one denominator category. Call list_categories to see them.");
	}
	const groupBy = args.group_by ?? "total";
	const context = await loadContext(client);
	const numerator = chooseCategories(context.categories, args.numerator_category_ids);
	const denominator = chooseCategories(context.categories, args.denominator_category_ids);
	const numeratorIds = new Set(numerator.map((c) => c.id));
	const denominatorIds = new Set(denominator.map((c) => c.id));
	const all = [...new Map([...numerator, ...denominator].map((c) => [c.id, c])).values()];
	const campuses = chooseCampuses(context.campuses, args.campus_ids);
	const window = await resolveWindow(client, args, {
		defaultWeeks: 12,
		maxWeeks: MAX_TREND_WEEKS,
		zone: zoneOf(campuses),
		categoryId: denominator[0].id,
		campusId: campuses.length === 1 ? campuses[0].id : undefined,
	});
	const fetched = await fetchWeeks(client, [[window.firstWeek, window.lastWeek]], {
		categories: all,
		allCategoryCount: context.categories.length,
		campuses,
	});
	const selected = selectRecords(fetched.records, {
		categoryIds: new Set(all.map((c) => c.id)),
		campusIds: new Set(campuses.map((c) => c.id)),
		includeAllEvents: args.include_all_events,
	});

	// group -> week -> [numerator, denominator]
	const sums = new Map<string, { label: string; weeks: Map<number, { num: number; den: number }> }>();
	for (const record of selected.records) {
		const key = groupBy === "campus" ? `campus:${record.campus.id}` : "total";
		const label = groupBy === "campus" ? campusName(context.lookup.campuses.get(record.campus.id) ?? record.campus) : "All";
		const group = sums.get(key) ?? { label, weeks: new Map() };
		const week = group.weeks.get(record.week_reference) ?? { num: 0, den: 0 };
		const value = toNumber(record.value) ?? 0;
		if (numeratorIds.has(record.category.id)) week.num += value;
		if (denominatorIds.has(record.category.id)) week.den += value;
		group.weeks.set(record.week_reference, week);
		sums.set(key, group);
	}

	const ratioOf = (num: number, den: number) => ({
		numerator: round(num),
		denominator: round(den),
		ratio: den ? round(num / den, 4) : null,
		per_100: den ? round((num / den) * 100, 2) : null,
	});
	const missing = new Set(fetched.missing);
	const weekNumbers = range(window.firstWeek, window.lastWeek).filter((w) => !missing.has(w));
	const groups = [...sums.values()]
		.sort((a, b) => a.label.localeCompare(b.label))
		.map((group) => {
			// Only weeks with denominator numbers count, so a missing week doesn't skew the ratio.
			const counted = weekNumbers.flatMap((w) => {
				const week = group.weeks.get(w);
				return week && week.den > 0 ? [week] : [];
			});
			const num = counted.reduce((sum, w) => sum + w.num, 0);
			const den = counted.reduce((sum, w) => sum + w.den, 0);
			return { group: group.label, weeks_counted: counted.length, ...ratioOf(num, den) };
		});

	const totalGroup = groupBy === "total" ? sums.get("total") : undefined;
	const notes = [
		...anchorNotes(window.anchor),
		"Only weeks with denominator numbers are counted. A week with no numerator numbers counts as zero.",
		...missingNote(window.anchor, fetched.missing),
		...eventNote(selected.excludedCount, selected.excludedEvents),
	];
	if (fetched.truncated || context.truncated) notes.push(INCOMPLETE_NOTE);

	return {
		first_weekend: sundayFor(window.anchor, weekNumbers[0]),
		last_weekend: window.lastSunday,
		numerator: describeCategories(numerator),
		denominator: describeCategories(denominator),
		group_by: groupBy,
		results: groups,
		...(totalGroup
			? {
					weeks: weekNumbers.map((w) => {
						const week = totalGroup.weeks.get(w);
						return { weekend: sundayFor(window.anchor, w), ...ratioOf(week?.num ?? 0, week?.den ?? 0) };
					}),
				}
			: {}),
		notes,
	};
}

function range(first: number, last: number): number[] {
	return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

