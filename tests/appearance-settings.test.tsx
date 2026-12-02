// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceSettings } from "../client/src/components/AppearanceSettings";
import { ClubSettingsPanel } from "../client/src/components/ClubSettingsPanel";
import { ThemeProvider, useTheme } from "../client/src/contexts/ThemeContext";
import { authFetch } from "../client/src/lib/apiFetch";
import type { Club } from "../client/src/lib/clubRegistry";

// Only unrelated upload/background widgets are excluded from the panel smoke test.
vi.mock("../client/src/components/ClubAvatarUpload", () => ({ ClubAvatarUpload: () => null }));
vi.mock("../client/src/components/ClubBannerUpload", () => ({ ClubBannerUpload: () => null }));
vi.mock("../client/src/components/ClubBackgroundPicker", () => ({ ClubBackgroundPicker: () => null }));
vi.mock("../client/src/lib/apiFetch", () => ({ authFetch: vi.fn() }));

function SharedThemeControl() {
  const { theme, toggleTheme } = useTheme();
  return <button type="button" onClick={toggleTheme}>Shared theme: {theme}</button>;
}

function renderAppearance(props: { defaultTheme?: "light" | "dark"; switchable?: boolean } = {}) {
  return render(
    <ThemeProvider defaultTheme="light" switchable {...props}>
      <AppearanceSettings />
    </ThemeProvider>,
  );
}

const darkModeSwitch = () => screen.getByRole("switch", { name: "Dark mode", exact: true }) as HTMLButtonElement;

