import { describe, expect, it } from "vitest";
import {
  buildPeriodLineFromInputs,
  changedOnlyDates,
  computeDueDate,
  hasStandardPeriodLine,
  insertPeriodLine,
  mentionsDates,
  noteParagraphs,
  replaceStandardPeriodLines,
} from "@/lib/invoicePeriod";

describe("computeDueDate", () => {
  it("adds 7 flat days for WEEKLY", () => {
    expect(computeDueDate("2026-07-21", "WEEKLY")).toBe("2026-07-28");
  });

  it("adds 15 flat days for SEMI_MONTHLY", () => {
    expect(computeDueDate("2026-07-21", "SEMI_MONTHLY")).toBe("2026-08-05");
  });

  it("adds 1 calendar month for MONTHLY on a mid-month date", () => {
    expect(computeDueDate("2026-07-15", "MONTHLY")).toBe("2026-08-15");
  });

  it("clamps MONTHLY to the target month's last day instead of overflowing (Jan 31 -> Feb 28)", () => {
    expect(computeDueDate("2027-01-31", "MONTHLY")).toBe("2027-02-28");
  });

  it("clamps MONTHLY to Feb 29 in a leap year", () => {
    expect(computeDueDate("2028-01-31", "MONTHLY")).toBe("2028-02-29");
  });

  it("rolls MONTHLY over into January of the next year from December", () => {
    expect(computeDueDate("2026-12-31", "MONTHLY")).toBe("2027-01-31");
  });

  it("does not clamp MONTHLY when the target month has enough days (Apr 30 -> May 30)", () => {
    expect(computeDueDate("2026-04-30", "MONTHLY")).toBe("2026-05-30");
  });

  it("clamps MONTHLY from Mar 31 to Apr 30 in a non-leap year", () => {
    expect(computeDueDate("2026-03-31", "MONTHLY")).toBe("2026-04-30");
  });
});

describe("items note period helpers", () => {
  const july = "Covers services rendered Jul 1, 2026 – Jul 31, 2026.";
  const august = "Covers services rendered Aug 1, 2026 – Aug 31, 2026.";

  it("builds the sentence from date inputs only when both parse", () => {
    expect(buildPeriodLineFromInputs("2026-07-01", "2026-07-31")).toBe(july);
    expect(buildPeriodLineFromInputs("2026-07-01", "")).toBeNull();
    expect(buildPeriodLineFromInputs("not-a-date", "2026-07-31")).toBeNull();
  });

  it("inserts the sentence as the note's first line", () => {
    expect(insertPeriodLine("", july)).toBe(july);
    expect(insertPeriodLine("  Retainer month 4 ", july)).toBe(
      `${july}\nRetainer month 4`,
    );
  });

  it("recognises and replaces a standard sentence whatever its dates, leaving other text alone", () => {
    const note = `${july}\nRetainer month 4`;
    expect(hasStandardPeriodLine(note)).toBe(true);
    expect(hasStandardPeriodLine("Work done 1st – 15th Jul")).toBe(false);
    expect(replaceStandardPeriodLines(note, august)).toBe(
      `${august}\nRetainer month 4`,
    );
    expect(replaceStandardPeriodLines("Retainer month 4", august)).toBe(
      "Retainer month 4",
    );
  });

  it("accepts a rewrite that only moved dates and rejects one that changed words", () => {
    expect(
      changedOnlyDates(
        "Work on the portal, 16th – 31st Oct 2026",
        "Work on the portal, 1st – 15th November 2026",
      ),
    ).toBe(true);
    expect(changedOnlyDates(july, august)).toBe(true);
    expect(
      changedOnlyDates(
        "Work on the portal, 16th – 31st Oct",
        "Portal work, 1st – 15th Nov",
      ),
    ).toBe(false);
  });

  it("detects notes that mention dates", () => {
    expect(mentionsDates("Retainer for March")).toBe(true);
    expect(mentionsDates("Work done 1st – 15th")).toBe(true);
    expect(mentionsDates("Thanks for your business")).toBe(false);
  });

  it("splits a note into trimmed, non-empty paragraphs", () => {
    expect(noteParagraphs(null)).toEqual([]);
    expect(noteParagraphs(`${july}\r\n\n  Retainer  `)).toEqual([
      july,
      "Retainer",
    ]);
  });
});
