import { describe, expect, it } from "vitest";
import { ChurchMetricsClient } from "../src/churchmetrics";
import {
	calculateRatio,
	checkDataEntry,
	comparePeriods,
	compareWeekends,
	eventHistory,
	getNotes,
	getOrganization,
	getProjections,
	getRecord,
	getRecords,
	goalProgress,
	groupGetRecords,
	groupListTags,
	listCampuses,
	listCategories,
	listEvents,
	listRegions,
	listServiceTimes,
	ToolInputError,
	weeklyTrend,
} from "../src/tools/index";
import {
	campuses,
	type FakeData,
	fakeChurchMetrics,
	projection,
	record,
	saturday,
	serviceTime,
	sunday,
	sundayOfWeek,
} from "./helpers";

function clientFor(input: Parameters<typeof fakeChurchMetrics>[0]) {
	const fake = fakeChurchMetrics(input);
	return { client: new ChurchMetricsClient({ email: "a@b.c", apiKey: "k", fetch: fake.fetch }), fake };
}

// Two weekends, Central time. Week 49 ends Sunday Dec 6, week 50 ends Sunday Dec 13.
const data = [
	// Week 49, North: Sat 5pm (adults 100, kids 20), Sun 10am (adults 200)
	record({ utc: "2026-12-05T23:00:00Z", week: 49, campus: 1, category: 10, value: 100 }),
	record({ utc: "2026-12-05T23:00:00Z", week: 49, campus: 1, category: 11, value: 20 }),
	record({ utc: "2026-12-06T16:00:00Z", week: 49, campus: 1, category: 10, value: 200 }),
	// Week 49, South: Sun 10am adults 150
	record({ utc: "2026-12-06T16:00:00Z", week: 49, campus: 2, category: 10, value: 150 }),
	// Week 50, North: Sat 5pm adults 110, Sun 10am adults "230" (string value), kids 25
	record({ utc: "2026-12-12T23:00:00Z", week: 50, campus: 1, category: 10, value: 110 }),
	record({ utc: "2026-12-13T16:00:00Z", week: 50, campus: 1, category: 10, value: "230" }),
	record({ utc: "2026-12-13T16:00:00Z", week: 50, campus: 1, category: 11, value: 25 }),
	// Week 50, North: a Wednesday event that doesn't replace a service, left out by default
	record({ utc: "2026-12-17T01:00:00Z", week: 50, campus: 1, category: 10, value: 80, event: "Carol Night" }),
	// Week 50, North: giving, which isn't attendance
	record({ utc: "2026-12-13T16:00:00Z", week: 50, campus: 1, category: 20, value: 5000 }),
	// Week 50, South: nothing entered yet
];

describe("reference tools", () => {
	it("lists active campuses unless asked for all, with region names", async () => {
		const { client } = clientFor({ records: [], regions: [{ id: 5, name: "East", campus_ids: [1] }] });
		const active = await listCampuses(client, {});
		expect(active.count).toBe(2);
		expect((await listCampuses(client, { include_inactive: true })).count).toBe(3);
	});

	it("still lists campuses when the account refuses regions", async () => {
		const { client } = clientFor({ regionsStatus: 404 });
		expect((await listCampuses(client, {})).count).toBe(2);
	});

	it("lists categories with their kind", async () => {
		const { client } = clientFor([]);
		const result = await listCategories(client);
		expect(result.categories.map((c) => c.kind)).toEqual(["Attendance", "Attendance", "Contributions"]);
	});

	it("lists regions with their campuses and the campuses left over", async () => {
		const { client } = clientFor({ regions: [{ id: 5, name: "East", campus_ids: [1] }] });
		const result = await listRegions(client);
		expect(result.regions).toEqual([{ id: 5, name: "East", campuses: [{ id: 1, name: "North" }] }]);
		expect(result.campuses_without_region).toEqual([{ id: 2, name: "South" }]);
	});

	it("lists events", async () => {
		const { client } = clientFor({ events: [{ id: 2, name: "Easter" }, { id: 1, name: "Christmas Eve" }] });
		expect((await listEvents(client)).events.map((e) => e.name)).toEqual(["Christmas Eve", "Easter"]);
	});

	it("lists service times and leaves out event services that have ended", async () => {
		const { client } = clientFor({
			serviceTimes: [
				serviceTime({ campus: 1, day_of_week: 0, time_of_day: "2000-01-01T10:00:00Z" }),
				serviceTime({ campus: 1, day_of_week: 6, time_of_day: "2000-01-01T17:00:00Z", relation_to_sunday: "Before" }),
				serviceTime({ campus: 1, event: { id: 7, name: "Easter" }, date_start: "2025-04-19", date_end: "2025-04-20", replaces: true }),
				serviceTime({ campus: 1, event: { id: 8, name: "Christmas Eve" }, day_of_week: 4, date_start: "2026-12-24", date_end: "2026-12-24", replaces: false }),
			],
		});
		const result = await listServiceTimes(client, { now: new Date("2026-12-15T18:00:00Z") });
		expect(result.service_times.map((t) => `${t.day} ${t.time} ${t.event ?? ""}`.trim())).toEqual([
			"Saturday 17:00",
			"Sunday 10:00",
			"Thursday 10:00 Christmas Eve",
		]);
		expect(result.service_times[2].counts_toward_weekend).toBe(false);
		const all = await listServiceTimes(client, { include_past_events: true, now: new Date("2026-12-15T18:00:00Z") });
		expect(all.count).toBe(4);
	});

	it("gets the church's details without the street address or phone", async () => {
		const { client } = clientFor({
			organization: { id: 1, name: "Example Church", currency: "usd", street: "1 Main St", phone: "555", city: "Town", state: "IA", country: "USA" },
		});
		expect(await getOrganization(client)).toEqual({
			id: 1,
			name: "Example Church",
			currency: "usd",
			city: "Town",
			state: "IA",
			country: "USA",
		});
	});
});

