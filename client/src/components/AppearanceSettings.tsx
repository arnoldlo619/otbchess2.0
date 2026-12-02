import { useId } from "react";
import { Moon } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";

/** Personal browser preference; deliberately separate from club settings writes. */
export function AppearanceSettings() {
  const { theme, toggleTheme, switchable } = useTheme();
  const id = useId();
  const isDark = theme === "dark";
  const disabled = !switchable || !toggleTheme;

  return (
    <section
      aria-labelledby={`${id}-heading`}
      data-testid="appearance-settings"
      className={`rounded-2xl border p-5 shadow-sm ${
        isDark
          ? "border-[#345442] bg-[#10251b] text-white"
          : "border-[#ADBC9F] bg-white text-[#12372A]"
      }`}
    >
      <h3 id={`${id}-heading`} className="text-xs font-bold uppercase tracking-widest">
        Appearance
      </h3>
      <p
        id={`${id}-description`}
        className={`mt-2 text-sm leading-relaxed ${isDark ? "text-[#cbd5c9]" : "text-[#436850]"}`}
      >
        Dark mode changes your personal viewing preference across the app, not your
        club's appearance. Your preference is saved on this browser.
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={isDark}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-description`}
        disabled={disabled}
        onClick={() => toggleTheme?.()}
        className={`mt-4 flex min-h-12 w-full touch-manipulation items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors duration-200 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed ${
          isDark
            ? "enabled:hover:bg-[#1d392a] focus-visible:ring-[#86efac] focus-visible:ring-offset-[#10251b]"
            : "enabled:hover:bg-[#f0f5ed] focus-visible:ring-[#166534] focus-visible:ring-offset-white"
        } ${disabled ? "" : "cursor-pointer"}`}
      >
        <span className="flex min-w-0 items-center gap-3">
          <Moon aria-hidden="true" className="h-5 w-5 shrink-0" />
          <span id={`${id}-label`} className="text-sm font-semibold">Dark mode</span>
        </span>
        <span aria-hidden="true" className="flex shrink-0 items-center gap-3">
          <span className="text-xs font-semibold">{isDark ? "On" : "Off"}</span>
          <span
            className={`flex h-7 w-12 items-center rounded-full p-1 ${
              isDark ? "bg-[#86efac]" : "bg-[#64748b]"
            } ${disabled ? "opacity-50" : ""}`}
          >
            <span
              className={`h-5 w-5 rounded-full shadow-sm transition-transform duration-200 motion-reduce:transition-none ${
                isDark ? "translate-x-5 bg-[#12372A]" : "translate-x-0 bg-white"
              }`}
            />
          </span>
        </span>
      </button>
      {disabled && (
        <p className={`mt-2 text-sm ${isDark ? "text-[#cbd5c9]" : "text-[#436850]"}`}>
          Appearance switching is unavailable in this view.
        </p>
      )}
    </section>
  );
}
