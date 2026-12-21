// compare_weekends: one weekend against the weekend before, the same weekend last year, the
// average of the four weekends before, or any other weekend, by campus and region.

import type { Campus, ChurchMetricsClient, ChurchRecord } from "../churchmetrics";
import { campusName, change, mean, round, selectRecords, toNumber } from "../analytics";
import { todayIn, weekendSunday } from "../time";
import { findAnchor, mostRecentWeekend, sundayFor, weekFor } from "../weeks";
import {
	anchorNotes,
	chooseCampuses,
	chooseCategories,
	describeCategories,
	fetchWeeks,
	INCOMPLETE_NOTE,
	loadContext,
	requireDate,
	ToolInputError,
	zoneOf,
} from "./shared";

export type CompareTo = "previous_weekend" | "same_weekend_last_year" | "four_week_average" | "date";

export interface CompareArgs {
	weekend_date?: string;
	compare_to?: CompareTo;
	compare_date?: string;
	category_ids?: number[];
	campus_ids?: number[];
	include_all_events?: boolean;
	// For tests: the moment treated as "now".
	now?: Date;
}

interface WeekTotals {
	total: number;
	byCategory: Map<string, number>;
	services: Set<string>;
	events: Set<string>;
}

export async function compareWeekends(client: ChurchMetricsClient, args: CompareArgs) {
	requireDate(args.weekend_date, "weekend_date");
	requireDate(args.compare_date, "compare_date");
	const compareTo: CompareTo = args.compare_to ?? (args.compare_date ? "date" : "previous_weekend");
	if (compareTo === "date" && !args.compare_date) {
		throw new ToolInputError("compare_to 'date' needs compare_date.");
	}

	const context = await loadContext(client);
	const categories = chooseCategories(context.categories, args.category_ids);
	const campuses = chooseCampuses(context.campuses, args.campus_ids);
	const latest = mostRecentWeekend(todayIn(zoneOf(campuses), args.now));
	const sunday = args.weekend_date ? weekendSunday(args.weekend_date) : latest;
	const singleCampus = campuses.length === 1 ? campuses[0].id : undefined;

	const anchor = await findAnchor(client, {
		near: [sunday, latest],
		categoryId: categories[0].id,
		campusId: singleCampus,
	});
	const week = weekFor(anchor, sunday);
	const baselineWeeks = comparisonWeeks(compareTo, week, args.compare_date ? weekFor(anchor, weekendSunday(args.compare_date)) : week - 1);
	if (baselineWeeks.includes(week)) throw new ToolInputError("Choose a different weekend to compare with.");

	const fetched = await fetchWeeks(
		client,
		[[week, week], ...baselineWeeks.map((w) => [w, w] as [number, number])],
		{ categories, allCategoryCount: context.categories.length, campuses },
	);
	const selected = selectRecords(fetched.records, {
		categoryIds: new Set(categories.map((category) => category.id)),
		campusIds: new Set(campuses.map((campus) => campus.id)),
		includeAllEvents: args.include_all_events,
	});

	// campus id -> week -> totals
	const totals = new Map<number, Map<number, WeekTotals>>();
	for (const record of selected.records) addRecord(totals, record);

	const campusRows = campuses
		.map((campus) => campusRow(campus, week, baselineWeeks, totals.get(campus.id), context.lookup.regionOfCampus.get(campus.id)?.name ?? null))
		.sort((a, b) => a.campus.localeCompare(b.campus));
	const comparable = campusRows.filter((row) => row.this_weekend !== null && row.comparison !== null);
	const reporting = campusRows.filter((row) => row.this_weekend !== null);
	const sum = (values: (number | null)[]) => round(values.reduce<number>((acc, value) => acc + (value ?? 0), 0));

	const regionRows = rollUpRegions(comparable);
	const comparedWeekends = baselineWeeks.map((w) => sundayFor(anchor, w));

	const notes = [...anchorNotes(anchor)];
	const missing = campusRows.filter((row) => row.status === "not_reported");
	if (missing.length) {
		notes.push(
			`No numbers yet for this weekend from: ${missing.map((row) => row.campus).join(", ")}. They had numbers in the comparison, so they may not be entered yet.`,
		);
	}
	if (categories.length > 1) {
		notes.push(
			`Totals add up ${categories.length} categories (${categories.map((category) => category.name).join(", ")}). If one of them already includes another, the totals count people twice: pass category_ids to choose.`,
		);
	}
	const eventsThis = eventNames(totals, [week]);
	const eventsBase = eventNames(totals, baselineWeeks);
	if (eventsThis.length) notes.push(`This weekend includes event services: ${eventsThis.join(", ")}.`);
	if (eventsBase.length) notes.push(`The comparison includes event services: ${eventsBase.join(", ")}.`);
	if (selected.excludedCount) {
		notes.push(
			`Left out ${selected.excludedCount} records from events that don't replace weekend services (${selected.excludedEvents.join(", ")}). Set include_all_events to count them.`,
		);
	}
	if (compareTo === "four_week_average") {
		notes.push("Each campus's comparison is its average over the weekends it has numbers for.");
	}
	if (fetched.truncated || context.truncated) notes.push(INCOMPLETE_NOTE);

	return {
		weekend: sunday,
		week_reference: week,
		compared_with: { kind: compareTo, weekends: comparedWeekends },
		categories: describeCategories(categories),
		totals: {
			this_weekend_all_reporting: sum(reporting.map((row) => row.this_weekend)),
			campuses_reporting: reporting.length,
			// Only campuses with numbers in both, so the change is like for like.
			comparable: {
				this_weekend: sum(comparable.map((row) => row.this_weekend)),
				comparison: sum(comparable.map((row) => row.comparison)),
				...change(sum(comparable.map((row) => row.this_weekend)), sum(comparable.map((row) => row.comparison))),
			},
			comparable_campuses: comparable.length,
		},
		...(regionRows.length ? { regions: regionRows } : {}),
		campuses: campusRows,
		...(notes.length ? { notes } : {}),
	};
}