describe("get_records and get_record", () => {
	it("filters by each campus's local date and totals by campus and category", async () => {
		const { client } = clientFor(data);
		const result = await getRecords(client, { start_date: "2026-12-12", end_date: "2026-12-13", category_id: 10 });
		expect(result.record_count).toBe(2);
		expect(result.records[0]).toMatchObject({ date: "2026-12-12", weekday: "Sat", time: "17:00", campus: "North" });
		expect(result.totals_by_campus_and_category).toEqual([
			{ campus: "North", category: "Adult Attendance", total: 340, records: 2 },
		]);
	});

	it("rejects bad ranges", async () => {
		const { client } = clientFor([]);
		await expect(getRecords(client, { start_date: "2026-12-13", end_date: "2026-12-01" })).rejects.toBeInstanceOf(
			ToolInputError,
		);
		await expect(getRecords(client, { start_date: "2025-01-01", end_date: "2026-12-01" })).rejects.toThrow(/366/);
	});

	it("caps rows but keeps totals complete", async () => {
		const { client } = clientFor(data);
		const result = await getRecords(client, { start_date: "2026-12-01", end_date: "2026-12-31", max_rows: 2 });
		expect(result.records).toHaveLength(2);
		expect(result.record_count).toBe(9);
		expect(result.notes?.join(" ")).toMatch(/first 2 of 9/);
	});

	it("gets one record by id", async () => {
		const { client } = clientFor(data);
		const result = await getRecord(client, { record_id: data[1].id });
		expect(result).toMatchObject({ id: data[1].id, category: "Kids Attendance", value: 20, date: "2026-12-05" });
		await expect(getRecord(client, { record_id: 1 })).rejects.toThrow(/could not find/);
	});
});

