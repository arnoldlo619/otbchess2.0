import { beforeEach, describe, expect, it, vi } from "vitest";
import { acknowledgeRegistration, getOrCreateRegistrationAttempt, getRegistration, getRegistrationAttempt, saveRegistrationAttempt, startAnotherRegistration } from "../client/src/lib/registrationStore";
import type { Player } from "../client/src/lib/tournamentData";
const storage = new Map<string, string>();
const memory = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) };
beforeEach(() => { storage.clear(); vi.stubGlobal("localStorage", memory); });
const player: Player = { id: "original-id", username: "original-manual", name: "Alex Same", elo: 1600, country: "", points: 0, wins: 0, draws: 0, losses: 0, buchholz: 0, colorHistory: [], ratingSource: "manual", manualPairingRating: 1600 };

describe("event-scoped durable registration identity", () => {
  it("reuses the same request key, player ID and manual handle across invite aliases", () => {
    const first = getOrCreateRegistrationAttempt("canonical-event", "AB-CD_E7");
    const alias = getOrCreateRegistrationAttempt("canonical-event", "event-slug");
    expect(alias).toEqual(first);
    expect(getRegistrationAttempt("canonical-event")).toEqual(first);
    expect(getOrCreateRegistrationAttempt("another-event", "AB-CD_E7").registrationKey).not.toBe(first.registrationKey);
  });
  it("stores original pending intent without creating a successful registration", () => {
    const attempt = { ...getOrCreateRegistrationAttempt("event", "invite"), player };
    saveRegistrationAttempt(attempt);
    expect(getRegistrationAttempt("event")).toEqual(attempt);
    expect(getRegistration("event")).toBeNull();
    expect(() => startAnotherRegistration("event", "invite")).toThrow("pending registration");
  });
  it("persists canonical saved player and Checked in status then permits a separate same-name participant", () => {
    const attempt = { ...getOrCreateRegistrationAttempt("event", "invite"), player };
    saveRegistrationAttempt(attempt);
    const canonical = { ...player, id: "saved-server-id", username: "manual-server-handle" };
    acknowledgeRegistration(attempt, { player: canonical, registrationStatus: "checked_in", alreadyRegistered: true, nextAction: "view_my_board" }, "Private preview");
    expect(getRegistration("event")).toMatchObject({ playerId: "saved-server-id", username: "manual-server-handle", registrationStatus: "checked_in", nextAction: "view_my_board" });
    const second = startAnotherRegistration("event", "invite");
    expect(second.registrationKey).not.toBe(attempt.registrationKey);
    expect(second.playerId).not.toBe(attempt.playerId);
    expect(second.manualUsername).not.toBe(attempt.manualUsername);
    expect(getRegistration("event")?.name).toBe("Alex Same");
  });
  it("fails closed when browser storage is unavailable", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("storage denied"); } });
    expect(() => getOrCreateRegistrationAttempt("event", "invite")).toThrow("storage denied");
  });
  it("detects storage implementations that silently fail to persist", () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => undefined });
    expect(() => getOrCreateRegistrationAttempt("event", "invite")).toThrow("could not be saved");
  });
});
