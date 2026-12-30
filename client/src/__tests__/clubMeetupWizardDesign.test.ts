import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");
const meetupWizardSource = source("client/src/components/ClubMeetupWizard.tsx");
const layoutSource = source("client/src/components/club/ClubEventSetupLayout.tsx");
const pickerSource = source("client/src/components/club/ClubEventTypePicker.tsx");

describe("Club Meetup Wizard design", () => {
  it("shares a full-viewport shell, constrained scrollable content and persistent mobile-safe actions with the event picker", () => {
    expect(meetupWizardSource).toContain("<ClubEventSetupLayout");
    expect(pickerSource).toContain("<ClubEventSetupLayout");
    expect(layoutSource).toContain("fixed inset-0");
    expect(layoutSource).toContain("overflow-y-auto overscroll-contain");
    expect(layoutSource).toMatch(/<main[^>]*mx-auto w-full max-w-4xl/);
    expect(layoutSource).toMatch(/<footer[^>]*shrink-0/);
    expect(layoutSource).toContain("env(safe-area-inset-bottom)");
  });

  it("keeps supported choices fully visible in a responsive grid and schedule controls single-column on mobile", () => {
    expect(pickerSource).toContain("grid grid-cols-1 gap-4 sm:grid-cols-2");
    expect(pickerSource).not.toMatch(/overflow-x-auto|snap-x|carousel/i);
    expect(meetupWizardSource).toContain("grid grid-cols-1 gap-4 sm:grid-cols-2");
  });
});
