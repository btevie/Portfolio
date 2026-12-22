import { describe, expect, it } from "vitest";
import { categoryDrift, forecastNext, outsideForecast, priceStep, vendorDrift } from "./price-model";

describe("price model", () => {
  const steady = [100, 101, 100, 102, 101, 100, 101, 102];
  it("forecasts with a band, and not at all from too little", () => {
    const f = forecastNext(steady)!;
    expect(f.lo).toBeLessThan(f.point); expect(f.hi).toBeGreaterThan(f.point);
    expect(f.point).toBeGreaterThan(95); expect(f.point).toBeLessThan(110);
    expect(forecastNext([100, 101, 102])).toBeNull();
  });
  it("flags a bill above the band and not one inside it", () => {
    expect(outsideForecast(steady, 101)!.direction).toBe("within");
    expect(outsideForecast(steady, 140)).toMatchObject({ outside: true, direction: "above" });
    expect(outsideForecast(steady, 60)).toMatchObject({ outside: true, direction: "below" });
    expect(outsideForecast([100], 120)).toBeNull();
  });
  it("a young vendor leans on its category, an old one on itself", () => {
    const cat = categoryDrift([[100, 103, 106, 109], [50, 51.5, 53, 54.6]]);
    expect(cat).toBeGreaterThan(0.02);
    const young = vendorDrift([100, 100], cat), old = vendorDrift(Array(30).fill(100), cat);
    expect(young.drift).toBeGreaterThan(old.drift);
    expect(young.selfWeight).toBeLessThan(old.selfWeight);
    expect(categoryDrift([])).toBe(0);
  });
  it("tells a step from steady drift", () => {
    const step = priceStep([100, 100, 101, 100, 100, 125, 126, 125, 125, 126], "v1")!;
    expect(step.at).toBe(5); expect(step.pct).toBeGreaterThan(15); expect(step.p).toBeLessThan(0.05);
    expect(priceStep([100, 101, 100, 99, 100, 101, 100, 99], "v1")!.p).toBeGreaterThan(0.05);
  });
});