function contrastRatio(foreground: string, background: string) {
  const luminance = (hex: string) => {
    const channels = hex.match(/[a-f\d]{2}/gi)!.map((channel) => {
      const value = parseInt(channel, 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  vi.unstubAllGlobals();
});

describe("AppearanceSettings", () => {
  it("switches immediately from light to dark and back using the real provider", async () => {
    const user = userEvent.setup();
    renderAppearance();
    const control = darkModeSwitch();
    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(within(control).getByText("Off")).toBeTruthy();

    await user.click(control);
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(within(control).getByText("On")).toBeTruthy();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("theme")).toBe("dark");

    await user.click(control);
    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(within(control).getByText("Off")).toBeTruthy();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it("has a stable accessible label, personal/browser explanation, and a large touch target", () => {
    renderAppearance();
    const section = screen.getByRole("region", { name: "Appearance" });
    const control = darkModeSwitch();
    expect(section.contains(control)).toBe(true);
    expect(control.type).toBe("button");
    expect(document.getElementById(control.getAttribute("aria-labelledby")!)?.textContent).toBe("Dark mode");
    const description = document.getElementById(control.getAttribute("aria-describedby")!)?.textContent;
    expect(description).toContain("personal viewing preference across the app");
    expect(description).toContain("not your club's appearance");
    expect(description).toContain("saved on this browser");
    expect(control.className).toContain("min-h-12");
    expect(control.className).toContain("w-full");
    expect(control.className).toContain("touch-manipulation");
  });

  it("supports Tab focus plus native Space/Enter activation without losing focus", async () => {
    const user = userEvent.setup();
    renderAppearance();
    const control = darkModeSwitch();
    await user.tab();
    expect(document.activeElement).toBe(control);
    expect(control.className).toContain("focus-visible:ring-2");
    expect(control.className).toContain("focus-visible:ring-offset-2");
    expect(control.className).toContain("motion-reduce:transition-none");

    await user.keyboard(" ");
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(control);
    await user.keyboard("{Enter}");
    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(document.activeElement).toBe(control);
  });

  it("stays synchronized with other controls using the same global theme context", async () => {
    const user = userEvent.setup();
    render(
      <ThemeProvider switchable>
        <AppearanceSettings />
        <SharedThemeControl />
      </ThemeProvider>,
    );
    await user.click(darkModeSwitch());
    expect(screen.getByRole("button", { name: "Shared theme: dark" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Shared theme: dark" }));
    expect(darkModeSwitch().getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it("restores each saved preference when a real ThemeProvider is remounted", async () => {
    const user = userEvent.setup();
    const first = renderAppearance();
    await user.click(darkModeSwitch());
    first.unmount();

    const second = renderAppearance();
    expect(darkModeSwitch().getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    await user.click(darkModeSwitch());
    second.unmount();

    renderAppearance({ defaultTheme: "dark" });
    expect(darkModeSwitch().getAttribute("aria-checked")).toBe("false");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it.each(["light", "dark"] as const)("disables switching and preserves storage when switchable=false (%s)", async (defaultTheme) => {
    const user = userEvent.setup();
    const storedTheme = defaultTheme === "light" ? "dark" : "light";
    localStorage.setItem("theme", storedTheme);
    renderAppearance({ defaultTheme, switchable: false });
    const control = darkModeSwitch();
    expect(control.disabled).toBe(true);
    expect(control.getAttribute("aria-checked")).toBe(String(defaultTheme === "dark"));
    expect(screen.getByText("Appearance switching is unavailable in this view.")).toBeTruthy();
    await user.click(control);
    fireEvent.click(control);
    await user.tab();
    expect(document.activeElement).not.toBe(control);
    await user.keyboard("{Enter} ");
    expect(control.getAttribute("aria-checked")).toBe(String(defaultTheme === "dark"));
    expect(localStorage.getItem("theme")).toBe(storedTheme);
  });

  it.each([
    { theme: "light" as const, background: "ffffff", foreground: "12372A", secondary: "436850", hover: "f0f5ed", ring: "166534" },
    { theme: "dark" as const, background: "10251b", foreground: "ffffff", secondary: "cbd5c9", hover: "1d392a", ring: "86efac" },
  ])("pairs an opaque surface with readable text and focus colors in $theme mode", ({ theme, background, foreground, secondary, hover, ring }) => {
    renderAppearance({ defaultTheme: theme });
    const section = screen.getByRole("region", { name: "Appearance" });
    const surfaceClass = theme === "light" ? "bg-white" : `bg-[#${background}]`;
    const textClass = theme === "dark" ? "text-white" : `text-[#${foreground}]`;
    expect(section.className.split(" ")).toContain(surfaceClass);
    expect(section.className.split(" ")).toContain(textClass);
    const description = document.getElementById(darkModeSwitch().getAttribute("aria-describedby")!)!;
    expect(description.className).toContain(`text-[#${secondary}]`);
    expect(darkModeSwitch().className).toContain(`focus-visible:ring-[#${ring}]`);
    expect(darkModeSwitch().className).toContain(`enabled:hover:bg-[#${hover}]`);
    expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(secondary, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(foreground, hover)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(ring, background)).toBeGreaterThanOrEqual(3);
  });

  it("renders above Club Identity, ignores a stale isDark prop, and never writes club changes or APIs", async () => {
    const user = userEvent.setup();
    const onClubChange = vi.fn();
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const club: Club = {
      id: "appearance-test", name: "Test Club", slug: "test-club", tagline: "", description: "",
      location: "", country: "", category: "club", avatarUrl: null, bannerUrl: null,
      accentColor: "#4CAF50", ownerId: "owner", ownerName: "Owner", memberCount: 1,
      tournamentCount: 0, foundedAt: "2026-01-01", isPublic: true,
    };
    render(
      <ThemeProvider defaultTheme="light" switchable>
        <ClubSettingsPanel club={club} accent="#4CAF50" isDark onClubChange={onClubChange} />
      </ThemeProvider>,
    );
    const appearance = screen.getByRole("region", { name: "Appearance" });
    const identity = screen.getByRole("heading", { name: "Club Identity" });
    expect(appearance.compareDocumentPosition(identity) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(appearance.className.split(" ")).toContain("bg-white");
    expect(darkModeSwitch().getAttribute("aria-checked")).toBe("false");
    await user.click(darkModeSwitch());
    expect(darkModeSwitch().getAttribute("aria-checked")).toBe("true");
    await user.click(darkModeSwitch());
    expect(darkModeSwitch().getAttribute("aria-checked")).toBe("false");
    expect(onClubChange).not.toHaveBeenCalled();
    expect(authFetch).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
