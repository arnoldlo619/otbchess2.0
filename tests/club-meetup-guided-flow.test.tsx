// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps } from "react";
import { toast } from "sonner";
import type { ImageCropDialog } from "../client/src/components/ImageCropDialog";
import type { ClubEvent } from "../client/src/lib/clubEventRegistry";

const boundary = vi.hoisted(() => ({
  create: vi.fn(),
  recur: vi.fn(),
  readImage: vi.fn(),
}));

vi.mock("../client/src/lib/clubEventRegistry", async (importOriginal) => ({
  ...await importOriginal<typeof import("../client/src/lib/clubEventRegistry")>(),
  createPersistedClubEvent: boundary.create,
  createPersistedRecurringEvents: boundary.recur,
}));

const CROPPED_COVER = "data:image/jpeg;base64,Y3JvcHBlZA==";
vi.mock("../client/src/components/ImageCropDialog", () => ({
  readImageFile: boundary.readImage,
  ImageCropDialog: ({ imageSrc, title, aspect, output, onApply, onCancel }: ComponentProps<typeof ImageCropDialog>) => imageSrc ? (
    <section role="dialog" aria-label={title} data-aspect={aspect} data-output={`${output.width}x${output.height}`}>
      <img src={imageSrc} alt="Uncropped source" />
      <button type="button" onClick={() => onApply(CROPPED_COVER)}>Apply test crop</button>
      <button type="button" onClick={onCancel}>Cancel test crop</button>
    </section>
  ) : null,
}));

import ClubMeetupWizard from "../client/src/components/ClubMeetupWizard";
import { ClubEventTypePicker } from "../client/src/components/club/ClubEventTypePicker";
import { ThemeProvider } from "../client/src/contexts/ThemeContext";

const savedSeed: ClubEvent = {
  id: "server-confirmed-seed",
  clubId: "club-1",
  title: "Canonical server title",
  startAt: "2027-02-10T19:00:00.000Z",
  creatorId: "owner-1",
  creatorName: "Club Director",
  coverImageUrl: "https://example.test/managed-cover.jpg",
  isPublished: true,
  eventType: "casual",
  recurrence: "weekly",
  createdAt: "2027-01-01T00:00:00.000Z",
  updatedAt: "2027-01-01T00:00:00.000Z",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function button(name: string | RegExp) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

function expectCalledOnce(mock: ReturnType<typeof vi.fn>, ...args: unknown[]) {
  expect(mock).toHaveBeenCalledTimes(1);
  expect(mock).toHaveBeenCalledWith(...args);
}

function change(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

// Both responsive navigations exist in jsdom, which does not apply Tailwind's
// breakpoints. Inspect one complete navigation rather than assuming CSS visibility.
function stepButtons() {
  return within(screen.getAllByRole("navigation", { name: "Event setup steps" })[0]).getAllByRole<HTMLButtonElement>("button");
}

async function focusedHeading(name: string) {
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name })));
}

async function renderWizard(theme: "light" | "dark" = "light") {
  const onCreated = vi.fn();
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(
    <ThemeProvider defaultTheme={theme}>
      <ClubMeetupWizard clubId="club-1" clubName="Downtown Chess" userId="owner-1" displayName="Club Director" clubAccent="#123456" onCreated={onCreated} onClose={onClose} />
    </ThemeProvider>,
  );
  await focusedHeading("Build your meetup page");
  return { onCreated, onClose, user };
}