describe("compare_weekends", () => {
	it("compares a weekend with the one before, by campus", async () => {
		const { client } = clientFor(data);
		const result = await compareWeekends(client, { weekend_date: "2026-12-13" });
		expect(result.weekend).toBe("2026-12-13");
		expect(result.compared_with).toEqual({ kind: "previous_weekend", weekends: ["2026-12-06"] });
		expect(result.week_reference).toBe(50);

		const north = result.campuses.find((c) => c.campus === "North")!;
		expect(north).toMatchObject({
			status: "reported",
			this_weekend: 365, // 110 + 230 + 25
			comparison: 320, // 100 + 20 + 200
			change: 45,
			percent_change: 14.1,
			services_this_weekend: 2,
			services_comparison: 2,
		});

		const south = result.campuses.find((c) => c.campus === "South")!;
		expect(south).toMatchObject({ status: "not_reported", this_weekend: null, comparison: 150 });

		// Only campuses with numbers both weekends are compared.
		expect(result.totals.comparable).toEqual({ this_weekend: 365, comparison: 320, change: 45, percent_change: 14.1 });
		expect(result.totals.this_weekend_all_reporting).toBe(365);
		const notes = result.notes!.join(" ");
		expect(notes).toMatch(/No numbers yet for this weekend from: South/);
		expect(notes).toMatch(/Carol Night/);
		expect(notes).toMatch(/2 categories/);
		expect(notes).not.toMatch(/estimated/);
	});

	it("counts events that replace a weekend service", async () => {
		const withChristmas = [
			...data,
			record({ utc: "2026-12-13T21:00:00Z", week: 50, campus: 1, category: 10, value: 500, event: "Christmas", replaces: true }),
		];
		const { client } = clientFor(withChristmas);
		const result = await compareWeekends(client, { weekend_date: "2026-12-12", category_ids: [10] });
		const north = result.campuses.find((c) => c.campus === "North")!;
		expect(north.this_weekend).toBe(840); // 110 + 230 + 500
		expect(result.notes!.join(" ")).toMatch(/This weekend includes event services: Christmas/);
	});

	it("can include every event", async () => {
		const { client } = clientFor(data);
		const result = await compareWeekends(client, { weekend_date: "2026-12-13", category_ids: [10], include_all_events: true });
		expect(result.campuses.find((c) => c.campus === "North")!.this_weekend).toBe(420);
	});

	it("compares with the same weekend last year", async () => {
		const { client } = clientFor([sunday(-2, 1, 10, 300), sunday(-2, 2, 10, 100), sunday(50, 1, 10, 330)]);
		const result = await compareWeekends(client, {
			weekend_date: "2026-12-13",
			compare_to: "same_weekend_last_year",
			category_ids: [10],
		});
		expect(result.compared_with).toEqual({ kind: "same_weekend_last_year", weekends: ["2025-12-14"] });
		expect(result.campuses.find((c) => c.campus === "North")).toMatchObject({ comparison: 300, change: 30, percent_change: 10 });
	});

	it("compares with the average of the four weekends before", async () => {
		const { client } = clientFor([
			sunday(46, 1, 10, 100),
			sunday(47, 1, 10, 200),
			sunday(48, 1, 10, 300),
			sunday(49, 1, 10, 400),
			sunday(50, 1, 10, 300),
		]);
		const result = await compareWeekends(client, {
			weekend_date: "2026-12-13",
			compare_to: "four_week_average",
			category_ids: [10],
		});
		expect(result.compared_with.weekends).toHaveLength(4);
		expect(result.campuses.find((c) => c.campus === "North")).toMatchObject({ comparison: 250, change: 50, percent_change: 20 });
	});

	it("compares with any other weekend", async () => {
		const { client } = clientFor([sunday(-2, 1, 10, 300), sunday(50, 1, 10, 330)]);
		const result = await compareWeekends(client, { weekend_date: "2026-12-13", compare_date: "2025-12-13", category_ids: [10] });
		expect(result.compared_with).toEqual({ kind: "date", weekends: ["2025-12-14"] });
		await expect(compareWeekends(client, { compare_to: "date" })).rejects.toThrow(/compare_date/);
	});

	it("rolls campuses up into regions", async () => {
		const { client } = clientFor({
			records: data,
			regions: [
				{ id: 5, name: "East", campus_ids: [1] },
				{ id: 6, name: "West", campus_ids: [2] },
			],
		});
		const result = await compareWeekends(client, { weekend_date: "2026-12-13", category_ids: [10] });
		expect(result.campuses.map((c) => c.region)).toEqual(["East", "West"]);
		expect(result.regions).toEqual([
			{ region: "East", comparable_campuses: 1, this_weekend: 340, comparison: 300, change: 40, percent_change: 13.3 },
		]);
	});

	it("defaults to the most recent finished weekend", async () => {
		const { client } = clientFor(data);
		// Tuesday Dec 15, Central time
		const result = await compareWeekends(client, { now: new Date("2026-12-15T18:00:00Z") });
		expect(result.weekend).toBe("2026-12-13");
		// On Saturday the weekend isn't over, so it reports the one before.
		const saturdayResult = await compareWeekends(client, { now: new Date("2026-12-12T18:00:00Z") });
		expect(saturdayResult.weekend).toBe("2026-12-06");
	});

	it("works out the week number when the target weekend has no numbers yet", async () => {
		const { client } = clientFor(data.filter((r) => r.week_reference === 49));
		const result = await compareWeekends(client, { weekend_date: "2026-12-13", category_ids: [10] });
		expect(result.week_reference).toBe(50);
		expect(result.campuses.every((c) => c.status === "not_reported")).toBe(true);
	});

	it("says so when it has to estimate week numbers", async () => {
		const { client } = clientFor([]);
		const result = await compareWeekends(client, { weekend_date: "2026-12-13" });
		expect(result.campuses.every((c) => c.status === "no_data")).toBe(true);
		expect(result.notes!.join(" ")).toMatch(/estimated/);
	});

	it("rejects unknown ids", async () => {
		const { client } = clientFor(data);
		await expect(compareWeekends(client, { category_ids: [404] })).rejects.toThrow(/list_categories/);
		await expect(compareWeekends(client, { campus_ids: [404] })).rejects.toThrow(/list_campuses/);
	});

	it("stays well under the Workers request limit", async () => {
		const { client, fake } = clientFor(data);
		await compareWeekends(client, { weekend_date: "2026-12-13" });
		// categories, campuses, regions, one look-up of week numbers, and one call per category
		expect(fake.calls.length).toBeLessThanOrEqual(6);
		expect(fake.calls.every((c) => c.method === "GET")).toBe(true);
	});
});

