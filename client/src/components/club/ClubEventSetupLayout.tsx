import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft, Check, X } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { useAccessibleOverlay } from "@/hooks/useAccessibleOverlay";

interface Props {
  clubName: string;
  title: string;
  description: string;
  eventTitle?: string;
  steps?: readonly string[];
  activeStep?: number;
  onStepChange?: (step: number) => void;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
  actions?: ReactNode;
}

export function ClubEventSetupLayout({
  clubName,
  title,
  description,
  eventTitle,
  steps,
  activeStep = 0,
  onStepChange,
  onClose,
  busy = false,
  children,
  actions,
}: Props) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useAccessibleOverlay({
    open: true,
    onClose: () => {
      if (!busy) onClose();
    },
    containerRef: dialogRef,
    initialFocusRef: headingRef,
  });
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      contentRef.current?.scrollTo?.({ top: 0 });
      headingRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeStep]);

  const border = isDark ? "border-white/10" : "border-[#d8e2da]";
  const muted = isDark ? "text-[#b4c6b9]" : "text-[#506357]";
  const navigation = steps && (
    <nav aria-label="Event setup steps">
      <ol className="grid grid-cols-3 gap-1 lg:grid-cols-1 lg:gap-3">
        {steps.map((label, index) => (
          <li key={label}>
            <button
              type="button"
              disabled={busy || index > activeStep}
              aria-current={index === activeStep ? "step" : undefined}
              onClick={() => onStepChange?.(index)}
              className={`flex min-h-14 w-full items-center gap-2 rounded-xl px-2 py-3 text-left text-sm font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#578366] disabled:cursor-default lg:gap-3 lg:px-3 lg:text-base ${index === activeStep ? (isDark ? "bg-[#213d2b] text-white" : "bg-[#e5eee7] text-[#183f2b]") : index < activeStep ? (isDark ? "text-[#d2dfd5] hover:bg-white/5" : "text-[#304f3c] hover:bg-black/5") : muted}`}
            >
              <span
                aria-hidden="true"
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs lg:h-7 lg:w-7 ${index === activeStep ? "border-[#578366] bg-[#3d694c] text-white" : border}`}
              >
                {index < activeStep ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  index + 1
                )}
              </span>
              <span>{label}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="club-event-setup-title"
      aria-describedby="club-event-setup-description"
      aria-busy={busy}
      tabIndex={-1}
      data-testid="club-event-setup"
      className={`fixed inset-0 z-[200] flex flex-col overflow-hidden ${isDark ? "bg-[#0b1710] text-[#f4f7f4]" : "bg-[#f7f9f6] text-[#163626]"}`}
    >
      <header
        className={`flex shrink-0 items-center justify-between gap-4 border-b px-5 py-3 sm:px-8 ${border} ${isDark ? "bg-[#0e1c13]" : "bg-white"}`}
      >
        <div className="flex min-w-0 items-center gap-4">
          <img
            src="/brand/otb-retro-cream-green-wordmark.webp"
            alt="OTB Chess"
            className="h-10 w-auto shrink-0 object-contain"
          />
          <span
            className={`hidden border-l pl-4 text-base font-semibold sm:block ${border}`}
          >
            Create event
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Close event setup"
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#578366] disabled:opacity-50 ${isDark ? "hover:bg-white/10" : ""}`}
        >
          <X className="h-5 w-5" />
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside
          aria-label="Event setup overview"
          className={`hidden w-72 shrink-0 flex-col border-r px-6 py-7 lg:flex ${border} ${isDark ? "bg-[#101f16]" : "bg-white"}`}
        >
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className={`mb-8 flex min-h-11 items-center gap-2 self-start rounded-lg px-1 text-base font-medium ${muted} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#578366] disabled:opacity-50`}
          >
            <ArrowLeft className="h-4 w-4" /> Back to events
          </button>
          <p className={`break-words text-sm font-medium ${muted}`}>
            {clubName}
          </p>
          <p
            className="mt-2 break-words text-xl font-semibold leading-snug"
            style={{ fontFamily: "'Clash Display', sans-serif" }}
          >
            {eventTitle?.trim() || "Your next club event"}
          </p>
          <p className={`mt-2 text-sm ${muted}`}>Not published</p>
          <div className="mt-8">
            {navigation || (
              <p className={`text-base leading-relaxed ${muted}`}>
                Choose an event type, add the details, then review before
                publishing.
              </p>
            )}
          </div>
          <p className={`mt-auto pt-8 text-sm leading-relaxed ${muted}`}>
            Your event stays within {clubName}.
          </p>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {steps && (
            <div className={`shrink-0 border-b px-3 py-2 lg:hidden ${border}`}>
              {navigation}
            </div>
          )}
          <div
            ref={contentRef}
            data-testid="event-setup-content"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            <main className="mx-auto w-full max-w-4xl px-5 py-7 sm:px-10 sm:py-10 lg:px-12 lg:py-12">
              <p className={`mb-3 text-sm font-medium lg:hidden ${muted}`}>
                {clubName}
              </p>
              <h2
                ref={headingRef}
                id="club-event-setup-title"
                tabIndex={-1}
                className="text-3xl font-bold leading-tight tracking-tight outline-none sm:text-4xl"
                style={{ fontFamily: "'Clash Display', sans-serif" }}
              >
                {title}
              </h2>
              <p
                id="club-event-setup-description"
                className={`mt-3 max-w-2xl text-base leading-relaxed sm:text-lg ${muted}`}
              >
                {description}
              </p>
              <div className="mt-8 sm:mt-10">{children}</div>
            </main>
          </div>
          {actions && (
            <footer
              className={`shrink-0 border-t px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-10 lg:px-12 ${border} ${isDark ? "bg-[#0e1c13]" : "bg-white"}`}
            >
              <div className="mx-auto flex w-full max-w-[50rem] items-center justify-between gap-3">
                {actions}
              </div>
            </footer>
          )}
        </div>
      </div>
    </div>
  );
}
