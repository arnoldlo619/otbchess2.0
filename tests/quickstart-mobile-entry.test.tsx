// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { InstallBanner } from "../client/src/components/InstallBanner";
import { QrScanner } from "../client/src/components/QrScanner";

const mocks = vi.hoisted(() => ({ route: "/join", decode: vi.fn(), install: vi.fn(), overlay: vi.fn(), frame: undefined as FrameRequestCallback | undefined }));
vi.mock("wouter", () => ({ useLocation: () => [mocks.route, vi.fn()] }));
vi.mock("../client/src/hooks/usePwaInstall", () => ({ usePwaInstall: () => ({ showBanner: true, platform: "ios", promptInstall: mocks.install, dismissBanner: vi.fn() }) }));
vi.mock("../client/src/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("../client/src/hooks/useAccessibleOverlay", () => ({ useAccessibleOverlay: mocks.overlay }));
vi.mock("jsqr", () => ({ default: mocks.decode }));

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
beforeEach(() => { mocks.route = "/join"; mocks.decode.mockReset(); mocks.install.mockClear(); mocks.overlay.mockClear(); mocks.frame = undefined; });

describe("join install suppression", () => {
  it.each(["/join", "/join/AB-CD_E7", "/join/otb2026"])("never paints the eligible install banner on %s", route => {
    mocks.route = route;
    render(<InstallBanner />);
    expect(screen.queryByLabelText("Install OTB Chess app")).toBeNull();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(mocks.install).not.toHaveBeenCalled();
  });
  it("keeps other routes eligible and closes an existing sheet when entering Join", async () => {
    mocks.route = "/tournament/private/play";
    const { rerender } = render(<InstallBanner />);
    fireEvent.click(screen.getByRole("button", { name: "Show install instructions for iOS" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    mocks.route = "/join/AB-CD_E7";
    rerender(<InstallBanner />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(mocks.overlay.mock.calls.at(-1)?.[0].open).toBe(false);
    mocks.route = "/tournament/private/play";
    rerender(<InstallBanner />);
    await waitFor(() => expect(screen.getByRole("complementary")).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("camera fallback and shared QR parser", () => {
  it("keeps manual entry available after camera denial", async () => {
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn().mockRejectedValue(new Error("denied")) } });
    const close = vi.fn();
    render(<QrScanner isDark={false} onScan={vi.fn()} onClose={close} />);
    await screen.findByText("Camera unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Enter code manually", exact: true }));
    expect(close).toHaveBeenCalledOnce();
  });
  it("rejects foreign QR URLs, then emits the full punctuated code through onScan", async () => {
    const stop = vi.fn();
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] }) } });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(4);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(16), width: 2, height: 2 }) } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { mocks.frame = callback; return 1; });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    mocks.decode.mockReturnValue({ data: "https://foreign.example/join/AB-CD_E7" });
    const onScan = vi.fn();
    render(<QrScanner isDark onScan={onScan} onClose={vi.fn()} />);
    await waitFor(() => expect(mocks.frame).toBeTypeOf("function"));
    act(() => { mocks.frame?.(0); });
    expect(onScan).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("not a ChessOTB tournament invite");
    mocks.decode.mockReturnValue({ data: " https://chessotb.club/join/AB-CD_E7?t=legacy " });
    act(() => { mocks.frame?.(1); });
    expect(onScan).toHaveBeenCalledOnce();
    expect(onScan).toHaveBeenCalledWith("AB-CD_E7");
    expect(stop).toHaveBeenCalledOnce();
  });
});