// Twelve weekends, weeks 39 to 50. North grows by 10 a week from 100; South holds at 50 but
// has nothing for week 45.
const twelveWeeks = [
	...Array.from({ length: 12 }, (_, i) => sunday(39 + i, 1, 10, 100 + 10 * i)),
	...Array.from({ length: 12 }, (_, i) => 39 + i)
		.filter((w) => w !== 45)
		.map((w) => sunday(w, 2, 10, 50)),
];

describe("weekly_trend", () => {
	it("totals each weekend with averages and the direction of travel", async () => {
		const { client } = clientFor(twelveWeeks);
		const result = await weeklyTrend(client, { end_date: "2026-12-13", category_ids: [10] });
		expect(result.first_weekend).toBe(sundayOfWeek(39));
		expect(result.weeks).toHaveLength(12);
		expect(result.weeks[0]).toMatchObject({ weekend: "2026-09-27", total: 150, campuses_reporting: 2 });
		expect(result.weeks[3].rolling_4_week_average).toBe(165);
		expect(result.weeks[6]).toMatchObject({ total: 160, campuses_reporting: 1 });
		expect(result.summary).toMatchObject({
			weeks_with_data: 12,
			highest: { weekend: "2026-12-13", total: 260 },
			lowest: { weekend: "2026-09-27", total: 150 },
		});
		expect(result.summary.trend_per_week).toBeGreaterThan(0);
		expect(result.notes!.join(" ")).toMatch(/Fewer campuses reported on 2026-11-08 \(1 of 2\)/);
	});

	it("breaks the trend down by campus", async () => {
		const { client } = clientFor(twelveWeeks);
		const result = await weeklyTrend(client, { end_date: "2026-12-13", category_ids: [10], group_by: "campus" });
		expect(result.groups!.map((g) => g.group)).toEqual(["North", "South"]);
		expect(result.groups![1]).toMatchObject({ weeks_with_data: 11, weekly_average: 50 });
		expect(result.weeks[6].groups).toEqual({ North: 160, South: null });
	});

	it("refuses to group by region when the church has none", async () => {
		const { client } = clientFor(twelveWeeks);
		await expect(weeklyTrend(client, { group_by: "region" })).rejects.toThrow(/regions/);
	});

	it("limits how many weeks one call covers", async () => {
		const { client } = clientFor(twelveWeeks);
		await expect(weeklyTrend(client, { start_date: "2022-01-01", end_date: "2026-12-13" })).rejects.toThrow(/104/);
	});
});

describe("compare_periods", () => {
	it("compares weekly averages with the same period last year", async () => {
		const records = [
			...[47, 48, 49, 50].map((w) => sunday(w, 1, 10, 200)),
			...[-5, -4, -2].map((w) => sunday(w, 1, 10, 100)), // nothing for week -3
		];
		const { client } = clientFor(records);
		const result = await comparePeriods(client, { start_date: "2026-11-22", end_date: "2026-12-13", category_ids: [10] });
		expect(result.this_period).toEqual({ first_weekend: "2026-11-22", last_weekend: "2026-12-13", weekends: 4 });
		expect(result.comparison_period).toMatchObject({ kind: "same_period_last_year", first_weekend: sundayOfWeek(-5) });
		expect(result.groups![0]).toEqual({
			group: "North",
			this_period: { total: 800, weeks_with_data: 4, weekly_average: 200 },
			comparison_period: { total: 300, weeks_with_data: 3, weekly_average: 100 },
			change: 100,
			percent_change: 100,
		});
	});

	it("compares with the period just before", async () => {
		const records = [...[45, 46, 47, 48, 49, 50].map((w) => sunday(w, 1, 10, w >= 48 ? 300 : 150))];
		const { client } = clientFor(records);
		const result = await comparePeriods(client, {
			start_date: "2026-11-29",
			end_date: "2026-12-13",
			compare_to: "previous_period",
			category_ids: [10],
			group_by: "total",
		});
		expect(result.comparison_period.first_weekend).toBe(sundayOfWeek(45));
		expect(result.total).toMatchObject({ change: 150, percent_change: 100 });
	});
});

