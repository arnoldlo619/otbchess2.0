import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const joinSource = readFileSync(resolve(process.cwd(), "client/src/pages/Join.tsx"), "utf8");

describe("Unified tournament join header", () => {
  it("renders a single canonical event identity shared by direct, manual and QR entry", () => {
    expect(joinSource).not.toContain("isQrMode");
    expect(joinSource.match(/aria-label="Tournament details"/g)).toHaveLength(1);
    expect(joinSource).toContain("{tournamentDisplay.name}");
    expect(joinSource).toContain("{tournamentDisplay.timeControl}");
    expect(joinSource).toContain("{tournamentDisplay.date}");
  });
});
