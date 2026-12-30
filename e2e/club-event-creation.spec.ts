import { expect, test, type Page } from "@playwright/test";

const club = {
  id: "qa-guided-events",
  slug: "qa-guided-events",
  name: "OTB Event QA Club",
  ownerId: "qa-event-owner",
  ownerName: "Club Owner",
  accentColor: "#4CAF50",
  memberCount: 1,
  tournamentCount: 0,
  isPublic: false,
  foundedAt: "2026-01-01T00:00:00Z",
  joinPolicy: "invite",
  description: "Private in-memory event creation fixture.",
};
const dashboardUrl = `/clubs/${club.id}/home?tab=events`;

async function fixture(
  page: Page,
  theme: "light" | "dark",
  role: "owner" | "member" = "owner"
) {
  const events: Record<string, unknown>[] = [];
  const createPayloads: Record<string, unknown>[] = [];
  const errors: string[] = [];
  let failNext = false;
  page.on("pageerror", error => {
    if (
      error.message === "WebSocket closed without opened." &&
      error.stack?.includes("/@vite/client:")
    )
      return;
    errors.push(error.message);
  });
  await page.addInitScript(
    ({ initialTheme }) => {
      class FixtureEventSource extends EventTarget {
        close() {}
      }
      Object.assign(window, { EventSource: FixtureEventSource });
      localStorage.setItem("theme", initialTheme);
      localStorage.setItem("otb-pwa-install-dismissed", "1");
    },
    { initialTheme: theme }
  );
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    let body: unknown = [];
    let status = 200;
    if (path === "/api/auth/me" || path === "/api/auth/refresh")
      body = {
        user: {
          id: role === "owner" ? club.ownerId : "qa-member",
          displayName: "Club Owner",
          email: "qa@example.test",
          isGuest: false,
          isPro: false,
          isStaff: false,
          chesscomUsername: null,
          avatarUrl: null,
          createdAt: club.foundedAt,
        },
      };
    else if (path === `/api/clubs/${club.id}`) body = club;
    else if (path === "/api/clubs/mine") body = [club];
    else if (path === `/api/clubs/${club.id}/members`)
      body = [
        {
          clubId: club.id,
          userId: club.ownerId,
          role: "owner",
          displayName: "Club Owner",
          joinedAt: club.foundedAt,
          tournamentsPlayed: 0,
        },
        ...(role === "member"
          ? [
              {
                clubId: club.id,
                userId: "qa-member",
                role: "member",
                displayName: "QA Member",
                joinedAt: club.foundedAt,
                tournamentsPlayed: 0,
              },
            ]
          : []),
      ];
    else if (path === `/api/clubs/${club.id}/events`) {
      if (method === "POST") {
        const payload = route.request().postDataJSON() as Record<
          string,
          unknown
        >;
        createPayloads.push(payload);
        if (failNext) {
          status = 400;
          body = { error: "Could not publish. Please try again." };
          failNext = false;
        } else {
          body = {
            ...payload,
            clubId: club.id,
            creatorId: club.ownerId,
            creatorName: "Club Owner",
            isPublished: 1,
            createdAt: club.foundedAt,
            updatedAt: club.foundedAt,
          };
          events.push(body as Record<string, unknown>);
        }
      } else body = events;
    } else if (path.startsWith("/api/clubs/event/"))
      body = events.find(event => event.id === path.split("/").pop()) || {};
    else if (path.endsWith("/join-code")) body = { code: "OTB-TEST" };
    else if (path.endsWith("/albums")) body = { albums: [] };
    // Every API request is intercepted. No real auth, feed, event, RSVP or check-in writes.
    await route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
  return {
    createPayloads,
    errors,
    failOneCreation() {
      failNext = true;
    },
  };
}

async function openMeetup(page: Page) {
  await page.goto(dashboardUrl);
  await page.getByRole("button", { name: "Create event", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "What are you hosting?" })
  ).toBeVisible();
  await expect(page.getByText("Puzzle Relay", { exact: true })).toHaveCount(0);
  const choices = page
    .getByRole("dialog")
    .getByRole("button")
    .filter({ has: page.locator("h3") });
  await expect(choices).toHaveCount(2);
  for (const choice of await choices.all()) {
    const rect = await choice.boundingBox();
    expect(rect).not.toBeNull();
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.width).toBeLessThanOrEqual(
      page.viewportSize()!.width
    );
    expect(
      await choice.evaluate(node => node.scrollWidth <= node.clientWidth + 1)
    ).toBe(true);
  }
  await page.screenshot({
    path: `/home/ubuntu/club-event-qa/chooser-${page.viewportSize()!.width}.png`,
  });
  await page.getByRole("button", { name: /^Club Meetup/ }).click();
  await expect(
    page.getByRole("heading", { name: "Build your meetup page" })
  ).toBeFocused();
}

