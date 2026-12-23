import { describe, expect, it } from "vitest";
import { campusName, median, outlier, percentChange, slope, toNumber } from "../src/analytics";
import { mergeRanges } from "../src/tools/shared";
import {
	ESTIMATED_ANCHOR,
	firstSundayFrom,
	lastSundayBy,
	mostRecentWeekend,
	sundayFor,
	weekFor,
} from "../src/weeks";

describe("campusName", () => {
	it("uses the description, then the short code, then the id", () => {
		expect(campusName({ id: 1, description: "North", slug: "north" })).toBe("North");
		expect(campusName({ id: 1, description: "", slug: "West" })).toBe("West");
		expect(campusName(undefined, 7)).toBe("Campus 7");
	});
});

describe("numbers", () => {
	it("reads numbers Church Metrics may send as text", () => {
		expect(toNumber("1,234")).toBe(1234);
		expect(toNumber("$50.25")).toBe(50.25);
		expect(toNumber("")).toBeNull();
		expect(toNumber(null)).toBeNull();
	});

	it("works out medians, slopes and percent changes", () => {
		expect(median([3, 1, 2])).toBe(2);
		expect(median([4, 1, 3, 2])).toBe(2.5);
		expect(slope([10, 20, null, 40])).toBe(10);
		expect(slope([5, 5])).toBeNull();
		expect(percentChange(110, 100)).toBe(10);
		expect(percentChange(5, 0)).toBeNull();
	});

	it("flags values far from what's typical, but not small numbers", () => {
		expect(outlier(3000, [300, 310, 290])).toMatchObject({ typical: 300, ratio: 10 });
		expect(outlier(320, [300, 310, 290])).toBeNull();
		expect(outlier(0, [300, 310, 290])).not.toBeNull();
		expect(outlier(20, [2, 3, 2])).toBeNull();
		expect(outlier(3000, [300])).toBeNull();
	});

	it("merges overlapping or touching week ranges", () => {
		expect(mergeRanges([[5, 5], [1, 2], [3, 3], [10, 12]])).toEqual([
			[1, 3],
			[5, 5],
			[10, 12],
		]);
	});
});

describe("weeks", () => {
	it("finds weekend Sundays around a date", () => {
		expect(firstSundayFrom("2026-12-08")).toBe("2026-12-13");
		expect(firstSundayFrom("2026-12-13")).toBe("2026-12-13");
		expect(lastSundayBy("2026-12-12")).toBe("2026-12-13"); // a Saturday counts its weekend
		expect(lastSundayBy("2026-12-16")).toBe("2026-12-13");
		expect(mostRecentWeekend("2026-12-12")).toBe("2026-12-06");
		expect(mostRecentWeekend("2026-12-13")).toBe("2026-12-13");
	});

	it("counts weeks from an anchor in both directions", () => {
		const anchor = { week: 50, sunday: "2026-12-13", estimated: false };
		expect(weekFor(anchor, "2025-12-14")).toBe(-2);
		expect(sundayFor(anchor, 51)).toBe("2026-12-20");
	});

	it("estimates week numbers the way the API docs' examples count them", () => {
		// The docs show week 2203 holding a service on Tuesday 27 March 2012.
		expect(weekFor(ESTIMATED_ANCHOR, "2012-03-25")).toBe(2203);
	});
});