async function toSchedule() {
  change(/Event title/, "  Thursday Open Play  ");
  fireEvent.click(button("Continue"));
  await focusedHeading("Set the date & place");
  change(/^Date \(/, "2027-02-10");
}

async function toReview(frequency?: "One-time" | "Every two weeks" | "Monthly") {
  await toSchedule();
  if (frequency) fireEvent.click(button(frequency));
  fireEvent.click(button("Continue"));
  await focusedHeading("Review your meetup");
}

beforeEach(() => {
  vi.clearAllMocks();
  boundary.create.mockReset().mockResolvedValue(savedSeed);
  boundary.recur.mockReset().mockResolvedValue([]);
  boundary.readImage.mockReset().mockResolvedValue("data:image/png;base64,c291cmNl");
});

afterEach(() => {
  cleanup();
});

describe("supported club event chooser", () => {
  it.each([
    ["Club Meetup", "meetup"],
    ["Club Tournament", "tournament"],
  ] as const)("offers only the two supported choices and closes before opening %s", async (title, selected) => {
    const calls: string[] = [];
    render(
      <ThemeProvider>
        <ClubEventTypePicker clubName="Downtown Chess" onClose={() => calls.push("close")} onOpenMeetupWizard={() => calls.push("meetup")} onOpenTournamentWizard={() => calls.push("tournament")} />
      </ThemeProvider>,
    );
    const dialog = screen.getByRole("dialog", { name: "What are you hosting?" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const choices = within(dialog).getAllByRole("heading", { level: 3 });
    expect(choices.map((heading) => heading.textContent)).toEqual(["Club Meetup", "Club Tournament"]);
    expect(within(dialog).queryByText(/Puzzle Relay/i)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /relay/i })).toBeNull();
    await userEvent.setup().click(button(new RegExp(`^${title}`)));
    expect(calls).toEqual(["close", selected]);
    expect(boundary.create).not.toHaveBeenCalled();
  });
});

describe("guided club meetup creation", () => {
  it("keeps an empty title on details with linked inline validation and field focus", async () => {
    await renderWizard();
    change(/Event title/, "   ");
    fireEvent.click(button("Continue"));
    const title = screen.getByLabelText(/Event title/);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toMatch(/title before continuing/i);
    expect(title.getAttribute("aria-invalid")).toBe("true");
    expect(title.getAttribute("aria-describedby")).toBe(alert.id);
    expect(document.activeElement).toBe(title);
    expect(screen.getByRole("heading", { name: "Build your meetup page" })).toBeTruthy();
    expect(boundary.create).not.toHaveBeenCalled();
  });

  it("uses three steps, blocks forward jumps and retains details, schedule and cadence through Back and earlier-step navigation", async () => {
    await renderWizard("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(stepButtons().map((step) => step.textContent?.replace(/^\d/, ""))).toEqual(["Event details", "Date & place", "Review & publish"]);
    expect(stepButtons().map((step) => step.disabled)).toEqual([false, true, true]);
    expect(stepButtons()[0].getAttribute("aria-current")).toBe("step");
    fireEvent.click(stepButtons()[2]);
    expect(screen.queryByRole("heading", { name: "Review your meetup" })).toBeNull();
    change(/Description/, "Bring a board.");
    await toSchedule();
    expect(stepButtons().map((step) => step.disabled)).toEqual([false, false, true]);
    expect(button("Weekly").getAttribute("aria-pressed")).toBe("true");
    expect(["One-time", "Weekly", "Every two weeks", "Monthly"].map((name) => button(name).textContent)).toEqual(["One-time", "Weekly", "Every two weeks", "Monthly"]);
    change(/Start time/, "18:30");
    change(/End time/, "20:45");
    change(/Venue/, "Chess Lounge");
    change(/Address/, "123 Main St");
    fireEvent.click(button("Every two weeks"));
    fireEvent.click(button("Continue"));
    await focusedHeading("Review your meetup");
    const preview = screen.getByRole("article", { name: "Meetup preview" });
    expect(preview.textContent).toContain("Every two weeks");
    expect(preview.textContent).toContain("12 additional dates, two weeks apart");
    expect(stepButtons().every((step) => !step.disabled)).toBe(true);
    fireEvent.click(button("Back"));
    await focusedHeading("Set the date & place");
    expect((screen.getByLabelText(/^Date \(/) as HTMLInputElement).value).toBe("2027-02-10");
    expect((screen.getByLabelText(/Start time/) as HTMLInputElement).value).toBe("18:30");
    expect((screen.getByLabelText(/End time/) as HTMLInputElement).value).toBe("20:45");
    expect((screen.getByLabelText(/Venue/) as HTMLInputElement).value).toBe("Chess Lounge");
    expect((screen.getByLabelText(/Address/) as HTMLInputElement).value).toBe("123 Main St");
    expect(button("Every two weeks").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(stepButtons()[0]);
    await focusedHeading("Build your meetup page");
    expect((screen.getByLabelText(/Event title/) as HTMLInputElement).value).toBe("  Thursday Open Play  ");
    expect((screen.getByLabelText(/Description/) as HTMLTextAreaElement).value).toBe("Bring a board.");
    expect(boundary.create).not.toHaveBeenCalled();
  });

  it("never creates from Enter, form submission or either unfinished step", async () => {
    const { user, onCreated } = await renderWizard();
    const title = screen.getByLabelText(/Event title/);
    await user.type(title, "Thursday Open Play{Enter}");
    expect(boundary.create).not.toHaveBeenCalled();
    // A browser may implicitly submit on Enter. Exercise the submit path
    // explicitly too, because jsdom does not implement every implicit action.
    if (screen.queryByLabelText(/Event title/)) {
      fireEvent.submit(title.closest("form")!);
    }
    await focusedHeading("Set the date & place");
    expect(boundary.create).not.toHaveBeenCalled();
    change(/^Date \(/, "2027-02-10");
    const venue = screen.getByLabelText(/Venue/);
    await user.type(venue, "Lounge{Enter}");
    if (screen.queryByLabelText(/Venue/)) fireEvent.submit(venue.closest("form")!);
    await focusedHeading("Review your meetup");
    expect(boundary.create).not.toHaveBeenCalled();
    const form = screen.getByRole("article", { name: "Meetup preview" }).closest("form")!;
    fireEvent.submit(form);
    await user.keyboard("{Enter}");
    expect(boundary.create).not.toHaveBeenCalled();
    expect(boundary.recur).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    expect(button("Publish series").type).toBe("button");
  });

  it.each([
    [/^Date \(/, "", /valid meetup date/i],
    [/Start time/, "", /valid start time/i],
    [/End time/, "19:00", /end time after the start/i],
  ] as const)("prevents review for invalid %s and focuses its inline error", async (label, value, message) => {
    await renderWizard();
    await toSchedule();
    change(label, value);
    fireEvent.click(button("Continue"));
    const field = screen.getByLabelText(label);
    expect(screen.getByRole("heading", { name: "Set the date & place" })).toBeTruthy();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const error = document.getElementById(field.getAttribute("aria-describedby")!);
    expect(error?.getAttribute("role")).toBe("alert");
    expect(error?.textContent).toMatch(message);
    expect(document.activeElement).toBe(field);
    if (label.source === "End time") {
      change(label, "18:00");
      fireEvent.click(button("Continue"));
      expect(screen.getByRole("alert").textContent).toMatch(message);
    }
    expect(boundary.create).not.toHaveBeenCalled();
  });

  it("accepts no end time and publishes exactly one trimmed one-time payload only on explicit activation, returning the canonical row", async () => {
    const { user, onCreated } = await renderWizard();
    change(/Description/, "  Casual chess for everyone.  ");
    await toSchedule();
    change(/End time/, "");
    change(/Venue/, "  Chess Lounge  ");
    change(/Address/, "  123 Main St  ");
    fireEvent.click(button("One-time"));
    fireEvent.click(button("Continue"));
    await focusedHeading("Review your meetup");
    expect(screen.getByRole("article", { name: "Meetup preview" }).textContent).toContain("One-time");
    expect(boundary.create).not.toHaveBeenCalled();
    await user.click(button("Publish meetup"));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expectCalledOnce(boundary.create, {
      clubId: "club-1", title: "Thursday Open Play", description: "Casual chess for everyone.",
      startAt: new Date("2027-02-10T19:00").toISOString(), endAt: undefined,
      venue: "Chess Lounge", address: "123 Main St", creatorId: "owner-1", creatorName: "Club Director",
      accentColor: "#123456", isPublished: true, eventType: "casual", recurrence: "none", coverImageUrl: undefined,
    });
    expect(onCreated.mock.calls[0][0]).toBe(savedSeed);
    expect(boundary.recur).not.toHaveBeenCalled();
    await user.click(button("Publish meetup"));
    expect(boundary.create).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it.each([
    [undefined, "weekly", "12 additional dates, one week apart"],
    ["Monthly", "monthly", "6 additional dates, one month apart"],
  ] as const)("preserves %s cadence and waits for the canonical seed before creating repeat dates", async (choice, cadence, reviewText) => {
    const seedRequest = deferred<ClubEvent>();
    const repeatRequest = deferred<ClubEvent[]>();
    boundary.create.mockReturnValueOnce(seedRequest.promise);
    boundary.recur.mockReturnValueOnce(repeatRequest.promise);
    const { onCreated } = await renderWizard();
    await toReview(choice);
    expect(screen.getByRole("article", { name: "Meetup preview" }).textContent).toContain(reviewText);
    fireEvent.click(button("Publish series"));
    expect(boundary.create).toHaveBeenCalledTimes(1);
    expect(boundary.create.mock.calls[0][0].recurrence).toBe(cadence);
    expect(boundary.recur).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    await act(async () => seedRequest.resolve(savedSeed));
    expectCalledOnce(boundary.recur, savedSeed, cadence);
    expect(boundary.recur.mock.calls[0][0]).toBe(savedSeed);
    expect(onCreated).not.toHaveBeenCalled();
    expect(button("Publishing…").disabled).toBe(true);
    await act(async () => repeatRequest.resolve([]));
    expectCalledOnce(onCreated, savedSeed);
  });

  it("keeps a failed publication on review with its details and a working retry", async () => {
    boundary.create.mockRejectedValueOnce(new Error("The club could not confirm this meetup. Please retry."));
    const { onCreated } = await renderWizard();
    await toReview("One-time");
    fireEvent.click(button("Publish meetup"));
    const error = await screen.findByRole("alert");
    expect(error.textContent).toContain("Please retry");
    expect(screen.getByRole("heading", { name: "Review your meetup" })).toBeTruthy();
    expect(screen.getByRole("article", { name: "Meetup preview" }).textContent).toContain("Thursday Open Play");
    expect(button("Publish meetup").disabled).toBe(false);
    expect(onCreated).not.toHaveBeenCalled();
    expect(boundary.recur).not.toHaveBeenCalled();
    fireEvent.click(button("Publish meetup"));
    await waitFor(() => expectCalledOnce(onCreated, savedSeed));
    expect(boundary.create).toHaveBeenCalledTimes(2);
    expect(boundary.create.mock.calls[1]).toEqual(boundary.create.mock.calls[0]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("guards duplicate clicks and disables navigation, edit, close and publish controls throughout an in-flight publication", async () => {
    const pending = deferred<ClubEvent>();
    boundary.create.mockReturnValueOnce(pending.promise);
    const { user, onCreated, onClose } = await renderWizard();
    await toReview("One-time");
    const publish = button("Publish meetup");
    // Same-turn clicks exercise the synchronous ref guard before React can
    // re-render the button as disabled.
    act(() => { publish.click(); publish.click(); });
    expect(boundary.create).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBe("true");
    const enabledControls = screen.getAllByRole<HTMLButtonElement>("button")
      .filter((control) => !control.disabled)
      .map((control) => control.getAttribute("aria-label") || control.textContent);
    expect.soft(enabledControls, "All review controls must be disabled while publishing").toEqual([]);
    fireEvent.click(button("Back"));
    fireEvent.click(button("Edit event details"));
    fireEvent.click(button("Close event setup"));
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: "Review your meetup" })).toBeTruthy();
    await act(async () => pending.resolve(savedSeed));
    expectCalledOnce(onCreated, savedSeed);
    expect(boundary.create).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog").getAttribute("aria-busy")).toBe("false");
  });

  it("warns on partial recurrence failure and opens the saved seed without offering a second seed creation", async () => {
    boundary.recur.mockRejectedValueOnce(new Error("A later repeat date failed"));
    const historyBefore = toast.getHistory().length;
    const { onCreated } = await renderWizard();
    await toReview();
    fireEvent.click(button("Publish series"));
    await waitFor(() => expectCalledOnce(onCreated, savedSeed));
    expectCalledOnce(boundary.recur, savedSeed, "weekly");
    const notices = toast.getHistory().slice(historyBefore);
    expect(notices.some((notice) => "type" in notice && notice.type === "warning" && String(notice.title).includes("some repeat dates could not be created"))).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(button("Publish series"));
    expect(boundary.create).toHaveBeenCalledTimes(1);
    expect(boundary.recur).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledTimes(1);
  });

  it("applies only the cropper's accepted cover to preview and persistence, while cancel retains the previous crop", async () => {
    await renderWizard();
    const file = new File(["image bytes"], "cover.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Cover Image Upload"), { target: { files: [file] } });
    const cropper = await screen.findByRole("dialog", { name: "Crop meetup cover" });
    expectCalledOnce(boundary.readImage, file);
    expect(cropper.getAttribute("data-aspect")).toBe(String(16 / 9));
    expect(cropper.getAttribute("data-output")).toBe("1200x675");
    expect(screen.queryByAltText("Cover preview")).toBeNull();
    fireEvent.click(button("Apply test crop"));
    expect(screen.queryByRole("dialog", { name: "Crop meetup cover" })).toBeNull();
    expect(screen.getByAltText("Cover preview").getAttribute("src")).toBe(CROPPED_COVER);
    fireEvent.change(screen.getByLabelText("Cover Image Upload"), { target: { files: [file] } });
    await screen.findByRole("dialog", { name: "Crop meetup cover" });
    fireEvent.click(button("Cancel test crop"));
    expect(screen.getByAltText("Cover preview").getAttribute("src")).toBe(CROPPED_COVER);
    await toReview("One-time");
    expect(screen.getByAltText("Meetup cover").getAttribute("src")).toBe(CROPPED_COVER);
    expect(boundary.create).not.toHaveBeenCalled();
    fireEvent.click(button("Publish meetup"));
    await waitFor(() => expect(boundary.create).toHaveBeenCalledTimes(1));
    expect(boundary.create.mock.calls[0][0].coverImageUrl).toBe(CROPPED_COVER);
  });
});