async function fillOneTimeMeetup(page: Page) {
  await page.getByLabel(/Event title/).fill("Thursday Open Play");
  await page
    .getByLabel(/Description/)
    .fill("Bring a board. All skill levels welcome.");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByLabel(/^Date \(required\)/).fill("2027-02-10");
  await page.getByLabel(/^Start time/).fill("18:00");
  await page.getByLabel(/^End time/).fill("20:00");
  await page.getByRole("button", { name: "One-time", exact: true }).click();
  await page.getByLabel(/^Venue/).fill("The Chess Lounge");
  await page.getByLabel(/^Address/).fill("123 Main Street");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Review your meetup" })
  ).toBeFocused();
}

for (const width of [390, 1440]) {
  for (const theme of ["light", "dark"] as const) {
    test(`Guided club event ${width}px ${theme}`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      const data = await fixture(page, theme);
      await openMeetup(page);
      await expect(
        page.getByRole("button", { name: /Publish meetup|Publish series/ })
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.getByRole("alert")).toHaveText(
        "Give your meetup a title before continuing."
      );
      await expect(page.getByLabel(/Event title/)).toBeFocused();
      await expect(
        page.getByRole("button", { name: "Review & publish", exact: true })
      ).toBeDisabled();
      expect(data.createPayloads).toHaveLength(0);
      await fillOneTimeMeetup(page);
      const nav = page.getByRole("navigation", { name: "Event setup steps" });
      await nav.getByRole("button", { name: /Event details/ }).click();
      await expect(page.getByLabel(/Event title/)).toHaveValue(
        "Thursday Open Play"
      );
      expect(
        await page
          .getByLabel(/Event title/)
          .evaluate(node => getComputedStyle(node).fontSize)
      ).toBe("16px");
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(page.getByLabel(/^Venue/)).toHaveValue("The Chess Lounge");
      await expect(
        page.getByRole("button", { name: "One-time", exact: true })
      ).toHaveAttribute("aria-pressed", "true");
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      const setup = page.getByTestId("club-event-setup");
      expect(
        await setup.evaluate(node => node.scrollWidth <= node.clientWidth)
      ).toBe(true);
      const publish = page.getByRole("button", {
        name: "Publish meetup",
        exact: true,
      });
      const box = await publish.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.y + box!.height).toBeLessThanOrEqual(
        page.viewportSize()!.height
      );
      expect(data.createPayloads).toHaveLength(0);
      await page.screenshot({
        path: `/home/ubuntu/club-event-qa/review-${width}-${theme}.png`,
      });
      await publish.click();
      await expect(page).toHaveURL(new RegExp(`/clubs/${club.id}/meetup/`));
      expect(data.createPayloads).toHaveLength(1);
      expect(data.createPayloads[0]).toMatchObject({
        title: "Thursday Open Play",
        venue: "The Chess Lounge",
        address: "123 Main Street",
        eventType: "casual",
        recurrence: "none",
      });
      expect(data.errors).toEqual([]);
    });
  }
}

test("failed publication preserves review and permits retry", async ({
  page,
}) => {
  const data = await fixture(page, "dark");
  await openMeetup(page);
  await fillOneTimeMeetup(page);
  data.failOneCreation();
  await page
    .getByRole("button", { name: "Publish meetup", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText("Could not publish");
  await expect(
    page.getByRole("heading", { name: "Review your meetup" })
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Publish meetup", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/clubs/${club.id}/meetup/`));
  expect(data.createPayloads).toHaveLength(2);
  expect(data.errors).toEqual([]);
});

test("club tournament choice hands off to existing tournament setup", async ({
  page,
}) => {
  const data = await fixture(page, "light");
  await page.goto(dashboardUrl);
  await page.getByRole("button", { name: "Create event", exact: true }).click();
  await page.getByRole("button", { name: /^Club Tournament/ }).click();
  await expect(page.getByTestId("club-event-setup")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByRole("button", { name: /Quickstart/i }).first()
  ).toBeVisible();
  expect(data.createPayloads).toHaveLength(0);
  expect(data.errors).toEqual([]);
});

test("regular club members do not receive event creation controls", async ({
  page,
}) => {
  await fixture(page, "light", "member");
  await page.goto(dashboardUrl);
  await expect(
    page.getByRole("heading", { name: club.name, exact: true }).first()
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Create event", exact: true })
  ).toHaveCount(0);
  await expect(page.getByTestId("club-event-setup")).toHaveCount(0);
});
