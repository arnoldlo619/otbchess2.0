// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const lookupChessComMock = vi.hoisted(() => vi.fn());
const createPlayerMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/playerLookup", () => ({
  lookupChessCom: lookupChessComMock,
  createChessComTournamentPlayer: createPlayerMock,
}));

import { PreStartPlayerLookup } from "../client/src/components/tournament/PreStartPlayerLookup";

const lookupResult = {
  name: "Hikaru Nakamura",
  username: "hikaru",
  elo: 2811,
  rapid: 2811,
  blitz: 3168,
  country: "US",
  title: "GM",
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PreStartPlayerLookup", () => {
  it("presents Add player as a section heading while retaining its associated input label", () => {
    render(<PreStartPlayerLookup isDark={false} existingUsernames={[]} onAdd={vi.fn()} />);
    const heading = screen.getByRole("heading", { name: "Add player", level: 2 });
    const input = screen.getByRole("textbox", { name: "Add player" });
    expect(heading.querySelector("label")?.htmlFor).toBe(input.id);
    expect(heading.className).toContain("text-lg");
    expect(screen.getByRole("form", { name: "Add a player from Chess.com" }).contains(heading)).toBe(true);
  });

  it("places a non-submitting alternate action alongside the heading", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    render(<PreStartPlayerLookup isDark={false} existingUsernames={[]} onAdd={vi.fn()}
      headerAction={<button type="button" onClick={onOpen}>Other methods</button>} />);
    const heading = screen.getByRole("heading", { name: "Add player", level: 2 });
    const action = screen.getByRole("button", { name: "Other methods" });
    expect(heading.parentElement?.contains(action)).toBe(true);
    await user.type(screen.getByRole("textbox", { name: "Add player" }), "hikaru");
    await user.click(action);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(lookupChessComMock).not.toHaveBeenCalled();
  });

  it("looks up a Chess.com user and adds the rating-aware roster record after confirmation", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    const player = { id: "hikaru-player", name: "Hikaru Nakamura", username: "hikaru", elo: 3168 };
    lookupChessComMock.mockResolvedValue(lookupResult);
    createPlayerMock.mockReturnValue(player);

    render(
      <PreStartPlayerLookup
        isDark
        existingUsernames={[]}
        ratingType="blitz"
        onAdd={onAdd}
      />,
    );

    await user.type(screen.getByRole("textbox", { name: "Add player" }), "hikaru");
    await user.click(screen.getByRole("button", { name: "Look up" }));

    expect(await screen.findByText("Hikaru Nakamura")).toBeTruthy();
    expect(screen.getByText("R 2811")).toBeTruthy();
    expect(screen.getByText("B 3168")).toBeTruthy();
    expect(lookupChessComMock).toHaveBeenCalledWith("hikaru");
    expect(onAdd).not.toHaveBeenCalled();
    const confirm = screen.getByRole("button", { name: "Add to roster" });
    expect(confirm.closest("[data-director-prestart-player-match]")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Look up" })).toBeTruthy();

    await user.click(confirm);
    expect(createPlayerMock).toHaveBeenCalledWith(lookupResult, "blitz");
    expect(onAdd).toHaveBeenCalledWith(player);
    expect(onAdd).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Add to roster" })).toBeNull();
    expect((screen.getByRole("textbox", { name: "Add player" }) as HTMLInputElement).value).toBe("");
  });

  it("keeps Look up separate from confirmation and supports Enter to confirm", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    lookupChessComMock.mockResolvedValue(lookupResult);
    render(<PreStartPlayerLookup isDark={false} existingUsernames={[]} onAdd={onAdd} />);
    const input = screen.getByRole("textbox", { name: "Add player" });
    await user.type(input, "hikaru{Enter}");
    expect(await screen.findByRole("button", { name: "Add to roster" })).toBeTruthy();
    expect(onAdd).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByRole("button", { name: "Add to roster" })).toBeTruthy();
    expect(onAdd).not.toHaveBeenCalled();
    expect(lookupChessComMock).toHaveBeenCalledTimes(2);
    await user.click(input);
    await user.keyboard("{Enter}");
    expect(onAdd).toHaveBeenCalledOnce();
  });

  it("removes the confirmation when the username changes", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    lookupChessComMock.mockResolvedValue(lookupResult);
    render(<PreStartPlayerLookup isDark={false} existingUsernames={[]} onAdd={onAdd} />);
    const input = screen.getByRole("textbox", { name: "Add player" });
    await user.type(input, "hikaru");
    await user.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByRole("button", { name: "Add to roster" })).toBeTruthy();
    await user.type(input, "x");
    expect(screen.queryByRole("button", { name: "Add to roster" })).toBeNull();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("stops duplicate registration before it calls the profile service", async () => {
    const user = userEvent.setup();

    render(
      <PreStartPlayerLookup
        isDark={false}
        existingUsernames={["Hikaru"]}
        onAdd={vi.fn()}
      />,
    );

    await user.type(screen.getByRole("textbox", { name: "Add player" }), "hikaru");
    await user.click(screen.getByRole("button", { name: "Look up" }));

    expect((await screen.findByRole("alert")).textContent).toContain("This player is already registered.");
    expect(lookupChessComMock).not.toHaveBeenCalled();
  });

  it("reports failed profile lookups without leaving a stale add action", async () => {
    const user = userEvent.setup();
    lookupChessComMock.mockRejectedValue(new Error("Player not found on chess.com"));

    render(<PreStartPlayerLookup isDark existingUsernames={[]} onAdd={vi.fn()} />);

    await user.type(screen.getByRole("textbox", { name: "Add player" }), "missing-player");
    await user.click(screen.getByRole("button", { name: "Look up" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Player not found on chess.com");
    expect(screen.queryByRole("button", { name: "Add to roster" })).toBeNull();
  });
});
