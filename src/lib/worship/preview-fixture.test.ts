import { afterEach, describe, expect, it, vi } from "vitest";

const ORIGINAL_OVERRIDE = process.env.LV_ZION_PREVIEW_REFERENCE_DATE;

// Kept in sync with PINNED_REFERENCE_DATE in preview-fixture.ts: the fixture
// is pinned rather than clock-driven, so its default output never changes.
const PINNED_REFERENCE_DATE = "2026-08-10";
const PINNED_TUESDAY_SERVICE_DATE = "2026-08-11";
const PINNED_SATURDAY_SERVICE_DATE = "2026-08-15";

async function loadFixtureWithReferenceDate(referenceDate?: string) {
  vi.resetModules();
  if (referenceDate) {
    process.env.LV_ZION_PREVIEW_REFERENCE_DATE = referenceDate;
  } else {
    delete process.env.LV_ZION_PREVIEW_REFERENCE_DATE;
  }
  return import("./preview-fixture");
}

describe("Worship preview fixture dates", () => {
  afterEach(() => {
    if (ORIGINAL_OVERRIDE === undefined) {
      delete process.env.LV_ZION_PREVIEW_REFERENCE_DATE;
    } else {
      process.env.LV_ZION_PREVIEW_REFERENCE_DATE = ORIGINAL_OVERRIDE;
    }
    vi.resetModules();
  });

  it("defaults to the pinned reference date, not the real clock", async () => {
    const fixture = await loadFixtureWithReferenceDate();

    expect(fixture.worshipPreviewReferenceDate()).toBe(PINNED_REFERENCE_DATE);
    expect(
      fixture.worshipPreviewWorkspace.services.map((service) => service.serviceDate),
    ).toEqual([
      PINNED_TUESDAY_SERVICE_DATE,
      PINNED_SATURDAY_SERVICE_DATE,
      PINNED_SATURDAY_SERVICE_DATE,
      PINNED_SATURDAY_SERVICE_DATE,
    ]);
    expect(
      fixture.worshipPreviewSnapshot.services.map((service) => service.serviceDate),
    ).toEqual([
      PINNED_SATURDAY_SERVICE_DATE,
      PINNED_TUESDAY_SERVICE_DATE,
      PINNED_SATURDAY_SERVICE_DATE,
    ]);
  });

  it("keeps the Tuesday-then-Saturday pattern and spacing for the default (pinned) date", async () => {
    const fixture = await loadFixtureWithReferenceDate();
    const workspaceDates = fixture.worshipPreviewWorkspace.services.map(
      (service) => service.serviceDate,
    );
    const [tuesdayDate, ...saturdayDates] = workspaceDates;
    expect(new Date(`${tuesdayDate}T12:00:00Z`).getUTCDay()).toBe(2);
    for (const saturdayDate of saturdayDates) {
      expect(new Date(`${saturdayDate}T12:00:00Z`).getUTCDay()).toBe(6);
      expect(saturdayDate > tuesdayDate).toBe(true);
    }
  });

  it("resolves a deterministic reference date and service dates when the override is set", async () => {
    const fixture = await loadFixtureWithReferenceDate("2027-03-01");

    expect(fixture.worshipPreviewReferenceDate()).toBe("2027-03-01");
    // 2027-03-01 is a Monday; the next Tuesday is 2027-03-02, and the
    // following Saturday, four days later, is 2027-03-06.
    expect(
      fixture.worshipPreviewWorkspace.services.map((service) => service.serviceDate),
    ).toEqual(["2027-03-02", "2027-03-06", "2027-03-06", "2027-03-06"]);
    expect(
      fixture.worshipPreviewSnapshot.services.map((service) => service.serviceDate),
    ).toEqual(["2027-03-06", "2027-03-02", "2027-03-06"]);
    expect(
      fixture.worshipPreviewSnapshot.unavailabilityOverrideOptions.map(
        (option) => option.serviceDate,
      ),
    ).toEqual(["2027-03-06"]);
  });

  it("produces the same fixture dates across repeated loads with the same override", async () => {
    const first = await loadFixtureWithReferenceDate("2027-03-01");
    const second = await loadFixtureWithReferenceDate("2027-03-01");

    expect(
      second.worshipPreviewWorkspace.services.map((service) => service.serviceDate),
    ).toEqual(first.worshipPreviewWorkspace.services.map((service) => service.serviceDate));
  });

  it("falls back to the pinned reference date when the override is not a YYYY-MM-DD string", async () => {
    const fixture = await loadFixtureWithReferenceDate("not-a-date");

    expect(fixture.worshipPreviewReferenceDate()).toBe(PINNED_REFERENCE_DATE);
  });
});
