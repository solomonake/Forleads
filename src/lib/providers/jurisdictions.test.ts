import { describe, expect, it } from "vitest";
import { BOUNDED_STATES, pointInJurisdiction } from "./jurisdictions";

describe("pointInJurisdiction", () => {
  it("separates Maryland from the District of Columbia and Virginia", () => {
    expect(pointInJurisdiction("MD", -77.28, 39.24)).toBe(true); // Clarksburg
    expect(pointInJurisdiction("MD", -77.0365, 38.8977)).toBe(false); // DC
    expect(pointInJurisdiction("MD", -77.1, 38.88)).toBe(false); // Arlington
  });

  it("keeps FEMA's U.S. layer off Canada and Mexico but on U.S. islands", () => {
    expect(pointInJurisdiction("US", -79.38, 43.65)).toBe(false); // Toronto
    expect(pointInJurisdiction("US", -100.31, 25.67)).toBe(false); // Monterrey
    expect(pointInJurisdiction("US", -81.78, 24.56)).toBe(true); // Key West
    expect(pointInJurisdiction("US", -157.86, 21.31)).toBe(true); // Honolulu
    expect(pointInJurisdiction("US", -66.11, 18.47)).toBe(true); // San Juan
  });

  it("fails closed on unknown codes and non-finite points", () => {
    expect(pointInJurisdiction("ZZ", -77.28, 39.24)).toBe(false);
    expect(pointInJurisdiction("MD", Number.NaN, 39.24)).toBe(false);
    expect(BOUNDED_STATES).toEqual(["CT", "DC", "IL", "LA", "MA", "MD", "NY", "OH", "OK", "PA", "WA"]);
  });
});
