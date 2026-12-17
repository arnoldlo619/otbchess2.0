// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LandingIntegrationVideo } from "@/components/LandingIntegrationVideo";

const SOURCE = "/videos/chess-hero-text-loop.mp4";
let intersect: (entries: Partial<IntersectionObserverEntry>[]) => void;
let motion: MediaQueryList;
let disconnect: ReturnType<typeof vi.fn>;
let play: ReturnType<typeof vi.spyOn>;
let pause: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: typeof intersect) { intersect = callback; }
    observe() {}
    disconnect() { disconnect(); }
  });
  motion = Object.assign(new EventTarget(), { matches: false }) as MediaQueryList;
  vi.stubGlobal("matchMedia", vi.fn(() => motion));
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(isDark = true) {
  const view = render(<LandingIntegrationVideo src={SOURCE} isDark={isDark} />);
  const video = screen.getByTestId("integration-background-video") as HTMLVideoElement;
  const poster = screen.getByTestId("integration-video-poster");
  return { ...view, video, poster };
}

function visible(value = true) {
  act(() => intersect([{ isIntersecting: value }]));
}

describe("landing integration background playback", () => {
  it("defers loading until visible and only reveals actual playing frames", () => {
    const { video, poster } = setup();
    expect(video.hasAttribute("src")).toBe(false);
    expect(video.preload).toBe("none");
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.tabIndex).toBe(-1);
    expect(video.getAttribute("aria-hidden")).toBe("true");
    expect(poster.getAttribute("src")).toBe("/videos/chess-integration-poster.webp");
    visible();
    expect(video.getAttribute("src")).toBe(SOURCE);
    expect(play).toHaveBeenCalled();
    fireEvent.loadedData(video);
    expect(video.style.opacity).toBe("0");
    expect(poster.style.opacity).toBe("0.42");
    fireEvent.playing(video);
    expect(video.style.opacity).toBe("0.62");
    expect(poster.style.opacity).toBe("0.16");
    fireEvent.waiting(video);
    expect(video.style.opacity).toBe("0");
    expect(poster.style.opacity).toBe("0.42");
  });

  it("pauses offscreen and resumes on return without replacing the source", () => {
    const { video } = setup(false);
    visible();
    fireEvent.playing(video);
    expect(video.style.opacity).toBe("0.55");
    visible(false);
    expect(pause).toHaveBeenCalled();
    expect(video.style.opacity).toBe("0");
    const calls = play.mock.calls.length;
    visible();
    expect(play.mock.calls.length).toBeGreaterThan(calls);
    expect(video.getAttribute("src")).toBe(SOURCE);
  });

  it("keeps reduced-motion users on the local still and handles preference changes", () => {
    Object.defineProperty(motion, "matches", { value: true, configurable: true });
    const { video, poster } = setup();
    visible();
    expect(video.hasAttribute("src")).toBe(false);
    expect(play).not.toHaveBeenCalled();
    expect(poster.style.opacity).toBe("0.42");
    Object.defineProperty(motion, "matches", { value: false, configurable: true });
    act(() => motion.dispatchEvent(new Event("change")));
    expect(play).toHaveBeenCalled();
    fireEvent.playing(video);
    Object.defineProperty(motion, "matches", { value: true, configurable: true });
    act(() => motion.dispatchEvent(new Event("change")));
    expect(video.style.opacity).toBe("0");
    expect(pause).toHaveBeenCalled();
  });

  it("retains the poster when autoplay is rejected", async () => {
    play.mockRejectedValue(new DOMException("Autoplay blocked", "NotAllowedError"));
    const { video, poster } = setup();
    await act(async () => intersect([{ isIntersecting: true }]));
    expect(video.style.opacity).toBe("0");
    expect(poster.style.opacity).toBe("0.42");
  });

  it("hides failed media and does not retry it on repeated viewport entries", () => {
    const { video, poster } = setup();
    visible();
    fireEvent.playing(video);
    fireEvent.error(video);
    expect(video.style.opacity).toBe("0");
    expect(poster.style.opacity).toBe("0.42");
    const calls = play.mock.calls.length;
    visible(false);
    visible();
    expect(play.mock.calls.length).toBe(calls);
  });

  it("pauses hidden documents and removes observers/listeners on unmount", () => {
    const { video, unmount } = setup();
    visible();
    fireEvent.playing(video);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fireEvent(document, new Event("visibilitychange"));
    expect(video.style.opacity).toBe("0");
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    fireEvent(document, new Event("visibilitychange"));
    const calls = play.mock.calls.length;
    unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    fireEvent(document, new Event("visibilitychange"));
    act(() => motion.dispatchEvent(new Event("change")));
    expect(play.mock.calls.length).toBe(calls);
  });
});
