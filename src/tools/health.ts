// goal_progress (numbers against the goals set in Church Metrics), check_data_entry (what's
// missing or looks mistyped) and event_history (one event, such as Easter, across years).

import type { Category, ChurchMetricsClient, ChurchRecord } from "../churchmetrics";
import {
	campusName,
	change,
	countsTowardWeekend,
	median,
	outlier,
	round,
	selectRecords,
	toNumber,
} from "../analytics";
import { addDays, todayIn, toLocal, weekendSunday } from "../time";
import { findAnchor, mostRecentWeekend, sundayFor, weekFor } from "../weeks";
import {
	anchorNotes,
	chooseCampuses,
	chooseCategories,
	clamp,
	describeCategories,
	fetchWeeks,
	INCOMPLETE_NOTE,
	isAttendance,
	loadContext,
	missingNote,
	requireDate,
	resolveWindow,
	ToolInputError,
	zoneOf,
} from "./shared";
import { serviceTimeRow } from "./reference";

// ---------- goal_progress ----------

export interface GoalArgs {
	start_date?: string;
	end_date?: string;
	weeks?: number;
	category_ids?: number[];
	campus_ids?: number[];
	include_all_events?: boolean;
	now?: Date;
}

export async function goalProgress(client: ChurchMetricsClient, args: GoalArgs) {
	const context = await loadContext(client);
	const campuses = chooseCampuses(context.campuses, args.campus_ids);
	const wanted = args.category_ids?.length ? chooseCategories(context.categories, args.category_ids) : null;
	const probe = wanted?.[0] ?? context.categories.find(isAttendance) ?? context.categories[0];
	const singleCampus = campuses.length === 1 ? campuses[0].id : undefined;
	const window = await resolveWindow(client, args, {
		defaultWeeks: 1,
		maxWeeks: 106,
		zone: zoneOf(campuses),
		categoryId: probe?.id,
		campusId: singleCampus,
	});

	const campusIds = new Set(campuses.map((c) => c.id));
	const projections = await client.listProjections({
		start_week: window.firstWeek - 1,
		end_week: window.lastWeek + 1,
		category_id: wanted?.length === 1 ? wanted[0].id : undefined,
		campus_id: singleCampus,
	});
	const goals = projections.items.filter(
		(p) =>
			p.week_reference >= window.firstWeek &&
			p.week_reference <= window.lastWeek &&
			campusIds.has(p.campus?.id) &&
			(!wanted || wanted.some((c) => c.id === p.category?.id)),
	);

	const notes = [...anchorNotes(window.anchor)];
	const base = { first_weekend: window.firstSunday, last_weekend: window.lastSunday };
	if (!goals.length) {
		notes.push("No goals (projections) are set in Church Metrics for these weeks.");
		return { ...base, categories: [], by_category: [], by_campus: [], notes };
	}

	const goalCategories = [
		...new Map(
			goals.map((p) => [p.category.id, context.lookup.categories.get(p.category.id) ?? p.category] as [number, Category]),
		).values(),
	];
	const fetched = await fetchWeeks(client, [[window.firstWeek, window.lastWeek]], {
		categories: goalCategories,
		allCategoryCount: context.categories.length,
		campuses,
	});
	const selected = selectRecords(fetched.records, {
		categoryIds: new Set(goalCategories.map((c) => c.id)),
		campusIds,
		includeAllEvents: args.include_all_events,
	});
	const actual = new Map<string, number>();
	for (const record of selected.records) {
		const key = `${record.campus.id}:${record.category.id}:${record.week_reference}`;
		actual.set(key, (actual.get(key) ?? 0) + (toNumber(record.value) ?? 0));
	}

	type Row = { campus_id: number; campus: string; category_id: number; category: string; goal: number; actual: number; weeks_with_goal: number; weeks_compared: number };
	const rows = new Map<string, Row>();
	const missing = new Set(fetched.missing);
	for (const p of goals) {
		if (missing.has(p.week_reference)) continue;
		const key = `${p.campus.id}:${p.category.id}`;
		const row = rows.get(key) ?? {
			campus_id: p.campus.id,
			campus: campusName(context.lookup.campuses.get(p.campus.id) ?? p.campus),
			category_id: p.category.id,
			category: p.category.name,
			goal: 0,
			actual: 0,
			weeks_with_goal: 0,
			weeks_compared: 0,
		};
		row.weeks_with_goal++;
		const value = actual.get(`${key}:${p.week_reference}`);
		// Compare only weeks that have both a goal and numbers, so a week not entered yet
		// doesn't count as a miss.
		if (value !== undefined) {
			row.goal += toNumber(p.value) ?? 0;
			row.actual += value;
			row.weeks_compared++;
		}
		rows.set(key, row);
	}

	const finish = (goal: number, actualValue: number) => ({
		goal: round(goal),
		actual: round(actualValue),
		difference: round(actualValue - goal),
		percent_of_goal: goal ? round((actualValue / goal) * 100, 1) : null,
	});
	const byCampus = [...rows.values()]
		.sort((a, b) => a.campus.localeCompare(b.campus) || a.category.localeCompare(b.category))
		.map((row) => ({
			campus_id: row.campus_id,
			campus: row.campus,
			category: row.category,
			weeks_with_goal: row.weeks_with_goal,
			weeks_compared: row.weeks_compared,
			...finish(row.goal, row.actual),
		}));
	const byCategory = goalCategories
		.map((category) => {
			const matching = [...rows.values()].filter((row) => row.category_id === category.id);
			return {
				category: category.name,
				format: category.format,
				campuses_with_goals: matching.length,
				...finish(
					matching.reduce((sum, row) => sum + row.goal, 0),
					matching.reduce((sum, row) => sum + row.actual, 0),
				),
			};
		})
		.sort((a, b) => a.category.localeCompare(b.category));

	const pending = byCampus.filter((row) => row.weeks_compared < row.weeks_with_goal);
	if (pending.length) {
		notes.push(
			`Some weeks have a goal but no numbers yet, and are left out: ${pending.map((row) => `${row.campus} ${row.category}`).join(", ")}.`,
		);
	}
	if (selected.excludedCount) {
		notes.push(`Left out ${selected.excludedCount} records from events that don't replace weekend services.`);
	}
	notes.push(...missingNote(window.anchor, fetched.missing));
	if (projections.truncated || fetched.truncated || context.truncated) notes.push(INCOMPLETE_NOTE);

	return {
		...base,
		// The weeks that weren't fetched are always the oldest.
		first_weekend: sundayFor(window.anchor, window.firstWeek + fetched.missing.length),
		categories: describeCategories(goalCategories),
		by_category: byCategory,
		by_campus: byCampus,
		notes,
	};
}

