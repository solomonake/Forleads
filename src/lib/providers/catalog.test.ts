import { afterEach, describe, expect, it } from "vitest";
import type { PropertyQuery } from "./types";
import {
  addressesMatch,
  addressMatchesExactly,
  catalogCovers,
  catalogHazardEndpoints,
  catalogSourcesAt,
  OPEN_DATA_CATALOG,
  queryCatalogDistress,
  queryCatalogSales,
} from "./catalog";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const NYC: PropertyQuery = { address: "272 East 3 Street, Manhattan", lng: -73.984, lat: 40.722, scout: "market" };
const LONDON: PropertyQuery = { address: "221B Baker Street, London NW1 6XE", lng: -0.157, lat: 51.523, scout: "market" };
const KAMPALA: PropertyQuery = { address: "Plot 4 Kira Road, Kampala", lng: 32.582, lat: 0.347, scout: "market" };
const VANCOUVER: PropertyQuery = { address: "402 Alberta St, Vancouver", lng: -123.114, lat: 49.264, scout: "market" };
const OKLAHOMA_COUNTY: PropertyQuery = {
  address: "2209 Colchester Ter, Edmond, OK",
  lng: -97.4503494061,
  lat: 35.6421376231,
  scout: "market",
};

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("catalog coverage", () => {
  it("every entry has a plausible bbox, license, homepage, and verified date", () => {
    for (const source of OPEN_DATA_CATALOG) {
      expect(source.bbox[0], source.id).toBeLessThan(source.bbox[2]);
      expect(source.bbox[1], source.id).toBeLessThan(source.bbox[3]);
      expect(source.license, source.id).not.toBe("");
      expect(source.homepage, source.id).toMatch(/^https:\/\//);
      expect(source.verified, source.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("selects sources by point: NYC gets sales+distress, Kampala gets none", () => {
    const nyc = catalogSourcesAt(NYC.lng, NYC.lat, ["sales", "distress"]).map((s) => s.id);
    expect(nyc).toContain("nyc-rolling-sales");
    expect(nyc).toContain("nyc-hpd-violations");
    expect(nyc).not.toContain("chicago-building-violations");

    expect(catalogCovers(KAMPALA.lng, KAMPALA.lat, ["sales", "assessment", "distress"])).toBe(false);
  });

  it("routes hazards by region: FEMA for US points, EA for England points", () => {
    const us = catalogHazardEndpoints(-95.36, 29.76).map((e) => e.name);
    expect(us).toEqual(["FEMA NFHL"]);

    const england = catalogHazardEndpoints(LONDON.lng, LONDON.lat).map((e) => e.name);
    expect(england).toContain("EA Flood Zone 3");
    expect(england).toContain("EA Flood Zone 2");
    expect(england).not.toContain("FEMA NFHL");
  });

  it("describes Oklahoma as county-partial assessment and sale coverage", () => {
    const inside = catalogSourcesAt(OKLAHOMA_COUNTY.lng, OKLAHOMA_COUNTY.lat, ["sales", "assessment"])
      .map((source) => source.id);
    expect(inside).toEqual(["oklahoma-county-sales", "oklahoma-county-assessments"]);

    const outside = catalogSourcesAt(-97.75, 35.64, ["sales", "assessment"])
      .map((source) => source.id);
    expect(outside).not.toContain("oklahoma-county-sales");
    expect(outside).not.toContain("oklahoma-county-assessments");
  });
});

describe("addressMatchesExactly (G6 assessed-value grade)", () => {
  it("accepts the same street with only locality words added", () => {
    expect(addressMatchesExactly("2209 COLCHESTER TER EDMOND", "2209 Colchester Ter, Edmond, OK")).toBe(true);
    expect(addressMatchesExactly("22125 CLARKSBURG RD", "22125 Clarksburg Road, Clarksburg, MD")).toBe(true);
  });
  it("rejects a unit, a directional twin, or a different number", () => {
    expect(addressMatchesExactly("2209 COLCHESTER TER UNIT 4", "2209 Colchester Ter, Edmond, OK")).toBe(false);
    expect(addressMatchesExactly("12 MAIN ST N", "12 Main St, Springfield")).toBe(false);
    expect(addressMatchesExactly("2208 COLCHESTER TER", "2209 Colchester Ter")).toBe(false);
  });
});

describe("addressesMatch", () => {
  it("matches abbreviated street types and rejects different house numbers", () => {
    expect(addressesMatch("272 EAST 3 STREET", "272 East 3 St")).toBe(true);
    expect(addressesMatch("274 EAST 3 STREET", "272 East 3 Street")).toBe(false);
    expect(addressesMatch("", "272 East 3 Street")).toBe(false);
  });
});

describe("queryCatalogSales", () => {
  it("queries Socrata with the street part and returns only address-matched records", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      calls.push(String(input));
      return jsonResponse([
        { address: "272 EAST 3 STREET", sale_price: "3100000", sale_date: "2025-11-02T00:00:00.000" },
        { address: "999 SOMEWHERE ELSE", sale_price: "1", sale_date: "2020-01-01T00:00:00.000" },
      ]);
    };

    const matches = await queryCatalogSales(NYC);

    const socrataCall = calls.find((c) => c.includes("data.cityofnewyork.us"));
    expect(socrataCall).toContain(encodeURIComponent("272 East 3 Street"));
    expect(socrataCall).toContain("$limit=25");
    const nycMatches = matches.filter((m) => m.source.id === "nyc-rolling-sales");
    expect(nycMatches).toHaveLength(1);
    expect(nycMatches[0]).toMatchObject({ amount: "3100000", date: "2025-11-02" });
  });

  it("escapes quotes in CARTO SQL string literals", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      calls.push(decodeURIComponent(String(input)));
      return jsonResponse({ rows: [] });
    };

    await queryCatalogSales({
      address: "12 O'Hara Street, Philadelphia",
      lng: -75.16,
      lat: 39.95,
      scout: "market",
    });

    const carto = calls.find((c) => c.includes("phl.carto.com"));
    expect(carto).toContain("O''Hara");
    expect(carto).not.toContain("O'Hara St'");
  });

  it("queries HMLR by postcode and formats the price paid", async () => {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("landregistry.data.gov.uk")) {
        expect(url).toContain("propertyAddress.postcode=NW1%206XE");
        return jsonResponse({
          result: {
            items: [
              {
                pricePaid: 900000,
                transactionDate: "2024-03-12",
                propertyAddress: { paon: "221B", street: "BAKER STREET", town: "LONDON", postcode: "NW1 6XE" },
              },
            ],
          },
        });
      }
      return jsonResponse([]);
    };

    const matches = await queryCatalogSales(LONDON);

    const hmlr = matches.filter((m) => m.source.id === "hmlr-price-paid");
    expect(hmlr).toHaveLength(1);
    expect(hmlr[0]).toMatchObject({ amount: "£900,000", date: "2024-03-12" });
  });

  it("skips HMLR when the address has no postcode instead of guessing", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      calls.push(String(input));
      return jsonResponse([]);
    };

    await queryCatalogSales({ address: "221B Baker Street, London", lng: -0.157, lat: 51.523, scout: "market" });

    expect(calls.filter((c) => c.includes("landregistry"))).toHaveLength(0);
  });

  it("sums Vancouver land + improvement into one assessed value", async () => {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("opendata.vancouver.ca")) {
        return jsonResponse({
          results: [
            {
              from_civic_number: "402",
              street_name: "ALBERTA ST",
              current_land_value: 537000,
              current_improvement_value: 172000,
              tax_assessment_year: "2026",
            },
          ],
        });
      }
      return jsonResponse([]);
    };

    const matches = await queryCatalogSales(VANCOUVER);

    const van = matches.filter((m) => m.source.id === "vancouver-property-tax");
    expect(van).toHaveLength(1);
    expect(van[0]).toMatchObject({ amount: "709000", date: "2026" });
    expect(van[0]!.source.kind).toBe("assessment");
  });

  it("a failing source contributes nothing instead of sinking the batch", async () => {
    globalThis.fetch = async () => {
      throw new Error("network down");
    };

    const matches = await queryCatalogSales(NYC);

    expect(matches).toEqual([]);
  });
});

