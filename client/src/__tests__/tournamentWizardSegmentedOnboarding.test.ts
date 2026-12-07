import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const wizardSource = readFileSync(
  resolve(process.cwd(), "client/src/components/TournamentWizard.tsx"),
  "utf8",
);
const segmentedSource = wizardSource.slice(
  wizardSource.indexOf("function SegmentedOnboardingStep"),
  wizardSource.indexOf("// ─── Step 1: Details"),
);
const quickstartSource = wizardSource.slice(
  wizardSource.indexOf("function QuickstartSetup"),
  wizardSource.indexOf("function StepShare"),
);
const shareSource = wizardSource.slice(
  wizardSource.indexOf("function StepShare"),
  wizardSource.indexOf("// ─── Brackets Step 1"),
);

describe("Tournament Wizard segmented onboarding", () => {
  it("keeps seven focused questions for Large Event and Quads, with one setup screen for Quickstart", () => {
    const stages = wizardSource.slice(
      wizardSource.indexOf("const ONBOARDING_STEPS = ["),
      wizardSource.indexOf("] as const;", wizardSource.indexOf("const ONBOARDING_STEPS = [")),
    );

    expect(stages).toContain('label: "Name"');
    expect(stages).toContain('label: "Date"');
    expect(stages).toContain('label: "Location"');
    expect(stages).toContain('label: "Settings"');
    expect(stages).toContain('label: "Time control"');
    expect(stages).toContain('label: "Ratings"');
    expect(stages).toContain('label: "Preview"');
    expect(stages.match(/label:/g)).toHaveLength(7);
    expect(wizardSource).toContain('const isSegmentedMode = mode === "large_event" || mode === "quads"');
    expect(wizardSource).toContain("const segmentedStepCount = ONBOARDING_STEPS.length + 1");
    expect(wizardSource).toContain("const quickstartStepCount = 2;");
  });

  it("renders Quickstart name, effective clock and editable summary without requiring the focused questions", () => {
    expect(wizardSource).toContain('mode === "quickstart" && !isShareStep && <QuickstartSetup');
    expect(wizardSource).toContain("isSegmentedMode && !isShareStep && (");
    expect(quickstartSource).toContain('ariaLabel="Tournament name"');
    expect(quickstartSource).toContain("{data.timeBase}+{data.timeIncrement}");
    expect(quickstartSource).toContain("{getTournamentFormatLabel(data.format)} · {data.rounds} rounds · {data.maxPlayers} players");
    expect(quickstartSource).toContain('aria-label="Edit tournament format, rounds and capacity"');
    expect(quickstartSource).toContain("Edit settings<ChevronRight");
    expect(quickstartSource).toContain("if (editing) {");
    expect(quickstartSource).toContain("<SegmentedOnboardingStep step={settingsStep}");
    const header = wizardSource.slice(wizardSource.indexOf("function QuickstartSettingsHeader"), wizardSource.indexOf("function QuickstartSetup"));
    expect(header).toContain('aria-label="Quickstart settings navigation"');
    expect(header).toContain('aria-label="Settings categories"');
    expect(header).toContain("Back to Quick setup");
    expect(quickstartSource).not.toContain('aria-label="Settings categories"');
    expect(wizardSource.indexOf("<QuickstartSettingsHeader settingsStep=")).toBeLessThan(wizardSource.indexOf('data-testid="tournament-wizard-content"'));
    expect(quickstartSource).not.toContain("Continue");
    expect(wizardSource).not.toContain('mode === "quickstart" && step === 0 && <QuickstartForm');
  });

  it("restores explicit entry identity before inferring older aliased drafts and keeps Schedule separate", () => {
    const restore = wizardSource.slice(wizardSource.indexOf("// Restore an unfinished draft"), wizardSource.indexOf("// Switching modes is explicit"));
    const selection = wizardSource.slice(wizardSource.indexOf("const handleSelectMode ="), wizardSource.indexOf("const scheduleStepCount ="));

    expect(restore).toContain("draft?.entryMode ?? draft?.data?.entryMode");
    expect(restore).toContain('draft.data.format === "swiss_elim" ? "large_event" : draft.data.format === "quads" ? "quads" : "quickstart"');
    expect(restore).toContain('entryMode === "schedule" ? 3 : 7');
    expect(selection).toContain("if (d.entryMode === m) return");
    expect(selection).toContain("setMode(m)");
    expect(wizardSource).toContain('mode === "schedule" && step === 0 && <StepDetails');
    expect(wizardSource).toContain('mode === "schedule" && step === 1 && <StepFormat');
    expect(wizardSource).toContain('mode === "schedule" && step === 2 && <StepTime');
    expect(selection).not.toContain('setMode("quickstart")');
  });

  it("reviews the tournament structure and gates sharing on confirmed creation", () => {
    expect(segmentedSource).toContain('{ label: "Event"');
    expect(segmentedSource).toContain("Review the plan below.");
    expect(wizardSource).toContain("Create tournament</>");
    expect(wizardSource).toContain('const isCreateStep = mode !== "select" && step === totalSteps - 2');
    expect(wizardSource).toContain('const isShareStep = mode !== "select" && step === totalSteps - 1');
    expect(shareSource).toContain('const ready = data.creationStatus === "ready"');
    expect(shareSource).toContain("{!ready ? (");
    expect(shareSource).toContain("Syncing your tournament and invite…");
    expect(shareSource).toContain("onClick={onRetry}");
    expect(shareSource).toContain("<QRCodeSVG value={inviteUrl}");
    expect(shareSource).toContain("Copy link");
  });

  it("keeps required name, date, and time-control validation in the segmented flow", () => {
    const validation = wizardSource.slice(
      wizardSource.indexOf("const validClock ="),
      wizardSource.indexOf("const persistLinkedClubEvent =", wizardSource.indexOf("const validClock =")),
    );

    expect(validation).toContain("data.name.trim().length > 0");
    expect(validation).toContain("data.date.trim().length > 0");
    expect(validation).toContain("data.timePreset.trim().length > 0");
    expect(validation).toContain("Number.isFinite(data.timeBase) && data.timeBase > 0");
    expect(validation).toContain("Number.isFinite(data.timeIncrement) && data.timeIncrement >= 0");
    expect(validation).toContain("validClock && data.rounds > 0 && data.maxPlayers > 0");
  });

  it("keeps single-field stages concise without repeating their field labels", () => {
    const nameStep = wizardSource.slice(
      wizardSource.indexOf("if (step === 0) {"),
      wizardSource.indexOf("if (step === 1) {"),
    );
    const dateStep = wizardSource.slice(
      wizardSource.indexOf("if (step === 1) {"),
      wizardSource.indexOf("if (step === 2) {"),
    );
    const locationStep = wizardSource.slice(
      wizardSource.indexOf("if (step === 2) {"),
      wizardSource.indexOf("if (step === 3) {"),
    );

    expect(nameStep).toContain('ariaLabel="Tournament name"');
    expect(nameStep).not.toContain('<Label isDark={isDark} hint="required">Tournament Name</Label>');
    expect(dateStep).toContain('ariaLabel="Tournament date"');
    expect(dateStep).not.toContain('<Label isDark={isDark}>Date</Label>');
    expect(locationStep).toContain('ariaLabel="Tournament location"');
    expect(locationStep).not.toContain('<Label isDark={isDark} hint="optional">Location</Label>');
  });

  it("uses the shell step context instead of repeating card-level titles or eyebrows", () => {
    const segmentedSteps = wizardSource.slice(
      wizardSource.indexOf("function SegmentedOnboardingStep"),
      wizardSource.indexOf("// ─── Step 1: Details"),
    );

    expect(segmentedSteps).not.toContain(">Tournament name</p>");
    expect(segmentedSteps).not.toContain(">Tournament date</p>");
    expect(segmentedSteps).not.toContain(">Location</p>");
    expect(segmentedSteps).not.toContain(">Tournament settings</p>");
    expect(segmentedSteps).not.toContain(">Time control</p>");
    expect(segmentedSteps).not.toContain(">Platform and ELO</p>");
    expect(segmentedSteps).not.toContain(">Tournament structure</p>");
    expect(segmentedSteps).not.toContain("<h3");
    expect(segmentedSteps).not.toContain("What should players call this event?");
    expect(segmentedSteps).not.toContain("When are you playing?");
    expect(segmentedSteps).not.toContain("Where will the boards be set?");
    expect(segmentedSteps).not.toContain("Build the tournament structure.");
    expect(segmentedSteps).not.toContain("What will you set your clocks to?");
    expect(segmentedSteps).not.toContain("What ratings should shape pairings?");
    expect(wizardSource).toContain('title: "Name your\\ntournament"');
    expect(wizardSource).toContain('title: "When are you\\nplaying?"');
    expect(wizardSource).toContain('title: "Set the\\nlocation"');
    expect(wizardSource).toContain('title: "Shape the\\ncompetition"');
    expect(wizardSource).toContain('title: "Set the\\nclock"');
    expect(wizardSource).toContain('title: "Choose a\\nrating source"');
    expect(wizardSource).toContain('title: "Review the\\nstructure"');
  });

  it("uses the requested three dropdowns for tournament settings", () => {
    expect(wizardSource).toContain('aria-label="Tournament Format"');
    expect(wizardSource).toContain('aria-label="Tournament Rounds"');
    expect(wizardSource).toContain('aria-label="Maximum Players"');
    expect(wizardSource).toContain("selectFormat(event.target.value as WizardData");
  });

  it("uses the streamlined Time Control shell title", () => {
    expect(wizardSource).toContain('title: "Set the\\nclock"');
    expect(wizardSource).not.toContain("What will you set your clocks to?");
    expect(wizardSource).not.toContain("How fast will the clocks run?");
  });

  it("keeps the active structure preview and confirmed invite readable at their summary scales", () => {
    const preview = segmentedSource.slice(segmentedSource.indexOf("const stages = ["));

    expect(preview).toContain('className="break-words text-2xl font-bold"');
    expect(preview).toContain('className="mt-3 text-base font-semibold"');
    expect(preview).toContain('className="mt-1 text-sm leading-relaxed"');
    expect(shareSource).toContain("text-3xl font-black leading-tight tracking-tight sm:text-4xl");
    expect(shareSource).toContain("text-base font-bold");
    expect(shareSource).toContain("text-sm font-bold sm:text-base");
    expect(shareSource).toContain('className="break-all text-2xl font-bold tracking-wider" data-testid="tournament-invite-code"');
    expect(shareSource).toContain('className="text-sm text-center">Select <strong>Go to Tournament</strong>');
  });
});
