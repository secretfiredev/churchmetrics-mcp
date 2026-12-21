// Date helpers. Church Metrics stores service times in UTC with a Rails time zone name
// such as "Central Time (US & Canada)", so records are converted to the campus's local
// date before they are grouped by day.

// Rails (ActiveSupport) zone names for the Americas and a few others, mapped to IANA names.
// Anything that already looks like an IANA name is used as is.
const RAILS_ZONES: Record<string, string> = {
	"Eastern Time (US & Canada)": "America/New_York",
	"Central Time (US & Canada)": "America/Chicago",
	"Mountain Time (US & Canada)": "America/Denver",
	"Pacific Time (US & Canada)": "America/Los_Angeles",
	Arizona: "America/Phoenix",
	Alaska: "America/Juneau",
	Hawaii: "Pacific/Honolulu",
	"Indiana (East)": "America/Indiana/Indianapolis",
	"Atlantic Time (Canada)": "America/Halifax",
	Newfoundland: "America/St_Johns",
	Saskatchewan: "America/Regina",
	"Puerto Rico": "America/Puerto_Rico",
	"Mexico City": "America/Mexico_City",
	Guadalajara: "America/Mexico_City",
	Monterrey: "America/Monterrey",
	Chihuahua: "America/Chihuahua",
	Mazatlan: "America/Mazatlan",
	Tijuana: "America/Tijuana",
	"Central America": "America/Guatemala",
	Bogota: "America/Bogota",
	Lima: "America/Lima",
	Quito: "America/Lima",
	Caracas: "America/Caracas",
	Santiago: "America/Santiago",
	Brasilia: "America/Sao_Paulo",
	"Buenos Aires": "America/Argentina/Buenos_Aires",
	London: "Europe/London",
	Edinburgh: "Europe/London",
	Dublin: "Europe/Dublin",
	Lisbon: "Europe/Lisbon",
	Amsterdam: "Europe/Amsterdam",
	Berlin: "Europe/Berlin",
	Paris: "Europe/Paris",
	Madrid: "Europe/Madrid",
	Rome: "Europe/Rome",
	Johannesburg: "Africa/Johannesburg",
	Nairobi: "Africa/Nairobi",
	Lagos: "Africa/Lagos",
	Sydney: "Australia/Sydney",
	Melbourne: "Australia/Melbourne",
	Brisbane: "Australia/Brisbane",
	Perth: "Australia/Perth",
	Auckland: "Pacific/Auckland",
	Singapore: "Asia/Singapore",
	Manila: "Asia/Manila",
	Seoul: "Asia/Seoul",
	Tokyo: "Asia/Tokyo",
	UTC: "Etc/UTC",
};

export function ianaZone(zone: string | null | undefined): string {
	if (!zone) return "Etc/UTC";
	const mapped = RAILS_ZONES[zone];
	if (mapped) return mapped;
	if (zone.includes("/") && isValidZone(zone)) return zone;
	return "Etc/UTC";
}

function isValidZone(zone: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: zone });
		return true;
	} catch {
		return false;
	}
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
	let formatter = formatters.get(zone);
	if (!formatter) {
		formatter = new Intl.DateTimeFormat("en-US", {
			timeZone: zone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			weekday: "short",
			hourCycle: "h23",
		});
		formatters.set(zone, formatter);
	}
	return formatter;
}

export interface LocalTime {
	date: string; // YYYY-MM-DD
	weekday: string; // Sun, Mon, ...
	time: string; // HH:MM, 24-hour
}

export function toLocal(isoUtc: string, railsZone: string | null | undefined): LocalTime {
	const instant = new Date(isoUtc);
	if (Number.isNaN(instant.getTime())) {
		return { date: isoUtc.slice(0, 10), weekday: "", time: "" };
	}
	const parts = Object.fromEntries(
		formatterFor(ianaZone(railsZone))
			.formatToParts(instant)
			.map((part) => [part.type, part.value]),
	);
	return {
		date: `${parts.year}-${parts.month}-${parts.day}`,
		weekday: parts.weekday,
		time: `${parts.hour}:${parts.minute}`,
	};
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
	if (!DATE_PATTERN.test(value)) return false;
	const date = new Date(`${value}T00:00:00Z`);
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function addDays(isoDate: string, days: number): string {
	const date = new Date(`${isoDate}T00:00:00Z`);
	date.setUTCDate(date.getUTCDate() + days);
	return date.toISOString().slice(0, 10);
}

export function daysBetween(start: string, end: string): number {
	return Math.round(
		(Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000,
	);
}

// The Sunday that ends the weekend containing `isoDate`. Saturday belongs to the next day's
// Sunday; Monday to Friday belong to the Sunday before.
export function weekendSunday(isoDate: string): string {
	const day = new Date(`${isoDate}T00:00:00Z`).getUTCDay(); // 0 = Sunday
	if (day === 0) return isoDate;
	if (day === 6) return addDays(isoDate, 1);
	return addDays(isoDate, -day);
}

// Today's date in a time zone, as YYYY-MM-DD.
export function todayIn(zone: string, now: Date = new Date()): string {
	return toLocal(now.toISOString(), zone).date;
}