describe("Oklahoma County ArcGIS parcel-point pack", () => {
  it("grounds a valid sale and assessment at the requested parcel point without retrieving owner fields", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      const where = new URL(url).searchParams.get("where") ?? "";
      const attributes = {
        location: "2209 COLCHESTER TER EDMOND",
        SalePrice: 389000,
        RecordedDate: "2026-07-08",
        currentmarket: 364500,
      };
      expect(where).toMatch(/SalePrice|currentmarket/);
      return jsonResponse({ features: [{ attributes }] });
    };

    const matches = await queryCatalogSales(OKLAHOMA_COUNTY);

    expect(matches.find((match) => match.source.id === "oklahoma-county-sales"))
      .toMatchObject({ amount: "389000", date: "2026-07-08" });
    expect(matches.find((match) => match.source.id === "oklahoma-county-assessments"))
      .toMatchObject({ amount: "364500", date: "2026-07-08" });
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const params = new URL(call).searchParams;
      expect(params.get("geometry")).toBe(`${OKLAHOMA_COUNTY.lng},${OKLAHOMA_COUNTY.lat}`);
      expect(params.get("geometryType")).toBe("esriGeometryPoint");
      expect(params.get("inSR")).toBe("4326");
      expect(params.get("spatialRel")).toBe("esriSpatialRelIntersects");
      expect(params.get("returnGeometry")).toBe("false");
      expect(params.get("outFields")).not.toContain("name1");
      expect(params.get("outFields")).not.toContain("mailingaddress1");
    }
  });

  it("drops neighboring polygons when a boundary point intersects more than one parcel", async () => {
    globalThis.fetch = async () => jsonResponse({
      features: [
        {
          attributes: {
            location: "2211 COLCHESTER TER EDMOND",
            SalePrice: 999999,
            RecordedDate: "2026-07-08",
            currentmarket: 999999,
          },
        },
        {
          attributes: {
            location: "2209 COLCHESTER TER EDMOND",
            SalePrice: 389000,
            RecordedDate: "2026-07-08",
            currentmarket: 364500,
          },
        },
      ],
    });

    const matches = await queryCatalogSales(OKLAHOMA_COUNTY);

    expect(matches).toHaveLength(2);
    expect(matches.every((match) => match.address.startsWith("2209 "))).toBe(true);
  });

  it("does not turn null values into sale or assessment evidence", async () => {
    globalThis.fetch = async () => jsonResponse({
      features: [{ attributes: { location: "2209 COLCHESTER TER EDMOND", SalePrice: null, currentmarket: null } }],
    });

    await expect(queryCatalogSales(OKLAHOMA_COUNTY)).resolves.toEqual([]);
  });

  it.each([
    ["HTTP 429", () => new Response("rate limited", { status: 429 })],
    ["HTTP 503", () => new Response("unavailable", { status: 503 })],
    ["ArcGIS 498", () => jsonResponse({ error: { code: 498, message: "Invalid token" } })],
    ["HTML/WAF", () => new Response("<html>blocked</html>", { status: 200, headers: { "Content-Type": "text/html" } })],
    ["schema drift", () => jsonResponse({ currentFeatures: [] })],
    ["truncated response", () => jsonResponse({ exceededTransferLimit: true, features: [] })],
  ])("fails closed on %s without inventing a no-record result", async (_label, response) => {
    globalThis.fetch = async () => response();

    await expect(queryCatalogSales(OKLAHOMA_COUNTY)).resolves.toEqual([]);
  });

  it("fails closed when the ArcGIS request times out", async () => {
    globalThis.fetch = async () => {
      throw new DOMException("timed out", "AbortError");
    };

    await expect(queryCatalogSales(OKLAHOMA_COUNTY)).resolves.toEqual([]);
  });
});

