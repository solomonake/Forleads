// ============================================================================
// Jurisdiction boundaries for built-in data coverage (Forleads bench: coverage).
//
// Catalog sources used to claim coverage by bounding box alone, so a Washington
// DC address was "covered" by Maryland SDAT, Newark NJ by the New York State
// roll, and Toronto by FEMA. A coverage claim is a grounding claim: it decides
// whether the brief says "no record matched" or "this market is not covered".
//
// Boundaries are simplified public-domain U.S. Census state outlines
// (glynnbird/usstatesgeojson, Douglas-Peucker ~0.004°, ≈400 m) and coarse
// Natural Earth country outlines (johan/world.geo.json) for FEMA's foreign
// exclusion. Known limit: points within ~10 km of an international border can
// fall on the wrong side; the bench records that as a data gap, not a pass.
// ============================================================================

import data from "./jurisdictions.json";

type Ring = [number, number][];

const STATES = data.states as unknown as Record<string, Ring[]>;
const US = data.us as unknown as Ring[];
const FOREIGN = data.foreign as unknown as Ring[];

/** USPS codes with a bundled boundary; a catalog source may only name one of these. */
export const BOUNDED_STATES = Object.freeze(Object.keys(STATES).sort());

/** `US` = FEMA's mapped nation; any other value is a USPS state code. */
export type Jurisdiction = "US" | keyof typeof data.states;

function inRing(ring: Ring, lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function inAny(rings: Ring[], lng: number, lat: number): boolean {
  return rings.some((ring) => inRing(ring, lng, lat));
}

/**
 * True when the point lies inside the jurisdiction. Unknown codes fail closed:
 * a source that names a boundary we do not ship covers nothing.
 */
export function pointInJurisdiction(code: string, lng: number, lat: number): boolean {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (code === "US") {
    // U.S. outline wins at the border; elsewhere anything not inside a
    // neighbouring country counts, so small islands (Keys, territories) stay in.
    return inAny(US, lng, lat) || !inAny(FOREIGN, lng, lat);
  }
  const rings = STATES[code];
  return rings ? inAny(rings, lng, lat) : false;
}