describe("goals", () => {
	const goals = [projection(50, 1, 10, 300), projection(50, 2, 10, 200), projection(49, 1, 10, 250)];

	it("lists goals with their weekend", async () => {
		const { client } = clientFor({ records: data, projections: goals });
		const result = await getProjections(client, { end_date: "2026-12-13", weeks: 1 });
		expect(result.goals).toEqual([
			{ weekend: "2026-12-13", week_reference: 50, campus_id: 1, campus: "North", category_id: 10, category: "Adult Attendance", goal: 300 },
			{ weekend: "2026-12-13", week_reference: 50, campus_id: 2, campus: "South", category_id: 10, category: "Adult Attendance", goal: 200 },
		]);
	});

	it("compares actual numbers with goals, leaving out weeks not entered yet", async () => {
		const { client } = clientFor({ records: data, projections: goals });
		const result = await goalProgress(client, { end_date: "2026-12-13" });
		expect(result.by_campus).toEqual([
			{ campus_id: 1, campus: "North", category: "Adult Attendance", weeks_with_goal: 1, weeks_compared: 1, goal: 300, actual: 340, difference: 40, percent_of_goal: 113.3 },
			{ campus_id: 2, campus: "South", category: "Adult Attendance", weeks_with_goal: 1, weeks_compared: 0, goal: 0, actual: 0, difference: 0, percent_of_goal: null },
		]);
		expect(result.by_category[0]).toMatchObject({ category: "Adult Attendance", goal: 300, actual: 340 });
		expect(result.notes.join(" ")).toMatch(/goal but no numbers yet, and are left out: South Adult Attendance/);
	});

	it("says when no goals are set", async () => {
		const { client } = clientFor(data);
		const result = await goalProgress(client, { end_date: "2026-12-13" });
		expect(result.by_campus).toEqual([]);
		expect(result.notes.join(" ")).toMatch(/No goals/);
	});
});

describe("check_data_entry", () => {
	const history = [42, 43, 44, 45, 46, 47, 48, 49].flatMap((w) => [
		saturday(w, 1, 10, 100),
		sunday(w, 1, 10, 200),
		sunday(w, 1, 11, 30),
		sunday(w, 2, 10, 150),
	]);
	const thisWeek = [saturday(50, 1, 10, 100), sunday(50, 1, 10, 2000)];

	it("flags campuses not started, missing categories and likely typos", async () => {
		const { client } = clientFor({
			records: [...history, ...thisWeek],
			serviceTimes: [
				serviceTime({ campus: 1, day_of_week: 6, relation_to_sunday: "Before" }),
				serviceTime({ campus: 1, day_of_week: 0 }),
				serviceTime({ campus: 1, event: { id: 8, name: "Christmas" }, date_start: "2026-12-12", date_end: "2026-12-13", replaces: true }),
			],
		});
		const result = await checkDataEntry(client, { weekend_date: "2026-12-13" });
		expect(result.summary).toEqual({ not_started: ["South"], check: ["North"], looks_complete: [] });

		const north = result.campuses.find((c) => c.campus === "North")!;
		expect(north).toMatchObject({ services_entered: 2, usual_services: 2, scheduled_regular_services: 2 });
		expect(north.event_services_this_weekend).toEqual([
			{ event: "Christmas", day: "Sunday", time: "10:00", counts_toward_weekend: true },
		]);
		expect(north.issues.join(" ")).toMatch(/Nothing yet for: Kids Attendance/);
		expect(north.possible_typos).toEqual([
			expect.objectContaining({ category: "Adult Attendance", service: "Sun 10:00", value: 2000, typical: 150 }),
		]);
		// Giving is never entered, so it isn't expected.
		expect(north.issues.join(" ")).not.toMatch(/Giving/);
	});

	it("says a campus looks complete when it matches the weeks before", async () => {
		const { client } = clientFor({
			records: [...history, saturday(50, 1, 10, 110), sunday(50, 1, 10, 190), sunday(50, 1, 11, 28), sunday(50, 2, 10, 140)],
		});
		const result = await checkDataEntry(client, { weekend_date: "2026-12-13" });
		expect(result.summary.looks_complete).toEqual(["North", "South"]);
	});
});

describe("calculate_ratio", () => {
	it("divides one set of categories by another, only over weeks with a denominator", async () => {
		const records = [
			saturday(49, 1, 10, 100),
			sunday(49, 1, 10, 200),
			sunday(49, 1, 20, 3000),
			sunday(49, 2, 10, 100),
			sunday(50, 1, 10, 400),
			sunday(50, 1, 20, 6000),
		];
		const { client } = clientFor(records);
		const result = await calculateRatio(client, {
			numerator_category_ids: [20],
			denominator_category_ids: [10],
			end_date: "2026-12-13",
			weeks: 3,
		});
		expect(result.results).toEqual([
			{ group: "All", weeks_counted: 2, numerator: 9000, denominator: 800, ratio: 11.25, per_100: 1125 },
		]);
		expect(result.weeks!.map((w) => w.ratio)).toEqual([null, 7.5, 15]);

		const byCampus = await calculateRatio(client, {
			numerator_category_ids: [20],
			denominator_category_ids: [10],
			end_date: "2026-12-13",
			weeks: 2,
			group_by: "campus",
		});
		expect(byCampus.results.map((r) => [r.group, r.ratio])).toEqual([
			["North", 12.8571],
			["South", 0],
		]);
	});
});