describe("queryCatalogDistress", () => {
  it("composes multi-part addresses (NYC HPD) and labels violations", async () => {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.includes("wvxf-dwi5")) {
        return jsonResponse([
          {
            housenumber: "272",
            streetname: "EAST 3 STREET",
            boro: "MANHATTAN",
            novdescription: "§ 27-2005 ADM CODE REPAIR THE BROKEN WINDOW",
            inspectiondate: "2026-02-14T00:00:00.000",
          },
        ]);
      }
      return jsonResponse([]);
    };

    const matches = await queryCatalogDistress(NYC);

    const hpd = matches.filter((m) => m.source.id === "nyc-hpd-violations");
    expect(hpd).toHaveLength(1);
    expect(hpd[0]).toMatchObject({ date: "2026-02-14" });
    expect(hpd[0]!.label).toContain("REPAIR THE BROKEN WINDOW");
  });
});

describe("Maryland built-in pack (socrata-eq)", () => {
  const CLARKSBURG: PropertyQuery = {
    address: "22125 Clarksburg Road, Clarksburg",
    lng: -77.28,
    lat: 39.24,
    scout: "market",
  };

  it("queries SDAT by uppercase USPS-abbreviated equality and normalizes dot dates", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (new URL(url).host === "opendata.maryland.gov" && url.includes("sale_price")) {
        return jsonResponse([
          { address: "22125 CLARKSBURG RD", city: "CLARKSBURG", sale_price: "658120", sale_date: "2021.12.13" },
        ]);
      }
      return jsonResponse([]);
    };

    const matches = await queryCatalogSales(CLARKSBURG);

    const sdatCall = calls.find((c) => new URL(c).host === "opendata.maryland.gov");
    expect(sdatCall).toContain("mdp_street_address_mdp_field_address=22125+CLARKSBURG+RD");
    expect(sdatCall).toContain("%24limit=25");
    const sales = matches.filter((m) => m.source.id === "maryland-sdat-sales");
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ amount: "658120", date: "2021-12-13" });
  });

  it("falls back to the raw uppercase street when the abbreviated form has no rows", async () => {
    const sdatCalls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (new URL(url).host === "opendata.maryland.gov" && url.includes("sale_price")) {
        sdatCalls.push(decodeURIComponent(url).replace(/\+/g, " "));
        if (url.includes("22125+CLARKSBURG+ROAD")) {
          return jsonResponse([
            { address: "22125 CLARKSBURG ROAD", city: "CLARKSBURG", sale_price: "500000", sale_date: "2019.05.01" },
          ]);
        }
        return jsonResponse([]);
      }
      return jsonResponse([]);
    };

    const matches = await queryCatalogSales(CLARKSBURG);

    expect(sdatCalls.some((c) => c.includes("22125 CLARKSBURG RD"))).toBe(true);
    expect(sdatCalls.some((c) => c.includes("22125 CLARKSBURG ROAD"))).toBe(true);
    const sales = matches.filter((m) => m.source.id === "maryland-sdat-sales");
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ amount: "500000", date: "2019-05-01" });
  });

  it("grounds Montgomery County code violations with composed address and filed date", async () => {
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (new URL(url).host === "data.montgomerycountymd.gov") {
        return jsonResponse([
          {
            street_address: "22125 CLARKSBURG RD",
            city: "CLARKSBURG",
            condition: "General Condition",
            date_filed: "2026-06-09T00:00:00.000",
          },
          { street_address: "13610 LITTLE SENECA PKWY", city: "CLARKSBURG", condition: "Door", date_filed: "2026-06-03T00:00:00.000" },
        ]);
      }
      return jsonResponse([]);
    };

    const matches = await queryCatalogDistress(CLARKSBURG);

    const mont = matches.filter((m) => m.source.id === "montgomery-md-code-violations");
    expect(mont).toHaveLength(1);
    expect(mont[0]).toMatchObject({ label: "General Condition", date: "2026-06-09" });
  });
});

