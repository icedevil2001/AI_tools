import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIME_ZONE,
  dayKey,
  formatCsvDate,
  formatCsvTime,
  formatDateTime,
  formatGap,
  formatTime,
  fromLocalInputValue,
  toLocalInputValue,
} from "@/lib/time";

/**
 * A single instant, formatted in several zones.
 *
 * 2026-08-09T22:30:00Z is deliberately late in the UTC evening: in London it is
 * still the 9th, in Tokyo it is already the 10th. Any formatter that ignores
 * its zone argument will agree with UTC here and be caught.
 */
const LATE_EVENING = "2026-08-09T22:30:00.000Z";

/** Mid-winter, so the northern-hemisphere zones are on standard time. */
const WINTER = "2026-01-15T08:05:00.000Z";

describe("formatCsvDate", () => {
  it("returns the calendar date in the requested zone, not the host's", () => {
    expect(formatCsvDate(LATE_EVENING, "UTC")).toBe("2026-08-09");
    expect(formatCsvDate(LATE_EVENING, "Europe/London")).toBe("2026-08-09");
    // +9 with no DST -- 07:30 on the following morning.
    expect(formatCsvDate(LATE_EVENING, "Asia/Tokyo")).toBe("2026-08-10");
    // -5 in August -- still mid-evening on the 9th.
    expect(formatCsvDate(LATE_EVENING, "America/New_York")).toBe("2026-08-09");
  });

  it("crosses back over midnight for zones behind UTC", () => {
    // 08:05 UTC is 00:05 the same day in Los Angeles (PDT is -7)...
    expect(formatCsvDate(WINTER, "America/Los_Angeles")).toBe("2026-01-15");
    // ...but 03:05 on the 15th in New York, and 17:05 in Tokyo.
    expect(formatCsvDate(WINTER, "Asia/Tokyo")).toBe("2026-01-15");
  });
});

describe("formatCsvTime", () => {
  it("returns 24-hour local time in the requested zone", () => {
    expect(formatCsvTime(LATE_EVENING, "UTC")).toBe("22:30");
    // British Summer Time, so +1.
    expect(formatCsvTime(LATE_EVENING, "Europe/London")).toBe("23:30");
    expect(formatCsvTime(LATE_EVENING, "Asia/Tokyo")).toBe("07:30");
  });

  it("renders midnight as 00:xx so it sorts before 01:00", () => {
    // 23:10Z on the 9th is 00:10 on the 10th in Berlin (CEST, +2). Some ICU
    // builds emit "24:10" here under hourCycle h23, which sorts to the end of
    // the wrong day.
    expect(formatCsvTime("2026-08-09T22:10:00.000Z", "Europe/Berlin")).toBe("00:10");
  });

  it("respects daylight saving rather than a fixed offset", () => {
    // London is +1 in August and +0 in January. A hardcoded offset passes the
    // first of these and fails the second.
    expect(formatCsvTime(LATE_EVENING, "Europe/London")).toBe("23:30");
    expect(formatCsvTime(WINTER, "Europe/London")).toBe("08:05");
  });
});

describe("dayKey", () => {
  it("groups a late-evening entry and an after-midnight one onto different days", () => {
    // The reason the zone has to be explicit: these two instants are 40 minutes
    // apart and belong to different calendar days for a user in Berlin.
    const meal = "2026-08-09T21:50:00.000Z";
    const episode = "2026-08-09T22:30:00.000Z";

    expect(dayKey(meal, "Europe/Berlin")).toBe("2026-08-09");
    expect(dayKey(episode, "Europe/Berlin")).toBe("2026-08-10");

    // In UTC they would have been bucketed together, which is exactly the
    // mistake any daily analysis would otherwise inherit.
    expect(dayKey(meal, "UTC")).toBe(dayKey(episode, "UTC"));
  });
});

describe("formatDateTime", () => {
  it("shifts both the date and the time with the zone", () => {
    expect(formatDateTime(LATE_EVENING, "UTC")).toContain("9 Aug");
    expect(formatDateTime(LATE_EVENING, "Asia/Tokyo")).toContain("10 Aug");
  });

  it("names the correct weekday for the zone", () => {
    // 2026-08-09 is a Sunday; in Tokyo the same instant is Monday.
    expect(formatDateTime(LATE_EVENING, "UTC")).toContain("Sun");
    expect(formatDateTime(LATE_EVENING, "Asia/Tokyo")).toContain("Mon");
  });
});

describe("formatTime", () => {
  it("differs between zones for the same instant", () => {
    expect(formatTime(LATE_EVENING, "UTC")).not.toBe(formatTime(LATE_EVENING, "Asia/Tokyo"));
  });
});

describe("DEFAULT_TIME_ZONE", () => {
  it("is UTC, so an unknown zone degrades to something declared rather than guessed", () => {
    expect(DEFAULT_TIME_ZONE).toBe("UTC");
    expect(() => formatCsvDate(LATE_EVENING, DEFAULT_TIME_ZONE)).not.toThrow();
  });
});

describe("formatGap", () => {
  // Unchanged behaviour, pinned here because the timezone work touched this file.
  it("renders hours and minutes", () => {
    expect(formatGap(275)).toBe("4h 35m");
    expect(formatGap(35)).toBe("35m");
    expect(formatGap(240)).toBe("4h");
  });

  it("renders an absent gap as a dash, never as zero", () => {
    expect(formatGap(null)).toBe("—");
  });

  it("does not round a sub-minute gap down to 0m", () => {
    expect(formatGap(0)).toBe("less than a minute");
  });
});

describe("datetime-local round trip", () => {
  it("returns the same instant it was given", () => {
    const instant = new Date("2026-08-09T13:30:00.000Z");
    // toLocalInputValue is host-zone by design, so the round trip is what can
    // be asserted portably -- the intermediate string depends on TZ.
    expect(fromLocalInputValue(toLocalInputValue(instant))).toBe(
      new Date(
        instant.getFullYear(),
        instant.getMonth(),
        instant.getDate(),
        instant.getHours(),
        instant.getMinutes(),
      ).toISOString(),
    );
  });

  it("throws on unparseable input rather than storing an invalid date", () => {
    expect(() => fromLocalInputValue("not a date")).toThrow(/Invalid date\/time/);
  });
});
