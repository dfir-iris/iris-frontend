/**
 * Date/time helpers for the event form, which splits an event's date
 * into a date, a time (`HH:MM:SS.mmm`) and a UTC offset (`+HH:MM`).
 */

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

/** The current local date, time and UTC offset, in the form's fields. */
export function nowEventDateTime(now: Date = new Date()): {
	date: string;
	time: string;
	tz: string;
} {
	// getTimezoneOffset() is minutes *behind* UTC: -120 for UTC+02:00
	const offset = -now.getTimezoneOffset();
	const sign = offset < 0 ? '-' : '+';
	const hours = Math.floor(Math.abs(offset) / 60);
	const minutes = Math.abs(offset) % 60;

	return {
		date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
		time: `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(
			now.getMilliseconds(),
			3
		)}`,
		tz: `${sign}${pad(hours)}:${pad(minutes)}`
	};
}

/**
 * The date and offset to send back when re-saving a stored event. The
 * backend keeps `event_date` normalised to UTC and the wall-clock date
 * the analyst typed in `event_date_wtz`; pairing `event_date` with
 * `event_tz` would shift the event by the offset on every save.
 */
export function eventWallClockDate(event: {
	event_date: string;
	event_date_wtz?: string | null;
	event_tz?: string | null;
}): { event_date: string; event_tz: string } {
	if (event.event_date_wtz) {
		return { event_date: event.event_date_wtz, event_tz: event.event_tz || '+00:00' };
	}

	return { event_date: event.event_date, event_tz: '+00:00' };
}

/**
 * A time as the backend reads it, `HH:MM:SS.mmm`. Time pickers leave
 * out the seconds and milliseconds when they are zero (`08:30`).
 */
export function normaliseEventTime(value: string): string {
	const match = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/.exec(value.trim());
	if (!match) return value;

	const [, hours, minutes, seconds = '00', fraction = ''] = match;
	return `${hours.padStart(2, '0')}:${minutes}:${seconds}.${fraction.padEnd(3, '0')}`;
}