function comparisonWeeks(compareTo: CompareTo, week: number, dateWeek: number): number[] {
	switch (compareTo) {
		case "same_weekend_last_year":
			return [week - 52];
		case "four_week_average":
			return [week - 4, week - 3, week - 2, week - 1];
		case "date":
			return [dateWeek];
		default:
			return [week - 1];
	}
}

function addRecord(totals: Map<number, Map<number, WeekTotals>>, record: ChurchRecord): void {
	let weeks = totals.get(record.campus.id);
	if (!weeks) {
		weeks = new Map();
		totals.set(record.campus.id, weeks);
	}
	let entry = weeks.get(record.week_reference);
	if (!entry) {
		entry = { total: 0, byCategory: new Map(), services: new Set(), events: new Set() };
		weeks.set(record.week_reference, entry);
	}
	const value = toNumber(record.value) ?? 0;
	entry.total += value;
	entry.byCategory.set(record.category.name, (entry.byCategory.get(record.category.name) ?? 0) + value);
	entry.services.add(record.service_date_time);
	if (record.event?.name) entry.events.add(record.event.name);
}

function campusRow(
	campus: Campus,
	week: number,
	baselineWeeks: number[],
	weeks: Map<number, WeekTotals> | undefined,
	region: string | null,
) {
	const current = weeks?.get(week);
	const baseline = baselineWeeks.flatMap((w) => (weeks?.has(w) ? [weeks.get(w)!] : []));
	const thisWeekend = current ? round(current.total) : null;
	const comparisonValue = baseline.length ? round(mean(baseline.map((t) => t.total)) ?? 0) : null;
	const status = current
		? baseline.length
			? "reported"
			: "new_this_weekend"
		: baseline.length
			? "not_reported"
			: "no_data";

	const names = new Set([...(current?.byCategory.keys() ?? []), ...baseline.flatMap((t) => [...t.byCategory.keys()])]);
	return {
		campus_id: campus.id,
		campus: campusName(campus),
		region,
		status,
		this_weekend: thisWeekend,
		comparison: comparisonValue,
		...change(thisWeekend, comparisonValue),
		services_this_weekend: current?.services.size ?? 0,
		services_comparison: baseline.length ? round(mean(baseline.map((t) => t.services.size)) ?? 0, 1) : 0,
		by_category: [...names].sort().map((name) => {
			const values = baseline.flatMap((t) => (t.byCategory.has(name) ? [t.byCategory.get(name)!] : []));
			return {
				category: name,
				this_weekend: current?.byCategory.has(name) ? round(current.byCategory.get(name) ?? 0) : null,
				comparison: values.length ? round(mean(values) ?? 0) : null,
			};
		}),
	};
}

function rollUpRegions(rows: { region: string | null; this_weekend: number | null; comparison: number | null }[]) {
	if (!rows.some((row) => row.region)) return [];
	const regions = new Map<string, { this_weekend: number; comparison: number; campuses: number }>();
	for (const row of rows) {
		const name = row.region ?? "No region";
		const entry = regions.get(name) ?? { this_weekend: 0, comparison: 0, campuses: 0 };
		entry.this_weekend += row.this_weekend ?? 0;
		entry.comparison += row.comparison ?? 0;
		entry.campuses++;
		regions.set(name, entry);
	}
	return [...regions]
		.sort((a, b) => a[0].localeCompare(b[0]))
		.map(([region, entry]) => ({
			region,
			comparable_campuses: entry.campuses,
			this_weekend: round(entry.this_weekend),
			comparison: round(entry.comparison),
			...change(round(entry.this_weekend), round(entry.comparison)),
		}));
}

function eventNames(totals: Map<number, Map<number, WeekTotals>>, weeks: number[]): string[] {
	const names = new Set<string>();
	for (const campusWeeks of totals.values()) {
		for (const week of weeks) for (const name of campusWeeks.get(week)?.events ?? []) names.add(name);
	}
	return [...names].sort();
}

