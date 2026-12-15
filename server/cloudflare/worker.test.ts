import { describe, expect, it } from "vitest";
import { HEALTH_ROUTE, SPEAKS } from "../../src/contracts/index.js";
import worker from "./worker.js";

const at = (path: string, method = "GET"): Response =>
  worker.fetch(new Request(`https://sync.test${path}`, { method }));

describe("the placeholder sync server", () => {
  it("says it is up, as itself, and uncached", async () => {
    const response = at(HEALTH_ROUTE);
    expect(response.status).toBe(200);
    expect(response.headers.get(SPEAKS)).toBe("1");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual({ ok: true, service: "sync" });
  });

  it("answers every other path as itself, with nothing", async () => {
    const response = at("/anything-else");
    expect(response.status).toBe(404);
    expect(response.headers.get(SPEAKS)).toBe("1");
    expect(await response.text()).toBe("");
  });

  it("refuses to change anything at the health route, and says what it takes", () => {
    const response = at(HEALTH_ROUTE, "POST");
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET");
    expect(response.headers.get(SPEAKS)).toBe("1");
  });
});
