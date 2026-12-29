import { describe, expect, it } from "vitest";
import { getFootballMarketGroup } from "./football-market-groups";

describe("getFootballMarketGroup", () => {
  it("organiza los mercados principales", () => {
    expect(getFootballMarketGroup("winner")).toBe("main");
    expect(getFootballMarketGroup("exact_score")).toBe("score");
    expect(getFootballMarketGroup("first_half_corners")).toBe("corners");
    expect(getFootballMarketGroup("player_goals")).toBe("players");
  });
  it("conserva tipos desconocidos en Otros", () => {
    expect(getFootballMarketGroup("custom_market")).toBe("other");
  });
});
