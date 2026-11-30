import type { InvoicePeriodType } from "@/generated/prisma/client";
import { formatDisplayDate } from "@/lib/dates";

/**
 * The standard billing-period sentence. The form inserts it into the items
 * note as ordinary, editable text on request; the document prints the note
 * exactly as written (`Docs/implementation_decisions.md` §26). Lives here,
 * not in a service, because the client form builds it.
 */
export function buildPeriodLine(
  periodStart: Date | null,
  periodEnd: Date | null,
): string | null {
  if (!periodStart || !periodEnd) return null;
  return `Covers services rendered ${formatDisplayDate(periodStart)} – ${formatDisplayDate(periodEnd)}.`;
}

/** `buildPeriodLine` for the form's `yyyy-mm-dd` date-input strings; null unless both parse. */
export function buildPeriodLineFromInputs(
  periodStart: string | undefined,
  periodEnd: string | undefined,
): string | null {
  if (!periodStart || !periodEnd) return null;
  const start = new Date(periodStart);
  const end = new Date(periodEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return null;
  }
  return buildPeriodLine(start, end);
}

const DISPLAY_DATE = String.raw`[A-Z][a-z]{2} \d{1,2}, \d{4}`;
/** Matches a sentence `buildPeriodLine` produced, whatever its dates. */
const STANDARD_PERIOD_LINE = new RegExp(
  String.raw`Covers services rendered ${DISPLAY_DATE} – ${DISPLAY_DATE}\.`,
  "g",
);

/** True when the note contains a standard period sentence (any dates). */
export function hasStandardPeriodLine(note: string): boolean {
  return new RegExp(STANDARD_PERIOD_LINE.source).test(note);
}

/** Puts the period sentence on the note's first line, above whatever is already there. */
export function insertPeriodLine(note: string, periodLine: string): string {
  const rest = note.trim();
  return rest ? `${periodLine}\n${rest}` : periodLine;
}

/**
 * Moves every standard period sentence in the note to `periodLine`, leaving
 * the rest of the text alone. This is the no-AI path of the note's date
 * refresh: exact, instant, and available without a provider.
 */
export function replaceStandardPeriodLines(
  note: string,
  periodLine: string,
): string {
  return note.replace(STANDARD_PERIOD_LINE, periodLine);
}

const MONTH_WORD = String.raw`\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?`;
const DATE_PARTS = new RegExp(
  String.raw`${MONTH_WORD}|\d+(?:st|nd|rd|th)?`,
  "gi",
);

/**
 * The note with every month name and number removed and whitespace
 * collapsed: two notes that differ only in their dates reduce to the same
 * string. Used to reject an AI date refresh that changed anything else.
 */
function withoutDates(note: string): string {
  return note.replace(DATE_PARTS, "").replace(/\s+/g, " ").trim();
}

/** True when the note mentions a month name or a number — anything a date refresh could change. */
export function mentionsDates(note: string): boolean {
  return new RegExp(DATE_PARTS.source, "i").test(note);
}

/** True when `after` differs from `before` in dates only. */
export function changedOnlyDates(before: string, after: string): boolean {
  return withoutDates(before) === withoutDates(after);
}

/** Splits a note into the paragraphs every renderer prints, one per non-empty line. */
export function noteParagraphs(note: string | null): string[] {
  if (!note) return [];
  return note
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * M19.2a — labels for the ProjectForm (Billing setup tab) dropdown. Each
 * value's math (see computeDueDate) is fixed and not user-configurable.
 */
export const INVOICE_PERIOD_LABELS: Record<InvoicePeriodType, string> = {
  WEEKLY: "Weekly (7 days)",
  SEMI_MONTHLY: "Semi-monthly (15 days)",
  MONTHLY: "Monthly (1 month)",
};

/** Last day of the given UTC month (0-indexed, may be passed as 12 to mean "next January"). */
function daysInUtcMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

/**
 * M19.2b — computes a period-based due date from an
 * issue date. WEEKLY/SEMI_MONTHLY are flat day-adds (+7/+15); MONTHLY is
 * calendar-month arithmetic that clamps to the target month's last day
 * (e.g. Jan 31 -> Feb 28/29) rather than overflowing into the month after
 * (native `Date.setMonth` would turn Jan 31 + 1 month into Mar 3rd) — never a
 * flat 30-day add. Both `issueDate` and the return value are `yyyy-mm-dd`
 * `<input type="date">` strings; math is done via UTC-anchored Date objects
 * to avoid local-timezone drift, matching `dates.ts`'s convention.
 */
export function computeDueDate(
  issueDate: string,
  periodType: InvoicePeriodType,
): string {
  const [year, month, day] = issueDate.split("-").map(Number);

  if (periodType === "WEEKLY" || periodType === "SEMI_MONTHLY") {
    const date = new Date(Date.UTC(year, month - 1, day));
    date.setUTCDate(date.getUTCDate() + (periodType === "WEEKLY" ? 7 : 15));
    return date.toISOString().slice(0, 10);
  }

  const targetMonthIndex0 = month - 1 + 1;
  const targetYear = year + Math.floor(targetMonthIndex0 / 12);
  const normalizedMonthIndex0 = ((targetMonthIndex0 % 12) + 12) % 12;
  const clampedDay = Math.min(
    day,
    daysInUtcMonth(targetYear, normalizedMonthIndex0),
  );
  return new Date(Date.UTC(targetYear, normalizedMonthIndex0, clampedDay))
    .toISOString()
    .slice(0, 10);
}
