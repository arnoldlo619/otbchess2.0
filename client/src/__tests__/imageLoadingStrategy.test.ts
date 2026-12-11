import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const projectRoot = resolve(import.meta.dirname, "../../..");

function read(relativePath: string): string {
  return readFileSync(resolve(projectRoot, relativePath), "utf8");
}

function imgTags(source: string): string[] {
  return source.match(/<img\b[\s\S]*?\/>/g) ?? [];
}

describe("image loading strategy", () => {
  it("adds lazy loading and async decoding to a meaningful below-fold image set", () => {
    const files = [
      "client/src/pages/Home.tsx",
      "client/src/pages/ClubDashboard.tsx",
      "client/src/pages/ClubProfile.tsx",
      "client/src/pages/MyClubs.tsx",
      "client/src/pages/BlogPost.tsx",
      "client/src/pages/LeagueHistory.tsx",
      "client/src/components/TournamentWizard.tsx",
      "client/src/components/club/ClubAlbumTab.tsx",
    ];

    const optimized = files.flatMap((file) => imgTags(read(file)))
      .filter((tag) => tag.includes('loading="lazy"'));

    expect(optimized.length).toBeGreaterThanOrEqual(34);
    for (const tag of optimized) expect(tag).toContain('decoding="async"');
  });

  it("keeps navigation logos eager so primary chrome is not delayed", () => {
    for (const file of [
      "client/src/components/NavLogo.tsx",
      "client/src/components/AppNavBar.tsx",
      "client/src/components/MinimalTournamentNav.tsx",
    ]) {
      expect(read(file)).not.toContain('loading="lazy"');
    }
  });

  it("uses proportionate larger main-header wordmarks without resizing footer branding", () => {
    const home = read("client/src/pages/Home.tsx");
    const landingLogo = home.slice(home.indexOf("const logoEl = ("), home.indexOf("const isGuestUser ="));
    for (const source of [landingLogo, read("client/src/components/AppNavBar.tsx")]) {
      expect(source).toContain("nav-logo h-11 w-auto shrink-0 object-contain");
      expect(source).toContain("sm:h-12");
    }
    expect(home).toContain("nav-logo h-8 w-auto object-contain");
  });

  it("enlarges compact logos while preserving the tournament header height and explicit overrides", () => {
    for (const file of ["NavLogo.tsx", "MinimalTournamentNav.tsx"]) {
      expect(read(`client/src/components/${file}`)).toContain("nav-logo h-10 w-auto shrink-0 object-contain");
    }
    expect(read("client/src/components/MinimalTournamentNav.tsx")).toContain('minHeight: "3.5rem"');
    expect(read("client/src/components/NavLogo.tsx")).toContain('${className}');
  });

  it("keeps primary tournament and authentication imagery eager", () => {
    expect(read("client/src/pages/Tournament.tsx")).not.toContain('loading="lazy"');
    const auth = read("client/src/pages/Auth.tsx");
    const logoTags = imgTags(auth).filter((tag) => tag.includes("otb-retro-app-icon-512"));
    expect(logoTags).toHaveLength(2);
    for (const logo of logoTags) expect(logo).not.toContain('loading="lazy"');
  });
});
