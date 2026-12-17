import { expect, test, type Page } from "@playwright/test";

const SECTION = "#chesscom-integration";
const VIDEO = `${SECTION} video`;

async function openLanding(page: Page, theme = "dark") {
  await page.addInitScript(value => {
    if (location.origin === "http://127.0.0.1:3000") localStorage.setItem("theme", value);
  }, theme);
  // UI-only scenarios: no account, provider or production database operations.
  await page.route("**/api/**", route => route.request().method() === "GET"
    ? route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"unauthorized"}' })
    : route.abort());
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(VIDEO)).toBeAttached();
}

for (const width of [390, 1280]) {
  for (const theme of ["light", "dark"]) {
    test(`integration plays locally and fills its section at ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const errors: string[] = [];
      page.on("pageerror", error => {
        if (error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")) return;
        errors.push(error.message);
      });
      await openLanding(page, theme);
      const section = page.locator(SECTION);
      const video = page.locator(VIDEO);
      await expect(video).not.toHaveAttribute("src");
      await section.scrollIntoViewIfNeeded();
      await expect.poll(() => video.evaluate((el: HTMLVideoElement) => !el.paused && el.readyState >= 2 && el.currentTime > 0.1)).toBe(true);
      const firstTime = await video.evaluate((el: HTMLVideoElement) => el.currentTime);
      await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(firstTime + 0.2);
      await expect(video).toHaveCSS("opacity", theme === "dark" ? "0.62" : "0.55");
      await expect(section.locator("iframe")).toHaveCount(0);
      await expect.poll(() => page.getByTestId("integration-video-poster").evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(960);
      const sectionBox = (await section.boundingBox())!;
      const videoBox = (await video.boundingBox())!;
      expect(Math.abs(videoBox.width - sectionBox.width)).toBeLessThan(1);
      expect(Math.abs(videoBox.height - sectionBox.height)).toBeLessThan(1);
      expect(await section.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      const input = section.getByRole("textbox", { name: "Chess.com username" });
      const lookup = section.getByRole("button", { name: "Look Up", exact: true });
      await expect(lookup).toBeDisabled();
      await input.fill("hikaru");
      await expect(lookup).toBeEnabled();
      await input.focus();
      await expect(input).toBeFocused();
      // The same actual element loops back rather than ending.
      await video.evaluate((el: HTMLVideoElement) => { el.currentTime = el.duration - 0.15; });
      await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime < 2 && !el.paused)).toBe(true);
      await section.screenshot({ path: `/home/ubuntu/integration-video-qa/after-${width}-${theme}.png` });
      await page.evaluate(() => scrollTo(0, 0));
      await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.paused)).toBe(true);
      await section.scrollIntoViewIfNeeded();
      await expect.poll(() => video.evaluate((el: HTMLVideoElement) => !el.paused)).toBe(true);
      expect(errors).toEqual([]);
    });
  }
}

test("reduced motion retains the local still without loading the integration video", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openLanding(page);
  await page.locator(SECTION).scrollIntoViewIfNeeded();
  await expect(page.locator(VIDEO)).not.toHaveAttribute("src");
  await expect(page.locator(VIDEO)).toBeHidden();
  await expect(page.getByTestId("integration-video-poster")).toHaveCSS("opacity", "0.42");
  await expect.poll(() => page.getByTestId("integration-video-poster").evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(960);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(() => page.locator(VIDEO).evaluate((el: HTMLVideoElement) => !el.paused && el.currentTime > 0.1)).toBe(true);
});

test("media failure retains the poster and usable lookup controls", async ({ page }) => {
  await page.route("**/videos/chess-hero-text-loop.mp4", route => route.abort());
  await openLanding(page);
  await page.locator(SECTION).scrollIntoViewIfNeeded();
  await expect.poll(() => page.locator(VIDEO).evaluate((el: HTMLVideoElement) => Boolean(el.error))).toBe(true);
  await expect(page.locator(VIDEO)).toHaveCSS("opacity", "0");
  await expect(page.getByTestId("integration-video-poster")).toHaveCSS("opacity", "0.42");
  await expect.poll(() => page.getByTestId("integration-video-poster").evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(960);
  await page.locator(SECTION).getByRole("textbox").fill("hikaru");
  await expect(page.locator(SECTION).getByRole("button", { name: "Look Up", exact: true })).toBeEnabled();
});

test("autoplay rejection never exposes an empty video layer", async ({ page }) => {
  await page.addInitScript(() => {
    const originalPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.dataset.testid === "integration-background-video") return Promise.reject(new DOMException("Blocked by browser", "NotAllowedError"));
      return originalPlay.call(this);
    };
  });
  await openLanding(page);
  await page.locator(SECTION).scrollIntoViewIfNeeded();
  await expect(page.locator(VIDEO)).toHaveAttribute("src", "/videos/chess-hero-text-loop.mp4");
  await expect(page.locator(VIDEO)).toHaveCSS("opacity", "0");
  await expect(page.getByTestId("integration-video-poster")).toHaveCSS("opacity", "0.42");
  await expect(page.locator(SECTION).getByRole("heading", { name: /Play Online.*Improve OTB/ })).toBeVisible();
});
