import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { app } from "../src/index";

afterEach(() => mock.restore());

// Each test asks for its own year, so the route's 30 minute cache can't carry one test's answer
// into another.
const bracket = (year: number) =>
  app.handle(new Request(`http://localhost/brackets/basketball-men/d1/${year}`));

const championship = { title: "DI Men's Basketball Championship", games: [] };

// BracketForge reads a 404 from this route as "field not announced yet" and waits without
// alerting. These tests keep an NCAA outage from arriving as that 404.
describe("Brackets: an upstream failure is not a missing bracket", () => {
  it("answers 502 when the NCAA request fails", async () => {
    spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
    const response = await bracket(2001);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 502 when the NCAA can't be reached", async () => {
    spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
    const response = await bracket(2006);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 502 for a stale query hash, which the NCAA sends as HTTP 200", async () => {
    // Shape recorded from sdataprod.ncaa.com on 2026-12-23 with an unknown sha256Hash.
    spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        errors: [
          { message: "PersistedQueryNotFound", extensions: { code: "PERSISTED_QUERY_NOT_FOUND" } },
        ],
      })
    );
    const response = await bracket(2002);
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers 502 when the NCAA reply is not JSON", async () => {
    spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("<html>maintenance</html>"));
    expect((await bracket(2003)).status).toBe(502);
  });

  it("still answers 404 when the NCAA has no bracket for the year", async () => {
    // Shape recorded the same day for the 2027 women's field, not yet announced.
    spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ data: { championships: [] } }));
    expect((await bracket(2004)).status).toBe(404);
  });

  it("serves the bracket on the next request after a failure", async () => {
    const upstream = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(Response.json({ data: { championships: [championship] } }));

    expect((await bracket(2005)).status).toBe(502);
    const recovered = await bracket(2005);
    expect(recovered.status).toBe(200);
    expect(recovered.headers.get("cache-control")).toStartWith("public");
    expect(await recovered.json()).toEqual({ championships: [championship] });
    expect(upstream).toHaveBeenCalledTimes(2);
  });
});
