import { expect, test, type Browser, type Page } from "@playwright/test";
import fs from "node:fs";
import { initialTournamentDocument } from "../server/tournamentConfig";
import type { TournamentConfig } from "../client/src/lib/tournamentRegistry";

// All APIs are intercepted. Creation acknowledgments are memory-only, never live writes.
const evidenceDir = "/home/ubuntu/guided-wizard-qa";
fs.mkdirSync(evidenceDir, { recursive: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
const steps = ["Name & cover", "Date & venue", "Competition", "Clock", "Ratings", "Review & create"];
const draftKey = "otb-tournament-wizard-draft-v1:standalone";

async function fixture(browser: Browser, width: number, theme: string, draft?: object) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: true, reducedMotion: "reduce", serviceWorkers: "block" });
  const page = await context.newPage();
  const errors: { message: string; stack?: string }[] = [];
  const creates: TournamentConfig[] = [];
  const unexpectedWrites: string[] = [];
  let authenticated = false;
  let dropAck = false;
  page.on("pageerror", error => errors.push({ message: error.message, stack: error.stack }));
  const user = { id: "910001", displayName: "Private guided wizard QA", isGuest: true, email: "", isPro: false };
  await context.addInitScript(({ theme, draft, draftKey }) => {
    if (location.origin !== "http://127.0.0.1:3000") return;
    localStorage.setItem("theme", theme);
    if (draft && !sessionStorage.getItem("guided-qa-seeded")) {
      localStorage.setItem(draftKey, JSON.stringify({ version: 1, updatedAt: Date.now(), data: draft }));
      sessionStorage.setItem("guided-qa-seeded", "yes");
    }
  }, { theme, draft, draftKey });
  await context.route("**/api/**", async route => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const json = (payload: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) });
    if (pathname === "/api/auth/me") return authenticated ? json({ user }) : json({ error: "private_anonymous_fixture" }, 401);
    if (pathname === "/api/auth/guest") { authenticated = true; return json({ user, token: "private-guided-fixture-not-real-auth" }); }
    if (pathname === "/api/auth/user/tournaments" && request.method() === "POST") {
      const config = request.postDataJSON().config as TournamentConfig;
      creates.push(config);
      if (dropAck) { dropAck = false; return route.abort("failed"); }
      return json({ ok: true, tournamentId: config.id, inviteCode: config.inviteCode, config, state: initialTournamentDocument(config), revision: 1 });
    }
    if (["/api/send", "/api/client-errors", "/api/operational-metrics"].includes(pathname)) return json({ ok: true });
    if (request.method() !== "GET") unexpectedWrites.push(`${request.method()} ${pathname}`);
    return json({ tournaments: [], clubs: [], events: [], items: [] });
  });
  return { context, page, creates, errors, unexpectedWrites, dropNextAcknowledgment: () => { dropAck = true; } };
}

async function assertStep(page: Page, index: number) {
  const header = page.locator('header[aria-label="Quickstart step navigation"]');
  await expect(page.getByRole("heading", { name: steps[index], exact: true })).toBeVisible();
  await expect(header.locator('[aria-current="step"]')).toHaveText(new RegExp(`${steps[index]}$`));
  await expect(header.locator('[aria-current="step"]')).toHaveCount(1);
  await expect(button(page, index === 5 ? "Create tournament" : "Continue")).toBeInViewport();
  await expect(button(page, "Edit settings")).toHaveCount(0);
  if (index < 5) await expect(button(page, "Create tournament")).toHaveCount(0);
}

