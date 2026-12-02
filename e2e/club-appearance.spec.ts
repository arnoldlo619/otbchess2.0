import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const club = {
  id: "qa-appearance-club", slug: "qa-appearance-club", name: "Club Appearance QA",
  ownerId: "qa-appearance-owner", ownerName: "Club Owner", accentColor: "#4CAF50",
  memberCount: 1, tournamentCount: 0, isPublic: false, foundedAt: "2026-01-01T00:00:00Z",
  joinPolicy: "invite", description: "Controlled appearance acceptance fixture.",
};
const path = `/clubs/${club.id}/home`;

async function fixture(page: Page) {
  const clubWrites: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => {
    if (error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")) return;
    errors.push(error.message);
  });
  await page.addInitScript(() => {
    class FixtureEventSource extends EventTarget { close() {} }
    Object.assign(window, { EventSource: FixtureEventSource });
    // Do not overwrite the preference on reload: persistence is part of this acceptance test.
    if (!localStorage.getItem("theme")) localStorage.setItem("theme", "light");
    localStorage.setItem("otb-pwa-install-dismissed", "1");
  });
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const apiPath = url.pathname;
    let body: unknown = [];
    if (apiPath.startsWith(`/api/clubs/${club.id}`) && route.request().method() !== "GET") {
      clubWrites.push(`${route.request().method()} ${apiPath}`);
    }
    if (apiPath === "/api/auth/me" || apiPath === "/api/auth/refresh") body = { user: {
      id: club.ownerId, displayName: "Club Owner", email: "qa@example.test", isGuest: false,
      isPro: false, isStaff: false, chesscomUsername: null, avatarUrl: null, createdAt: club.foundedAt,
    } };
    else if (apiPath === `/api/clubs/${club.id}`) body = club;
    else if (apiPath === "/api/clubs/mine") body = [club];
    else if (apiPath === `/api/clubs/${club.id}/members`) body = [
      { clubId: club.id, userId: club.ownerId, role: "owner", displayName: "Club Owner", joinedAt: club.foundedAt, tournamentsPlayed: 0 },
    ];
    else if (apiPath.endsWith("/join-code")) body = { code: "OTB-TEST" };
    else if (apiPath.endsWith("/albums")) body = { albums: [{
      id: "qa-appearance-album", clubId: club.id, title: "Club Night", description: null, eventDate: null,
      coverImageUrl: null, createdByName: "Club Owner", createdAt: club.foundedAt, updatedAt: club.foundedAt,
      photos: [{ id: "qa-appearance-photo", albumId: "qa-appearance-album", url: "/brand/otb-retro-app-icon-512.png", caption: "Club Night", altText: "Club Night", width: 512, height: 512, sortOrder: 0, likeCount: 0, likedByViewer: false, comments: [] }],
    }] };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  return { clubWrites, errors };
}

function contrast(foreground: string, background: string) {
  const luminance = (color: string) => {
    const values = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
  };
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function appearanceContrast(page: Page) {
  const colors = await page.getByTestId("appearance-settings").evaluate((element) => ({
    background: getComputedStyle(element).backgroundColor,
    text: [element.querySelector("h3")!, element.querySelector("p")!, element.querySelector("button [id]")!]
      .map((node) => ({ text: node.textContent, color: getComputedStyle(node).color })),
  }));
  expect(colors.background).not.toBe("rgba(0, 0, 0, 0)");
  for (const text of colors.text) expect(contrast(text.color, colors.background), text.text ?? "Appearance text").toBeGreaterThanOrEqual(4.5);
}

test("light Album header has stable WCAG AA contrast over the Club background", async ({ page }, testInfo) => {
  const { errors } = await fixture(page);
  await page.goto(`${path}?tab=album`);
  const header = page.getByTestId("club-albums-header");
  await expect(header.getByRole("heading", { name: club.name, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open Club Night album" })).toBeVisible();
  const colors = await header.evaluate((element) => {
    const background = getComputedStyle(element).backgroundColor;
    const heading = element.querySelector("h2")!;
    const text = [heading, heading.parentElement!.querySelector("span")!, element.querySelector("p")!, ...element.querySelectorAll("strong")]
      .map((node) => ({ text: node.textContent, color: getComputedStyle(node).color }));
    const button = [...element.querySelectorAll("button")].find((node) => node.getBoundingClientRect().width > 0)!;
    return { background, text, buttonColor: getComputedStyle(button).color, buttonBackground: getComputedStyle(button).backgroundColor };
  });
  expect(colors.background).toBe("rgb(238, 246, 239)");
  for (const text of colors.text) expect(contrast(text.color, colors.background), text.text ?? "Header text").toBeGreaterThanOrEqual(4.5);
  expect(contrast(colors.buttonColor, colors.buttonBackground)).toBeGreaterThanOrEqual(4.5);
  await noOverflow(page);
  await mkdir("docs/qa/club-appearance", { recursive: true });
  await page.screenshot({ path: `docs/qa/club-appearance/${testInfo.project.name}-light-album.png` });
  expect(errors).toEqual([]);
});

test("Settings Dark mode is keyboard accessible, synchronized, persistent, and personal", async ({ page }, testInfo) => {
  const { clubWrites, errors } = await fixture(page);
  await page.goto(`${path}?tab=settings`);
  await expect(page.getByRole("heading", { name: "Club Settings", exact: true })).toBeVisible();
  const toggle = page.getByRole("switch", { name: "Dark mode", exact: true });
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await appearanceContrast(page);
  const target = await toggle.boundingBox();
  expect(target?.height).toBeGreaterThanOrEqual(44);
  expect(target?.width).toBeGreaterThanOrEqual(44);
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await appearanceContrast(page);
  await expect(page.getByRole("button", { name: "Switch to light mode", exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("theme"))).toBe("dark");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(page.getByRole("button", { name: "Switch to dark mode", exact: true })).toBeVisible();
  await noOverflow(page);
  await mkdir("docs/qa/club-appearance", { recursive: true });
  await toggle.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `docs/qa/club-appearance/${testInfo.project.name}-settings-appearance.png` });
  await page.getByRole("button", { name: "Switch to dark mode", exact: true }).click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await page.goto(`${path}?tab=album`);
  await expect(page.getByTestId("club-albums-header")).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await noOverflow(page);
  expect(clubWrites).toEqual([]);
  expect(errors).toEqual([]);
});
