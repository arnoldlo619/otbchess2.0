// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Wrench } from "lucide-react";
import type { ComponentProps, HTMLAttributes, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnimeNavBar } from "../client/src/components/ui/anime-navbar";

// Keep real DOM/events, but expose shared-layout targets and spring settings
// without depending on animation frames or jsdom's absent layout measurements.
vi.mock("framer-motion", async () => {
  const React = await import("react");
  type MotionProps = HTMLAttributes<HTMLElement> & {
    layoutId?: string;
    initial?: unknown;
    animate?: unknown;
    exit?: unknown;
    transition?: unknown;
    src?: string;
    alt?: string;
  };
  const motionElement = (tag: "div" | "span" | "img") => {
    const Component = React.forwardRef<HTMLElement, MotionProps>(
      ({ layoutId, initial, animate, exit, transition, ...props }, ref) => {
        void initial;
        void animate;
        void exit;
        return React.createElement(tag, {
          ...props,
          ref,
          "data-motion-layout-id": layoutId,
          "data-motion-transition": transition ? JSON.stringify(transition) : undefined,
        });
      },
    );
    Component.displayName = `MockMotion.${tag}`;
    return Component;
  };
  return {
    motion: { div: motionElement("div"), span: motionElement("span"), img: motionElement("img") },
    AnimatePresence: ({ children }: { children: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});

const observers: TestIntersectionObserver[] = [];

class TestIntersectionObserver {
  target: Element | null = null;
  observe = vi.fn((target: Element) => { this.target = target; });
  disconnect = vi.fn();

  constructor(private callback: IntersectionObserverCallback) {
    observers.push(this);
  }

  emit(isIntersecting: boolean) {
    if (!this.target) throw new Error("Cannot emit before a section is observed");
    this.callback(
      [{ target: this.target, isIntersecting } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

type NavbarProps = ComponentProps<typeof AnimeNavBar>;
const tabNames = ["Tournaments", "Tools", "Clubs"] as const;
const items: NavbarProps["items"] = tabNames.map((name) => ({
  name,
  url: `#${name.toLowerCase()}`,
  sectionId: name.toLowerCase(),
  icon: Wrench,
}));

function renderNavbar(overrides: Partial<NavbarProps> = {}) {
  const props: NavbarProps = { items, onActiveChange: vi.fn(), ...overrides };
  return {
    ...render(
      <>
        {tabNames.map((name) => <section key={name} id={name.toLowerCase()} />)}
        <AnimeNavBar {...props} />
      </>,
    ),
    props,
  };
}

function getTab(name: string) {
  const role = name === "Tools" && screen.queryByRole("button", { name: /Tools/ })
    ? "button" : "link";
  return screen.getByRole(role, { name: new RegExp(name) });
}

function expectSynchronizedHighlight(container: HTMLElement, name: string, isDark = true) {
  expect(container.querySelectorAll('[data-motion-layout-id="anime-mascot"]')).toHaveLength(1);
  expect(container.querySelectorAll('[data-motion-layout-id="expanded-pill"]')).toHaveLength(1);
  expect(container.querySelectorAll('img[alt="OTB!!"]')).toHaveLength(1);

  for (const tabName of tabNames) {
    const tab = getTab(tabName);
    const highlighted = tabName === name;
    const mascot = tab.querySelector('[data-motion-layout-id="anime-mascot"]');
    const pill = tab.querySelector<HTMLElement>('[data-motion-layout-id="expanded-pill"]');
    const iconWrapper = tab.querySelector("svg")?.parentElement;

    expect(Boolean(mascot)).toBe(highlighted);
    expect(Boolean(pill)).toBe(highlighted);
    expect(Boolean(tab.querySelector('img[alt="OTB!!"]'))).toBe(highlighted);
    // These are the actual four green-glow layers, not synthetic mock markers.
    expect(tab.querySelectorAll(".blur-md, .blur-xl, .blur-2xl, .blur-3xl")).toHaveLength(highlighted ? 4 : 0);
    expect(tab.classList.contains(isDark ? "text-white" : "text-[#12372A]")).toBe(highlighted);
    expect(tab.classList.contains(isDark ? "text-white/60" : "text-[#436850]")).toBe(!highlighted);
    expect(iconWrapper).toBeTruthy();
    expect(iconWrapper?.style.filter).toEqual(highlighted ? expect.stringContaining("drop-shadow(") : "none");

    if (highlighted) {
      const spring = { type: "spring", stiffness: 300, damping: 30 };
      expect(JSON.parse(mascot?.getAttribute("data-motion-transition") ?? "null")).toEqual(spring);
      expect(JSON.parse(pill?.getAttribute("data-motion-transition") ?? "null")).toEqual(spring);
      expect(pill?.getAttribute("style")).toContain("linear-gradient");
      expect(pill?.style.borderWidth).toBe("1px");
      expect(pill?.style.borderStyle).toBe("solid");
    }
  }
}

function emitSection(name: string, isIntersecting = true) {
  const observer = observers.find((candidate) => candidate.target?.id === name.toLowerCase());
  expect(observer).toBeTruthy();
  act(() => observer?.emit(isIntersecting));
}

beforeEach(() => {
  observers.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("IntersectionObserver", TestIntersectionObserver);
  vi.stubGlobal("innerWidth", 1280);
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AnimeNavBar synchronized mascot and visual highlight", () => {
  it.each([undefined, "Tournaments"])("initializes both visuals on Tournaments with defaultActive=%s", (defaultActive) => {
    const { container, props } = renderNavbar({ defaultActive });

    expectSynchronizedHighlight(container, "Tournaments");
    expect(getTab("Tournaments").getAttribute("aria-current")).toBe("true");
    expect(getTab("Tools").hasAttribute("aria-current")).toBe(false);
    expect(props.onActiveChange).not.toHaveBeenCalled();
  });

  it.each([true, false])("moves the mascot, border, glow, text and icon to hovered Tools in dark=%s", (isDark) => {
    const { container, props } = renderNavbar({ isDark });

    fireEvent.mouseEnter(getTab("Tools"));

    expectSynchronizedHighlight(container, "Tools", isDark);
    expect(getTab("Tools").querySelector<HTMLImageElement>("img")?.style.filter).toContain("0.90");
    // Hover is visual emphasis, not active navigation or a callback.
    expect(getTab("Tournaments").getAttribute("aria-current")).toBe("true");
    expect(getTab("Tools").hasAttribute("aria-current")).toBe(false);
    expect(props.onActiveChange).not.toHaveBeenCalled();
  });

  it("retains both visuals on Tools after mouseleave and the hover-close delay", () => {
    const { container, props } = renderNavbar();
    const tools = getTab("Tools");
    fireEvent.mouseEnter(tools);
    fireEvent.mouseLeave(tools);

    expectSynchronizedHighlight(container, "Tools");
    act(() => vi.advanceTimersByTime(121));

    expectSynchronizedHighlight(container, "Tools");
    expect(tools.querySelector<HTMLImageElement>("img")?.style.filter).toContain("0.55");
    expect(getTab("Tournaments").getAttribute("aria-current")).toBe("true");
    expect(props.onActiveChange).not.toHaveBeenCalled();
  });

  it("keeps a single coherent target through rapid hover changes and stale close timers", () => {
    const { container, props } = renderNavbar();
    let previous = getTab("Tournaments");

    for (const name of ["Tools", "Clubs", "Tournaments", "Tools"]) {
      fireEvent.mouseLeave(previous);
      act(() => vi.advanceTimersByTime(30));
      const next = getTab(name);
      fireEvent.mouseEnter(next);
      expectSynchronizedHighlight(container, name);
      act(() => vi.advanceTimersByTime(121));
      expectSynchronizedHighlight(container, name);
      expect(next.querySelector<HTMLImageElement>("img")?.style.filter).toContain("0.90");
      previous = next;
    }
    expect(props.onActiveChange).not.toHaveBeenCalled();
  });

  it("moves both visuals with keyboard focus without changing the active tab or callback", () => {
    const { container, props } = renderNavbar();

    for (const name of ["Tools", "Clubs"]) {
      const tab = getTab(name);
      act(() => tab.focus());
      expect(document.activeElement).toBe(tab);
      expectSynchronizedHighlight(container, name);
      expect(tab.hasAttribute("aria-current")).toBe(false);
      expect(getTab("Tournaments").getAttribute("aria-current")).toBe("true");
    }
    expect(props.onActiveChange).not.toHaveBeenCalled();
  });

  it("preserves click callbacks and active semantics while moving both visuals to the clicked tab", () => {
    const onClick = vi.fn();
    const { container, props } = renderNavbar({
      items: items.map((item) => item.name === "Tools" ? { ...item, onClick } : item),
    });
    fireEvent.mouseEnter(getTab("Clubs"));
    fireEvent.click(getTab("Tools"));

    expectSynchronizedHighlight(container, "Tools");
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0][0].defaultPrevented).toBe(true);
    expect(props.onActiveChange).toHaveBeenCalledTimes(1);
    expect(props.onActiveChange).toHaveBeenCalledWith("Tools");
    expect(getTab("Tools").getAttribute("aria-current")).toBe("true");
    expect(getTab("Tournaments").hasAttribute("aria-current")).toBe(false);
  });

  it("moves both visuals and active semantics when an observed section becomes visible", () => {
    const { container, props } = renderNavbar();
    expect(observers).toHaveLength(3);
    fireEvent.mouseEnter(getTab("Tools"));

    emitSection("Clubs", false);
    expectSynchronizedHighlight(container, "Tools");
    expect(props.onActiveChange).not.toHaveBeenCalled();

    emitSection("Clubs");
    expectSynchronizedHighlight(container, "Clubs");
    expect(getTab("Clubs").getAttribute("aria-current")).toBe("true");
    expect(getTab("Tournaments").hasAttribute("aria-current")).toBe(false);
    expect(props.onActiveChange).toHaveBeenCalledTimes(1);
    expect(props.onActiveChange).toHaveBeenCalledWith("Clubs");
  });

  it("preserves the click override until its timeout before accepting observed section changes", () => {
    const { container, props } = renderNavbar();
    fireEvent.click(getTab("Tools"));
    emitSection("Clubs");
    expectSynchronizedHighlight(container, "Tools");
    expect(props.onActiveChange).toHaveBeenCalledTimes(1);
    expect(props.onActiveChange).toHaveBeenCalledWith("Tools");

    act(() => vi.advanceTimersByTime(1501));
    emitSection("Clubs");
    expectSynchronizedHighlight(container, "Clubs");
    expect(props.onActiveChange).toHaveBeenCalledTimes(2);
    expect(props.onActiveChange).toHaveBeenLastCalledWith("Clubs");
  });

  it("preserves the Tools dropdown across the pointer gap and retains both visuals after it closes", () => {
    const { container, props } = renderNavbar({
      items: items.map((item) => item.name === "Tools" ? {
        ...item,
        dropdown: <div role="menu" aria-label="Tool shortcuts"><a role="menuitem" href="#analysis">Analysis board</a></div>,
      } : item),
    });
    const tools = getTab("Tools");
    fireEvent.mouseEnter(tools);
    const menu = screen.getByRole("menu", { name: "Tool shortcuts" });
    const panel = menu.parentElement!;
    expectSynchronizedHighlight(container, "Tools");

    fireEvent.mouseLeave(tools, { relatedTarget: document.body });
    act(() => vi.advanceTimersByTime(60));
    fireEvent.mouseEnter(panel, { relatedTarget: document.body });
    act(() => vi.advanceTimersByTime(200));
    expect(screen.getByRole("menu", { name: "Tool shortcuts" })).toBe(menu);
    expectSynchronizedHighlight(container, "Tools");

    fireEvent.mouseLeave(panel, { relatedTarget: document.body });
    act(() => vi.advanceTimersByTime(121));
    expect(screen.queryByRole("menu", { name: "Tool shortcuts" })).toBeNull();
    expectSynchronizedHighlight(container, "Tools");
    expect(getTab("Tournaments").getAttribute("aria-current")).toBe("true");
    expect(props.onActiveChange).not.toHaveBeenCalled();
  });
});
