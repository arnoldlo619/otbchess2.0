import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import { initialTournamentDocument } from "../server/tournamentConfig";
import type { TournamentConfig } from "../client/src/lib/tournamentRegistry";

// Private intercepted APIs only. No real auth, event, database, or provider writes.
const evidenceDir = "/home/ubuntu/wizard-header-qa";
fs.mkdirSync(evidenceDir, { recursive: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).filter({ visible: true });
const categories = ["Date & venue", "Competition", "Clock", "Ratings", "Name & cover"];

for (const width of [390, 768, 1440, 1920]) {
  for (const theme of ["light", "dark"]) {
    test(`Quickstart header ${width}px ${theme}`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: true, reducedMotion: "reduce", serviceWorkers: "block" });
      const page = await context.newPage();
      const errors: { message: string; stack?: string }[] = [];
      const creates: TournamentConfig[] = [];
      const unexpectedWrites: string[] = [];
      page.on("pageerror", error => errors.push({ message: error.message, stack: error.stack }));
      let authenticated = false;
      const user = { id: "910001", displayName: "Private wizard QA", isGuest: true, email: "", isPro: false };
      await context.addInitScript(theme => {
        if (location.origin === "http://127.0.0.1:3000") localStorage.setItem("theme", theme);
      }, theme);
      await context.route("**/api/**", async route => {
        const request = route.request();
        const pathname = new URL(request.url()).pathname;
        const json = (payload: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) });
        if (pathname === "/api/auth/me") return authenticated ? json({ user }) : json({ error: "private_anonymous_fixture" }, 401);
        if (pathname === "/api/auth/guest") { authenticated = true; return json({ user, token: "private-header-fixture-not-real-auth" }); }
        if (pathname === "/api/auth/user/tournaments" && request.method() === "POST") {
          const config = request.postDataJSON().config as TournamentConfig;
          creates.push(config);
          return json({ ok: true, tournamentId: config.id, inviteCode: config.inviteCode, config, state: initialTournamentDocument(config), revision: 1 });
        }
        if (["/api/send", "/api/client-errors", "/api/operational-metrics"].includes(pathname)) return json({ ok: true });
        if (request.method() !== "GET") unexpectedWrites.push(`${request.method()} ${pathname}`);
        return json({ tournaments: [], clubs: [], events: [], items: [] });
      });
      try {
        await page.goto("http://127.0.0.1:3000/?action=create");
        await button(page, "Quickstart. Quick setup").click();
        const name = page.getByLabel("Tournament name", { exact: true });
        await name.fill("Private header QA");
        await expect(page.getByText("10+5", { exact: true })).toBeVisible();
        await expect(page.locator('header[aria-label="Quickstart settings navigation"]')).toHaveCount(0);
        await button(page, "Edit settings").click();
        const header = page.locator('header[aria-label="Quickstart settings navigation"]');
        const content = page.getByTestId("tournament-wizard-content");
        const region = page.getByRole("region", { name: "Quickstart settings", exact: true });
        await expect(header).toBeVisible();
        await expect(header.getByRole("button", { name: "Competition", exact: true })).toHaveAttribute("aria-pressed", "true");
        expect(await content.locator("header").count()).toBe(0);
        const hbox = (await header.boundingBox())!;
        const cbox = (await content.boundingBox())!;
        expect(hbox.y + hbox.height).toBeLessThanOrEqual(cbox.y + 1);
        expect(hbox.y).toBeLessThan(150);
        const rail = (await region.boundingBox())!;
        const categoryNav = (await header.getByRole("navigation", { name: "Settings categories" }).boundingBox())!;
        expect(Math.abs(categoryNav.x - rail.x)).toBeLessThan(1);
        expect(Math.abs(categoryNav.width - rail.width)).toBeLessThan(1);
        if (width >= 1024) {
          for (const id of ["wizard-desktop-header-rail", "wizard-desktop-footer-rail"]) {
            const box = (await page.getByTestId(id).boundingBox())!;
            expect(Math.abs(box.x - rail.x)).toBeLessThan(1);
            expect(Math.abs(box.width - rail.width)).toBeLessThan(1);
          }
          const createBox = (await button(page, "Create tournament").boundingBox())!;
          expect(Math.abs(createBox.x + createBox.width - rail.x - rail.width)).toBeLessThan(1);
          expect((await button(page, "Back to options").boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        await page.getByLabel("Tournament Rounds", { exact: true }).selectOption("7");
        await page.getByLabel("Maximum Players", { exact: true }).selectOption("24");
        if (width === 1440) await page.screenshot({ path: `${evidenceDir}/desktop-${theme}.png` });

        for (const category of categories) {
          const target = header.getByRole("button", { name: category, exact: true });
          // Real focus scrolling and touch taps, no forced click or hidden controls.
          await target.focus();
          const bounds = (await target.boundingBox())!;
          expect(bounds.height).toBeGreaterThanOrEqual(44);
          await target.tap();
          await expect(target).toHaveAttribute("aria-pressed", "true");
          await expect(header.locator('[aria-pressed="true"]')).toHaveCount(1);
          await expect(region.getByRole("heading", { name: category, exact: true })).toBeVisible();
          if (category === "Date & venue") {
            await page.getByLabel("Tournament location", { exact: true }).fill("Retained private venue");
            const description = region.locator("textarea");
            const descriptionGroup = description.locator("..");
            await description.scrollIntoViewIfNeeded();
            const labelBox = (await descriptionGroup.locator("label").boundingBox())!;
            const fieldBox = (await description.boundingBox())!;
            expect(fieldBox.y - labelBox.y - labelBox.height).toBeLessThanOrEqual(12);
            const dateCard = region.getByLabel("Tournament date").locator("../../../..");
            await expect(dateCard).toHaveCSS("padding-top", width < 640 ? "20px" : "24px");
            await page.screenshot({ path: `${evidenceDir}/date-venue-${width}-${theme}.png` });
          }
          if (category === "Clock") await region.getByRole("button", { name: "15+10 Rapid", exact: true }).click();
        }
        await expect(name).toHaveCount(1);
        await name.fill("Edited private header QA");
        await name.press("Enter");
        expect(creates).toHaveLength(0);
        if (width === 390) {
          const nav = header.getByRole("navigation", { name: "Settings categories" });
          expect(await nav.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
          const box = (await nav.boundingBox())!;
          const cdp = await context.newCDPSession(page);
          // Native touch movement, not a programmatic scroll or forced click.
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + 30, y: box.y + 24 }] });
          for (const offset of [70, 120, 170, 220, 270, 310]) {
            await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: box.x + offset, y: box.y + 24 }] });
          }
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await expect.poll(() => nav.evaluate(element => element.scrollLeft)).toBeLessThan(5);
          await header.getByRole("button", { name: "Date & venue", exact: true }).tap();
          await expect(page.getByLabel("Tournament location", { exact: true })).toHaveValue("Retained private venue");
          await header.getByRole("button", { name: "Name & cover", exact: true }).focus();
          await page.keyboard.press("Enter");
          await cdp.detach();
        }
        const beforeScroll = (await header.boundingBox())!;
        await content.evaluate(element => { element.scrollTop = element.scrollHeight; });
        const afterScroll = (await header.boundingBox())!;
        expect(afterScroll.y).toBe(beforeScroll.y);
        await expect(button(page, "Create tournament")).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (width === 390) await page.screenshot({ path: `${evidenceDir}/mobile-${theme}.png` });
        // Keyboard activation returns to the simple screen and restores useful focus.
        await button(page, "Back to Quick setup").focus();
        await page.keyboard.press("Enter");
        await expect(button(page, "Edit settings")).toBeFocused();
        await expect(name).toHaveValue("Edited private header QA");
        await expect(button(page, "Edit tournament format, rounds and capacity")).toContainText("Swiss · 7 rounds · 24 players");
        await expect(page.getByText("15+10", { exact: true })).toBeVisible();
        await button(page, "Edit settings").click();
        await expect(header.getByRole("button", { name: "Name & cover", exact: true })).toHaveAttribute("aria-pressed", "true");
        await button(page, "Back to Quick setup").click();
        await button(page, "Edit clock").click();
        await expect(header.getByRole("button", { name: "Clock", exact: true })).toHaveAttribute("aria-pressed", "true");
        await button(page, "Back to Quick setup").click();
        await button(page, "Edit tournament format, rounds and capacity").click();
        await expect(header.getByRole("button", { name: "Competition", exact: true })).toHaveAttribute("aria-pressed", "true");
        await button(page, "Back to Quick setup").click();
        expect(creates).toHaveLength(0);
        await button(page, "Create tournament").click();
        await expect(page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
        expect(creates).toHaveLength(1);
        expect(creates[0]).toMatchObject({ name: "Edited private header QA", entryMode: "quickstart", rounds: 7, maxPlayers: 24, timeBase: 15, timeIncrement: 10, venue: "Retained private venue" });
        await expect(header).toHaveCount(0);
        expect(unexpectedWrites).toEqual([]);
        // The local preview's HMR socket is unavailable through its configured
        // forwarding host. Exclude only its exact message AND @vite/client stack;
        // every application error still fails. Retain all raw errors as evidence.
        fs.writeFileSync(`${evidenceDir}/errors-${width}-${theme}.json`, JSON.stringify(errors, null, 2) + "\n");
        expect(errors.filter(error => !(error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")))).toEqual([]);
      } finally {
        await context.close();
      }
    });
  }
}