// ---------- check_data_entry ----------

export interface DataEntryArgs {
	weekend_date?: string;
	category_ids?: number[];
	campus_ids?: number[];
	history_weeks?: number;
	now?: Date;
}

export async function checkDataEntry(client: ChurchMetricsClient, args: DataEntryArgs) {
	requireDate(args.weekend_date, "weekend_date");
	const context = await loadContext(client);
	const categories = args.category_ids?.length ? chooseCategories(context.categories, args.category_ids) : context.categories;
	if (!categories.length) throw new ToolInputError("Church Metrics has no categories.");
	const campuses = chooseCampuses(context.campuses, args.campus_ids);
	const historyWeeks = clamp(args.history_weeks ?? 8, 3, 12);
	const latest = mostRecentWeekend(todayIn(zoneOf(campuses), args.now));
	const sunday = args.weekend_date ? weekendSunday(args.weekend_date) : latest;
	const probe = categories.find(isAttendance) ?? categories[0];
	const singleCampus = campuses.length === 1 ? campuses[0].id : undefined;
	const anchor = await findAnchor(client, { near: [sunday, latest], categoryId: probe.id, campusId: singleCampus });
	const week = weekFor(anchor, sunday);

	const [fetched, serviceTimes] = await Promise.all([
		fetchWeeks(client, [[week - historyWeeks, week]], {
			categories,
			allCategoryCount: context.categories.length,
			campuses,
		}),
		client.listServiceTimes(),
	]);
	const categoryIds = new Set(categories.map((c) => c.id));
	const records = fetched.records.filter((r) => categoryIds.has(r.category?.id));

	const campusRows = campuses
		.map((campus) => {
			const mine = records.filter((r) => r.campus?.id === campus.id);
			const thisWeek = mine.filter((r) => r.week_reference === week);
			const history = mine.filter((r) => r.week_reference < week);
			const historyByWeek = groupBy(history, (r) => r.week_reference);
			const weeksWithData = historyByWeek.size;

			// Services: distinct service times with numbers, counting only weekend services.
			const servicesOf = (list: ChurchRecord[]) =>
				new Set(list.filter(countsTowardWeekend).map((r) => r.service_date_time)).size;
			const typicalServices = median([...historyByWeek.values()].map(servicesOf));
			const servicesEntered = servicesOf(thisWeek);

			const scheduled = serviceTimes.items.filter((t) => t.campus?.id === campus.id);
			const regular = scheduled.filter((t) => !t.event);
			const eventTimes = scheduled.filter(
				(t) => t.event && t.date_start && t.date_end && t.date_start <= addDays(sunday, 1) && t.date_end >= addDays(sunday, -6),
			);

			const issues: string[] = [];
			const missingCategories: string[] = [];
			const fewerEntries: { category: string; entries: number; usually: number }[] = [];
			for (const category of categories) {
				const weeklyCounts = [...historyByWeek.values()]
					.map((list) => list.filter((r) => r.category.id === category.id).length)
					.filter((count) => count > 0);
				if (!weeksWithData || weeklyCounts.length < weeksWithData / 2) continue; // not usually entered
				const entries = thisWeek.filter((r) => r.category.id === category.id).length;
				const usually = median(weeklyCounts) ?? 0;
				if (entries === 0) missingCategories.push(category.name);
				else if (entries < usually) fewerEntries.push({ category: category.name, entries, usually });
			}

			const possibleTypos = thisWeek
				.filter((r) => !r.event)
				.flatMap((r) => {
					const value = toNumber(r.value);
					if (value === null) return [];
					const past = history
						.filter((h) => !h.event && h.category.id === r.category.id)
						.map((h) => toNumber(h.value))
						.filter((v): v is number => v !== null);
					const flagged = outlier(value, past);
					if (!flagged) return [];
					const local = toLocal(r.service_date_time, r.service_timezone ?? campus.timezone);
					return [{ record_id: r.id, category: r.category.name, service: `${local.weekday} ${local.time}`, ...flagged }];
				});
			const negatives = thisWeek.filter((r) => (toNumber(r.value) ?? 0) < 0);

			if (!thisWeek.length) issues.push("No numbers entered yet.");
			if (thisWeek.length && typicalServices !== null && servicesEntered < typicalServices) {
				issues.push(`${servicesEntered} weekend services have numbers; usually ${typicalServices}.`);
			}
			if (thisWeek.length && missingCategories.length) issues.push(`Nothing yet for: ${missingCategories.join(", ")}.`);
			for (const f of fewerEntries) issues.push(`${f.category}: ${f.entries} entries; usually ${f.usually}.`);
			for (const t of possibleTypos) {
				issues.push(`${t.category} at ${t.service} is ${t.value}; usually about ${t.typical}. Check for a typo.`);
			}
			if (negatives.length) issues.push(`${negatives.length} negative values.`);

			return {
				campus_id: campus.id,
				campus: campusName(campus),
				status: !thisWeek.length ? "not_started" : issues.length ? "check" : "looks_complete",
				issues,
				services_entered: servicesEntered,
				usual_services: typicalServices,
				scheduled_regular_services: regular.length,
				event_services_this_weekend: eventTimes.map((t) => {
					const row = serviceTimeRow(t);
					return { event: row.event, day: row.day, time: row.time, counts_toward_weekend: row.counts_toward_weekend };
				}),
				records_entered: thisWeek.length,
				...(possibleTypos.length ? { possible_typos: possibleTypos } : {}),
			};
		})
		.sort((a, b) => a.campus.localeCompare(b.campus));

	const notes = [
		...anchorNotes(anchor),
		`"Usually" means the median of the ${historyWeeks - fetched.missing.length} weeks before, counting only weeks with numbers.`,
		"A category that's entered in fewer than half of those weeks isn't expected.",
		...missingNote(anchor, fetched.missing),
	];
	if (fetched.truncated || serviceTimes.truncated || context.truncated) notes.push(INCOMPLETE_NOTE);

	const names = (status: string) => campusRows.filter((row) => row.status === status).map((row) => row.campus);
	return {
		weekend: sunday,
		week_reference: week,
		categories_checked: categories.length,
		summary: {
			not_started: names("not_started"),
			check: names("check"),
			looks_complete: names("looks_complete"),
		},
		campuses: campusRows,
		notes,
	};
}

