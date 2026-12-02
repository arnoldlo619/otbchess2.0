import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const app = readFileSync(resolve(root, "client/src/App.tsx"), "utf8");
const index = readFileSync(resolve(root, "client/src/pages/MyClubs.tsx"), "utf8");
const demo = readFileSync(resolve(root, "client/src/pages/ClubDashboardDemo.tsx"), "utf8");
const dashboard = readFileSync(resolve(root, "client/src/pages/ClubDashboard.tsx"), "utf8");
const profile = readFileSync(resolve(root, "client/src/pages/ClubProfile.tsx"), "utf8");
const wizard = readFileSync(resolve(root, "client/src/components/CreateClubWizard.tsx"), "utf8");
const registry = readFileSync(resolve(root, "client/src/lib/clubRegistry.ts"), "utf8");
const server = readFileSync(resolve(root, "server/clubs.ts"), "utf8");
const schema = readFileSync(resolve(root, "shared/schema.ts"), "utf8");
const demoFeed = demo.slice(demo.indexOf("function DemoFeed"), demo.indexOf("function DemoEvents"));

function routeBlock(path: string): string {
  const start = server.indexOf(`clubsRouter.get("${path}"`);
  const end = server.indexOf("});", start);
  return start >= 0 && end >= start ? server.slice(start, end + 3) : "";
}