function assertErrors(errors: { message: string; stack?: string }[]) {
  // Exclude only the known Vite transport failure; application errors still fail.
  expect(errors.filter(error => !(error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")))).toEqual([]);
}

for (const width of [390, 768, 1440, 1920]) {
  for (const theme of ["light", "dark"]) {
    test(`Guided Quickstart ${width}px ${theme}`, async ({ browser }) => {
      const qa = await fixture(browser, width, theme);
      const { page } = qa;
      try {
        await page.goto("http://127.0.0.1:3000/?action=create");
        await button(page, "Quickstart. Quick setup").click();
        await assertStep(page, 0);
        await expect(button(page, "Continue")).toBeDisabled();
        const header = page.locator('header[aria-label="Quickstart step navigation"]');
        await expect(header.getByRole("button", { name: /Competition$/ })).toBeDisabled();
        const name = page.getByLabel("Tournament name", { exact: true });
        await name.fill("Private guided tournament");
        await button(page, "Continue").click();
        await assertStep(page, 1);
        await expect(page.getByRole("heading", { name: steps[1], exact: true })).toBeFocused();
        const region = page.getByRole("region", { name: steps[1], exact: true });
        const date = page.getByLabel("Tournament date", { exact: true });
        await date.fill("");
        await expect(button(page, "Continue")).toBeDisabled();
        await date.fill("2027-01-04");
        await page.getByLabel("Tournament location", { exact: true }).fill("Private club hall");
        const description = region.locator("textarea");
        await description.fill("Bring your chess set.");
        await description.scrollIntoViewIfNeeded();
        const labelBox = (await description.locator("..").locator("label").boundingBox())!;
        const fieldBox = (await description.boundingBox())!;
        expect(fieldBox.y - labelBox.y - labelBox.height).toBeLessThanOrEqual(12);
        await expect(date.locator("../../../..")).toHaveCSS("padding-top", width < 640 ? "20px" : "24px");
        const rail = (await region.boundingBox())!;
        const nav = header.getByRole("navigation", { name: "Tournament setup steps" });
        const navBox = (await nav.boundingBox())!;
        expect(Math.abs(navBox.x - rail.x)).toBeLessThan(1);
        expect(Math.abs(navBox.width - rail.width)).toBeLessThan(1);
        const headerY = (await header.boundingBox())!.y;
        await page.getByTestId("tournament-wizard-content").evaluate(element => { element.scrollTop = element.scrollHeight; });
        expect((await header.boundingBox())!.y).toBe(headerY);
        await page.screenshot({ path: `${evidenceDir}/date-venue-${width}-${theme}.png` });
        await button(page, "Continue").click();
        await assertStep(page, 2);
        await expect(page.getByLabel("Tournament Format", { exact: true })).toHaveValue("swiss");
        await expect(page.getByLabel("Tournament Rounds", { exact: true })).toHaveValue("5");
        await expect(page.getByLabel("Maximum Players", { exact: true })).toHaveValue("16");
        await page.getByLabel("Tournament Rounds", { exact: true }).selectOption("7");
        await page.getByLabel("Maximum Players", { exact: true }).selectOption("24");
        await button(page, "Continue").click();
        await assertStep(page, 3);
        await expect(page.getByRole("button", { name: "10+5 Rapid", exact: true })).toHaveAttribute("aria-pressed", "true");
        await page.getByRole("button", { name: "15+10 Rapid", exact: true }).click();
        await assertStep(page, 3); // Choosing a setting must not unexpectedly navigate.
        await button(page, "Continue").click();
        await assertStep(page, 4);
        await page.getByRole("button", { name: "Lichess Lichess rating source", exact: true }).click();
        await page.getByRole("button", { name: "blitz Faster online games", exact: true }).click();
        await button(page, "Continue").click();
        await assertStep(page, 5);
        const review = page.getByRole("region", { name: steps[5], exact: true });
        await expect(review).toContainText("Private guided tournament");
        await expect(review).toContainText("Private club hall");
        await expect(review).toContainText("24 players");
        await expect(review).toContainText("7 rounds");
        await expect(review).toContainText("15+10");
        await expect(review).toContainText("Lichess");
        await expect(review).toContainText("blitz ELO");
        expect(qa.creates).toHaveLength(0);
        if (width >= 1024) {
          const reviewRail = (await review.boundingBox())!;
          for (const id of ["wizard-desktop-header-rail", "wizard-desktop-footer-rail"]) {
            const box = (await page.getByTestId(id).boundingBox())!;
            expect(Math.abs(box.x - reviewRail.x)).toBeLessThan(1);
            expect(Math.abs(box.width - reviewRail.width)).toBeLessThan(1);
          }
          const createBox = (await button(page, "Create tournament").boundingBox())!;
          expect(Math.abs(createBox.x + createBox.width - reviewRail.x - reviewRail.width)).toBeLessThan(1);
          expect(createBox.height).toBeGreaterThanOrEqual(44);
          if (width >= 1440) expect(await nav.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
        }
        if (width === 390) expect(await nav.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
        await page.screenshot({ path: `${evidenceDir}/review-${width}-${theme}.png` });
        await button(page, "Back").click();
        await assertStep(page, 4);
        await expect(page.getByRole("button", { name: "Lichess Lichess rating source", exact: true })).toHaveAttribute("aria-pressed", "true");
        const earlier = header.getByRole("button", { name: /Name & cover$/ });
        await earlier.focus();
        await page.keyboard.press("Enter");
        await assertStep(page, 0);
        await expect(name).toHaveValue("Private guided tournament");
        await name.fill("Edited guided tournament");
        await button(page, "Continue").click();
        await assertStep(page, 1);
        await expect(date).toHaveValue("2027-01-04");
        await expect(page.getByLabel("Tournament location", { exact: true })).toHaveValue("Private club hall");
        await expect(page.locator("textarea")).toHaveValue("Bring your chess set.");
        for (let index = 2; index <= 5; index++) { await button(page, "Continue").click(); await assertStep(page, index); }
        await page.getByRole("heading", { name: steps[5], exact: true }).press("Enter");
        expect(qa.creates).toHaveLength(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await button(page, "Create tournament").click();
        await expect(page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
        expect(qa.creates).toHaveLength(1);
        expect(qa.creates[0]).toMatchObject({ name: "Edited guided tournament", entryMode: "quickstart", date: "2027-01-04", rounds: 7, maxPlayers: 24, timeBase: 15, timeIncrement: 10, venue: "Private club hall", description: "Bring your chess set.", ratingSystem: "lichess", ratingType: "blitz" });
        await expect(header).toHaveCount(0);
        expect(qa.unexpectedWrites).toEqual([]);
        fs.writeFileSync(`${evidenceDir}/errors-${width}-${theme}.json`, JSON.stringify(qa.errors, null, 2) + "\n");
        assertErrors(qa.errors);
      } finally { await qa.context.close(); }
    });
  }
}

test("Guided progress reload and lost acknowledgment recover the same creation", async ({ browser }) => {
  const qa = await fixture(browser, 390, "dark");
  const { page } = qa;
  try {
    await page.goto("http://127.0.0.1:3000/?action=create");
    await button(page, "Quickstart. Quick setup").click();
    await page.getByLabel("Tournament name", { exact: true }).fill("Recovered guided tournament");
    await button(page, "Continue").click();
    await page.getByLabel("Tournament location", { exact: true }).fill("Recovered venue");
    await button(page, "Continue").click();
    await page.getByLabel("Tournament Rounds", { exact: true }).selectOption("7");
    await page.reload();
    await assertStep(page, 2);
    await expect(page.getByLabel("Tournament Rounds", { exact: true })).toHaveValue("7");
    for (let index = 3; index <= 5; index++) { await button(page, "Continue").click(); await assertStep(page, index); }
    qa.dropNextAcknowledgment();
    await button(page, "Create tournament").click();
    await expect(page.getByText("Sharing is not ready yet", { exact: true })).toBeVisible();
    expect(qa.creates).toHaveLength(1);
    const pending = await page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? "null"), draftKey);
    expect(pending.data.quickstartFlowVersion).toBe(2);
    expect(pending.data.step).toBe(6);
    await page.reload();
    await expect(page.getByText("Sharing is not ready yet", { exact: true })).toBeVisible();
    await expect(page.locator('header[aria-label="Quickstart step navigation"]')).toHaveCount(0);
    await button(page, "Retry").click();
    await expect(page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
    expect(qa.creates).toHaveLength(2);
    expect(qa.creates[1]).toEqual(qa.creates[0]);
    expect(qa.creates[1]).toMatchObject({ name: "Recovered guided tournament", rounds: 7, venue: "Recovered venue", timeBase: 10, timeIncrement: 5 });
    expect(qa.unexpectedWrites).toEqual([]);
    assertErrors(qa.errors);
  } finally { await qa.context.close(); }
});

test("Legacy one-screen Quickstart draft retains settings and starts guided setup", async ({ browser }) => {
  const qa = await fixture(browser, 1440, "light", { mode: "quickstart", entryMode: "quickstart", step: 0, data: { entryMode: "quickstart", name: "Legacy custom tournament", format: "doubleswiss", rounds: 7, maxPlayers: 24, date: "2027-01-04", venue: "Legacy venue", timePreset: "custom", timeBase: 37, timeIncrement: 2, ratingSystem: "lichess", ratingType: "blitz" } });
  const { page } = qa;
  try {
    await page.goto("http://127.0.0.1:3000/?action=create");
    await assertStep(page, 0);
    await expect(page.getByLabel("Tournament name", { exact: true })).toHaveValue("Legacy custom tournament");
    await button(page, "Continue").click();
    await expect(page.getByLabel("Tournament location", { exact: true })).toHaveValue("Legacy venue");
    await button(page, "Continue").click();
    await expect(page.getByLabel("Tournament Format", { exact: true })).toHaveValue("doubleswiss");
    await expect(page.getByLabel("Tournament Rounds", { exact: true })).toHaveValue("7");
    await expect(page.getByLabel("Maximum Players", { exact: true })).toHaveValue("24");
    await button(page, "Continue").click();
    await expect(page.getByLabel("Custom Base", { exact: true })).toHaveValue("37");
    await expect(page.getByLabel("Custom Inc", { exact: true })).toHaveValue("2");
    await button(page, "Continue").click();
    await expect(page.getByRole("button", { name: "Lichess Lichess rating source", exact: true })).toHaveAttribute("aria-pressed", "true");
    await button(page, "Continue").click();
    await assertStep(page, 5);
    await expect(page.getByRole("region", { name: steps[5], exact: true })).toContainText("37+2");
    await button(page, "Create tournament").click();
    await expect(page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
    expect(qa.creates[0]).toMatchObject({ name: "Legacy custom tournament", entryMode: "quickstart", format: "doubleswiss", rounds: 7, maxPlayers: 24, timePreset: "custom", timeBase: 37, timeIncrement: 2, ratingSystem: "lichess", ratingType: "blitz" });
    expect(qa.unexpectedWrites).toEqual([]);
    assertErrors(qa.errors);
  } finally { await qa.context.close(); }
});