function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
	const map = new Map<K, T[]>();
	for (const item of items) {
		const k = key(item);
		const list = map.get(k);
		if (list) list.push(item);
		else map.set(k, [item]);
	}
	return map;
}

// ---------- event_history ----------

export interface EventHistoryArgs {
	event_id: number;
	category_ids?: number[];
	campus_ids?: number[];
	max_occurrences?: number;
}

export async function eventHistory(client: ChurchMetricsClient, args: EventHistoryArgs) {
	const [context, events] = await Promise.all([loadContext(client), client.listEvents()]);
	const event = events.items.find((e) => e.id === args.event_id);
	if (!event) throw new ToolInputError(`Unknown event id: ${args.event_id}. Call list_events to see them.`);
	const categories = chooseCategories(context.categories, args.category_ids);
	// Without campus_ids, keep every campus in the records: past events may have run at
	// campuses that have since closed or been deleted.
	const campuses = args.campus_ids?.length ? chooseCampuses(context.campuses, args.campus_ids) : null;
	const maxOccurrences = clamp(args.max_occurrences ?? 10, 1, 30);

	const { items, truncated } = await client.listRecords({
		event_id: event.id,
		category_id: categories.length === 1 ? categories[0].id : undefined,
		campus_id: campuses?.length === 1 ? campuses[0].id : undefined,
	});
	const selected = selectRecords(items, {
		categoryIds: new Set(categories.map((c) => c.id)),
		campusIds: new Set(campuses ? campuses.map((c) => c.id) : items.map((r) => r.campus?.id)),
		includeAllEvents: true,
	});

	const occurrences = [...groupBy(selected.records, (r) => r.week_reference)]
		.sort((a, b) => a[0] - b[0])
		.map(([week, list]) => {
			const times = list.map((r) => r.service_date_time).sort();
			const zone = list[0].service_timezone ?? list[0].campus?.timezone;
			const first = toLocal(times[0], zone).date;
			const last = toLocal(times[times.length - 1], zone).date;
			const sumBy = (key: (r: ChurchRecord) => string) => {
				const totals = new Map<string, number>();
				for (const r of list) totals.set(key(r), (totals.get(key(r)) ?? 0) + (toNumber(r.value) ?? 0));
				return Object.fromEntries([...totals].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => [k, round(v)]));
			};
			return {
				week_reference: week,
				dates: first === last ? first : `${first} to ${last}`,
				total: round(list.reduce((sum, r) => sum + (toNumber(r.value) ?? 0), 0)),
				services: new Set(list.map((r) => `${r.campus.id}@${r.service_date_time}`)).size,
				replaces_weekend_services: list.some((r) => r.replaces === true),
				by_campus: sumBy((r) => campusName(context.lookup.campuses.get(r.campus.id) ?? r.campus)),
				by_category: sumBy((r) => r.category.name),
			};
		})
		.map((occurrence, index, all) => ({
			...occurrence,
			...(index > 0 ? change(occurrence.total, all[index - 1].total) : { change: null, percent_change: null }),
		}));

	const notes = [
		"Totals include only services tied to this event in Church Metrics. Regular services the same week aren't included; use compare_weekends for whole weekends.",
	];
	if (!occurrences.length) notes.push(`No numbers are tied to ${event.name} in Church Metrics.`);
	if (occurrences.length > maxOccurrences) {
		notes.push(`Showing the last ${maxOccurrences} of ${occurrences.length} times this event was held.`);
	}
	if (truncated || context.truncated) notes.push(INCOMPLETE_NOTE);

	return {
		event: { id: event.id, name: event.name },
		categories: describeCategories(categories),
		occurrences: occurrences.slice(-maxOccurrences),
		notes,
	};
}