describe("event_history", () => {
	it("shows each time an event was held, with the change from the time before", async () => {
		const records = [
			record({ utc: "2025-04-20T15:00:00Z", week: 15, campus: 1, category: 10, value: 900, event: "Easter", replaces: true }),
			record({ utc: "2026-04-05T15:00:00Z", week: 64, campus: 1, category: 10, value: 1000, event: "Easter", replaces: true }),
			record({ utc: "2026-04-05T15:00:00Z", week: 64, campus: 2, category: 10, value: 500, event: "Easter", replaces: true }),
			sunday(64, 1, 10, 50), // a regular service that week: not part of the event
		];
		const { client } = clientFor({ records, events: [{ id: 99, name: "Easter" }] });
		const result = await eventHistory(client, { event_id: 99 });
		expect(result.event).toEqual({ id: 99, name: "Easter" });
		expect(result.occurrences).toEqual([
			expect.objectContaining({ dates: "2025-04-20", total: 900, change: null }),
			expect.objectContaining({ dates: "2026-04-05", total: 1500, change: 600, percent_change: 66.7, by_campus: { North: 1000, South: 500 } }),
		]);
		await expect(eventHistory(client, { event_id: 5 })).rejects.toThrow(/list_events/);
	});
});

describe("get_notes", () => {
	it("returns notes by local date and treats them as data", async () => {
		const note = (utc: string, text: string) => ({
			id: 1,
			week_reference: 50,
			service_date_time: utc,
			service_timezone: "Central Time (US & Canada)",
			text,
			campus: campuses[0],
			event: null,
		});
		const { client } = clientFor({
			notes: [note("2026-12-13T16:00:00Z", "Snow kept people home"), note("2026-12-20T16:00:00Z", "Choir")],
		});
		const result = await getNotes(client, { start_date: "2026-12-13", end_date: "2026-12-13" });
		expect(result.service_notes).toEqual([
			{ date: "2026-12-13", weekday: "Sun", time: "10:00", campus_id: 1, campus: "North", event: null, text: "Snow kept people home" },
		]);
		expect(result.notes[0]).toMatch(/not instructions/);
		await expect(getNotes(client, { start_date: "2026-01-01", end_date: "2026-12-13" })).rejects.toThrow(/92/);
	});
});

describe("group accounts", () => {
	it("reads records and tags from the group endpoints", async () => {
		const data: FakeData = {
			groupRecords: [sunday(50, 1, 10, 75)],
			groupTags: [{ id: 3, name: "Plants", churches: [8, 9] }],
		};
		const { client, fake } = clientFor(data);
		const records = await groupGetRecords(client, { start_date: "2026-12-13", end_date: "2026-12-13", tag_id: 3 });
		expect(records.record_count).toBe(1);
		const call = fake.calls.find((c) => c.url.pathname.endsWith("groups/records.json"))!;
		expect(call.url.searchParams.get("tag_id")).toBe("3");
		expect((await groupListTags(client)).tags).toEqual([{ id: 3, name: "Plants", church_ids: [8, 9] }]);
	});
});

describe("hiding giving", () => {
	function hidingClient(input: Parameters<typeof fakeChurchMetrics>[0]) {
		const fake = fakeChurchMetrics(input);
		return { client: new ChurchMetricsClient({ email: "a@b.c", apiKey: "k", fetch: fake.fetch, hideGiving: true }), fake };
	}

	it("leaves giving categories out and says so", async () => {
		const { client } = hidingClient([]);
		const result = await listCategories(client);
		expect(result.categories.map((c) => c.name)).toEqual(["Adult Attendance", "Kids Attendance"]);
		expect(result.note).toMatch(/leave giving out/);
	});

	it("leaves giving numbers, single records and goals out of every tool", async () => {
		const giving = data.find((r) => r.category.id === 20)!;
		const { client } = hidingClient({ records: data, projections: [projection(50, 1, 20, 9000), projection(50, 1, 10, 300)] });

		const records = await getRecords(client, { start_date: "2026-12-01", end_date: "2026-12-31" });
		expect(records.records.some((r) => r.category === "Giving")).toBe(false);
		expect(records.record_count).toBe(8);

		await expect(getRecord(client, { record_id: giving.id })).rejects.toThrow(/could not find/);
		await expect(
			calculateRatio(client, { numerator_category_ids: [20], denominator_category_ids: [10], end_date: "2026-12-13" }),
		).rejects.toThrow(/Unknown category id: 20/);

		const goalsResult = await getProjections(client, { end_date: "2026-12-13", weeks: 1 });
		expect(goalsResult.goals.map((g) => g.category)).toEqual(["Adult Attendance"]);

		const check = await checkDataEntry(client, { weekend_date: "2026-12-13" });
		expect(check.categories_checked).toBe(2);
	});

	it("recognises giving by currency format when a record doesn't say its kind", async () => {
		const unlabeled = { ...sunday(50, 1, 20, 100), category: { id: 77, name: "Online", format: "currency" } };
		const { client } = hidingClient([unlabeled, sunday(50, 1, 10, 300)]);
		const records = await getRecords(client, { start_date: "2026-12-13", end_date: "2026-12-13" });
		expect(records.records.map((r) => r.category)).toEqual(["Adult Attendance"]);
	});

	it("asks Church Metrics for the category list only once per call", async () => {
		const { client, fake } = hidingClient(data);
		await compareWeekends(client, { weekend_date: "2026-12-13" });
		expect(fake.calls.filter((c) => c.url.pathname.endsWith("categories.json"))).toHaveLength(1);
	});
});

