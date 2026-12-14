// Dates are plain "YYYY-MM-DD" strings, handled in UTC so the local time zone never shifts a day.
const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export const addDays = (iso: string, days: number): string =>
  new Date(Date.parse(iso) + days * DAY_MS).toISOString().slice(0, 10);

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** 0 = Sunday … 6 = Saturday */
export const weekdayOf = (iso: string): number => new Date(Date.parse(iso)).getUTCDay();

export const dayOfMonth = (iso: string): number => Number(iso.slice(8, 10));

export const lastDayOfMonth = (iso: string): number => {
  const firstOfNextMonth = addDays(`${iso.slice(0, 8)}01`, 32).slice(0, 8) + "01";
  return dayOfMonth(addDays(firstOfNextMonth, -1));
};

export const isIsoDate = (text: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && addDays(text, 0) === text;

/** "2027-01-04" → "4 Jan" */
export const shortDate = (iso: string): string => `${dayOfMonth(iso)} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