describe("private Club workspace model", () => {
  it("registers an isolated public demo route before the dynamic Club profile route", () => {
    expect(app).toContain('const ClubDashboardDemo = lazy(() => import("./pages/ClubDashboardDemo"));');
    expect(app.indexOf('<Route path={"/clubs/demo"} component={ClubDashboardDemo} />'))
      .toBeLessThan(app.indexOf('<Route path={"/clubs/:id"} component={CanonicalClubRedirect} />'));
    expect(demo).toContain("Read-only demo");
    expect(demo).toContain('const DEMO_CLUB_NAME = "The OTB Chess Club"');
    expect(demo).toContain('const DEMO_BANNER_IMAGE = "/club-assets/the-otb-chess-club-demo-banner.jpg"');
    expect(demo).toContain('data-testid="club-demo-social-header"');
    expect(demo).toContain('data-testid="club-demo-full-bleed-banner"');
    expect(demo).toContain('className="pointer-events-none absolute inset-0 z-0 bg-cover bg-[center_30%]"');
    expect(demo).toContain('className="relative z-10 h-[108px] sm:h-[144px]"');
    expect(demo).not.toContain("Private club");
    expect(demo).not.toContain("Harbor");
    expect(demo).not.toContain("/api/clubs");
  });

  it("uses the real Club Dashboard shell and chess-native icon system", () => {
    expect(demo).toContain('import { ShaderBackground } from "@/components/ui/shader-r";');
    expect(demo).toContain('import { ClubDashboardSidebar } from "@/components/club/ClubDashboardSidebar";');
    expect(demo).toContain('import { TabTransition } from "@/components/TabTransition";');
    expect(demo).toContain('from "@/components/OtbIcons";');
    expect(demo).toContain("<ClubDashboardSidebar");
    expect(demo).toContain("<ShaderBackground");
    expect(demo).toContain("<DemoMobileDrawer");
    expect(demo).not.toMatch(/[🏆🌍🥇🥈🥉🔥]/u);
  });

  it("keeps the demo Overview action rail spaced from Club Timeline without card containers", () => {
    expect(demo).toContain('data-demo-overview-action-rail');
    expect(demo).toContain('min-[1440px]:absolute min-[1440px]:inset-y-0 min-[1440px]:left-full');
    expect(demo).toContain('min-[1440px]:ml-14 min-[1440px]:w-[224px]');
    expect(demo).toContain('min-[1440px]:sticky min-[1440px]:top-6');
    expect(demo).toContain('min-[1440px]:pl-8');
    expect(demo).toContain('min-[1440px]:-ml-[42px]');
    expect(demo).not.toContain('mx-auto grid max-w-[560px] grid-cols-3 gap-2 sm:gap-3');
  });

  it("uses the real Overview media-row hierarchy for the demo Next Event", () => {
    expect(demo).toContain('data-demo-overview-next-event');
    expect(demo).toContain('aria-labelledby="demo-next-club-event"');
    expect(demo).toContain('Club schedule');
    expect(demo).toContain('src={DEMO_BANNER_IMAGE}');
    expect(demo).toContain('className="group flex min-h-[132px] gap-3 px-4 py-4');
    expect(demo).toContain('sm:min-h-[148px]');
    expect(demo).toContain('aria-label="Open RSVPs for Thursday Night Rapid"');
  });

  it("uses cached Chess.com profile photos instead of generic activity glyphs in the demo feed", () => {
    expect(demo).toContain('avatarSrc: "/club-assets/chesscom-hikaru-avatar.png"');
    expect(demo).toContain('avatarSrc: "/club-assets/chesscom-anna-avatar.jpg"');
    expect(demo).toContain('avatarSrc: "/club-assets/chesscom-erik-avatar.jpeg"');
    expect(demoFeed).toContain("<DemoChessComAvatar src={avatarSrc} label={avatarLabel} />");
    expect(demoFeed).not.toContain("icon: Icon");
    expect(demo).toContain('alt={`${label} Chess.com profile avatar`}');
    expect(demo).toContain("onError={() => setFailed(true)}");
    expect(demoFeed).toContain('data-demo-feed-card="social"');
    expect(demoFeed).toContain('aria-label="Club Feed"');
    expect(demoFeed).toContain("Like post in read-only demo");
    expect(demoFeed).toContain("Share post in read-only demo");
  });

  it("renders only personal memberships in the Club index", () => {
    expect(index).toContain("apiListMyClubs()");
    expect(index).toContain("listMyClubs(user.id)");
    expect(index).toContain("Your chess clubs hub.");
    expect(index).not.toContain("apiListPublicClubs");
  });

  it("locks new and cached Clubs to private visibility", () => {
    expect(wizard).toContain("Private workspace policy");
    expect(wizard).not.toContain('onClick={() => patch({ isPublic: !data.isPublic })}');
    expect(registry).toContain("isPublic: false,");
    expect(registry).toContain("const { isPublic: _ignoredVisibilityChange, ...safePatch } = patch;");
    expect(schema).toContain("isPublic: tinyint(\"is_public\").notNull().default(0)");
    expect(server).toContain("isPublic: 0,");
    expect(server).not.toContain('"isPublic",\n      "website"');
  });

  it("requires an authenticated owner or member for private Club reads", () => {
    expect(server).toContain("async function getAuthorizedClub");
    for (const path of ["/:id", "/:id/members", "/:id/events", "/:id/feed", "/:id/albums"]) {
      expect(routeBlock(path)).toContain("authMiddleware");
      expect(routeBlock(path)).toContain("getAuthorizedClub");
    }
    expect(server).toContain('res.status(404).json({ error: "Club not found" });');
  });

  it("keeps a purpose-limited QR join preview without reopening the workspace", () => {
    expect(routeBlock("/join-preview/:id")).toContain("joinPolicy: dbClubs.joinPolicy");
    expect(routeBlock("/join-preview/:id")).not.toContain("description:");
    expect(routeBlock("/join-preview/:id")).not.toContain("ownerId:");
    expect(dashboard).toContain("Never hydrate a private workspace");
    expect(profile).toContain("Private Club workspaces always resolve through the authorised server route.");
  });

  it("uses the unified dashboard Home for member entry and League return actions", () => {
    expect(app).toContain("function CanonicalClubRedirect()");
    expect(dashboard).toContain('{ id: "home", label: "Home", icon: Home');
    expect(dashboard).toContain('setActiveTab("home")');
    expect(dashboard).toContain('tab === "home" || (tab === "overview" && isOwnerOrDirector)');
    const league = readFileSync(resolve(root, "client/src/pages/LeagueDashboard.tsx"), "utf8");
    expect(league).toContain('/home?tab=home');
    expect(league).not.toContain('navigate(`/clubs/${league.clubId}`)');
  });
});