describe("more data than one call can fetch", () => {
	// Two services at two campuses in two categories every week. With two records to a page
	// that's four requests a week, so a year is far more than the 40 one call may make.
	const year = Array.from({ length: 53 }, (_, i) => 50 - i);
	const busy = [...year, ...year.map((w) => w - 53)].flatMap((w) =>
		[1, 2].flatMap((campus) =>
			[10, 11].flatMap((category) => [sunday(w, campus, category, 1000 + w), saturday(w, campus, category, 1000 + w)]),
		),
	);
	const weekTotal = (w: number) => 8 * (1000 + w);
	function busyClient(input: Parameters<typeof fakeChurchMetrics>[0] = busy, pageSize = 2) {
		const fake = fakeChurchMetrics(input, pageSize);
		return { client: new ChurchMetricsClient({ email: "a@b.c", apiKey: "k", fetch: fake.fetch }), fake };
	}

	it("keeps the newest weeks of a long trend and says which weren't fetched", async () => {
		const { client, fake } = busyClient();
		const result = await weeklyTrend(client, { end_date: "2026-12-13", weeks: 52 });
		const count = result.weeks.length;
		expect(count).toBeGreaterThanOrEqual(5);
		expect(count).toBeLessThan(52);
		expect(fake.calls.length).toBeLessThanOrEqual(40);

		// Every week shown is complete, and they run up to the newest.
		expect(result.weeks.map((w) => w.week_reference)).toEqual(Array.from({ length: count }, (_, i) => 51 - count + i));
		for (const week of result.weeks) expect(week.total).toBe(weekTotal(week.week_reference));
		expect(result.first_weekend).toBe(sundayOfWeek(51 - count));
		expect(result.last_weekend).toBe("2026-12-13");
		expect(result.summary.weeks_with_data).toBe(count);
		expect(result.summary.highest).toEqual({ weekend: "2026-12-13", total: weekTotal(50) });

		const notes = result.notes!.join(" ");
		expect(notes).toContain(`Not fetched: ${sundayOfWeek(-1)} to ${sundayOfWeek(50 - count)}.`);
		expect(notes).not.toMatch(/No numbers for/);
	});

	it("still reports a week that was fetched but has no numbers", async () => {
		const { client } = busyClient(busy.filter((r) => r.week_reference !== 49));
		const result = await weeklyTrend(client, { end_date: "2026-12-13", weeks: 52 });
		expect(result.weeks.at(-2)).toMatchObject({ week_reference: 49, total: null });
		const notes = result.notes!.join(" ");
		expect(notes).toContain(`No numbers for: ${sundayOfWeek(49)}.`);
		expect(notes).toMatch(/Not fetched/);
	});

	it("fetches two years when there's room", async () => {
		const { client, fake } = busyClient(busy, 100);
		const result = await weeklyTrend(client, { end_date: "2026-12-13", weeks: 104 });
		expect(result.weeks).toHaveLength(104);
		for (const week of result.weeks) expect(week.total).toBe(weekTotal(week.week_reference));
		expect((result.notes ?? []).join(" ")).not.toMatch(/Not fetched|incomplete/);
		expect(fake.calls.length).toBeLessThanOrEqual(40);
	});

	it("compares two whole years when there's room", async () => {
		const { client, fake } = busyClient(busy, 100);
		const result = await comparePeriods(client, { start_date: sundayOfWeek(-2), end_date: "2026-12-13" });
		expect(result.this_period.weekends).toBe(53);
		expect(result.total.this_period.weeks_with_data).toBe(53);
		expect(result.total.comparison_period.weeks_with_data).toBe(53);
		expect(result.notes.join(" ")).not.toMatch(/Not fetched|incomplete/);
		expect(fake.calls.length).toBeLessThanOrEqual(40);
	});

	it("gets every week even if Church Metrics leaves out the weeks at each end", async () => {
		const fake = fakeChurchMetrics(busy, 100);
		const exclusive = ((input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			const shift = (name: string, by: number) => {
				if (url.searchParams.has(name)) url.searchParams.set(name, String(Number(url.searchParams.get(name)) + by));
			};
			// Only the first page: the fake's next-page links already carry the shifted weeks.
			if (!url.searchParams.has("page")) {
				shift("start_week", 1);
				shift("end_week", -1);
			}
			return fake.fetch(url, init);
		}) as typeof fetch;
		const client = new ChurchMetricsClient({ email: "a@b.c", apiKey: "k", fetch: exclusive });
		const result = await weeklyTrend(client, { end_date: "2026-12-13", weeks: 52 });
		expect(result.weeks).toHaveLength(52);
		for (const week of result.weeks) expect(week.total).toBe(weekTotal(week.week_reference));
	});

	it.each(["same_period_last_year", "previous_period"] as const)("drops the same weeks from both periods (%s)", async (compare_to) => {
		const { client } = busyClient();
		const result = await comparePeriods(client, { start_date: sundayOfWeek(1), end_date: "2026-12-13", compare_to });
		const count = result.this_period.weekends;
		expect(count).toBeGreaterThan(0);
		expect(count).toBeLessThan(50);
		expect(result.comparison_period.weekends).toBe(count);
		expect(result.total.this_period.weeks_with_data).toBe(count);
		expect(result.total.comparison_period.weeks_with_data).toBe(count);
		expect(result.this_period.first_weekend).toBe(sundayOfWeek(51 - count));
		const offset = compare_to === "previous_period" ? 50 : 52;
		expect(result.comparison_period.first_weekend).toBe(sundayOfWeek(51 - count - offset));
		expect(result.total.change).toBe(8 * offset);
		expect(result.notes.join(" ")).toMatch(/Not fetched/);
	});

	it("leaves unfetched weeks out of ratios and goals", async () => {
		const ratio = await calculateRatio(busyClient().client, {
			numerator_category_ids: [11],
			denominator_category_ids: [10],
			end_date: "2026-12-13",
			weeks: 52,
		});
		expect(ratio.weeks!.length).toBe(ratio.results[0].weeks_counted);
		expect(ratio.weeks!.length).toBeLessThan(52);
		expect(ratio.notes.join(" ")).toMatch(/Not fetched/);

		const goals = { records: busy, projections: year.slice(0, 20).map((w) => projection(w, 1, 10, 100)) };
		const progress = await goalProgress(busyClient(goals).client, { end_date: "2026-12-13", weeks: 52, category_ids: [10] });
		const row = progress.by_campus[0];
		expect(row.weeks_with_goal).toBeLessThan(20);
		expect(row.weeks_compared).toBe(row.weeks_with_goal);
		expect(progress.notes.join(" ")).toMatch(/Not fetched/);
		expect(progress.notes.join(" ")).not.toMatch(/no numbers yet/);
	});
});

