import { expect, test, type Page } from "@playwright/test";

async function expectTarget(page: Page, name: string) {
  for (const marker of ["anime-nav-mascot", "anime-nav-highlight", "anime-nav-glow"]) {
    const indicator = page.getByTestId(marker);
    await expect(indicator).toHaveCount(1);
    await expect(indicator.locator("..")).toContainText(name);
  }
  await expect.poll(async () => {
    const mascot = await page.getByTestId("anime-nav-mascot").boundingBox();
    const pill = await page.getByTestId("anime-nav-highlight").boundingBox();
    if (!mascot || !pill) return Infinity;
    return Math.abs(mascot.x + mascot.width / 2 - pill.x - pill.width / 2);
  }).toBeLessThan(2);
}

for (const theme of ["light", "dark"] as const) {
  test(`landing header logo and gradient border stay synchronized in ${theme} mode`, async ({ page }, testInfo) => {
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      if (error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")) return;
      errors.push(error.message);
    });
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const logo = page.locator('img.nav-logo[alt="OTB!!"]');
    await expect(logo).toHaveCSS("height", testInfo.project.name === "mobile-chromium" ? "44px" : "48px");
    await expect.poll(() => logo.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const logoBox = await logo.boundingBox();
    expect(logoBox!.width / logoBox!.height).toBeCloseTo(512 / 341, 2);
    await expect(logo.locator("..")).toHaveAttribute("href", "/");

    if (testInfo.project.name === "mobile-chromium") {
      await expect(page.getByTestId("anime-nav-mascot")).toHaveCount(0);
      await expect(page.getByTestId("anime-nav-highlight")).toHaveCount(0);
      await page.getByRole("button", { name: "Open menu", exact: true }).click();
      for (const name of ["Clubs", "Tournaments", "League", "Tools"]) {
        const item = page.getByRole("button", { name, exact: true });
        await expect(item).toBeVisible();
        await expect(item).toHaveCSS("font-size", "16px");
        expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      await page.setViewportSize({ width: 320, height: 844 });
      const drawerItem = page.getByRole("button", { name: "Tournaments", exact: true });
      await expect(drawerItem).toBeVisible();
      const drawerBox = await drawerItem.boundingBox();
      expect(drawerBox!.x).toBeGreaterThanOrEqual(0);
      expect(drawerBox!.x + drawerBox!.width).toBeLessThanOrEqual(320);
      await page.screenshot({ path: `/home/ubuntu/nav-text-qa/mobile-320-${theme}.png` });
      await page.getByRole("button", { name: "Close menu", exact: true }).click();
      await expect(page.getByRole("button", { name: "Open menu", exact: true })).toBeVisible();
    } else {
      await expectTarget(page, "Tournaments");
      const tools = page.locator('a[href="/training"]').filter({ hasText: "Tools" }).first();
      const clubs = page.locator('a[href="/clubs"]').filter({ hasText: "Clubs" }).first();
      await tools.hover();
      await expectTarget(page, "Tools");
      await page.mouse.move(0, 200);
      // Wait beyond the existing dropdown-dismiss delay: both visuals must retain Tools.
      await page.waitForTimeout(180);
      await expectTarget(page, "Tools");
      await expect(page.getByTestId("anime-nav-highlight")).toHaveCSS("border-top-style", "solid");
      await page.screenshot({ path: `/home/ubuntu/header-sync-qa/desktop-${theme}-tools.png` });

      // Rapid interruptions must not leave a stale gradient border on Tournaments.
      for (const target of [clubs, tools, clubs, tools]) await target.hover();
      await expectTarget(page, "Tools");
      await clubs.focus();
      await expectTarget(page, "Clubs");
      // Hover/focus are visual previews, not navigation or active-state commits.
      await expect(page.getByTestId("anime-nav-highlight").locator("..")).not.toHaveAttribute("aria-current");
      await expect(page).toHaveURL(/\/$/);
      await expect.poll(() => page.getByTestId("anime-nav-mascot").locator("img").evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      const pill = page.getByTestId("anime-nav-highlight").locator("../..");
      const items = pill.locator(':scope > a, :scope > div[role="button"]');
      await expect(items).toHaveCount(4);
      for (const width of [1280, 1024, 768]) {
        await page.setViewportSize({ width, height: 900 });
        for (const name of ["Clubs", "Tournaments", "League", "Tools"]) {
          const item = items.filter({ hasText: name });
          await expect(item).toBeVisible();
          await expect(item).toHaveCSS("font-size", width >= 1024 ? "18px" : "16px");
          const label = item.locator(":scope > span");
          expect(await label.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
          const itemBox = await item.boundingBox();
          const labelBox = await label.boundingBox();
          expect(labelBox!.x).toBeGreaterThanOrEqual(itemBox!.x);
          expect(labelBox!.x + labelBox!.width).toBeLessThanOrEqual(itemBox!.x + itemBox!.width);
        }
        await expect.poll(async () => {
          const logoRect = await logo.boundingBox();
          const pillRect = await pill.boundingBox();
          return pillRect!.x - (logoRect!.x + logoRect!.width);
        }).toBeGreaterThan(8);
        const pillBox = await pill.boundingBox();
        const themeBox = await page.getByRole("button", { name: /switch to .* mode/i }).boundingBox();
        expect(pillBox!.x + pillBox!.width).toBeLessThan(themeBox!.x - 8);
        const header = page.locator("div.fixed").filter({ has: page.locator("img.nav-logo") }).first();
        expect(await header.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await page.screenshot({ path: `/home/ubuntu/nav-text-qa/desktop-${width}-${theme}.png` });
      }
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });

  test(`larger shared header logo stays clear of controls in ${theme} mode`, async ({ page }, testInfo) => {
    const mobile = testInfo.project.name === "mobile-chromium";
    if (mobile) await page.setViewportSize({ width: 320, height: 844 });
    await page.addInitScript((value) => localStorage.setItem("theme", value), theme);
    await page.goto("/training", { waitUntil: "domcontentloaded" });
    const nav = page.getByRole("navigation", { name: "Main navigation", exact: true });
    const logo = nav.locator("img.nav-logo");
    await expect(logo).toBeVisible();
    await expect(logo).toHaveCSS("height", mobile ? "44px" : "48px");
    await expect.poll(() => logo.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const logoBox = await logo.boundingBox();
    const rightControl = mobile
      ? page.getByRole("button", { name: "Open menu", exact: true })
      : page.getByTestId("anime-nav-highlight");
    await expect(rightControl).toBeVisible();
    if (mobile) {
      await rightControl.click();
      await expect(page.getByRole("button", { name: "Tools", exact: true })).toHaveCSS("font-size", "14px");
      await page.getByRole("button", { name: "Close menu", exact: true }).click();
    } else {
      await expect(rightControl.locator("..")).toHaveCSS("font-size", "14px");
    }
    expect(logoBox!.x + logoBox!.width).toBeLessThan((await rightControl.boundingBox())!.x);
    await logo.locator("..").focus();
    await expect(logo.locator("..")).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `/home/ubuntu/header-logo-qa/training-${mobile ? "320" : "desktop"}-${theme}.png` });
  });
}