describe("statewide split-field where template (NY)", () => {
  const ALBANY: PropertyQuery = { address: "135 Willow Street, Albany", lng: -73.76, lat: 42.66, scout: "market" };

  it("builds number+street+city equality and matches the composed address", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (new URL(url).host === "data.ny.gov") {
        return jsonResponse([
          {
            parcel_address_number: "135",
            parcel_address_street: "Willow",
            parcel_address_suff: "St",
            municipality_name: "Albany",
            full_market_value: "20833",
            roll_year: "2025",
          },
        ]);
      }
      return jsonResponse([]);
    };

    const matches = await queryCatalogSales(ALBANY);

    const ny = decodeURIComponent(calls.find((c) => new URL(c).host === "data.ny.gov") ?? "").replace(/\+/g, " ");
    expect(ny).toContain("parcel_address_number='135'");
    expect(ny).toContain("upper(parcel_address_street)='WILLOW'");
    expect(ny).toContain("upper(municipality_name)='ALBANY'");
    const rolls = matches.filter((m) => m.source.id === "ny-state-assessments");
    expect(rolls).toHaveLength(1);
    expect(rolls[0]).toMatchObject({ amount: "20833", date: "2025" });
  });

  it("drops ambiguous statewide matches when the query has no city", async () => {
    globalThis.fetch = async (input) => {
      if (new URL(String(input)).host === "data.ny.gov") {
        return jsonResponse([
          { parcel_address_number: "135", parcel_address_street: "Willow", parcel_address_suff: "St", municipality_name: "Albany", full_market_value: "20833", roll_year: "2025" },
          { parcel_address_number: "135", parcel_address_street: "Willow", parcel_address_suff: "St", municipality_name: "Ithaca", full_market_value: "99999", roll_year: "2025" },
        ]);
      }
      return jsonResponse([]);
    };

    const matches = await queryCatalogSales({ address: "135 Willow Street", lng: -73.76, lat: 42.66, scout: "market" });

    expect(matches.filter((m) => m.source.id === "ny-state-assessments")).toHaveLength(0);
  });
});