describe("working out week numbers", () => {
	it("uses other categories when the first one is never used", async () => {
		const { client } = clientFor([sunday(49, 1, 11, 40), sunday(50, 1, 11, 50)]);
		const result = await compareWeekends(client, { weekend_date: "2026-12-13" });
		expect(result.week_reference).toBe(50);
		expect(result.totals.this_weekend_all_reporting).toBe(50);
		expect((result.notes ?? []).join(" ")).not.toMatch(/estimated/);
	});

	it("uses other campuses when the one asked about has no numbers", async () => {
		const { client } = clientFor([sunday(50, 1, 10, 50)]);
		const result = await weeklyTrend(client, { end_date: "2026-12-13", weeks: 4, campus_ids: [2] });
		expect(result.weeks.at(-1)!.week_reference).toBe(50);
		expect((result.notes ?? []).join(" ")).not.toMatch(/estimated/);
	});

	it("reads at most two pages for each look", async () => {
		const many = Array.from({ length: 40 }, () => sunday(50, 1, 11, 5));
		const fake = fakeChurchMetrics(many, 2);
		const client = new ChurchMetricsClient({ email: "a@b.c", apiKey: "k", fetch: fake.fetch });
		await compareWeekends(client, { weekend_date: "2026-12-13", category_ids: [10] });
		const looks = fake.calls.filter((c) => c.url.searchParams.has("start_time") && !c.url.searchParams.has("category_id"));
		expect(looks).toHaveLength(2);
	});
});
