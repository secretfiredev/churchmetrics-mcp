// Church Metrics numbers its weeks with `week_reference`, one number per week. Records,
// notes and projections all carry it, so the tools work in week numbers and only turn them
// into dates for people to read.
//
// The number for a date is worked out from real records near that date (an "anchor"), and
// every other week is counted from there. If no records are found, the tools fall back to
// the pattern in the API docs' examples, which fit Sundays counted from 4 January 1970.

import type { ChurchMetricsClient } from "./churchmetrics";
import { addDays, daysBetween, toLocal, weekendSunday } from "./time";

export interface WeekAnchor {
	week: number;
	sunday: string;
	// True when no records were found and the week numbers are estimated.
	estimated: boolean;
}

export const ESTIMATED_ANCHOR: WeekAnchor = { week: 0, sunday: "1970-01-04", estimated: true };

export function weekFor(anchor: WeekAnchor, sunday: string): number {
	return anchor.week + Math.round(daysBetween(anchor.sunday, sunday) / 7);
}

export function sundayFor(anchor: WeekAnchor, week: number): string {
	return addDays(anchor.sunday, (week - anchor.week) * 7);
}

// The last weekend that has finished or is under way on Sunday. On a Saturday the weekend
// just starting isn't complete, so it uses the one before.
export function mostRecentWeekend(today: string): string {
	const day = dayOfWeek(today);
	if (day === 6) return addDays(today, -6);
	return weekendSunday(today);
}

// The Sunday of the first weekend that starts on or after a date.
export function firstSundayFrom(date: string): string {
	const day = dayOfWeek(date);
	return day === 0 ? date : addDays(date, 7 - day);
}

// The Sunday of the last weekend that has started by a date. A Saturday counts its weekend.
export function lastSundayBy(date: string): string {
	const day = dayOfWeek(date);
	return day === 6 ? addDays(date, 1) : addDays(date, -day);
}

export function dayOfWeek(date: string): number {
	return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export interface AnchorProbe {
	// Sundays to look near, most useful first.
	near: string[];
	categoryId?: number;
	campusId?: number;
}

export async function findAnchor(client: ChurchMetricsClient, probe: AnchorProbe): Promise<WeekAnchor> {
	const near = [...new Set(probe.near)];
	for (const sunday of near) {
		const anchor = await anchorNear(client, sunday, probe);
		if (anchor) return anchor;
	}
	// That category or campus may simply never be used. Week numbers are the same for the whole
	// church, so any record will do.
	if (probe.categoryId !== undefined || probe.campusId !== undefined) {
		for (const sunday of near) {
			const anchor = await anchorNear(client, sunday, {});
			if (anchor) return anchor;
		}
	}
	return ESTIMATED_ANCHOR;
}

// Looks at about three weekends and lets each Saturday or Sunday record
// vote for how week numbers line up with dates.
async function anchorNear(
	client: ChurchMetricsClient,
	sunday: string,
	filter: Pick<AnchorProbe, "categoryId" | "campusId">,
): Promise<WeekAnchor | null> {
	const { items } = await client.listRecords(
		{
			start_time: `${addDays(sunday, -16)}T00:00:00Z`,
			end_time: `${addDays(sunday, 2)}T00:00:00Z`,
			category_id: filter.categoryId,
			campus_id: filter.campusId,
		},
		// A sample is enough to line up the week numbers.
		{ maxPages: 2 },
	);
	const votes = new Map<string, { count: number; week: number; sunday: string }>();
	for (const record of items) {
		const local = toLocal(record.service_date_time, record.service_timezone ?? record.campus?.timezone);
		if (local.weekday !== "Sat" && local.weekday !== "Sun") continue;
		const recordSunday = weekendSunday(local.date);
		const key = addDays(recordSunday, -7 * record.week_reference);
		const vote = votes.get(key) ?? { count: 0, week: record.week_reference, sunday: recordSunday };
		vote.count++;
		votes.set(key, vote);
	}
	let best: { count: number; week: number; sunday: string } | null = null;
	for (const vote of votes.values()) if (!best || vote.count > best.count) best = vote;
	return best ? { week: best.week, sunday: best.sunday, estimated: false } : null;
}
