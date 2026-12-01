import { describe, expect, it } from "vitest";
import { activeScoutRequestFromQuery, createActiveScoutRequest, scoutRequestCacheKey, scoutRequestRoute } from "../shared/scoutRequest";
import { savedScoutIdentityFromReport } from "../shared/savedScoutIdentity";

describe("scout submitted request identity", () => {
  it("gives restored saved All formats and canonical route requests the same cache identity", () => {
    const request = createActiveScoutRequest({ platform: "lichess", displayUsername: " PlayerName ", format: "all" });
    const saved = savedScoutIdentityFromReport({ reportSnapshot: { activeRequest: request } })!;
    expect(saved.formats).toEqual(["blitz", "bullet", "rapid"]);
    expect(scoutRequestCacheKey({ ...request, ...saved })).toBe(scoutRequestCacheKey(request));
    expect(scoutRequestCacheKey(request)).toBe("v5:lichess:playername:frapid+blitz+bullet:mstandard:g30:slaunch-3");
  });

  it("keeps format sets canonical without changing existing single-format cache keys", () => {
    const request = createActiveScoutRequest({ platform: "chesscom", displayUsername: "Player", format: "rapid" });
    expect(scoutRequestCacheKey(request)).toBe("v5:chesscom:player:frapid:mstandard:g30:slaunch-3");
    expect(scoutRequestCacheKey({ ...request, formats: ["rapid", "rapid"] })).toBe(scoutRequestCacheKey(request));
    expect(scoutRequestCacheKey({ ...request, formats: ["blitz"] })).not.toBe(scoutRequestCacheKey(request));
    expect(scoutRequestCacheKey({ ...request, platform: "lichess" })).not.toBe(scoutRequestCacheKey(request));
  });

  it("normalizes username and legacy query aliases identically for client URLs and server queries", () => {
    const client = activeScoutRequestFromQuery(" PlayerName ", new URLSearchParams("platform=lichess&format=rapid&myColor=black"), "first");
    const server = activeScoutRequestFromQuery("playername", { provider: ["lichess"], tc: ["rapid"], explorerColor: "black" }, "later");
    expect(scoutRequestCacheKey(client)).toBe(scoutRequestCacheKey(server));
    expect(scoutRequestRoute(client)).toBe("/prep/PlayerName?provider=lichess&tc=rapid&explorerColor=black");
    expect(scoutRequestCacheKey({ ...server, requestedAt: "changed", explorerColor: "white" })).toBe(scoutRequestCacheKey(server));
  });
});
