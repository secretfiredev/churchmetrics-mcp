import { describe, expect, it } from "vitest";
import { ianaZone, isIsoDate, toLocal, todayIn, weekendSunday } from "../src/time";

describe("time helpers", () => {
	it("maps Rails zone names to IANA names", () => {
		expect(ianaZone("Central Time (US & Canada)")).toBe("America/Chicago");
		expect(ianaZone("America/Denver")).toBe("America/Denver");
		expect(ianaZone("Nowhere/Fake")).toBe("Etc/UTC");
		expect(ianaZone(undefined)).toBe("Etc/UTC");
	});

	it("converts UTC service times to the local date, across daylight saving", () => {
		// Saturday 5:30pm Central in winter is 23:30 UTC.
		expect(toLocal("2026-12-12T23:30:00Z", "Central Time (US & Canada)")).toEqual({
			date: "2026-12-12",
			weekday: "Sat",
			time: "17:30",
		});
		// Saturday 7pm Central in summer is Sunday 00:00 UTC, but still Saturday locally.
		expect(toLocal("2026-07-12T00:00:00Z", "Central Time (US & Canada)").date).toBe("2026-07-11");
	});

	it("finds the Sunday of a weekend", () => {
		expect(weekendSunday("2026-12-12")).toBe("2026-12-13"); // Saturday
		expect(weekendSunday("2026-12-13")).toBe("2026-12-13"); // Sunday
		expect(weekendSunday("2026-12-16")).toBe("2026-12-13"); // Wednesday
	});

	it("validates dates", () => {
		expect(isIsoDate("2026-02-28")).toBe(true);
		expect(isIsoDate("2026-02-30")).toBe(false);
		expect(isIsoDate("12/13/2026")).toBe(false);
	});

	it("reads today's date in a time zone", () => {
		expect(todayIn("Central Time (US & Canada)", new Date("2026-12-14T03:00:00Z"))).toBe("2026-12-13");
	});
});