describe("top-metro packs (Cook County, DC, King County, Boston)", () => {
  const CHICAGO: PropertyQuery = { address: "5623 N Miltimore Ave, Chicago, IL 60646", lng: -87.79, lat: 41.984, scout: "market" };
  const DC: PropertyQuery = { address: "6200 Eastern Ave NE, Washington, DC", lng: -77.002041, lat: 38.965097, scout: "market" };
  const SEATTLE: PropertyQuery = { address: "4012 1st Ave NW, Seattle, WA", lng: -122.356869, lat: 47.656045, scout: "market" };
  const BOSTON: PropertyQuery = { address: "87 Chelsea St, East Boston, MA", lng: -71.0335, lat: 42.3725, scout: "market" };

  it("routes each metro to its own sources and keeps neighbours out", () => {
    const ids = (q: PropertyQuery) => catalogSourcesAt(q.lng, q.lat, ["sales", "assessment"]).map((s) => s.id);
    expect(ids(CHICAGO)).toEqual(["cook-county-sales", "cook-county-assessments"]);
    // Interior DC point (Eastern Ave itself is the DC/MD line, where both may apply).
    expect(ids({ ...DC, lng: -77.0365, lat: 38.8977 })).toEqual(["dc-otr-sales", "dc-otr-assessments"]);
    expect(ids(SEATTLE)).toEqual(["king-county-sales", "king-county-assessments"]);
    expect(ids(BOSTON)).toEqual(["boston-assessments"]);
    // Arlington, VA sits inside the DC bbox but outside the District.
    expect(ids({ ...DC, lng: -77.0909, lat: 38.8816 })).toEqual([]);
    // Gary, IN sits inside the Cook bbox but outside Illinois.
    expect(ids({ ...CHICAGO, lng: -87.346, lat: 41.593 }).filter((id) => id.startsWith("cook"))).toEqual([]);
  });

  function cookFetch(addressRows: Record<string, string>[], calls: string[] = []) {
    return async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      calls.push(url.toString());
      if (url.pathname.endsWith("3723-97qp.json")) return jsonResponse(addressRows);
      if (url.pathname.endsWith("wvhk-k5uv.json")) {
        return jsonResponse([{ pin: "13054290410000", sale_date: "2025-09-02T00:00:00.000", sale_price: "718000" }]);
      }
      if (url.pathname.endsWith("uzyt-m557.json")) {
        return jsonResponse([{ pin: "13054290410000", year: "2026", mailed_tot: "48001.0" }]);
      }
      throw new Error(`unexpected ${url}`);
    };
  }

  it("Cook County resolves the parcel id first, then grounds its sale and assessed value", async () => {
    const calls: string[] = [];
    globalThis.fetch = cookFetch([
      { pin: "13054290410000", prop_address_full: "5623 N MILTIMORE AVE", prop_address_city_name: "CHICAGO", year: "2026" },
      { pin: "13054290410000", prop_address_full: "5623 N MILTIMORE AVE", prop_address_city_name: "CHICAGO", year: "2025" },
    ], calls) as typeof fetch;

    const matches = await queryCatalogSales(CHICAGO);

    expect(matches.find((m) => m.source.id === "cook-county-sales"))
      .toMatchObject({ amount: "718000", date: "2025-09-02", address: "5623 N MILTIMORE AVE" });
    expect(matches.find((m) => m.source.id === "cook-county-assessments"))
      .toMatchObject({ amount: "48001", date: "2026-01-01" });
    const lookup = new URL(calls.find((c) => c.includes("3723-97qp"))!).searchParams.get("$where");
    // Index-backed prefix lookup, never a leading wildcard.
    expect(lookup).toBe("prop_address_full like '5623 N MILTIMORE%'");
    const sales = new URL(calls.find((c) => c.includes("wvhk-k5uv"))!).searchParams;
    expect(sales.get("$where")).toContain("pin = '13054290410000'");
    expect(sales.get("$where")).toContain("is_multisale = false");
    // Buyer and seller names never leave the portal.
    expect(sales.get("$select")).toBe("pin,sale_date,sale_price,deed_type");
  });

  it("Cook County fails closed when one address maps to several parcels (condos, twin streets)", async () => {
    const calls: string[] = [];
    globalThis.fetch = cookFetch([
      { pin: "17094192810000", prop_address_full: "5623 N MILTIMORE AVE", prop_address_city_name: "CHICAGO", year: "2026" },
      { pin: "17094192790000", prop_address_full: "5623 N MILTIMORE AVE", prop_address_city_name: "CHICAGO", year: "2026" },
    ], calls) as typeof fetch;

    await expect(queryCatalogSales(CHICAGO)).resolves.toEqual([]);
    expect(calls.some((c) => c.includes("wvhk-k5uv") || c.includes("uzyt-m557"))).toBe(false);
  });

  it("Cook County ignores a same-number parcel in another suburb", async () => {
    globalThis.fetch = cookFetch([
      { pin: "99999999999999", prop_address_full: "5623 N MILTIMORE AVE", prop_address_city_name: "NILES", year: "2026" },
    ]) as typeof fetch;

    await expect(queryCatalogSales(CHICAGO)).resolves.toEqual([]);
  });

  it("DC converts ArcGIS epoch-millisecond sale dates to ISO days", async () => {
    globalThis.fetch = (async () => jsonResponse({
      features: [{
        attributes: {
          PREMISEADD: "6200 EASTERN AVE NE WASHINGTON DC 20011-1634",
          SALEPRICE: 720000,
          SALEDATE: 1775102400000,
          ASSESSMENT: 571280,
        },
      }],
    })) as typeof fetch;

    const matches = await queryCatalogSales(DC);

    expect(matches.find((m) => m.source.id === "dc-otr-sales")).toMatchObject({ amount: "720000", date: "2026-04-02" });
    expect(matches.find((m) => m.source.id === "dc-otr-assessments")).toMatchObject({ amount: "571280" });
  });

  it("King County sums appraised land and improvements, and rejects a partial value", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const layer = new URL(String(input)).pathname.split("/").at(-2);
      return jsonResponse({
        features: layer === "3"
          ? [{ attributes: { address: "4012 1ST AVE NW", SalePrice: 1250000, SaleDate: 1776643200000 } }]
          : [{ attributes: { ADDR_FULL: "4012 1ST AVE NW", APPRLNDVAL: 600000, APPR_IMPR: 565000 } }],
      });
    }) as typeof fetch;

    const matches = await queryCatalogSales(SEATTLE);
    expect(matches.find((m) => m.source.id === "king-county-sales")).toMatchObject({ amount: "1250000", date: "2026-04-20" });
    expect(matches.find((m) => m.source.id === "king-county-assessments")).toMatchObject({ amount: "1165000" });

    globalThis.fetch = (async () => jsonResponse({
      features: [{ attributes: { ADDR_FULL: "4012 1ST AVE NW", APPRLNDVAL: 600000, APPR_IMPR: null } }],
    })) as typeof fetch;
    const partial = await queryCatalogSales(SEATTLE);
    expect(partial.find((m) => m.source.id === "king-county-assessments")).toBeUndefined();
  });

  it("Boston grounds a single-parcel assessment and strips thousands separators", async () => {
    let params: URLSearchParams | undefined;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      params = new URL(String(input)).searchParams;
      return jsonResponse({
        success: true,
        result: { records: [{ ST_NUM: "87", ST_NAME: "Chelsea ST", UNIT_NUM: null, TOTAL_VALUE: "1,013,200" }] },
      });
    }) as typeof fetch;

    const matches = await queryCatalogSales(BOSTON);

    expect(matches).toEqual([expect.objectContaining({ amount: "1013200", address: "87 Chelsea ST" })]);
    expect(JSON.parse(params!.get("filters")!)).toEqual({ ST_NUM: "87" });
    expect(params!.get("q")).toBe("CHELSEA");
  });

  it("Boston fails closed when a building address matches several condo units", async () => {
    globalThis.fetch = (async () => jsonResponse({
      success: true,
      result: {
        records: [
          { ST_NUM: "87", ST_NAME: "Chelsea ST", UNIT_NUM: "1", TOTAL_VALUE: "500,000" },
          { ST_NUM: "87", ST_NAME: "Chelsea ST", UNIT_NUM: "2", TOTAL_VALUE: "650,000" },
        ],
      },
    })) as typeof fetch;

    await expect(queryCatalogSales(BOSTON)).resolves.toEqual([]);
    // With the unit named, only that unit is cited.
    const unit2 = await queryCatalogSales({ ...BOSTON, address: "87 Chelsea St Unit 2, East Boston, MA" });
    expect(unit2).toEqual([expect.objectContaining({ amount: "650000" })]);
  });

  it("Boston treats a CKAN failure as no evidence", async () => {
    globalThis.fetch = (async () => jsonResponse({ success: false, error: { message: "boom" } })) as typeof fetch;
    await expect(queryCatalogSales(BOSTON)).resolves.toEqual([]);
  });
});
