/*
 * OTB Chess — Tournament Creation Wizard (Full-Screen Redesign)
 *
 * Entry paths are persisted separately from the editable tournament format:
 *   - Quickstart: one setup screen and optional settings, then confirmed sharing
 *                 defaults: Swiss, 5 rounds, 16 players, 10+5, chess.com
 *   - Large Event / Quads: seven focused questions, then confirmed sharing
 *   - Schedule Tournament: full 4-step wizard
 * Creation freezes the identity and payload before authentication or network I/O.
 *
 * Design philosophy:
 *   - Full viewport canvas — no modal chrome, no scroll
 *   - Two-column layout on desktop: left = contextual hero, right = focused inputs
 *   - One primary action per step — no cognitive overload
 *   - Thin top progress bar + minimal step labels
 *   - Smooth horizontal slide transitions between steps
 *   - Consistent with platform design system (green/white, Clash Display, OKLCH)
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { BracketPreview } from "@/components/tournament/BracketPreview";
import { useAuthContext } from "@/context/AuthContext";
import { createPortal } from "react-dom";
import { QRCodeSVG } from "qrcode.react";
import { useConfetti } from "@/hooks/useConfetti";
import { useKeyboardScroll } from "@/hooks/useKeyboardScroll";
import { useSwipeGesture } from "@/hooks/useSwipeGesture";
import { useAccessibleOverlay } from "@/hooks/useAccessibleOverlay";
import { useTheme } from "@/contexts/ThemeContext";
import { toast } from "sonner";
import { nanoid } from "nanoid";
import { useLocation } from "wouter";
import {recommendedRounds, roundsHint} from "@/lib/recommendedRounds";
import { registerTournament, makeSlug, generateDirectorCode, grantDirectorSession, type TournamentConfig } from "@/lib/tournamentRegistry";
import type { DirectorState } from "@/lib/directorState";
import { getQuadSectionPlan } from "@/lib/quads";
import { suggestElimCutoff } from "@/lib/swiss";
import {
  X,
  ChevronRight,
  ChevronLeft,
  Trophy,
  Clock,
  Users,
  MapPin,
  Calendar,
  Link2,
  Check,
  Copy,
  Share2,
  Shuffle,
  BarChart3,
  Zap,
  ArrowRight,
  Shield as _Shield,
  Eye,
  EyeOff as _EyeOff,
  Bolt,
  ChevronDown,
  Tv2,
  ExternalLink,
  Loader2,
  CheckCircle2,
  XCircle,
  Hash,
  Users2,
  Timer,
  Globe,
} from "lucide-react";

import { authFetch } from "@/lib/apiFetch";
import { getFormatConfig, getTournamentFormatLabel } from "@/lib/formatRegistry";
import { apiListMyClubs } from "@/lib/clubsApi";
import type { Club } from "@/lib/clubRegistry";
import { ensureTournamentClubEvent } from "@/lib/clubEventRegistry";
import { DEFAULT_PAYMENT_METHOD_ORDER, type PaymentMethod } from "@/lib/paymentLinks";
import { clearDraft, readDraft, sanitizeDraftUrl, writeDraft } from "@/lib/draftStorage";
import { setTournamentWizardActive } from "@/lib/tournamentWizardActivity";
import { ImageCropDialog, readImageFile } from "@/components/ImageCropDialog";
// ─── Types ────────────────────────────────────────────────────────────────────

type WizardMode = "select" | "quickstart" | "schedule" | "large_event" | "brackets" | "quads";
type WizardEntryMode = Exclude<WizardMode, "select">;
type CreationConfig = TournamentConfig & { entryMode?: WizardEntryMode };
export function tournamentWizardDraftKey(initialClubId?: string | null): string {
  return `otb-tournament-wizard-draft-v1:${initialClubId ?? "standalone"}`;
}

interface TournamentWizardDraft {
  mode: WizardMode;
  entryMode?: WizardEntryMode;
  step: number;
  data: WizardData;
}

interface WizardData {
  /** Entry choice is independent from the editable tournament format. */
  entryMode?: WizardEntryMode;
  tournamentId?: string;
  /** Frozen before the first request; retries must never create a different event. */
  creationConfig?: CreationConfig;
  creationStatus?: "syncing" | "error" | "ready";
  creationError?: string;
  name: string;
  venue: string;
  date: string;
  description: string;
  format: "swiss" | "doubleswiss" | "roundrobin" | "elimination" | "swiss_elim" | "quads";
  /** Selected qualification rounds for swiss_elim; knockout rounds are additional. */
  rounds: number;
  /** Legacy draft mirror only. The selected rounds field is authoritative. */
  swissRounds?: number;
  swissPhaseRounds?: number;
  /** For swiss_elim: number of players to advance to elimination bracket. */
  elimCutoff?: number;
  maxPlayers: number;
  timeBase: number;
  timeIncrement: number;
  timePreset: string;
  ratingSystem: "chess.com" | "lichess" | "fide" | "unrated";
  /** Which chess.com rating category to use for pairings */
  ratingType: "rapid" | "blitz";
  inviteCode: string;
  /** Private director access code shown only to the tournament creator. */
  directorCode: string;
  /** Optional club this tournament is linked to. */
  clubId: string | null;
  /** Display name of the linked club. */
  clubName: string | null;
  /** Optional custom short URL slug chosen by the host, e.g. "ThursdayOTBNight" */
  customSlug: string;
  /** Optional cover image data URL for the tournament hero banner. */
  coverImageUrl: string;
  /** Whether this tournament will be split into rating brackets post-registration. */
  isBracketParent?: boolean;
  /** Optional event-specific payment methods. Prefilled from a linked club when available. */
  paymentVenmo: string;
  paymentCashapp: string;
  paymentPaypal: string;
  paymentVenmoEnabled: boolean;
  paymentCashappEnabled: boolean;
  paymentPaypalEnabled: boolean;
  /** Optional data URLs for event-specific payment QR images. */
  paymentVenmoQrUrl: string;
  paymentCashappQrUrl: string;
  paymentPaypalQrUrl: string;
  /** Optional host-written note displayed to players alongside direct payment methods. */
  paymentInstructions: string;
  /** Host-controlled display order for direct payment methods. */
  paymentMethodOrder: PaymentMethod[];
}

function sanitizeTournamentDraftData(data: WizardData): WizardData {
  return {
    ...data,
    ...(data.format === "swiss_elim" ? { swissRounds: data.rounds } : {}),
    coverImageUrl: sanitizeDraftUrl(data.coverImageUrl) ?? "",
    paymentVenmoQrUrl: sanitizeDraftUrl(data.paymentVenmoQrUrl) ?? "",
    paymentCashappQrUrl: sanitizeDraftUrl(data.paymentCashappQrUrl) ?? "",
    paymentPaypalQrUrl: sanitizeDraftUrl(data.paymentPaypalQrUrl) ?? "",
  };
}

function todayIso(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

const DEFAULT_DATA: WizardData = {
  name: "",
  venue: "",
  date: "",
  description: "",
  format: "swiss",
  rounds: 5,
  maxPlayers: 16,
  timeBase: 10,
  timeIncrement: 5,
  timePreset: "",
  ratingSystem: "chess.com",
  ratingType: "rapid",
  inviteCode: "",
  directorCode: "",
  clubId: null,
  clubName: null,
  customSlug: "",
  coverImageUrl: "",
  isBracketParent: false,
  paymentVenmo: "",
  paymentCashapp: "",
  paymentPaypal: "",
  paymentVenmoEnabled: true,
  paymentCashappEnabled: true,
  paymentPaypalEnabled: true,
  paymentVenmoQrUrl: "",
  paymentCashappQrUrl: "",
  paymentPaypalQrUrl: "",
  paymentInstructions: "",
  paymentMethodOrder: DEFAULT_PAYMENT_METHOD_ORDER,
};

// ─── Schedule steps metadata ──────────────────────────────────────────────────

// Keep the wizard identity aligned with the landing-page header rather than
// falling back to a text treatment or a separate remote thumbnail asset.
const TOURNAMENT_WIZARD_LOGO_URL = "/brand/otb-retro-cream-green-wordmark.webp";

const SCHEDULE_STEPS = [
  {
    id: 0,
    label: "Details",
    icon: Trophy,
    hero: {
      eyebrow: "Step 1 of 4",
      title: "Name your\ntournament",
      body: "Give your event a name players will remember. Add a venue and date so everyone knows where to show up.",
    },
  },
  {
    id: 1,
    label: "Format",
    icon: Shuffle,
    hero: {
      eyebrow: "Step 2 of 4",
      title: "Choose a\nformat",
      body: "Swiss pairs players by score — ideal for large groups. Round Robin has everyone play everyone. Elimination is pure knockout drama.",
    },
  },
  {
    id: 2,
    label: "Time",
    icon: Clock,
    hero: {
      eyebrow: "Step 3 of 4",
      title: "Set the\nclock",
      body: "Pick a time control that fits your venue. Blitz keeps energy high. Rapid gives players room to think. Classical is for the purists.",
    },
  },
  {
    id: 3,
    label: "Share",
    icon: Share2,
    hero: {
      eyebrow: "Step 4 of 4",
      title: "You're\nready!",
      body: "Share the invite link or QR code with your players. They enter their chess.com username and you're off.",
    },
  },
];

// Quickstart hero panel content
const QUICKSTART_HERO = {
  label: "Quickstart",
  icon: Bolt,
  hero: {
    eyebrow: "Quickstart",
    title: "Quick\nsetup",
    body: "Name your event, review the clock, and invite your players.",
  },
};

const ONBOARDING_STEPS = [
  {
    label: "Name",
    hero: { eyebrow: "Tournament setup · 1 of 7", title: "Name your\ntournament", body: "Start with the event players will recognize on their invite, pairings, and standings." },
  },
  {
    label: "Date",
    hero: { eyebrow: "Tournament setup · 2 of 7", title: "When are you\nplaying?", body: "Set the date now so the event and player join page are ready to share." },
  },
  {
    label: "Location",
    hero: { eyebrow: "Tournament setup · 3 of 7", title: "Set the\nlocation", body: "Give players a clear place to arrive. You can also link the event to one of your clubs." },
  },
  {
    label: "Settings",
    hero: { eyebrow: "Tournament setup · 4 of 7", title: "Shape the\ncompetition", body: "Choose the format, number of rounds, and player capacity for the tournament floor." },
  },
  {
    label: "Time control",
    hero: { eyebrow: "Tournament setup · 5 of 7", title: "Set the\nclock", body: "Choose a pace that fits the room and automatically aligns the default rating category." },
  },
  {
    label: "Ratings",
    hero: { eyebrow: "Tournament setup · 6 of 7", title: "Choose a\nrating source", body: "Use the platform and rating category that will make pairings meaningful for your players." },
  },
  {
    label: "Preview",
    hero: { eyebrow: "Tournament setup · 7 of 7", title: "Review the\nstructure", body: "See the tournament plan before creating it and inviting your players to check in." },
  },
] as const;

// ─── Design tokens ────────────────────────────────────────────────────────────

const T = {
  green: "#436850",
  greenDark: "#2A4A32",
  greenBg: "rgba(77,105,64,0.08)",
  greenRing: "rgba(77,105,64,0.25)",
  // light
  lBg: "#FFFFFF",
  lPanel: "#F7F9F6",
  lBorder: "#E5E7EB",
  lBorderFocus: "#436850",
  lText: "#12372A",
  lSub: "#436850",
  lMuted: "#64748B",
  lInput: "#FFFFFF",
  lInputBorder: "#D1D5DB",
  // dark
  dBg: "oklch(0.18 0.05 145)",
  dPanel: "oklch(0.22 0.06 145)",
  dCard: "oklch(0.25 0.07 145)",
  dBorder: "rgba(255,255,255,0.10)",
  dBorderFocus: "#436850",
  dText: "#FFFFFF",
  dSub: "rgba(255,255,255,0.72)",
  dMuted: "rgba(255,255,255,0.52)",
  dInput: "oklch(0.25 0.07 145)",
  dInputBorder: "rgba(255,255,255,0.12)",
};

// ─── Club Link Dropdown ─────────────────────────────────────────────────────

/**
 * Shown in the wizard for signed-in users who own at least one club.
 * Lets them link the new tournament to one of their clubs so it appears
 * on that club's Events page automatically.
 */
function ClubLinkDropdown({
  data,
  onChange,
  isDark,
  ownedClubs,
  loading,
}: {
  data: WizardData;
  onChange: (p: Partial<WizardData>) => void;
  isDark: boolean;
  ownedClubs: Club[];
  loading: boolean;
}) {
  const [open, setOpen] = useState(false);
  const dropRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (dropRef.current && !dropRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  if (!loading && ownedClubs.length === 0) return null;

  const selected = ownedClubs.find((c) => c.id === data.clubId) ?? null;

  const handleSelect = (club: Club | null) => {
    onChange({
      clubId: club?.id ?? null,
      clubName: club?.name ?? null,
    });
    setOpen(false);
  };

  return (
    <div>
      <label
        className="block text-sm font-semibold mb-2"
        style={{ color: isDark ? "rgba(255,255,255,0.80)" : "#374151" }}
      >
        Link to Club
      </label>
      <div className="relative" ref={dropRef}>
        {/* Trigger button */}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="w-full flex items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-all duration-200"
          style={{
            background: isDark ? T.dInput : T.lInput,
            border: `2px solid ${
              open
                ? T.green
                : selected
                ? isDark ? "rgba(77,105,64,0.50)" : "#9DC4A8"
                : isDark ? T.dInputBorder : T.lInputBorder
            }`,
          }}
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" style={{ color: isDark ? T.dMuted : T.lMuted }} />
          ) : selected ? (
            <>
              {selected.avatarUrl ? (
                <img loading="lazy" decoding="async" src={selected.avatarUrl} alt="" className="w-6 h-6 rounded-full object-cover flex-shrink-0" />
              ) : (
                <div
                  className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold text-white"
                  style={{ background: selected.accentColor || T.green }}
                >
                  {selected.name.charAt(0).toUpperCase()}
                </div>
              )}
              <span className="flex-1 text-sm font-semibold truncate" style={{ color: isDark ? T.dText : T.lText }}>
                {selected.name}
              </span>
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" style={{ color: T.green }} />
            </>
          ) : (
            <>
              <div
                className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ background: isDark ? "rgba(255,255,255,0.08)" : "rgba(77,105,64,0.10)" }}
              >
                <Link2 className="w-3.5 h-3.5" style={{ color: isDark ? T.dMuted : T.lSub }} />
              </div>
              <span className="flex-1 text-sm" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                No club linked
              </span>
            </>
          )}
          <ChevronDown
            className="w-4 h-4 flex-shrink-0 transition-transform duration-200"
            style={{
              color: isDark ? T.dMuted : T.lMuted,
              transform: open ? "rotate(180deg)" : "rotate(0deg)",
            }}
          />
        </button>

        {/* Dropdown panel */}
        {open && (
          <div
            className="absolute z-50 left-0 right-0 mt-1.5 rounded-2xl border overflow-hidden shadow-xl"
            style={{
              background: isDark ? T.dPanel : "#FFFFFF",
              border: `1.5px solid ${isDark ? "rgba(255,255,255,0.12)" : "#E5E7EB"}`,
              boxShadow: isDark
                ? "0 8px 32px rgba(0,0,0,0.50)"
                : "0 8px 32px rgba(0,0,0,0.12)",
            }}
          >
            {/* None option */}
            <button
              type="button"
              onClick={() => handleSelect(null)}
              className="w-full flex items-center gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-black/5"
              style={{
                background: !selected ? (isDark ? "rgba(77,105,64,0.12)" : "rgba(77,105,64,0.06)") : "transparent",
              }}
            >
              <div
                className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0"
                style={{ background: isDark ? "rgba(255,255,255,0.08)" : "rgba(77,105,64,0.10)" }}
              >
                <XCircle className="w-3.5 h-3.5" style={{ color: isDark ? T.dMuted : T.lMuted }} />
              </div>
              <span className="text-sm" style={{ color: isDark ? T.dSub : T.lSub }}>No club linked</span>
              {!selected && <Check className="w-3.5 h-3.5 ml-auto" style={{ color: T.green }} />}
            </button>

            {/* Owned clubs */}
            {ownedClubs.map((club) => (
              <button
                key={club.id}
                type="button"
                onClick={() => handleSelect(club)}
                className="w-full flex items-center gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-black/5"
                style={{
                  background:
                    data.clubId === club.id
                      ? isDark ? "rgba(77,105,64,0.15)" : "rgba(77,105,64,0.08)"
                      : "transparent",
                }}
              >
                {club.avatarUrl ? (
                  <img loading="lazy" decoding="async" src={club.avatarUrl} alt="" className="w-6 h-6 rounded-full object-cover flex-shrink-0" />
                ) : (
                  <div
                    className="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold text-white"
                    style={{ background: club.accentColor || T.green }}
                  >
                    {club.name.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate" style={{ color: isDark ? T.dText : T.lText }}>
                    {club.name}
                  </p>
                  {club.location && (
                    <p className="text-xs truncate" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                      {club.location}
                    </p>
                  )}
                </div>
                {data.clubId === club.id && (
                  <Check className="w-3.5 h-3.5 flex-shrink-0" style={{ color: T.green }} />
                )}
              </button>
            ))}
          </div>
        )}
      </div>
      {/* Helper text */}
      <p className="mt-1.5 text-xs" style={{ color: isDark ? T.dMuted : T.lMuted }}>
        {selected
          ? `This tournament will appear on the ${selected.name} events page.`
          : "Link this tournament to one of your clubs so it shows up on the club's events page."}
      </p>
    </div>
  );
}

// ─── Progress Bar ─────────────────────────────────────────────────────────────

function ProgressBar({ step, total, isDark }: { step: number; total: number; isDark: boolean }) {
  return (
    <div className="absolute top-0 left-0 right-0 h-[3px] flex gap-[2px]" style={{ zIndex: 10 }}>
      {Array.from({ length: total }).map((_, i) => (
        <div
          key={i}
          className="flex-1 transition-all duration-500"
          style={{
            background:
              i < step
                ? T.green
                : i === step
                ? `linear-gradient(90deg, ${T.green} 0%, ${isDark ? "rgba(255,255,255,0.12)" : "#E5E7EB"} 100%)`
                : isDark
                ? "rgba(255,255,255,0.10)"
                : "#E5E7EB",
            opacity: i <= step ? 1 : 0.5,
          }}
        />
      ))}
    </div>
  );
}

// ─── Hero Panel (left column) ─────────────────────────────────────────────────

function HeroPanel({
  step,
  isDark,
  mode,
  format,
  onClose,
  onboardingStep,
  onboardingTotal,
}: {
  step: number;
  isDark: boolean;
  mode: "quickstart" | "schedule" | "large_event" | "brackets" | "quads";
  format?: string;
  onClose?: () => void;
  onboardingStep?: { label: string; hero: { eyebrow: string; title: string; body: string } };
  onboardingTotal?: number;
}) {
  // For quickstart mode, use format-aware copy from FORMAT_REGISTRY
  const formatConfig = format ? getFormatConfig(format) : null;
  const quickstartHero = formatConfig
    ? {
        ...QUICKSTART_HERO,
        hero: {
          eyebrow: "Quickstart",
          title: formatConfig.wizardHeroTitle,
          body: QUICKSTART_HERO.hero.body,
        },
      }
    : QUICKSTART_HERO;
  const s = onboardingStep ?? (mode === "quickstart" ? quickstartHero : SCHEDULE_STEPS[step]);

  const dots = onboardingTotal ?? (mode === "quickstart" ? 2 : SCHEDULE_STEPS.length);
  const activeDot = onboardingStep ? step : mode === "quickstart" ? 1 : step;

  return (
    <div
      className="relative flex flex-col justify-between h-full px-10 py-12 xl:px-14 xl:py-14 overflow-hidden"
      style={{
        background: isDark
          ? "oklch(0.20 0.08 145)"
          : "linear-gradient(145deg, #1A3A22 0%, #2A5535 60%, #436850 100%)",
      }}
    >
      {/* Subtle chess-board texture overlay */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage: `repeating-conic-gradient(rgba(255,255,255,0.025) 0% 25%, transparent 0% 50%)`,
          backgroundSize: "40px 40px",
        }}
      />

      {/* Logo mark — clickable to close wizard */}
      <button
        onClick={onClose}
        className="relative flex items-center cursor-pointer group"
        aria-label="Close wizard and return to home"
        style={{ background: "none", border: "none", padding: 0 }}
      >
        <img
          src={TOURNAMENT_WIZARD_LOGO_URL}
          alt="OTB Chess"
          style={{
            height: 42,
            width: "auto",
            objectFit: "contain",
            filter: "brightness(0) invert(1) opacity(0.94)",
            transition: "transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1), opacity 0.2s ease",
          }}
          className="group-hover:scale-110 group-hover:opacity-100"
        />
      </button>

      {/* Step content */}
      <div className="relative" key={`${mode}-${step}`} style={{ animation: `heroIn 0.45s cubic-bezier(0.22,1,0.36,1) both` }}>
        <p className="text-sm font-semibold tracking-widest uppercase text-white/70 mb-5">
          {s.hero.eyebrow}
        </p>
        <div className="mb-7">
          <h2
            className="text-[2.75rem] xl:text-5xl font-bold text-white leading-[1.04]"
            style={{ fontFamily: "'Clash Display', sans-serif", whiteSpace: "pre-line" }}
          >
            {s.hero.title}
          </h2>
        </div>
        <p className="text-white/82 text-base xl:text-[17px] leading-relaxed max-w-sm">{s.hero.body}</p>
      </div>

      {/* Step dots */}
      <div className="relative flex items-center gap-2">
        {Array.from({ length: dots }).map((_, i) => (
          <div
            key={i}
            className="rounded-full transition-all duration-400"
            style={{
              width: i === activeDot ? 20 : 6,
              height: 6,
              background: i === activeDot ? "#FFFFFF" : "rgba(255,255,255,0.25)",
            }}
          />
        ))}
      </div>
    </div>
  );
}

// ─── Input primitives ─────────────────────────────────────────────────────────

function Label({ children, hint, isDark }: { children: React.ReactNode; hint?: string; isDark: boolean }) {
  return (
    <div className="flex items-baseline gap-2 mb-3 lg:mb-5">
      <label className="text-base lg:text-xl font-semibold" style={{ color: isDark ? "rgba(255,255,255,0.90)" : "#1F2937" }}>
        {children}
      </label>
      {hint && (
        <span className="text-sm lg:text-base" style={{ color: isDark ? T.dMuted : T.lMuted }}>
          {hint}
        </span>
      )}
    </div>
  );
}

function TextInput({
  value,
  onChange,
  placeholder,
  type = "text",
  icon: Icon,
  autoFocus,
  isDark,
  large,
  onKeyDown,
  ariaLabel,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  type?: string;
  icon?: React.ElementType;
  autoFocus?: boolean;
  isDark: boolean;
  large?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  ariaLabel?: string;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const hoverBorder = isDark ? "rgba(255,255,255,0.28)" : "#9CA3AF";
  const idleBorder = isDark ? T.dInputBorder : T.lInputBorder;
  const borderColor = focused ? T.green : hovered ? hoverBorder : idleBorder;
  const boxShadow = focused
    ? `0 0 0 3px ${T.greenRing}, 0 2px 8px rgba(67,104,80,0.12)`
    : hovered
    ? `0 1px 4px rgba(0,0,0,0.08)`
    : "none";
  return (
    <div className="relative">
      {Icon && (
        <Icon
          className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none"
          style={{
            color: focused ? T.green : isDark ? T.dMuted : T.lMuted,
            transition: "color 0.18s ease",
          }}
        />
      )}
      <input
        aria-label={ariaLabel ?? placeholder}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoFocus={autoFocus}
        className="w-full rounded-2xl border outline-none"
        style={{
          padding: large
            ? "18px 20px 18px 56px"
            : Icon
            ? "clamp(16px, 1.8vw, 18px) 18px clamp(16px, 1.8vw, 18px) 52px"
            : "clamp(16px, 1.8vw, 18px) 20px",
          fontSize: large ? "clamp(22px, 2vw, 26px)" : "clamp(16px, 1.2vw, 18px)",
          fontWeight: large ? 600 : 400,
          background: isDark ? T.dInput : T.lInput,
          border: `2px solid ${borderColor}`,
          boxShadow,
          color: isDark ? T.dText : T.lText,
          lineHeight: "1.5",
          transition: "border-color 0.18s ease, box-shadow 0.22s ease, background 0.18s ease",
        }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); setHovered(false); }}
      />
    </div>
  );
}

function TextArea({
  value,
  onChange,
  placeholder,
  isDark,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  isDark: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const hoverBorder = isDark ? "rgba(255,255,255,0.28)" : "#9CA3AF";
  const idleBorder = isDark ? T.dInputBorder : T.lInputBorder;
  const borderColor = focused ? T.green : hovered ? hoverBorder : idleBorder;
  const boxShadow = focused
    ? `0 0 0 3px ${T.greenRing}, 0 2px 8px rgba(67,104,80,0.12)`
    : hovered
    ? `0 1px 4px rgba(0,0,0,0.08)`
    : "none";
  return (
    <textarea
      aria-label={placeholder ?? "Additional tournament information"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={3}
      className="w-full rounded-2xl border outline-none resize-none"
      style={{
        padding: "16px 20px",
        fontSize: 17,
        lineHeight: "1.6",
        background: isDark ? T.dInput : T.lInput,
        border: `2px solid ${borderColor}`,
        boxShadow,
        color: isDark ? T.dText : T.lText,
        transition: "border-color 0.18s ease, box-shadow 0.22s ease",
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => { setFocused(false); setHovered(false); }}
    />
  );
}

// ─── Mode Selection Screen ────────────────────────────────────────────────────

type TournamentFormatMode = "quickstart" | "schedule" | "large_event" | "quads";

const FORMAT_CARD_IMAGES = [
  "/manus-storage/quickstart_fabb5e03.png",
  "/manus-storage/quads_e9f0eb03.png",
  "/manus-storage/large-event_3f6a565e.png",
  "/manus-storage/schedule_485beed2.png",
];

interface TournamentFormatCardProps {
  mode: TournamentFormatMode;
  title: string;
  description: string;
  badge: string;
  number: string;
  imageSrc: string;
  meta: string;
  isSelected: boolean;
  onSelect: (mode: TournamentFormatMode) => void;
}

function TournamentFormatCard({
  mode,
  title,
  description,
  badge,
  number,
  imageSrc,
  meta,
  isSelected,
  onSelect,
}: TournamentFormatCardProps) {
  const [imageReady, setImageReady] = useState(false);

  return (
    <button
      type="button"
      onClick={() => onSelect(mode)}
      aria-pressed={isSelected}
      aria-label={`${title}. ${description}`}
      className="group relative flex flex-col items-start overflow-hidden rounded-[16px] border text-left transition-[transform,box-shadow,border-color] duration-500 ease-out hover:-translate-y-1.5 active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#71dc8a] focus-visible:ring-offset-2 focus-visible:ring-offset-[#173321] sm:rounded-[20px] motion-reduce:hover:translate-y-0"
      style={{
        background: "linear-gradient(145deg, oklch(0.245 0.055 145) 0%, oklch(0.205 0.045 145) 100%)",
        borderColor: isSelected ? "rgba(113,220,138,0.88)" : "rgba(219,255,226,0.16)",
        touchAction: "manipulation",
        boxShadow: isSelected ? "0 0 0 1px rgba(113,220,138,0.30), 0 10px 30px rgba(2,24,13,0.40)" : "0 2px 14px rgba(2,24,13,0.30)",
      }}
      onMouseEnter={(e) => { if (!isSelected) (e.currentTarget as HTMLButtonElement).style.boxShadow = "0 10px 30px rgba(2,24,13,0.48)"; }}
      onMouseLeave={(e) => { if (!isSelected) (e.currentTarget as HTMLButtonElement).style.boxShadow = "0 2px 14px rgba(2,24,13,0.30)"; }}
    >
      {isSelected && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 rounded-[inherit] border-2 border-[#5cd57a]/80 animate-[formatSelectionGlow_1.6s_ease-in-out_infinite] motion-reduce:animate-none"
        />
      )}
      {/* Header: badge + number */}
      <div className="flex w-full items-center justify-between px-4 pt-4 sm:px-5 sm:pt-5">
        <span
          className="rounded-[4px] border px-2 py-0.5 text-[9px] font-black uppercase tracking-[0.12em] sm:px-2.5 sm:text-[10px]"
          style={{ color: "#9AE6A8", borderColor: "rgba(154,230,168,0.46)", background: "rgba(113,220,138,0.10)" }}
        >
          {badge}
        </span>
        <span className="flex items-center gap-2 font-mono text-xs font-bold tracking-[0.2em] text-white/60">{isSelected && <Check aria-hidden="true" className="h-5 w-5 text-[#9AE6A8]" />}{number}</span>
      </div>

      {/* Title + subtitle */}
      <div className="w-full px-4 pt-2 sm:px-5 sm:pt-3">
        <h3 className="text-[22px] font-black leading-[0.98] tracking-[-0.04em] text-white sm:text-[28px]" style={{ fontFamily: "'Clash Display', sans-serif" }}>
          {title}
        </h3>
        <p className="mt-1 text-[13px] leading-relaxed text-white/74 sm:text-sm">{description}</p>
      </div>

      {/* Separator */}
      <div className="w-full px-4 sm:px-5"><div className="mt-2 border-t border-white/12 sm:mt-3" /></div>

      {/* Illustration */}
      <div className="w-full flex-1 px-4 pt-3 pb-0 sm:px-5 sm:pt-4">
        <div className="relative w-full overflow-hidden rounded-[10px] bg-[oklch(0.17_0.035_145)] ring-1 ring-inset ring-white/10 sm:rounded-[14px]" style={{ aspectRatio: "3 / 2" }}>
          <div
            aria-hidden="true"
            className="format-image-placeholder absolute inset-0 bg-[linear-gradient(110deg,rgba(255,255,255,0.08),rgba(255,255,255,0.38),rgba(255,255,255,0.08))] bg-[length:200%_100%] motion-safe:animate-[formatImagePlaceholder_1.3s_ease-in-out_infinite]"
            style={{ opacity: imageReady ? 0 : 1, transition: "opacity 220ms ease" }}
          />
          <img
            src={imageSrc}
            alt=""
            aria-hidden="true"
            loading="eager"
            decoding="async"
            fetchPriority="high"
            onLoad={() => setImageReady(true)}
            className="absolute inset-0 h-full w-full object-contain transition-[opacity,transform] duration-500 ease-out group-hover:scale-[1.02] motion-reduce:group-hover:scale-100"
            style={{ opacity: imageReady ? 1 : 0 }}
          />
        </div>
      </div>

      {/* Footer: meta + arrow */}
      <div className="flex w-full items-center justify-between px-4 py-3 sm:px-5 sm:py-4">
        <span className="text-[11px] font-semibold text-white/70 sm:text-xs">{meta}</span>
        <ArrowRight className="h-4 w-4 text-[#9AE6A8]/78 transition-transform duration-300 group-hover:translate-x-1 sm:h-5 sm:w-5" />
      </div>
    </button>
  );
}

function ModeSelect({
  isDark,
  onSelect,
  onClose,
}: {
  isDark: boolean;
  onSelect: (mode: TournamentFormatMode) => void;
  onClose: () => void;
}) {
  const [selectedMode, setSelectedMode] = useState<TournamentFormatMode | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useAccessibleOverlay({
    open: true,
    onClose,
    containerRef: dialogRef,
    initialFocusRef: closeButtonRef,
  });

  useEffect(() => {
    for (const imageSrc of FORMAT_CARD_IMAGES) {
      const image = new Image();
      image.decoding = "async";
      image.src = imageSrc;
      void image.decode?.().catch(() => undefined);
    }
  }, []);

  const handleSelect = (mode: TournamentFormatMode) => {
    if (selectedMode) return;
    setSelectedMode(mode);
    window.setTimeout(() => onSelect(mode), 220);
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="tournament-format-title"
      tabIndex={-1}
      className="fixed inset-0 z-[200] flex flex-col overflow-y-auto"
      style={{
        background: isDark
          ? "oklch(0.14 0.04 145)"
          : "linear-gradient(145deg, #1A3A22 0%, #2A5535 60%, #436850 100%)",
        animation: "wizardFadeIn 0.3s ease both",
        overscrollBehavior: "contain",
        WebkitOverflowScrolling: "touch",
        touchAction: "pan-y",
      }}
    >
      {/* Chess-board texture */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage: `repeating-conic-gradient(rgba(255,255,255,0.025) 0% 25%, transparent 0% 50%)`,
          backgroundSize: "40px 40px",
        }}
      />

      {/* Close button — fixed position so it always floats above scrollable content */}
      <button
        ref={closeButtonRef}
        onClick={onClose}
        className="fixed right-4 w-12 h-12 rounded-full flex items-center justify-center transition-colors"
        style={{
          top: "max(1rem, env(safe-area-inset-top))",
          zIndex: 210,
          background: "rgba(255,255,255,0.10)",
          color: "rgba(255,255,255,0.70)",
          touchAction: "manipulation",
          WebkitTapHighlightColor: "transparent",
        }}
        onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,255,255,0.18)"; }}
        onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "rgba(255,255,255,0.10)"; }}
        aria-label="Close wizard"
      >
        <X className="w-5 h-5" />
      </button>

      {/* Content */}
      <div className="relative mx-auto flex w-full max-w-5xl flex-col items-center gap-6 px-4 pb-[calc(2rem+env(safe-area-inset-bottom))] sm:gap-8 sm:px-10 sm:pb-16" style={{ paddingTop: "max(4rem, calc(env(safe-area-inset-top) + 3.5rem))" }}>
        {/* Logo */}
        <img
          src="/brand/otb-retro-cream-green-wordmark.webp"
          alt="OTB!!"
          style={{ height: 56, width: "auto", objectFit: "contain" }}
        />

        {/* Headline */}
        <div className="text-center">
          <h2
            id="tournament-format-title"
            className="text-2xl sm:text-5xl font-black text-white leading-tight mb-2 sm:mb-3"
            style={{ fontFamily: "'Clash Display', sans-serif" }}
          >
            Create a Tournament
          </h2>
          <p className="px-4 text-sm leading-relaxed text-white/78 sm:px-0 sm:text-base" style={{ marginTop: "-0.25rem" }}>Choose a format to get started.</p>
        </div>

        {/* Format cards: screenshot evidence stays visually quiet until a hover or keyboard focus asks for detail. */}
        <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-6 lg:max-w-5xl">
          <TournamentFormatCard
            mode="quickstart"
            title="Quickstart"
            description="Quick setup"
            badge="Recommended"
            number="01"
            imageSrc="/manus-storage/quickstart_fabb5e03.png"
            meta="Fastest setup"
            isSelected={selectedMode === "quickstart"}
            onSelect={handleSelect}
          />
          <TournamentFormatCard
            mode="quads"
            title="Quads"
            description="Four-player rating groups"
            badge="Club favorite"
            number="02"
            imageSrc="/manus-storage/quads_e9f0eb03.png"
            meta="Three fixed rounds"
            isSelected={selectedMode === "quads"}
            onSelect={handleSelect}
          />
          <TournamentFormatCard
            mode="large_event"
            title="Large Event"
            description="Swiss rounds to a seeded finish"
            badge="Tournament scale"
            number="03"
            imageSrc="/manus-storage/large-event_3f6a565e.png"
            meta="Built for 30–100 players"
            isSelected={selectedMode === "large_event"}
            onSelect={handleSelect}
          />
          <TournamentFormatCard
            mode="schedule"
            title="Schedule"
            description="Configure every detail"
            badge="Full control"
            number="04"
            imageSrc="/manus-storage/schedule_485beed2.png"
            meta="Formats, rounds and timing"
            isSelected={selectedMode === "schedule"}
            onSelect={handleSelect}
          />
        </div>
      </div>
    </div>
  );
}

// ─── Legacy Quickstart Form (inactive; retained while schedule internals remain reusable) ───

function QuickstartForm({
  data,
  onChange,
  isDark,
  onSubmit,
  ownedClubs,
  loadingClubs,
}: {
  data: WizardData;
  onChange: (p: Partial<WizardData>) => void;
  isDark: boolean;
  /** Called when the user presses Enter in a text field and the form is valid. */
  onSubmit?: () => void;
  ownedClubs: Club[];
  loadingClubs: boolean;
}) {
  // Smart Defaults toggle — OFF by default, user opts in
  const [smartDefaults, setSmartDefaults] = useState(false);
  // inline pickers inside the settings card
  type InlinePicker = "rounds" | "cap" | "time" | "format" | null;
  const [inlinePicker, setInlinePicker] = useState<InlinePicker>("time");
  const toggleInline = (p: InlinePicker) =>
    setInlinePicker((prev) => (prev === p ? null : p));
  // two-level time control picker: first pick category, then pick preset within category
  type TcCategory = "Bullet" | "Blitz" | "Rapid" | "Classical" | null;
  const [tcCategory, setTcCategory] = useState<TcCategory>(null);
  const [customBase, setCustomBase] = useState("");
  const [customInc, setCustomInc] = useState("");
  // rounds suggestion banner: shown after user picks a new cap that implies a different optimal rounds
  const [roundsSuggestion, setRoundsSuggestion] = useState<number | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  // Platform dropdown open state
  const [platformOpen, setPlatformOpen] = useState(false);
  // Recommended Schedule
  const [startTime, setStartTime] = useState("10:00");
  const [showSchedule, setShowSchedule] = useState(false);
  const [roundBuffer, setRoundBuffer] = useState(5); // extra minutes between rounds (on top of setup overhead)
  const [scheduleCopied, setScheduleCopied] = useState(false);
  // Custom breaks: keyed by "after round N"
  type BreakEntry = { label: string; duration: number }; // duration in minutes
  const [breaks, setBreaks] = useState<Record<number, BreakEntry>>({});
  const [addingBreakAfter, setAddingBreakAfter] = useState<number | null>(null);
  const [breakLabel, setBreakLabel] = useState("Lunch");
  const [breakDuration, setBreakDuration] = useState("30");

  // Apply smart defaults when toggle is turned on
  const handleSmartDefaultsToggle = (on: boolean) => {
    setSmartDefaults(on);
    if (on) {
      onChange({
        format: "swiss",
        rounds: 5,
        maxPlayers: 16,
        timeBase: 10,
        timeIncrement: 5,
        timePreset: "",
        ratingSystem: "chess.com",
        ratingType: "rapid",
      });
      setInlinePicker(null);
      setTcCategory(null);
    }
  };

  const _ratingOptions: { value: WizardData["ratingSystem"]; label: string; sub: string }[] = [
    { value: "chess.com", label: "chess.com", sub: "Rapid / Blitz ELO" },
    { value: "lichess",   label: "Lichess",   sub: "Lichess rating" },
    { value: "fide",      label: "FIDE",      sub: "Classical rating" },
    { value: "unrated",   label: "Unrated",   sub: "No ELO required" },
  ];

  const timeControlOptions: { preset: string; label: string; sub: string; base: number; inc: number }[] = [
    // Bullet
    { preset: "1+0",  label: "Bullet",    sub: "1 min · no increment",  base: 1,  inc: 0  },
    { preset: "1+1",  label: "Bullet",    sub: "1 min + 1 sec",          base: 1,  inc: 1  },
    { preset: "2+1",  label: "Bullet",    sub: "2 min + 1 sec",          base: 2,  inc: 1  },
    // Blitz
    { preset: "3+0",  label: "Blitz",     sub: "3 min · no increment",  base: 3,  inc: 0  },
    { preset: "3+2",  label: "Blitz",     sub: "3 min + 2 sec",          base: 3,  inc: 2  },
    { preset: "5+0",  label: "Blitz",     sub: "5 min · no increment",  base: 5,  inc: 0  },
    // Rapid
    { preset: "10+0", label: "Rapid",     sub: "10 min · no increment", base: 10, inc: 0  },
    { preset: "10+5", label: "Rapid",     sub: "10 min + 5 sec",         base: 10, inc: 5  },
    { preset: "15+10",label: "Rapid",     sub: "15 min + 10 sec",        base: 15, inc: 10 },
    { preset: "30+0", label: "Rapid",     sub: "30 min · no increment", base: 30, inc: 0  },
    // Classical
    { preset: "45+0", label: "Classical", sub: "45 min · no increment", base: 45, inc: 0  },
    { preset: "60+30",label: "Classical", sub: "60 min + 30 sec",        base: 60, inc: 30 },
    { preset: "90+30",label: "Classical", sub: "90 min + 30 sec",        base: 90, inc: 30 },
  ];

  const DEFAULT_TIME_PRESET = "";
  const roundOptions = [3, 4, 5, 6, 7, 9, 11];
  const DEFAULT_ROUNDS = 5;
  const capOptions = [8, 12, 16, 24, 32, 48, 64, 100];
  const DEFAULT_CAP = 16;

  // Display label for the currently selected rating system
  const activeTime = timeControlOptions.find((o) => o.preset === data.timePreset);
  const isNonDefaultRating = data.ratingSystem !== "chess.com";
  const isNonDefaultRounds = data.rounds !== DEFAULT_ROUNDS;
  const _isNonDefaultTime = data.timePreset !== DEFAULT_TIME_PRESET;
  const isNonDefaultCap = data.maxPlayers !== DEFAULT_CAP;

  // Recommended rounds hint — based on maxPlayers (default 16)
  const optimalRounds = recommendedRounds(data.maxPlayers);
  const currentHint = roundsHint(data.maxPlayers, data.rounds);

  // Enter key: submit the form if the name is filled in
  const handleFieldEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && data.name.trim().length > 0) {
      e.preventDefault();
      onSubmit?.();
    }
  };

  return (
    <div className="space-y-7 lg:space-y-10">
      {/* Tournament name */}
      <div>
        <Label isDark={isDark} hint="required">Tournament Name</Label>
        <TextInput
          value={data.name}
          onChange={(v) => onChange({ name: v })}
          onKeyDown={handleFieldEnter}
          placeholder="e.g. Friday Night Blitz"
          icon={Trophy}
          autoFocus
          isDark={isDark}
          large
        />
      </div>

      {/* Location */}
      <div>
        <Label isDark={isDark} hint="optional">Location</Label>
        <TextInput
          value={data.venue}
          onChange={(v) => onChange({ venue: v })}
          onKeyDown={handleFieldEnter}
          placeholder="e.g. Marshall Chess Club"
          icon={MapPin}
          isDark={isDark}
        />
      </div>

      {/* Date — pre-filled with today */}
      <div>
        <Label isDark={isDark}>Date</Label>
        <TextInput
          value={data.date}
          onChange={(v) => onChange({ date: v })}
          onKeyDown={handleFieldEnter}
          type="date"
          icon={Calendar}
          isDark={isDark}
        />
      </div>

      {/* Link to Club — only shown for signed-in owners */}
      {(loadingClubs || ownedClubs.length > 0) && (
        <ClubLinkDropdown
          data={data}
          onChange={onChange}
          isDark={isDark}
          ownedClubs={ownedClubs}
          loading={loadingClubs}
        />
      )}

      {/* Tournament Settings — explicit controls with optional Smart Defaults toggle */}
      <div>
        {/* Section header — matches the Label component style */}
        <div className="flex items-baseline gap-2 mb-3 lg:mb-5">
          <label className="text-base lg:text-xl font-semibold" style={{ color: isDark ? "rgba(255,255,255,0.90)" : "#1F2937" }}>
            Tournament Settings
          </label>
          {/* Smart Defaults toggle pill */}
          <button
            type="button"
            onClick={() => handleSmartDefaultsToggle(!smartDefaults)}
            className="ml-auto flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold transition-all duration-200"
            style={{
              background: smartDefaults ? T.green : isDark ? "rgba(255,255,255,0.08)" : "rgba(77,105,64,0.10)",
              color: smartDefaults ? "#FFFFFF" : isDark ? T.dMuted : T.lSub,
              border: `1px solid ${smartDefaults ? T.green : isDark ? "rgba(255,255,255,0.12)" : "rgba(77,105,64,0.20)"}`,
            }}
          >
            <Zap className="w-2.5 h-2.5" />
            Smart Defaults
          </button>
        </div>
        <div className="space-y-3">

        {/* Format row — TextInput-style field */}
        <div
          className="rounded-2xl border transition-all duration-200 overflow-hidden"
          style={{
            background: isDark ? T.dInput : T.lInput,
            border: `2px solid ${inlinePicker === "format" ? T.green : isDark ? T.dInputBorder : T.lInputBorder}`,
            boxShadow: inlinePicker === "format" ? `0 0 0 3px ${T.greenRing}` : "none",
          }}
        >
          <button
            type="button"
            onClick={() => toggleInline("format")}
            className="w-full flex items-center justify-between transition-colors"
            style={{ padding: "16px 18px" }}
          >
            <div className="flex items-center gap-3">
              <Trophy className="w-5 h-5 flex-shrink-0" style={{ color: isDark ? T.dMuted : T.lMuted }} />
              <span className="text-base font-medium" style={{ color: isDark ? T.dSub : T.lMuted }}>Format</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className="text-base font-semibold"
                style={{ color: data.format !== "swiss" ? T.green : isDark ? T.dText : T.lText }}
              >
                {getTournamentFormatLabel(data.format)}
              </span>
              <ChevronDown
                className="w-4 h-4 transition-transform duration-200"
                style={{
                  color: isDark ? T.dMuted : T.lMuted,
                  transform: inlinePicker === "format" ? "rotate(180deg)" : "rotate(0deg)",
                }}
              />
            </div>
          </button>
          {inlinePicker === "format" && (
            <div
              className="px-4 pb-4 space-y-3"
              style={{ borderTop: `1px solid ${isDark ? T.dInputBorder : T.lInputBorder}` }}
            >
              <div className="grid grid-cols-2 gap-2 pt-3">
                {([
                  { value: "swiss",        sub: "Optimal pairings" },
                  { value: "doubleswiss",  sub: "Play both colors" },
                  { value: "roundrobin",   sub: "Everyone plays all" },
                  { value: "elimination",  sub: "Single knockout" },
                  { value: "swiss_elim",   sub: "Swiss, then knockout" },
                  { value: "quads",        sub: "4-player sections" },
                ] as { value: WizardData["format"]; sub: string }[]).map((f) => {
                  const active = data.format === f.value;
                  return (
                    <button
                      key={f.value}
                      type="button"
                      onClick={() => {
                        onChange({ format: f.value });
                        // For Round Robin, suggest n-1 rounds for n players
                        if (f.value === "roundrobin") {
                          const rrRounds = Math.max(3, data.maxPlayers - 1);
                          if (rrRounds !== data.rounds) setRoundsSuggestion(rrRounds);
                        } else if (f.value === "swiss" || f.value === "doubleswiss") {
                          const suggested = recommendedRounds(data.maxPlayers);
                          if (suggested !== data.rounds) setRoundsSuggestion(suggested);
                        } else if (f.value === "quads") {
                          onChange({ rounds: 3 });
                          setRoundsSuggestion(null);
                        } else {
                          setRoundsSuggestion(null);
                        }
                        setInlinePicker(null);
                      }}
                      className="flex flex-col items-start rounded-xl border transition-all duration-150 px-3 py-2.5"
                      style={{
                        background: active ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                        border: `1.5px solid ${active ? T.green : isDark ? T.dBorder : T.lBorder}`,
                        boxShadow: active ? `0 0 0 3px ${T.greenRing}` : "none",
                      }}
                    >
                      <span className="text-sm font-bold" style={{ color: active ? T.green : isDark ? T.dText : T.lText }}>
                        {getTournamentFormatLabel(f.value)}
                      </span>
                      <span className="text-[10px] mt-0.5" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                        {f.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs leading-relaxed" style={{ color: isDark ? T.dMuted : T.lSub }}>
                {data.format === "doubleswiss"
                  ? "Each round players play two games: once as White and once as Black."
                  : data.format === "roundrobin"
                  ? "Every player faces every other player. Rounds equal players minus one."
                  : data.format === "elimination"
                  ? "Single-elimination bracket. Winners advance to the next round."
                  : data.format === "swiss_elim"
                  ? "Swiss qualification rounds lead into a seeded elimination bracket."
                  : data.format === "quads"
                  ? "Players are grouped by rating into four-player round-robin sections; extra players form a bottom Swiss section."
                  : "Standard Swiss pairings balance score groups, colors, and rematches."}
              </p>
            </div>
          )}
        </div>

        {/* Rounds suggestion banner — appears after Max Players change */}
        {roundsSuggestion !== null && roundsSuggestion !== data.rounds && (
          <div
            className="mx-3 my-2 rounded-xl flex items-center gap-3 px-3 py-2.5"
            style={{
              background: isDark ? "rgba(77,105,64,0.22)" : "rgba(77,105,64,0.10)",
              border: `1px solid ${isDark ? "rgba(77,105,64,0.40)" : "rgba(77,105,64,0.25)"}`,
            }}
          >
            <Zap className="w-3.5 h-3.5 flex-shrink-0" style={{ color: T.green }} />
            <span className="text-xs flex-1 leading-snug" style={{ color: isDark ? T.dText : T.lText }}>
              Recommended <strong>{roundsSuggestion} rounds</strong> for {data.maxPlayers} players
            </span>
            <button
              type="button"
              onClick={() => {
                onChange({ rounds: roundsSuggestion });
                setRoundsSuggestion(null);
              }}
              className="flex-shrink-0 text-xs font-semibold px-2.5 py-1 rounded-lg transition-colors"
              style={{
                background: T.green,
                color: "#FFFFFF",
              }}
            >
              Apply
            </button>
            <button
              type="button"
              onClick={() => setRoundsSuggestion(null)}
              className="flex-shrink-0 w-5 h-5 flex items-center justify-center rounded-full transition-colors"
              style={{ color: isDark ? T.dMuted : T.lMuted }}
              aria-label="Dismiss suggestion"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Rounds row — TextInput-style field (hidden for Quads — always 3 rounds) */}
        {data.format === "quads" ? (
          <div
            className="rounded-2xl border transition-all duration-200 overflow-hidden opacity-60 cursor-not-allowed"
            style={{
              background: isDark ? T.dInput : T.lInput,
              border: `2px solid ${isDark ? T.dInputBorder : T.lInputBorder}`,
            }}
          >
            <div className="w-full flex items-center justify-between" style={{ padding: "16px 18px" }}>
              <div className="flex items-center gap-3">
                <Hash className="w-5 h-5 flex-shrink-0" style={{ color: isDark ? T.dMuted : T.lMuted }} />
                <span className="text-base font-medium" style={{ color: isDark ? T.dSub : T.lMuted }}>Rounds</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-semibold" style={{ color: T.green }}>3</span>
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full" style={{ background: isDark ? "rgba(77,105,64,0.25)" : "#D1FAE5", color: T.green }}>Fixed</span>
              </div>
            </div>
          </div>
        ) : (
        <div
          className="rounded-2xl border transition-all duration-200 overflow-hidden"
          style={{
            background: isDark ? T.dInput : T.lInput,
            border: `2px solid ${inlinePicker === "rounds" ? T.green : isDark ? T.dInputBorder : T.lInputBorder}`,
            boxShadow: inlinePicker === "rounds" ? `0 0 0 3px ${T.greenRing}` : "none",
          }}
        >
          <button
            type="button"
            onClick={() => toggleInline("rounds")}
            className="w-full flex items-center justify-between transition-colors"
            style={{ padding: "16px 18px" }}
          >
            <div className="flex items-center gap-3">
              <Hash className="w-5 h-5 flex-shrink-0" style={{ color: isDark ? T.dMuted : T.lMuted }} />
              <span className="text-base font-medium" style={{ color: isDark ? T.dSub : T.lMuted }}>Rounds</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className="text-base font-semibold"
                style={{ color: isNonDefaultRounds ? T.green : isDark ? T.dText : T.lText }}
              >
                {data.rounds}
              </span>
              <ChevronDown
                className="w-4 h-4 transition-transform duration-200"
                style={{
                  color: isDark ? T.dMuted : T.lMuted,
                  transform: inlinePicker === "rounds" ? "rotate(180deg)" : "rotate(0deg)",
                }}
              />
            </div>
          </button>
          {inlinePicker === "rounds" && (
            <div
              className="px-4 pb-4 space-y-3"
              style={{ borderTop: `1px solid ${isDark ? T.dInputBorder : T.lInputBorder}` }}
            >
              <div className="flex flex-wrap gap-2 pt-3">
                {roundOptions.map((r) => {
                  const active = data.rounds === r;
                  const isOptimal = r === optimalRounds;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        onChange({ rounds: r });
                        setInlinePicker(null);
                      }}
                      className="flex flex-col items-center rounded-xl border transition-all duration-150 relative"
                      style={{
                        padding: "8px 16px",
                        background: active ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                        border: `1.5px solid ${active ? T.green : isDark ? T.dBorder : T.lBorder}`,
                        boxShadow: active ? `0 0 0 3px ${T.greenRing}` : "none",
                        minWidth: "52px",
                      }}
                    >
                      {isOptimal && (
                        <span
                          className="absolute -top-2 left-1/2 -translate-x-1/2 text-[9px] font-bold px-1.5 py-0.5 rounded-full whitespace-nowrap"
                          style={{
                            background: active ? T.green : isDark ? "rgba(77,105,64,0.35)" : "#D1FAE5",
                            color: active ? "#FFFFFF" : T.green,
                          }}
                        >
                          ★ Best
                        </span>
                      )}
                      <span className="text-sm font-bold" style={{ color: active ? T.green : isDark ? T.dText : T.lText }}>
                        {r}
                      </span>
                      <span className="text-[10px] mt-0.5" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                        {r === 1 ? "round" : "rounds"}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs leading-relaxed" style={{ color: isDark ? T.dMuted : T.lSub }}>
                {currentHint}
              </p>
            </div>
          )}
        </div>
        )}

        {/* Max Players row — TextInput-style field */}
        <div
          className="rounded-2xl border transition-all duration-200 overflow-hidden"
          style={{
            background: isDark ? T.dInput : T.lInput,
            border: `2px solid ${inlinePicker === "cap" ? T.green : isDark ? T.dInputBorder : T.lInputBorder}`,
            boxShadow: inlinePicker === "cap" ? `0 0 0 3px ${T.greenRing}` : "none",
          }}
        >
          <button
            type="button"
            onClick={() => toggleInline("cap")}
            className="w-full flex items-center justify-between transition-colors"
            style={{ padding: "16px 18px" }}
          >
            <div className="flex items-center gap-3">
              <Users2 className="w-5 h-5 flex-shrink-0" style={{ color: isDark ? T.dMuted : T.lMuted }} />
              <span className="text-base font-medium" style={{ color: isDark ? T.dSub : T.lMuted }}>Max Players</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className="text-base font-semibold"
                style={{ color: isNonDefaultCap ? T.green : isDark ? T.dText : T.lText }}
              >
                {data.maxPlayers}
              </span>
              <ChevronDown
                className="w-4 h-4 transition-transform duration-200"
                style={{
                  color: isDark ? T.dMuted : T.lMuted,
                  transform: inlinePicker === "cap" ? "rotate(180deg)" : "rotate(0deg)",
                }}
              />
            </div>
          </button>
          {inlinePicker === "cap" && (
            <div
              className="px-4 pb-4 space-y-3"
              style={{ borderTop: `1px solid ${isDark ? T.dInputBorder : T.lInputBorder}` }}
            >
              <div className="flex flex-wrap gap-2 pt-3">
                {(data.format === "quads" ? [4, 8, 12, 16, 18, 20, 24, 32, 40, 48, 100] : capOptions).map((cap) => {
                  const active = data.maxPlayers === cap;
                  const isQuadsFormat = data.format === "quads";
                  const optRounds = recommendedRounds(cap);
                  const numSections = isQuadsFormat ? Math.floor(cap / 4) : null;
                  return (
                    <button
                      key={cap}
                      type="button"
                      onClick={() => {
                        onChange({ maxPlayers: cap });
                        setInlinePicker(null);
                        if (!isQuadsFormat) {
                          const suggested = recommendedRounds(cap);
                          if (suggested !== data.rounds) {
                            setRoundsSuggestion(suggested);
                          } else {
                            setRoundsSuggestion(null);
                          }
                        }
                      }}
                      className="flex flex-col items-center rounded-xl border transition-all duration-150"
                      style={{
                        padding: "8px 16px",
                        background: active ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                        border: `1.5px solid ${active ? T.green : isDark ? T.dBorder : T.lBorder}`,
                        boxShadow: active ? `0 0 0 3px ${T.greenRing}` : "none",
                        minWidth: "56px",
                      }}
                    >
                      <span className="text-sm font-bold" style={{ color: active ? T.green : isDark ? T.dText : T.lText }}>
                        {cap}
                      </span>
                      <span className="text-[10px] mt-0.5" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                        {cap === 1 ? "player" : cap === 4 && isQuadsFormat ? "players · 1 quad" : "players"}
                      </span>
                      <span
                        className="text-[10px] mt-0.5 font-medium"
                        style={{ color: active ? T.green : isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}
                      >
                        {isQuadsFormat ? (cap === 4 ? "" : `${numSections} quads`) : `${optRounds}R opt.`}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-xs leading-relaxed" style={{ color: isDark ? T.dMuted : T.lSub }}>
                {data.format === "quads"
                  ? "Every four players form a 3-round quad. If registration ends with extra players, they play in a bottom Swiss section."
                  : "Cap limits how many players can join via the invite link. Recommended rounds updates automatically."
                }
              </p>
            </div>
          )}
        </div>

        {/* Time Control row — TextInput-style field */}
        <div
          className="rounded-2xl border transition-all duration-200 overflow-hidden"
          style={{
            background: isDark ? T.dInput : T.lInput,
            border: `2px solid ${inlinePicker === "time" ? T.green : isDark ? T.dInputBorder : T.lInputBorder}`,
            boxShadow: inlinePicker === "time" ? `0 0 0 3px ${T.greenRing}` : "none",
          }}
        >
          <button
            type="button"
            onClick={() => toggleInline("time")}
            className="w-full flex items-center justify-between transition-colors"
            style={{ padding: "16px 18px" }}
          >
            <div className="flex items-center gap-3">
              <Timer className="w-5 h-5 flex-shrink-0" style={{ color: isDark ? T.dMuted : T.lMuted }} />
              <span className="text-base font-medium" style={{ color: isDark ? T.dSub : T.lMuted }}>Time Control</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className="text-base font-semibold"
                style={{ color: data.timePreset ? T.green : isDark ? "rgba(255,255,255,0.35)" : "#9CA3AF" }}
              >
                {!data.timePreset
                  ? "Select time control"
                  : activeTime
                    ? `${activeTime.preset} · ${activeTime.label}`
                    : data.timePreset === "custom"
                      ? `${data.timeBase}+${data.timeIncrement} · ${data.ratingType === "blitz" ? "Blitz" : "Rapid"}`
                      : `${data.timePreset} · ${data.ratingType === "blitz" ? "Blitz" : data.ratingType === "rapid" ? "Rapid" : "Classical"}`
                }
              </span>
              <ChevronDown
                className="w-4 h-4 transition-transform duration-200"
                style={{
                  color: isDark ? T.dMuted : T.lMuted,
                  transform: inlinePicker === "time" ? "rotate(180deg)" : "rotate(0deg)",
                }}
              />
            </div>
          </button>
          {inlinePicker === "time" && (
            <div
              className="px-4 pb-4"
              style={{ borderTop: `1px solid ${isDark ? T.dInputBorder : T.lInputBorder}` }}
            >
              {/* Level 1 — Category buttons (no caption text) */}
              {!tcCategory && (
                <div className="grid grid-cols-3 gap-2 pt-3">
                  {(["Rapid", "Blitz", "Classical"] as const).map((cat) => {
                    const catActive = cat === "Blitz"
                      ? data.ratingType === "blitz" && timeControlOptions.find(o => o.preset === data.timePreset)?.label === cat
                      : timeControlOptions.find(o => o.preset === data.timePreset)?.label === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => { setTcCategory(cat); setCustomBase(""); setCustomInc(""); }}
                        className="flex items-center justify-center rounded-xl border text-sm font-semibold transition-all duration-150"
                        style={{
                          padding: "10px 12px",
                          background: catActive ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                          border: `1.5px solid ${catActive ? T.green : isDark ? T.dBorder : T.lBorder}`,
                          boxShadow: catActive ? `0 0 0 3px ${T.greenRing}` : "none",
                          color: catActive ? T.green : isDark ? T.dText : T.lText,
                        }}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Level 2 — Preset sub-prompt for selected category */}
              {tcCategory && (() => {
                const presetMap: Record<string, { label: string; base: number; inc: number }[]> = {
                  Rapid:     [{ label: "10 min", base: 10, inc: 0 }, { label: "15 + 10 min", base: 15, inc: 10 }, { label: "30 min", base: 30, inc: 0 }],
                  Blitz:     [{ label: "3 min", base: 3, inc: 0 }, { label: "3 + 2 min", base: 3, inc: 2 }, { label: "5 min", base: 5, inc: 0 }],
                  Classical: [{ label: "45 min", base: 45, inc: 0 }, { label: "60 + 30 min", base: 60, inc: 30 }, { label: "90 + 30 min", base: 90, inc: 30 }],
                };
                const presets = presetMap[tcCategory] ?? [];
                const applyPreset = (base: number, inc: number) => {
                  const preset = inc > 0 ? `${base}+${inc}` : `${base}+0`;
                  const isBlitzCat = tcCategory === "Blitz";
                  onChange({ timePreset: preset, timeBase: base, timeIncrement: inc, ratingType: isBlitzCat ? "blitz" : "rapid" });
                  setTcCategory(null);
                  setInlinePicker(null);
                };
                const handleCustomApply = () => {
                  const b = parseInt(customBase, 10);
                  const i = parseInt(customInc || "0", 10);
                  if (!b || b < 1) return;
                  applyPreset(b, i);
                };
                return (
                  <div
                    className="pt-3 space-y-3"
                    style={{
                      animation: "tcSlideDown 0.22s cubic-bezier(0.16, 1, 0.3, 1) both",
                    }}
                  >
                    {/* Back button */}
                    <button
                      type="button"
                      onClick={() => setTcCategory(null)}
                      className="flex items-center gap-1 text-xs font-medium"
                      style={{ color: isDark ? T.dMuted : T.lMuted }}
                    >
                      <ChevronDown className="w-3 h-3 rotate-90" /> Back
                    </button>
                    <p className="text-xs font-semibold" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                      {tcCategory} — choose a time control
                    </p>
                    {/* Preset options */}
                    <div className="grid grid-cols-3 gap-2">
                      {presets.map((p) => {
                        const pPreset = p.inc > 0 ? `${p.base}+${p.inc}` : `${p.base}+0`;
                        const active = data.timePreset === pPreset;
                        return (
                          <button
                            key={p.label}
                            type="button"
                            onClick={() => applyPreset(p.base, p.inc)}
                            className="flex items-center justify-center rounded-xl border text-xs font-semibold transition-all duration-150"
                            style={{
                              padding: "9px 8px",
                              background: active ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                              border: `1.5px solid ${active ? T.green : isDark ? T.dBorder : T.lBorder}`,
                              boxShadow: active ? `0 0 0 3px ${T.greenRing}` : "none",
                              color: active ? T.green : isDark ? T.dText : T.lText,
                            }}
                          >
                            {p.label}
                          </button>
                        );
                      })}
                    </div>
                    {/* Custom time input */}
                    <div
                      className="rounded-xl border p-3 space-y-2"
                      style={{ border: `1.5px solid ${isDark ? T.dBorder : T.lBorder}`, background: isDark ? T.dCard : "#FAFAFA" }}
                    >
                      <p className="text-xs font-medium" style={{ color: isDark ? T.dMuted : T.lMuted }}>Custom time</p>
                      <div className="flex items-center gap-2">
                        <div className="flex-1">
                          <label className="text-[10px]" style={{ color: isDark ? T.dMuted : T.lMuted }}>Base (min)</label>
                          <input
                            aria-label="Custom Base"
                            type="number"
                            min={1}
                            max={180}
                            value={customBase}
                            onChange={(e) => setCustomBase(e.target.value)}
                            placeholder="e.g. 15"
                            className="w-full mt-0.5 rounded-lg border px-2 py-1.5 text-sm"
                            style={{
                              background: isDark ? "rgba(255,255,255,0.05)" : "#fff",
                              border: `1px solid ${isDark ? T.dBorder : T.lBorder}`,
                              color: isDark ? T.dText : T.lText,
                              outline: "none",
                            }}
                          />
                        </div>
                        <div className="flex-1">
                          <label className="text-[10px]" style={{ color: isDark ? T.dMuted : T.lMuted }}>Increment (sec)</label>
                          <input
                            aria-label="Custom Inc"
                            type="number"
                            min={0}
                            max={60}
                            value={customInc}
                            onChange={(e) => setCustomInc(e.target.value)}
                            placeholder="e.g. 5"
                            className="w-full mt-0.5 rounded-lg border px-2 py-1.5 text-sm"
                            style={{
                              background: isDark ? "rgba(255,255,255,0.05)" : "#fff",
                              border: `1px solid ${isDark ? T.dBorder : T.lBorder}`,
                              color: isDark ? T.dText : T.lText,
                              outline: "none",
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleCustomApply}
                          disabled={!customBase}
                          className="self-end rounded-lg px-3 py-1.5 text-xs font-semibold transition-all"
                          style={{
                            background: customBase ? T.green : isDark ? T.dBorder : T.lBorder,
                            color: customBase ? "#fff" : isDark ? T.dMuted : T.lMuted,
                            cursor: customBase ? "pointer" : "not-allowed",
                          }}
                        >
                          Apply
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {/* ELO Rating row — TextInput-style field */}
        <div
          className="rounded-2xl border transition-all duration-200 overflow-hidden"
          style={{
            background: isDark ? T.dInput : T.lInput,
            border: `2px solid ${isDark ? T.dInputBorder : T.lInputBorder}`,
          }}
        >
          <div className="flex items-center justify-between" style={{ padding: "16px 18px" }}>
            <div className="flex items-center gap-3">
              <BarChart3 className="w-5 h-5 flex-shrink-0" style={{ color: isDark ? T.dMuted : T.lMuted }} />
              <span className="text-base font-medium" style={{ color: isDark ? T.dSub : T.lMuted }}>ELO Rating</span>
            </div>
            <div className="flex items-center gap-1 rounded-lg overflow-hidden" style={{ border: `1.5px solid ${isDark ? T.dBorder : T.lBorder}` }}>
              {(["rapid", "blitz"] as const).map((rt) => {
                const active = data.ratingType === rt;
                return (
                  <button
                    key={rt}
                    type="button"
                    onClick={() => onChange({ ratingType: rt })}
                    className="px-3 py-1.5 text-sm font-semibold transition-all duration-150"
                    style={{
                      background: active ? T.green : "transparent",
                      color: active ? "#FFFFFF" : isDark ? T.dMuted : T.lMuted,
                    }}
                  >
                    {rt === "rapid" ? "Rapid" : "Blitz"}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="pb-3 text-[11px] leading-relaxed" style={{ padding: "0 18px 12px 52px", color: isDark ? "rgba(255,255,255,0.35)" : "#9CA3AF" }}>
            Both Rapid &amp; Blitz are fetched automatically. Auto-set by time control — changeable later in Settings.
          </p>
        </div>

        {/* Platform row — TextInput-style field */}
        <div
          className="rounded-2xl border transition-all duration-200 overflow-hidden"
          style={{
            background: isDark ? T.dInput : T.lInput,
            border: `2px solid ${platformOpen ? T.green : isDark ? T.dInputBorder : T.lInputBorder}`,
            boxShadow: platformOpen ? `0 0 0 3px ${T.greenRing}` : "none",
          }}
        >
          <button
            type="button"
            onClick={() => setPlatformOpen((v) => !v)}
            className="w-full flex items-center justify-between transition-colors"
            style={{ padding: "16px 18px" }}
          >
            <div className="flex items-center gap-3">
              <Globe className="w-5 h-5 flex-shrink-0" style={{ color: isDark ? T.dMuted : T.lMuted }} />
              <span className="text-base font-medium" style={{ color: isDark ? T.dSub : T.lMuted }}>Platform</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className="text-base font-semibold"
                style={{ color: isNonDefaultRating ? T.green : isDark ? T.dText : T.lText }}
              >
                {data.ratingSystem === "chess.com" ? "Chess.com" : data.ratingSystem === "lichess" ? "Lichess" : data.ratingSystem === "fide" ? "FIDE" : "Unrated"}
              </span>
              <ChevronDown
                className="w-4 h-4 transition-transform duration-200"
                style={{
                  color: isDark ? T.dMuted : T.lMuted,
                  transform: platformOpen ? "rotate(180deg)" : "rotate(0deg)",
                }}
              />
            </div>
          </button>
          {platformOpen && (
            <div
              className="px-4 pb-4"
              style={{ borderTop: `1px solid ${isDark ? T.dInputBorder : T.lInputBorder}` }}
            >
              <div className="grid grid-cols-2 gap-2 pt-3">
                {([
                  { value: "chess.com" as const, label: "Chess.com", sub: "Rapid / Blitz ELO" },
                  { value: "lichess" as const,   label: "Lichess",   sub: "Lichess rating" },
                  { value: "fide" as const,      label: "FIDE",      sub: "Classical rating" },
                  { value: "unrated" as const,   label: "Unrated",   sub: "No ELO required" },
                ]).map((opt) => {
                  const active = data.ratingSystem === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        onChange({ ratingSystem: opt.value });
                        setPlatformOpen(false);
                      }}
                      className="flex flex-col items-start rounded-xl border text-left transition-all duration-150 px-3 py-2.5"
                      style={{
                        background: active ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                        border: `1.5px solid ${active ? T.green : isDark ? T.dBorder : T.lBorder}`,
                        boxShadow: active ? `0 0 0 3px ${T.greenRing}` : "none",
                      }}
                    >
                      <span className="text-sm font-bold" style={{ color: active ? T.green : isDark ? T.dText : T.lText }}>
                        {opt.label}
                      </span>
                      <span className="text-[10px] mt-0.5" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                        {opt.sub}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>{/* end space-y-3 */}
      </div>{/* end Tournament Settings outer div */}

      {data.format !== "quads" && (
      <div
        className="rounded-2xl transition-all duration-200"
        style={{
          padding: "16px 18px",
          background: data.isBracketParent ? (isDark ? "rgba(255,180,50,0.08)" : "rgba(255,180,50,0.06)") : (isDark ? "rgba(255,255,255,0.03)" : "#F9FAFB"),
          border: `2px solid ${data.isBracketParent ? "rgba(255,180,50,0.30)" : isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB"}`,
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: data.isBracketParent ? "rgba(255,180,50,0.15)" : isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6" }}>
              <BarChart3 className="w-4.5 h-4.5" style={{ color: data.isBracketParent ? "#FFB432" : isDark ? T.dMuted : T.lMuted }} />
            </div>
            <div>
              <span className="text-sm font-semibold" style={{ color: isDark ? T.dText : T.lText }}>Split by Rating</span>
              <p className="text-xs mt-0.5" style={{ color: isDark ? T.dMuted : T.lMuted }}>Auto-group players into ELO brackets after registration</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onChange({ isBracketParent: !data.isBracketParent })}
            className="relative w-11 h-6 rounded-full transition-all duration-200"
            style={{ background: data.isBracketParent ? T.green : isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB" }}
          >
            <div
              className="absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-all duration-200"
              style={{ left: data.isBracketParent ? "calc(100% - 22px)" : "2px" }}
            />
          </button>
        </div>
        {data.isBracketParent && (
          <p className="text-xs mt-3 pl-12" style={{ color: "#FFB432" }}>
            After players register, you'll be able to define bracket thresholds and auto-sort players from the tournament dashboard.
          </p>
        )}
      </div>
      )}

            {/* Structure Preview — collapsible panel */}
      {data.format === "quads" ? (
        <QuadsEloPreview maxPlayers={data.maxPlayers} isDark={isDark} T={T} />
      ) : (
        <div>
          <button
            type="button"
            onClick={() => setShowPreview((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-medium transition-colors"
            style={{ color: showPreview ? T.green : isDark ? T.dMuted : T.lMuted }}
          >
            <Eye className="w-3.5 h-3.5" />
            {showPreview ? "Hide structure preview" : "Preview tournament structure"}
            <ChevronDown
              className="w-3.5 h-3.5 transition-transform duration-200"
              style={{ transform: showPreview ? "rotate(180deg)" : "rotate(0deg)" }}
            />
          </button>
          {showPreview && (
            <div
              className="mt-3 rounded-2xl border overflow-hidden"
              style={{
                background: isDark ? "rgba(77,105,64,0.06)" : "#F4F8F3",
                border: `1.5px solid ${isDark ? "rgba(77,105,64,0.20)" : "rgba(77,105,64,0.14)"}`,
                padding: "16px 20px",
              }}
            >
              <BracketPreview
                format={data.format}
                rounds={data.rounds}
                maxPlayers={data.maxPlayers}
                isDark={isDark}
              />
            </div>
          )}
        </div>
      )}

      {/* ── Real-time configuration summary ───────────────────────────── */}
      {data.name.trim().length > 0 && (() => {
        const formatLabel = getTournamentFormatLabel(data.format);

        const timeLabel = (() => {
          const base = data.timeBase;
          const inc  = data.timeIncrement;
          const preset = inc > 0 ? `${base}+${inc}` : `${base} min`;
          const cat = data.ratingType === "blitz" ? "Blitz" : base >= 30 ? "Classical" : "Rapid";
          return `${preset} · ${cat}`;
        })();

        const platformLabel =
          data.ratingSystem === "chess.com" ? "Chess.com" :
          data.ratingSystem === "lichess"   ? "Lichess" :
          data.ratingSystem === "fide"      ? "FIDE" : "Unrated";

        const dateLabel = (() => {
          if (!data.date) return null;
          try {
            return new Date(data.date + "T00:00:00").toLocaleDateString("en-US", {
              weekday: "short", month: "short", day: "numeric",
            });
          } catch { return data.date; }
        })();

        // ── Estimated duration ──────────────────────────────────────────────
        // Formula: each game = (timeBase * 2 + timeIncrement * 40) minutes
        // (40 moves per side is the standard FIDE average game length estimate)
        // Double Swiss: each round contains 2 games per player (play both colors back-to-back),
        // so the round duration is 2× the single-game time plus a short inter-game gap (5 min).
        const isDoubleSwiss = data.format === "doubleswiss";
        const singleGameMinutes = data.timeBase * 2 + Math.round((data.timeIncrement * 40) / 60);
        const gameMinutes = isDoubleSwiss
          ? singleGameMinutes * 2 + 5   // 2 games + 5 min color-swap gap
          : singleGameMinutes;
        const roundOverhead = roundBuffer; // user-configurable buffer between rounds
        const adminBuffer  = 10; // opening remarks + closing
        const totalMinutes = data.rounds * (gameMinutes + roundOverhead) + adminBuffer;
        const minutesPerGame = gameMinutes; // alias for legacy void suppression
        const durationLabel = (() => {
          if (totalMinutes < 60) return `~${totalMinutes} min`;
          const h = Math.floor(totalMinutes / 60);
          const m = totalMinutes % 60;
          return m === 0 ? `~${h}h` : `~${h}h ${m}m`;
        })();
        // Pace descriptor
        const paceLabel =
          totalMinutes <= 60  ? "Quick session" :
          totalMinutes <= 120 ? "Half-day event" :
          totalMinutes <= 210 ? "Full afternoon" : "Full-day event";
        void minutesPerGame; // suppress unused warning

        const chips: { icon: React.ReactNode; label: string; value: string; highlight?: boolean }[] = [
          {
            icon: <Trophy className="w-3 h-3" />,
            label: "Format",
            value: formatLabel,
            highlight: data.format !== "swiss",
          },
          {
            icon: <Shuffle className="w-3 h-3" />,
            label: "Rounds",
            value: `${data.rounds} rounds`,
            highlight: data.rounds !== 5,
          },
          {
            icon: <Users className="w-3 h-3" />,
            label: "Max Players",
            value: `${data.maxPlayers} players`,
            highlight: data.maxPlayers !== 16,
          },
          {
            icon: <Clock className="w-3 h-3" />,
            label: "Time Control",
            value: timeLabel,
            highlight: data.timePreset !== "10+5",
          },
          {
            icon: <BarChart3 className="w-3 h-3" />,
            label: "Platform",
            value: platformLabel,
            highlight: data.ratingSystem !== "chess.com",
          },
          ...(dateLabel ? [{
            icon: <Calendar className="w-3 h-3" />,
            label: "Date",
            value: dateLabel,
            highlight: false,
          }] : []),
        ];

        return (
          <div
            className="rounded-2xl border p-4 lg:p-5 space-y-3"
            style={{
              background: isDark ? "rgba(255,255,255,0.03)" : "rgba(67,104,80,0.04)",
              border: `1.5px solid ${isDark ? "rgba(255,255,255,0.07)" : "rgba(67,104,80,0.12)"}`,
            }}
          >
            {/* Header */}
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" style={{ color: T.green }} />
              <span className="text-[11px] font-bold uppercase tracking-widest" style={{ color: T.green }}>
                Tournament Summary
              </span>
              {data.venue && (
                <span
                  className="ml-auto text-[11px] font-medium flex items-center gap-1"
                  style={{ color: isDark ? T.dMuted : T.lMuted }}
                >
                  <MapPin className="w-3 h-3" />
                  {data.venue}
                </span>
              )}
            </div>

            {/* Tournament name headline */}
            <p
              className="text-base font-bold leading-tight"
              style={{ color: isDark ? T.dText : T.lText, fontFamily: "'Clash Display', sans-serif" }}
            >
              {data.name}
            </p>

            {/* Config chips grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {chips.map((chip) => (
                <div
                  key={chip.label}
                  className="flex items-start gap-2 rounded-xl px-3 py-2"
                  style={{
                    background: chip.highlight
                      ? isDark ? "rgba(77,105,64,0.18)" : "rgba(77,105,64,0.08)"
                      : isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.03)",
                    border: `1px solid ${
                      chip.highlight
                        ? isDark ? "rgba(77,105,64,0.35)" : "rgba(77,105,64,0.20)"
                        : isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)"
                    }`,
                  }}
                >
                  <span
                    className="mt-0.5 flex-shrink-0"
                    style={{ color: chip.highlight ? T.green : isDark ? T.dMuted : T.lMuted }}
                  >
                    {chip.icon}
                  </span>
                  <div className="min-w-0">
                    <p
                      className="text-[10px] leading-none mb-0.5"
                      style={{ color: isDark ? T.dMuted : T.lMuted }}
                    >
                      {chip.label}
                    </p>
                    <p
                      className="text-xs font-semibold truncate"
                      style={{ color: chip.highlight ? T.green : isDark ? T.dText : T.lText }}
                    >
                      {chip.value}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Estimated Total Duration — full-width accent row */}
            <div
              className="flex items-center justify-between rounded-xl px-3 py-2.5"
              style={{
                background: isDark ? "rgba(77,105,64,0.20)" : "rgba(77,105,64,0.10)",
                border: `1px solid ${isDark ? "rgba(77,105,64,0.40)" : "rgba(77,105,64,0.25)"}`,
              }}
            >
              <div className="flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 flex-shrink-0" style={{ color: T.green }} />
                <div>
                  <p className="text-[10px] leading-none mb-0.5" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                    Estimated Total Duration
                  </p>
                  <p className="text-xs" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                    {data.rounds} rounds × {gameMinutes} min/round{isDoubleSwiss ? ' (2 games × ' + singleGameMinutes + 'min + 5min gap)' : ''} + {roundOverhead} min buffer + {adminBuffer} min admin
                  </p>
                </div>
              </div>
              <div className="text-right flex-shrink-0 ml-3">
                <p className="text-sm font-bold" style={{ color: T.green }}>
                  {durationLabel}
                </p>
                <p className="text-[10px]" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                  {paceLabel}
                </p>
              </div>
            </div>

            {/* Recommended Schedule — collapsible */}
            <div>
              {/* Toggle header */}
              <button
                type="button"
                onClick={() => setShowSchedule((v) => !v)}
                className="w-full flex items-center justify-between rounded-xl px-3 py-2.5 transition-colors"
                style={{
                  background: showSchedule
                    ? isDark ? "rgba(255,255,255,0.06)" : "rgba(67,104,80,0.07)"
                    : "transparent",
                  border: `1px solid ${showSchedule
                    ? isDark ? "rgba(255,255,255,0.10)" : "rgba(67,104,80,0.15)"
                    : isDark ? "rgba(255,255,255,0.06)" : "rgba(67,104,80,0.10)"}`,
                }}
              >
                <div className="flex items-center gap-2">
                  <Calendar className="w-3.5 h-3.5" style={{ color: showSchedule ? T.green : isDark ? T.dMuted : T.lMuted }} />
                  <span
                    className="text-xs font-semibold"
                    style={{ color: showSchedule ? T.green : isDark ? T.dMuted : T.lMuted }}
                  >
                    Recommended Schedule
                  </span>
                </div>
                <ChevronDown
                  className="w-3.5 h-3.5 transition-transform duration-200"
                  style={{
                    color: isDark ? T.dMuted : T.lMuted,
                    transform: showSchedule ? "rotate(180deg)" : "rotate(0deg)",
                  }}
                />
              </button>

              {showSchedule && (() => {
                // Parse start time
                const [startH, startM] = startTime.split(":").map(Number);
                const startTotalMin = (startH || 0) * 60 + (startM || 0);
                const minPerRound = gameMinutes + roundOverhead;

                const formatTime = (totalMin: number) => {
                  const h = Math.floor(totalMin / 60) % 24;
                  const m = totalMin % 60;
                  const period = h >= 12 ? "PM" : "AM";
                  const h12 = h % 12 === 0 ? 12 : h % 12;
                  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
                };

                // Build schedule entries accounting for breaks
                type ScheduleEntry =
                  | { type: "round"; round: number; start: string; end: string; isLast: boolean }
                  | { type: "break"; afterRound: number; label: string; duration: number; start: string; end: string };

                const entries: ScheduleEntry[] = [];
                let cursor = startTotalMin;
                for (let i = 0; i < data.rounds; i++) {
                  const roundStart = cursor;
                  const roundEnd   = cursor + gameMinutes;
                  entries.push({
                    type: "round",
                    round: i + 1,
                    start: formatTime(roundStart),
                    end:   formatTime(roundEnd),
                    isLast: i === data.rounds - 1,
                  });
                  cursor = roundEnd + roundOverhead; // setup gap after each round
                  // Insert break if one exists after this round (and it's not the last round)
                  const brk = breaks[i + 1];
                  if (brk && i < data.rounds - 1) {
                    const brkStart = cursor;
                    const brkEnd   = cursor + brk.duration;
                    entries.push({
                      type: "break",
                      afterRound: i + 1,
                      label: brk.label,
                      duration: brk.duration,
                      start: formatTime(brkStart),
                      end:   formatTime(brkEnd),
                    });
                    cursor = brkEnd;
                  }
                }
                const wrapUpTime = formatTime(cursor + adminBuffer);

                // ── Copy schedule to clipboard ──────────────────────────
                const buildScheduleText = () => {
                  const lines: string[] = [];
                  lines.push(`📋 ${data.name} — Tournament Schedule`);
                  if (data.venue) lines.push(`📍 ${data.venue}`);
                  if (dateLabel) lines.push(`📅 ${dateLabel}`);
                  lines.push("");
                  entries.forEach((e) => {
                    if (e.type === "round") {
                      lines.push(`Round ${e.round}:  ${e.start} – ${e.end}`);
                    } else {
                      lines.push(`  ☕ ${e.label} (${e.duration} min):  ${e.start} – ${e.end}`);
                    }
                  });
                  lines.push("");
                  lines.push(`🏆 Awards & wrap-up:  ~${wrapUpTime}`);
                  lines.push("");
                  lines.push(`Format: ${formatLabel}  ·  Time Control: ${timeLabel}  ·  Max Players: ${data.maxPlayers}`);
                  lines.push("Generated by ChessOTB.club");
                  return lines.join("\n");
                };

                const removeBreak = (afterRound: number) => {
                  setBreaks((prev) => {
                    const next = { ...prev };
                    delete next[afterRound];
                    return next;
                  });
                };

                const confirmBreak = (afterRound: number) => {
                  const dur = parseInt(breakDuration, 10);
                  if (!dur || dur < 1) return;
                  setBreaks((prev) => ({ ...prev, [afterRound]: { label: breakLabel.trim() || "Break", duration: dur } }));
                  setAddingBreakAfter(null);
                  setBreakLabel("Lunch");
                  setBreakDuration("30");
                };

                return (
                  <div className="mt-2 space-y-2">
                    {/* Start time input */}
                    <div className="flex items-center gap-3 px-1">
                      <label
                        className="text-[11px] font-medium whitespace-nowrap"
                        style={{ color: isDark ? T.dMuted : T.lMuted }}
                      >
                        Tournament starts at
                      </label>
                      <input
                        aria-label="Start Time"
                        type="time"
                        value={startTime}
                        onChange={(e) => setStartTime(e.target.value)}
                        className="rounded-lg border px-2.5 py-1 text-sm font-semibold"
                        style={{
                          background: isDark ? T.dCard : "#FFFFFF",
                          border: `1.5px solid ${isDark ? T.dBorderFocus : T.lBorderFocus}`,
                          color: isDark ? T.dText : T.lText,
                          outline: "none",
                          colorScheme: isDark ? "dark" : "light",
                        }}
                      />
                    </div>

                    {/* Round Buffer Time control */}
                    <div className="flex items-center gap-3 px-1">
                      <label
                        className="text-[11px] font-medium whitespace-nowrap"
                        style={{ color: isDark ? T.dMuted : T.lMuted }}
                      >
                        Round buffer
                      </label>
                      <div className="flex items-center gap-1.5">
                        {[0, 5, 10, 15, 20].map((val) => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => setRoundBuffer(val)}
                            className="text-[10px] font-semibold px-2 py-1 rounded-lg transition-all"
                            style={{
                              background: roundBuffer === val
                                ? isDark ? "rgba(77,105,64,0.30)" : "rgba(77,105,64,0.18)"
                                : isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
                              color: roundBuffer === val
                                ? T.green
                                : isDark ? T.dMuted : T.lMuted,
                              border: `1px solid ${
                                roundBuffer === val
                                  ? isDark ? "rgba(77,105,64,0.45)" : "rgba(77,105,64,0.30)"
                                  : isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)"
                              }`,
                            }}
                          >
                            {val === 0 ? "None" : `${val}m`}
                          </button>
                        ))}
                        {/* Custom value input */}
                        {![0, 5, 10, 15, 20].includes(roundBuffer) && (
                          <span
                            className="text-[10px] font-semibold px-2 py-1 rounded-lg"
                            style={{
                              background: isDark ? "rgba(77,105,64,0.30)" : "rgba(77,105,64,0.18)",
                              color: T.green,
                              border: `1px solid ${isDark ? "rgba(77,105,64,0.45)" : "rgba(77,105,64,0.30)"}`,
                            }}
                          >
                            {roundBuffer}m
                          </span>
                        )}
                        <input
                          aria-label="Round buffer duration (minutes)"
                          type="number"
                          min={0}
                          max={60}
                          value={roundBuffer}
                          onChange={(e) => {
                            const v = parseInt(e.target.value, 10);
                            if (!isNaN(v) && v >= 0 && v <= 60) setRoundBuffer(v);
                          }}
                          className="w-12 rounded-lg border px-2 py-1 text-xs text-center"
                          style={{
                            background: isDark ? T.dCard : "#FFFFFF",
                            border: `1px solid ${isDark ? T.dBorder : T.lBorder}`,
                            color: isDark ? T.dText : T.lText,
                            outline: "none",
                          }}
                          title="Custom buffer in minutes"
                        />
                        <span className="text-[10px]" style={{ color: isDark ? T.dMuted : T.lMuted }}>min</span>
                      </div>
                    </div>

                    {/* Schedule rows */}
                    <div
                      className="rounded-xl overflow-hidden"
                      style={{ border: `1px solid ${isDark ? "rgba(255,255,255,0.07)" : "rgba(67,104,80,0.12)"}` }}
                    >
                      {entries.map((entry, idx) => {
                        if (entry.type === "break") {
                          return (
                            <div
                              key={`break-${entry.afterRound}`}
                              className="flex items-center justify-between px-3 py-2"
                              style={{
                                borderTop: `1px solid ${isDark ? "rgba(255,255,255,0.05)" : "rgba(67,104,80,0.08)"}`,
                                background: isDark ? "rgba(255,200,50,0.06)" : "rgba(255,200,50,0.08)",
                              }}
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  className="text-[10px] px-1.5 py-0.5 rounded font-bold"
                                  style={{ background: isDark ? "rgba(255,200,50,0.15)" : "rgba(255,200,50,0.20)", color: isDark ? "#FCD34D" : "#92400E" }}
                                >
                                  BREAK
                                </span>
                                <span className="text-xs font-medium" style={{ color: isDark ? "#FCD34D" : "#92400E" }}>
                                  {entry.label}
                                </span>
                                <span className="text-[10px]" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                                  {entry.duration} min
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-[10px]" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                                  {entry.start} – {entry.end}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => removeBreak(entry.afterRound)}
                                  className="w-4 h-4 flex items-center justify-center rounded-full transition-colors"
                                  style={{ color: isDark ? T.dMuted : T.lMuted }}
                                  aria-label="Remove break"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          );
                        }

                        // Round row
                        const r = entry;
                        return (
                          <div key={`round-${r.round}`}>
                            <div
                              className="flex items-center justify-between px-3 py-2"
                              style={{
                                background: idx % 2 === 0
                                  ? isDark ? "rgba(255,255,255,0.02)" : "rgba(67,104,80,0.03)"
                                  : "transparent",
                                borderTop: idx > 0 ? `1px solid ${isDark ? "rgba(255,255,255,0.05)" : "rgba(67,104,80,0.08)"}` : "none",
                              }}
                            >
                              <div className="flex items-center gap-2">
                                <span
                                  className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold flex-shrink-0"
                                  style={{
                                    background: r.isLast ? T.green : isDark ? "rgba(255,255,255,0.08)" : "rgba(67,104,80,0.10)",
                                    color: r.isLast ? "#FFFFFF" : isDark ? T.dMuted : T.lSub,
                                  }}
                                >
                                  {r.round}
                                </span>
                                <span className="text-xs font-medium" style={{ color: isDark ? T.dText : T.lText }}>
                                  Round {r.round}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="text-right">
                                  <span className="text-xs font-semibold" style={{ color: isDark ? T.dText : T.lText }}>
                                    {r.start}
                                  </span>
                                  <span className="text-[10px] ml-1" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                                    – {r.end}
                                  </span>
                                </div>
                                {/* Add break button — only between rounds (not after last) */}
                                {!r.isLast && !breaks[r.round] && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAddingBreakAfter(r.round);
                                      setBreakLabel("Lunch");
                                      setBreakDuration("30");
                                    }}
                                    className="flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-md transition-all"
                                    style={{
                                      background: isDark ? "rgba(255,255,255,0.06)" : "rgba(67,104,80,0.08)",
                                      color: isDark ? T.dMuted : T.lMuted,
                                      border: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "rgba(67,104,80,0.12)"}`,
                                    }}
                                    title={`Add break after Round ${r.round}`}
                                  >
                                    + Break
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Inline break editor — appears below the round row */}
                            {addingBreakAfter === r.round && (
                              <div
                                className="px-3 py-3 space-y-2"
                                style={{
                                  borderTop: `1px solid ${isDark ? "rgba(255,255,255,0.05)" : "rgba(67,104,80,0.08)"}`,
                                  background: isDark ? "rgba(255,200,50,0.05)" : "rgba(255,200,50,0.07)",
                                }}
                              >
                                <p className="text-[10px] font-bold uppercase tracking-wider" style={{ color: isDark ? "#FCD34D" : "#92400E" }}>
                                  Break after Round {r.round}
                                </p>
                                <div className="flex items-center gap-2">
                                  {/* Label presets */}
                                  {["Lunch", "Break", "Dinner"].map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      onClick={() => setBreakLabel(preset)}
                                      className="text-[10px] font-semibold px-2 py-1 rounded-lg transition-all"
                                      style={{
                                        background: breakLabel === preset
                                          ? isDark ? "rgba(255,200,50,0.25)" : "rgba(255,200,50,0.30)"
                                          : isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
                                        color: breakLabel === preset
                                          ? isDark ? "#FCD34D" : "#92400E"
                                          : isDark ? T.dMuted : T.lMuted,
                                        border: `1px solid ${breakLabel === preset
                                          ? isDark ? "rgba(255,200,50,0.35)" : "rgba(255,200,50,0.40)"
                                          : isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)"}`,
                                      }}
                                    >
                                      {preset}
                                    </button>
                                  ))}
                                  {/* Custom label input */}
                                  <input
                                    aria-label="Custom break label"
                                    type="text"
                                    value={breakLabel}
                                    onChange={(e) => setBreakLabel(e.target.value)}
                                    placeholder="Custom"
                                    maxLength={20}
                                    className="flex-1 min-w-0 rounded-lg border px-2 py-1 text-xs"
                                    style={{
                                      background: isDark ? T.dCard : "#FFFFFF",
                                      border: `1px solid ${isDark ? T.dBorder : T.lBorder}`,
                                      color: isDark ? T.dText : T.lText,
                                      outline: "none",
                                    }}
                                  />
                                </div>
                                <div className="flex items-center gap-2">
                                  <label className="text-[10px] font-medium whitespace-nowrap" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                                    Duration
                                  </label>
                                  {[15, 30, 45, 60].map((d) => (
                                    <button
                                      key={d}
                                      type="button"
                                      onClick={() => setBreakDuration(String(d))}
                                      className="text-[10px] font-semibold px-2 py-1 rounded-lg transition-all"
                                      style={{
                                        background: breakDuration === String(d)
                                          ? isDark ? "rgba(255,200,50,0.25)" : "rgba(255,200,50,0.30)"
                                          : isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
                                        color: breakDuration === String(d)
                                          ? isDark ? "#FCD34D" : "#92400E"
                                          : isDark ? T.dMuted : T.lMuted,
                                        border: `1px solid ${breakDuration === String(d)
                                          ? isDark ? "rgba(255,200,50,0.35)" : "rgba(255,200,50,0.40)"
                                          : isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)"}`,
                                      }}
                                    >
                                      {d}m
                                    </button>
                                  ))}
                                  <input
                                    aria-label="Break duration (minutes)"
                                    type="number"
                                    min={5}
                                    max={180}
                                    value={breakDuration}
                                    onChange={(e) => setBreakDuration(e.target.value)}
                                    className="w-14 rounded-lg border px-2 py-1 text-xs text-center"
                                    style={{
                                      background: isDark ? T.dCard : "#FFFFFF",
                                      border: `1px solid ${isDark ? T.dBorder : T.lBorder}`,
                                      color: isDark ? T.dText : T.lText,
                                      outline: "none",
                                    }}
                                  />
                                  <span className="text-[10px]" style={{ color: isDark ? T.dMuted : T.lMuted }}>min</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => confirmBreak(r.round)}
                                    disabled={!breakDuration || parseInt(breakDuration, 10) < 1}
                                    className="flex-1 text-xs font-semibold py-1.5 rounded-lg transition-all"
                                    style={{
                                      background: T.green,
                                      color: "#FFFFFF",
                                      opacity: !breakDuration || parseInt(breakDuration, 10) < 1 ? 0.5 : 1,
                                    }}
                                  >
                                    Add Break
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setAddingBreakAfter(null)}
                                    className="text-xs font-medium px-3 py-1.5 rounded-lg transition-all"
                                    style={{
                                      background: isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.05)",
                                      color: isDark ? T.dMuted : T.lMuted,
                                    }}
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Wrap-up row */}
                      <div
                        className="flex items-center justify-between px-3 py-2"
                        style={{
                          borderTop: `1px solid ${isDark ? "rgba(255,255,255,0.05)" : "rgba(67,104,80,0.08)"}`,
                          background: isDark ? "rgba(77,105,64,0.10)" : "rgba(77,105,64,0.06)",
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" style={{ color: T.green }} />
                          <span className="text-xs font-medium" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                            Awards &amp; wrap-up
                          </span>
                        </div>
                        <span className="text-xs font-semibold" style={{ color: T.green }}>
                          ~{wrapUpTime}
                        </span>
                      </div>
                    </div>
                    {/* Copy Schedule button */}
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(buildScheduleText());
                          setScheduleCopied(true);
                          setTimeout(() => setScheduleCopied(false), 2500);
                        } catch {
                          // fallback: select a hidden textarea
                        }
                      }}
                      className="w-full flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold transition-all"
                      style={{
                        background: scheduleCopied
                          ? isDark ? "rgba(77,105,64,0.30)" : "rgba(77,105,64,0.18)"
                          : isDark ? "rgba(255,255,255,0.05)" : "rgba(67,104,80,0.06)",
                        border: `1px solid ${
                          scheduleCopied
                            ? isDark ? "rgba(77,105,64,0.50)" : "rgba(77,105,64,0.35)"
                            : isDark ? "rgba(255,255,255,0.09)" : "rgba(67,104,80,0.14)"
                        }`,
                        color: scheduleCopied ? T.green : isDark ? T.dMuted : T.lMuted,
                      }}
                    >
                      {scheduleCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          Schedule copied!
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy schedule to clipboard
                        </>
                      )}
                    </button>
                  </div>
                );
              })()}
            </div>
          </div>
        );
      })()}

    </div>
  );
}


// ─── Quads ELO Grouping Preview ───────────────────────────────────────────────
function QuadsEloPreview({
  maxPlayers,
  isDark,
  T,
}: {
  maxPlayers: number;
  isDark: boolean;
  T: Record<string, string>;
}) {
  const { quadCount, bottomSwissPlayerCount } = getQuadSectionPlan(maxPlayers);
  const numSections = quadCount + (bottomSwissPlayerCount > 0 ? 1 : 0);
  const eloTop = 2200;
  const eloBot = 800;
  const spread = eloTop - eloBot;
  const sectionSpread = numSections > 1 ? Math.round(spread / numSections) : spread;

  const sectionColors = [
    { bg: "rgba(255,215,0,0.12)",   border: "rgba(255,215,0,0.30)",   label: "#FFD700", rank: "Q1" },
    { bg: "rgba(192,192,192,0.10)", border: "rgba(192,192,192,0.28)", label: "#C0C0C0", rank: "Q2" },
    { bg: "rgba(205,127,50,0.10)",  border: "rgba(205,127,50,0.28)",  label: "#CD7F32", rank: "Q3" },
    { bg: "rgba(124,245,98,0.08)",  border: "rgba(124,245,98,0.20)",  label: "#7CF562", rank: "Q4" },
  ];

  const sections = Array.from({ length: numSections }, (_, i) => {
    const hiElo = eloTop - i * sectionSpread;
    const loElo = hiElo - sectionSpread + 1;
    const color = sectionColors[Math.min(i, sectionColors.length - 1)];
    const isBottomSwiss = bottomSwissPlayerCount > 0 && i === numSections - 1;
    const label = isBottomSwiss ? "Swiss" : numSections <= 4 ? color.rank : `Q${i + 1}`;
    return { label, hiElo, loElo, color, playerCount: isBottomSwiss ? bottomSwissPlayerCount : 4 };
  });

  return (
    <div
      className="rounded-2xl border overflow-hidden"
      style={{
        background: isDark ? "rgba(77,105,64,0.05)" : "#F4F8F3",
        border: `1.5px solid ${isDark ? "rgba(77,105,64,0.18)" : "rgba(77,105,64,0.14)"}`,
        padding: "16px 18px",
      }}
    >
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4" style={{ color: T.green }} />
          <span className="text-sm font-semibold" style={{ color: isDark ? T.dText : T.lText }}>
            ELO Grouping Preview
          </span>
        </div>
        <span
          className="text-[10px] font-medium px-2 py-0.5 rounded-full"
          style={{ background: isDark ? "rgba(77,105,64,0.20)" : "#D1FAE5", color: T.green }}
        >
          {quadCount > 0 ? `${quadCount} quad${quadCount !== 1 ? "s" : ""}` : ""}{quadCount > 0 && bottomSwissPlayerCount > 0 ? " + " : ""}{bottomSwissPlayerCount > 0 ? `${bottomSwissPlayerCount}-player Swiss` : ""} &middot; {maxPlayers} players
        </span>
      </div>

      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: "repeat(2, 1fr)" }}
      >
        {sections.map((sec) => (
          <div
            key={sec.label}
            className="rounded-xl p-3"
            style={{
              background: sec.color.bg,
              border: `1.5px solid ${sec.color.border}`,
            }}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold" style={{ color: sec.color.label }}>
                {sec.label}
              </span>
              <span
                className="text-[10px] font-medium px-1.5 py-0.5 rounded-full"
                style={{
                  background: isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.06)",
                  color: isDark ? "rgba(255,255,255,0.50)" : "rgba(0,0,0,0.45)",
                }}
              >
                {sec.loElo}&ndash;{sec.hiElo}
              </span>
            </div>
            <div className="space-y-1">
              {Array.from({ length: sec.playerCount }, (_, pi) => (
                <div
                  key={pi}
                  className="flex items-center gap-1.5 rounded-lg px-2 py-1"
                  style={{
                    background: isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)",
                  }}
                >
                  <div
                    className="w-4 h-4 rounded-full flex-shrink-0"
                    style={{ background: isDark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.08)" }}
                  />
                  <div
                    className="h-2 rounded-full"
                    style={{
                      background: isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.07)",
                      width: `${55 + pi * 10}%`,
                    }}
                  />
                  <span
                    className="text-[10px] font-mono ml-auto"
                    style={{ color: isDark ? "rgba(255,255,255,0.30)" : "rgba(0,0,0,0.30)" }}
                  >
                    ~{Math.round(sec.hiElo - (pi * sectionSpread) / sec.playerCount)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <p className="text-[10px] mt-3" style={{ color: isDark ? "rgba(255,255,255,0.28)" : "rgba(0,0,0,0.38)" }}>
        Illustrative grouping only. Actual sections are formed from registered players&apos; live ratings.
      </p>
    </div>
  );
}

// ─── Segmented Tournament Setup (Quickstart, Quads, and Large Event) ─────────

function projectedEliminationCutoff(data: Pick<WizardData, "maxPlayers" | "elimCutoff">): number {
  return Math.min(data.elimCutoff ?? suggestElimCutoff(data.maxPlayers), suggestElimCutoff(data.maxPlayers));
}

function SelectedSettingCheck({ isDark }: { isDark: boolean }) {
  return (
    <span aria-hidden="true" className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full" style={{ background: isDark ? "rgba(168,218,181,0.16)" : T.greenBg, color: isDark ? "#A8DAB5" : T.green }}>
      <Check className="h-4 w-4" strokeWidth={2.5} />
    </span>
  );
}

function LargeEventPlan({ data, isDark }: { data: WizardData; isDark: boolean }) {
  if (data.format !== "swiss_elim") return null;
  const cut = projectedEliminationCutoff(data);
  const knockoutRounds = Math.ceil(Math.log2(cut));
  return (
    <div className="rounded-2xl px-5 py-4" style={{ background: isDark ? "rgba(77,105,64,0.14)" : "#F3F8F3", color: isDark ? T.dSub : T.lSub }}>
      <p className="text-sm font-semibold">Projected plan</p>
      <p className="mt-2 text-base font-semibold leading-relaxed" style={{ color: isDark ? T.dText : T.lText }}>{`${data.rounds} Swiss rounds → Top ${cut} advance → ${knockoutRounds} knockout rounds`}</p>
      <p className="mt-2 text-sm leading-relaxed">{data.rounds + knockoutRounds} projected total rounds, including knockout.</p>
      <p className="mt-2 text-sm leading-relaxed">Based on up to {data.maxPlayers} players. The final cut depends on eligible attendance and is confirmed before the bracket is published.</p>
    </div>
  );
}

function SegmentedOnboardingStep({
  step,
  data,
  onChange,
  isDark,
  ownedClubs,
  loadingClubs,
}: {
  step: number;
  data: WizardData;
  onChange: (p: Partial<WizardData>) => void;
  isDark: boolean;
  ownedClubs: Club[];
  loadingClubs: boolean;
}) {
  const formatOptions: { value: WizardData["format"]; label: string; detail: string }[] = [
    { value: "swiss", label: "Swiss", detail: "Score-group pairings" },
    { value: "doubleswiss", label: "Double Swiss", detail: "Both colors per round" },
    { value: "roundrobin", label: "Round Robin", detail: "Everyone plays everyone" },
    { value: "elimination", label: "Elimination", detail: "Single knockout" },
    { value: "swiss_elim", label: "Swiss + Elim", detail: "Qualification then bracket" },
    { value: "quads", label: "Quads", detail: "Four-player sections" },
  ];
  const playerOptions = data.format === "quads" ? [4, 8, 12, 16, 18, 20, 24, 32, 40, 48, 100] : [8, 12, 16, 24, 32, 48, 64, 100];
  const roundOptions = [3, 4, 5, 6, 7, 9, 11];
  const isCustomTime = data.timePreset === "custom";
  const activeTime = TIME_PRESETS.find((preset) => preset.sub === data.timePreset);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [coverCropSrc, setCoverCropSrc] = useState<string | null>(null);
  const { quadCount, bottomSwissPlayerCount } = data.format === "quads"
    ? getQuadSectionPlan(data.maxPlayers)
    : { quadCount: 0, bottomSwissPlayerCount: 0 };
  const sectionStyle = {
    background: isDark ? "rgba(255,255,255,0.035)" : "#FFFFFF",
    border: `1px solid ${isDark ? "rgba(255,255,255,0.10)" : "#E4E9E4"}`,
    boxShadow: isDark ? "0 4px 16px rgba(0,0,0,0.12)" : "0 4px 16px rgba(32,61,42,0.04)",
  };
  const selectedColor = isDark ? "#A8DAB5" : T.green;
  const selectionStyle = (active: boolean) => ({
    background: active ? (isDark ? "rgba(93,164,112,0.20)" : "#EEF6EF") : isDark ? "rgba(255,255,255,0.035)" : "#FBFCFB",
    border: `1.5px solid ${active ? selectedColor : isDark ? "rgba(255,255,255,0.10)" : "#E2E8E2"}`,
    boxShadow: active ? `0 0 0 3px ${isDark ? "rgba(93,164,112,0.12)" : "rgba(67,104,80,0.10)"}` : "none",
  });
  const selectFormat = (format: WizardData["format"]) => {
    const next: Partial<WizardData> = { format };
    if (format === "quads") {
      next.rounds = 3;
      if (data.maxPlayers < 4) next.maxPlayers = 16;
    } else if (format === "roundrobin") {
      next.rounds = Math.max(3, data.maxPlayers - 1);
    } else if (format === "swiss" || format === "doubleswiss") {
      next.rounds = recommendedRounds(data.maxPlayers);
    } else if (format === "swiss_elim" && data.format !== "swiss_elim") {
      next.elimCutoff = undefined;
    }
    onChange(next);
  };

  const handleCoverFile = async (file: File) => {
    if (!file.type.startsWith("image/") || file.size > 8 * 1024 * 1024) {
      toast.error("Use an image under 8 MB for the tournament cover.");
      return;
    }
    try {
      setCoverCropSrc(await readImageFile(file));
    } catch {
      toast.error("Could not read the cover image. Please try another file.");
    }
  };

  const card = (content: React.ReactNode) => (
    <div className="mx-auto w-full max-w-3xl rounded-[24px] p-5 sm:p-6" style={sectionStyle}>
      {content}
    </div>
  );

  if (step === 0) {
    return card(
      <div className="space-y-7">
        <div>
          <TextInput value={data.name} onChange={(name) => onChange({ name })} placeholder="e.g. Friday Night Blitz" ariaLabel="Tournament name" icon={Trophy} autoFocus isDark={isDark} large />
          <p className="mt-3 text-base leading-relaxed" style={{ color: isDark ? T.dMuted : T.lMuted }}>
            This is what players will see on the join page, pairings, and standings.
          </p>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between">
            <Label isDark={isDark}>Tournament cover</Label>
            <span className="text-xs" style={{ color: isDark ? T.dMuted : T.lMuted }}>Optional</span>
          </div>
          <input
            ref={coverInputRef}
            aria-label="Upload tournament cover"
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void handleCoverFile(file);
              event.target.value = "";
            }}
          />
          <ImageCropDialog
            imageSrc={coverCropSrc}
            title="Crop tournament cover"
            description="Move and scale your image so it fills the tournament banner exactly as intended."
            aspect={16 / 9}
            output={{ width: 1200, height: 675, quality: 0.82 }}
            onApply={(coverImageUrl) => { onChange({ coverImageUrl }); setCoverCropSrc(null); }}
            onCancel={() => setCoverCropSrc(null)}
          />
          {data.coverImageUrl ? (
            <div className="relative h-36 overflow-hidden rounded-2xl border" style={{ borderColor: isDark ? T.dInputBorder : T.lInputBorder }}>
              <img src={data.coverImageUrl} alt="Tournament cover preview" className="h-full w-full object-cover" />
              <div className="absolute inset-0 flex items-center justify-center gap-3 bg-black/45 opacity-0 transition-opacity duration-200 hover:opacity-100 focus-within:opacity-100">
                <button type="button" onClick={() => coverInputRef.current?.click()} className="rounded-xl bg-white/20 px-4 py-2 text-sm font-semibold text-white backdrop-blur-sm">Adjust</button>
                <button type="button" onClick={() => onChange({ coverImageUrl: "" })} className="rounded-xl bg-red-700/70 px-4 py-2 text-sm font-semibold text-white backdrop-blur-sm">Remove</button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => coverInputRef.current?.click()}
              className="flex min-h-28 w-full items-center justify-center rounded-2xl border-2 border-dashed px-5 text-center text-sm font-medium transition-colors"
              style={{ borderColor: isDark ? "rgba(255,255,255,0.18)" : "#D1D5DB", color: isDark ? T.dSub : T.lSub, background: isDark ? "rgba(255,255,255,0.035)" : "#F9FAFB" }}
            >
              Add a cover photo, then crop to fit the banner
            </button>
          )}
        </div>
      </div>,
    );
  }

  if (step === 1) {
    return card(
      <div className="space-y-7">
        <div>
          <TextInput value={data.date} onChange={(date) => onChange({ date })} type="date" ariaLabel="Tournament date" icon={Calendar} isDark={isDark} large />
          <p className="mt-3 text-base leading-relaxed" style={{ color: isDark ? T.dMuted : T.lMuted }}>
            Players will see this date before they check in through your QR invite.
          </p>
        </div>
      </div>,
    );
  }

  if (step === 2) {
    return card(
      <div className="space-y-7">
        <div>
          <TextInput value={data.venue} onChange={(venue) => onChange({ venue })} placeholder="e.g. Marshall Chess Club" ariaLabel="Tournament location" icon={MapPin} isDark={isDark} large />
        </div>
        {(loadingClubs || ownedClubs.length > 0) && (
          <ClubLinkDropdown data={data} onChange={onChange} isDark={isDark} ownedClubs={ownedClubs} loading={loadingClubs} />
        )}
        {!loadingClubs && ownedClubs.length === 0 && data.clubId && data.clubName && (
          <div className="flex items-center gap-2.5 rounded-2xl border px-4 py-3" style={{ background: isDark ? "rgba(77,105,64,0.10)" : "#FBFADA", border: `1.5px solid ${isDark ? "rgba(77,105,64,0.30)" : "#C6D9C9"}` }}>
            <Trophy className="h-4 w-4 flex-shrink-0" style={{ color: T.green }} strokeWidth={1.8} />
            <span className="text-sm" style={{ color: isDark ? T.dSub : T.lSub }}>Linked to club:</span>
            <span className="text-sm font-semibold" style={{ color: isDark ? T.dText : T.lText }}>{data.clubName}</span>
          </div>
        )}
      </div>,
    );
  }

  if (step === 3) {
    return card(
      <div className="space-y-8">
        <div className="grid gap-5 sm:grid-cols-3">
          <div>
            <Label isDark={isDark}>Format</Label>
            <div className="relative wizard-setting-select">
              <select aria-label="Tournament Format" value={data.format} onChange={(event) => selectFormat(event.target.value as WizardData["format"])} className="h-14 w-full appearance-none rounded-2xl px-4 text-base font-semibold outline-none" style={{ background: isDark ? T.dInput : T.lInput, border: `1.5px solid ${isDark ? T.dInputBorder : T.lInputBorder}`, color: isDark ? T.dText : T.lText, paddingRight: "3rem" }}>
                {formatOptions.map((option) => <option key={option.value} value={option.value} aria-selected={data.format === option.value}>{option.label}</option>)}
              </select>
              <span className="pointer-events-none absolute right-3 top-4"><SelectedSettingCheck isDark={isDark} /></span>
            </div>
            <p className="mt-2 text-sm leading-relaxed" style={{ color: isDark ? T.dMuted : T.lMuted }}>{formatOptions.find((option) => option.value === data.format)?.detail}</p>
          </div>
          <div>
            <Label isDark={isDark}>{data.format === "swiss_elim" ? "Swiss rounds" : "# Rounds"}</Label>
            <div className="relative wizard-setting-select">
              <select aria-label="Tournament Rounds" value={data.format === "quads" ? 3 : data.rounds} disabled={data.format === "quads"} onChange={(event) => onChange({ rounds: Number(event.target.value) })} className="h-14 w-full appearance-none rounded-2xl px-4 text-base font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-70" style={{ background: isDark ? T.dInput : T.lInput, border: `1.5px solid ${isDark ? T.dInputBorder : T.lInputBorder}`, color: isDark ? T.dText : T.lText, paddingRight: "3rem" }}>
                {(data.format === "quads" ? [3] : roundOptions).map((rounds) => <option key={rounds} value={rounds} aria-selected={(data.format === "quads" ? 3 : data.rounds) === rounds}>{rounds} {data.format === "swiss_elim" ? "Swiss rounds" : "rounds"}{data.format === "quads" ? " · fixed" : ""}</option>)}
              </select>
              <span className="pointer-events-none absolute right-3 top-4"><SelectedSettingCheck isDark={isDark} /></span>
            </div>
            <p className="mt-2 text-sm leading-relaxed" style={{ color: isDark ? T.dMuted : T.lMuted }}>{data.format === "quads" ? "Three rounds is fixed for every quad." : data.format === "swiss_elim" ? "Qualification only. Knockout rounds are additional." : "Choose the planned number of pairings."}</p>
          </div>
          <div>
            <Label isDark={isDark}>Max Players</Label>
            <div className="relative wizard-setting-select">
              <select aria-label="Maximum Players" value={data.maxPlayers} onChange={(event) => onChange({ maxPlayers: Number(event.target.value) })} className="h-14 w-full appearance-none rounded-2xl px-4 text-base font-semibold outline-none" style={{ background: isDark ? T.dInput : T.lInput, border: `1.5px solid ${isDark ? T.dInputBorder : T.lInputBorder}`, color: isDark ? T.dText : T.lText, paddingRight: "3rem" }}>
                {playerOptions.map((maxPlayers) => <option key={maxPlayers} value={maxPlayers} aria-selected={data.maxPlayers === maxPlayers}>{maxPlayers} players</option>)}
              </select>
              <span className="pointer-events-none absolute right-3 top-4"><SelectedSettingCheck isDark={isDark} /></span>
            </div>
            <p className="mt-2 text-sm leading-relaxed" style={{ color: isDark ? T.dMuted : T.lMuted }}>Registration closes once this capacity is reached.</p>
          </div>
        </div>
        {data.format === "swiss_elim" ? (
          <>
            <div>
              <Label isDark={isDark}>Planned qualifying cut</Label>
              <div className="relative wizard-setting-select">
                <select aria-label="Planned qualifying cut" value={data.elimCutoff == null ? "auto" : projectedEliminationCutoff(data)} onChange={(event) => onChange({ elimCutoff: event.target.value === "auto" ? undefined : Number(event.target.value) })} className="h-14 w-full appearance-none rounded-2xl px-4 text-base font-semibold outline-none" style={{ background: isDark ? T.dInput : T.lInput, border: `1.5px solid ${isDark ? T.dInputBorder : T.lInputBorder}`, color: isDark ? T.dText : T.lText, paddingRight: "3rem" }}>
                  <option value="auto" aria-selected={data.elimCutoff == null}>Attendance-based · projected Top {suggestElimCutoff(data.maxPlayers)}</option>
                  {[2, 4, 8, 16, 32, 64].filter((cut) => cut <= suggestElimCutoff(data.maxPlayers)).map((cut) => <option key={cut} value={cut} aria-selected={data.elimCutoff != null && projectedEliminationCutoff(data) === cut}>Top {cut} advance</option>)}
                </select>
                <span className="pointer-events-none absolute right-3 top-4"><SelectedSettingCheck isDark={isDark} /></span>
              </div>
            </div>
            <LargeEventPlan data={data} isDark={isDark} />
          </>
        ) : (
          <div className="rounded-2xl px-5 py-4 text-base leading-relaxed" style={{ background: isDark ? "rgba(77,105,64,0.14)" : "#F3F8F3", color: isDark ? T.dSub : T.lSub }}>
            {data.format === "quads"
              ? `Your players will be grouped into ${quadCount > 0 ? `${quadCount} rating-based quad${quadCount !== 1 ? "s" : ""} of four` : "a bottom Swiss section"}${bottomSwissPlayerCount > 0 ? `${quadCount > 0 ? " plus " : ""}a ${bottomSwissPlayerCount}-player bottom Swiss section` : ""}.`
              : `${getTournamentFormatLabel(data.format)} · ${data.rounds} rounds · up to ${data.maxPlayers} players.`}
          </div>
        )}
      </div>,
    );
  }

  if (step === 4) {
    return card(
      <div className="space-y-8">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {TIME_PRESETS.map((preset) => {
            const active = data.timePreset === preset.sub;
            return (
              <button key={preset.sub} type="button" aria-pressed={active} onClick={() => onChange(preset.base === -1 ? { timePreset: "custom" } : { timePreset: preset.sub, timeBase: preset.base, timeIncrement: preset.inc, ratingType: preset.label === "Bullet" || preset.label === "Blitz" ? "blitz" : "rapid" })} className="relative min-h-[88px] rounded-2xl px-4 py-4 text-left transition-all duration-200 active:scale-[0.99] wizard-setting-card" style={selectionStyle(active)}>
                {active && <span className="absolute right-2 top-2"><SelectedSettingCheck isDark={isDark} /></span>}
                <span className="block text-lg font-bold" style={{ color: active ? selectedColor : isDark ? T.dText : T.lText }}>{preset.sub === "custom" ? "Custom" : preset.sub}</span>
                <span className="mt-1 block text-sm" style={{ color: isDark ? T.dMuted : T.lMuted }}>{preset.sub === "custom" ? "Set manually" : preset.label}</span>
              </button>
            );
          })}
        </div>
        {isCustomTime && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label isDark={isDark}>Base time (min)</Label>
              <input aria-label="Custom Base" type="number" min={1} max={180} value={data.timeBase} onChange={(event) => onChange({ timeBase: Math.max(1, Number(event.target.value) || 1) })} className="w-full rounded-2xl px-4 py-3 text-lg font-semibold outline-none" style={{ background: isDark ? T.dInput : T.lInput, border: `1.5px solid ${isDark ? T.dInputBorder : T.lInputBorder}`, color: isDark ? T.dText : T.lText }} />
            </div>
            <div>
              <Label isDark={isDark}>Increment (sec)</Label>
              <input aria-label="Custom Inc" type="number" min={0} max={60} value={data.timeIncrement} onChange={(event) => onChange({ timeIncrement: Math.max(0, Number(event.target.value) || 0) })} className="w-full rounded-2xl px-4 py-3 text-lg font-semibold outline-none" style={{ background: isDark ? T.dInput : T.lInput, border: `1.5px solid ${isDark ? T.dInputBorder : T.lInputBorder}`, color: isDark ? T.dText : T.lText }} />
            </div>
          </div>
        )}
        <div className="rounded-2xl px-5 py-4 text-base" style={{ background: isDark ? "rgba(77,105,64,0.14)" : "#F3F8F3", color: isDark ? T.dSub : T.lSub }}>
          {activeTime ? `${activeTime.sub} is a ${activeTime.label.toLowerCase()} time control.` : isCustomTime ? `${data.timeBase}+${data.timeIncrement} custom time control.` : "Choose a time control to continue."}
        </div>
      </div>,
    );
  }

  if (step === 5) {
    const platforms: { value: WizardData["ratingSystem"]; label: string; detail: string }[] = [
      { value: "chess.com", label: "Chess.com", detail: "Live Rapid and Blitz ratings" },
      { value: "lichess", label: "Lichess", detail: "Lichess rating source" },
      { value: "fide", label: "FIDE", detail: "Classical rating source" },
      { value: "unrated", label: "Unrated", detail: "No online rating required" },
    ];
    return card(
      <div className="space-y-8">
        <div>
          <Label isDark={isDark}>Platform</Label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {platforms.map((platform) => {
              const active = data.ratingSystem === platform.value;
              return (
                <button key={platform.value} type="button" aria-pressed={active} onClick={() => onChange({ ratingSystem: platform.value })} className="rounded-2xl px-5 py-4 text-left transition-all wizard-setting-card" style={selectionStyle(active)}>
                  <span className="flex items-center justify-between gap-2 text-base font-semibold" style={{ color: active ? selectedColor : isDark ? T.dText : T.lText }}>{platform.label}{active && <SelectedSettingCheck isDark={isDark} />}</span>
                  <span className="mt-1 block text-sm" style={{ color: isDark ? T.dMuted : T.lMuted }}>{platform.detail}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <Label isDark={isDark}>ELO Rating</Label>
          <div className="grid grid-cols-2 gap-2">
            {(["rapid", "blitz"] as const).map((ratingType) => {
              const active = data.ratingType === ratingType;
              return (
                <button key={ratingType} type="button" aria-pressed={active} onClick={() => onChange({ ratingType })} className="rounded-2xl px-5 py-4 text-left transition-all wizard-setting-card" style={selectionStyle(active)}>
                  <span className="flex items-center justify-between gap-2 text-base font-semibold capitalize" style={{ color: active ? selectedColor : isDark ? T.dText : T.lText }}>{ratingType}{active && <SelectedSettingCheck isDark={isDark} />}</span>
                  <span className="mt-1 block text-sm" style={{ color: isDark ? T.dMuted : T.lMuted }}>{ratingType === "rapid" ? "Longer online games" : "Faster online games"}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>,
    );
  }

  const stages = [
    { label: "Event", detail: data.date ? new Date(`${data.date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Date to be set", icon: Calendar },
    { label: "Registration", detail: `Up to ${data.maxPlayers} players`, icon: Users2 },
    { label: "Pairings", detail: data.format === "swiss_elim" ? `${data.rounds} Swiss qualification rounds` : `${getTournamentFormatLabel(data.format)} · ${data.rounds} rounds`, icon: Shuffle },
    { label: "Live play", detail: data.timePreset || `${data.timeBase}+${data.timeIncrement}`, icon: Clock },
  ];
  return card(
    <div className="space-y-7">
      <p className="text-base leading-relaxed" style={{ color: isDark ? T.dMuted : T.lMuted }}>Review the plan below. You can always return to an earlier question to refine it.</p>
      <div className="space-y-2">
        <p className="break-words text-2xl font-bold" style={{ color: isDark ? T.dText : T.lText }}>{data.name}</p>
        <p className="flex items-start gap-2 break-words text-base" style={{ color: isDark ? T.dSub : T.lSub }}><MapPin aria-hidden="true" className="mt-0.5 h-5 w-5 flex-shrink-0" />{data.venue || "Venue not set"}</p>
      </div>
      <LargeEventPlan data={data} isDark={isDark} />
      <div className="overflow-hidden rounded-[20px] border" style={{ borderColor: isDark ? "rgba(255,255,255,0.10)" : "#E2EAE2", background: isDark ? "rgba(0,0,0,0.13)" : "#F8FBF8" }}>
        <div className="grid gap-px sm:grid-cols-2" style={{ background: isDark ? "rgba(255,255,255,0.10)" : "#E2EAE2" }}>
          {stages.map((stage, index) => {
            const Icon = stage.icon;
            return (
              <div key={stage.label} className="relative min-h-[132px] p-5" style={{ background: isDark ? "oklch(0.24 0.06 145)" : "#FFFFFF" }}>
                <span className="absolute right-5 top-5 text-xs font-bold tracking-[0.16em]" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#96A59A" }}>0{index + 1}</span>
                <div className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: isDark ? "rgba(93,164,112,0.16)" : "#EAF4EB", color: T.green }}><Icon className="h-[18px] w-[18px]" /></div>
                <p className="mt-3 text-base font-semibold" style={{ color: isDark ? T.dText : T.lText }}>{stage.label}</p>
                <p className="mt-1 text-sm leading-relaxed" style={{ color: isDark ? T.dMuted : T.lMuted }}>{stage.detail}</p>
              </div>
            );
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl px-5 py-4 text-base" style={{ background: isDark ? "rgba(77,105,64,0.14)" : "#F0F7F1", color: isDark ? T.dSub : T.lSub }}>
        <span className="font-semibold" style={{ color: T.green }}>{data.ratingSystem === "chess.com" ? "Chess.com" : data.ratingSystem === "lichess" ? "Lichess" : data.ratingSystem === "fide" ? "FIDE" : "Unrated"}</span>
        <span aria-hidden="true">•</span>
        <span className="capitalize">{data.ratingType} ELO</span>
      </div>
    </div>,
  );
}

// ─── Step 1: Details (Schedule path) ─────────────────────────────────────────

function StepDetails({
  data,
  onChange,
  isDark,
  ownedClubs,
  loadingClubs,
}: {
  data: WizardData;
  onChange: (p: Partial<WizardData>) => void;
  isDark: boolean;
  ownedClubs: Club[];
  loadingClubs: boolean;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [coverCropSrc, setCoverCropSrc] = useState<string | null>(null);

  const handleCoverFile = async (file: File) => {
    if (!file.type.startsWith("image/") || file.size > 8 * 1024 * 1024) return;
    try {
      setCoverCropSrc(await readImageFile(file));
    } catch {
      toast.error("Could not read the cover image. Please try another file.");
    }
  };

  const ratingOptions: { value: WizardData["ratingSystem"]; label: string; sub: string }[] = [
    { value: "chess.com", label: "chess.com", sub: "Rapid / Blitz ELO" },
    { value: "lichess", label: "Lichess", sub: "Lichess rating" },
    { value: "fide", label: "FIDE", sub: "Classical rating" },
    { value: "unrated", label: "Unrated", sub: "No ELO required" },
  ];

  return (
    <div className="space-y-8 lg:space-y-10">
      {/* Cover Image Upload */}
      <div>
        <Label isDark={isDark} hint="optional">Cover Photo</Label>
        <input
          aria-label="Upload cover photo"
          ref={coverInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) handleCoverFile(f); }}
        />
        <ImageCropDialog
          imageSrc={coverCropSrc}
          title="Crop tournament cover"
          description="Move and scale your image so it fills the tournament banner exactly as intended."
          aspect={16 / 9}
          output={{ width: 1200, height: 675, quality: 0.82 }}
          onApply={(coverImageUrl) => { onChange({ coverImageUrl }); setCoverCropSrc(null); }}
          onCancel={() => setCoverCropSrc(null)}
        />
        {data.coverImageUrl ? (
          <div className="relative rounded-2xl overflow-hidden" style={{ height: 160 }}>
            <img src={data.coverImageUrl} alt="Cover" className="w-full h-full object-cover" />
            <div className="absolute inset-0 bg-black/40 opacity-0 hover:opacity-100 transition-opacity duration-200 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => coverInputRef.current?.click()}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-white"
                style={{ background: "rgba(255,255,255,0.20)", backdropFilter: "blur(8px)" }}
              >Change</button>
              <button
                type="button"
                onClick={() => onChange({ coverImageUrl: "" })}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-white"
                style={{ background: "rgba(220,38,38,0.60)", backdropFilter: "blur(8px)" }}
              >Remove</button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => coverInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => { e.preventDefault(); setIsDragging(false); const f = e.dataTransfer.files?.[0]; if (f) handleCoverFile(f); }}
            className="w-full rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-2 transition-all duration-200"
            style={{
              height: 120,
              borderColor: isDragging ? T.green : isDark ? "rgba(255,255,255,0.18)" : "#D1D5DB",
              background: isDragging ? T.greenBg : isDark ? "rgba(255,255,255,0.04)" : "#F9FAFB",
            }}
          >
            <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: T.greenBg }}>
              <svg className="w-5 h-5" style={{ color: T.green }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            </div>
            <p className="text-sm font-medium" style={{ color: isDark ? "rgba(255,255,255,0.55)" : "#436850" }}>Drop an image or click to upload</p>
            <p className="text-xs" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}>JPG, PNG, WebP — shown in the tournament banner</p>
          </button>
        )}
      </div>

      {/* Tournament name — hero input */}
      <div>
        <Label isDark={isDark} hint="required">Tournament Name</Label>
        <TextInput
          value={data.name}
          onChange={(v) => onChange({ name: v })}
          placeholder="e.g. Spring Open 2026"
          icon={Trophy}
          autoFocus
          isDark={isDark}
          large
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <Label isDark={isDark} hint="optional">Venue</Label>
          <TextInput
            value={data.venue}
            onChange={(v) => onChange({ venue: v })}
            placeholder="Marshall Chess Club"
            icon={MapPin}
            isDark={isDark}
          />
        </div>
        <div>
          <Label isDark={isDark}>Date</Label>
          <TextInput
            value={data.date}
            onChange={(v) => onChange({ date: v })}
            type="date"
            icon={Calendar}
            isDark={isDark}
          />
        </div>
      </div>

      <div>
        <Label isDark={isDark} hint="optional">Description</Label>
        <TextArea
          value={data.description}
          onChange={(v) => onChange({ description: v })}
          placeholder="Prizes, dress code, parking info…"
          isDark={isDark}
        />
      </div>

      <div>
        <Label isDark={isDark}>Rating System</Label>
        <div className="grid grid-cols-2 gap-3">
          {ratingOptions.map((opt) => {
            const active = data.ratingSystem === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => onChange({ ratingSystem: opt.value })}
                className="flex flex-col items-start rounded-2xl border text-left transition-all duration-200"
                style={{
                  padding: "16px 18px",
                  background: active ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                  border: `2px solid ${active ? T.green : isDark ? T.dBorder : T.lBorder}`,
                  boxShadow: active ? `0 0 0 3px ${T.greenRing}` : "none",
                }}
              >
                <span className="text-base font-semibold" style={{ color: active ? T.green : isDark ? T.dText : T.lText }}>
                  {opt.label}
                </span>
                <span className="text-sm mt-1" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                  {opt.sub}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Link to Club — only shown for signed-in owners with at least one club */}
      {(loadingClubs || ownedClubs.length > 0) && (
        <ClubLinkDropdown
          data={data}
          onChange={onChange}
          isDark={isDark}
          ownedClubs={ownedClubs}
          loading={loadingClubs}
        />
      )}
      {/* Fallback: static badge when pre-linked (e.g. from club dashboard) */}
      {!loadingClubs && ownedClubs.length === 0 && data.clubId && data.clubName && (
        <div
          className="flex items-center gap-2.5 rounded-2xl border px-4 py-3"
          style={{
            background: isDark ? "rgba(77,105,64,0.10)" : "#FBFADA",
            border: `1.5px solid ${isDark ? "rgba(77,105,64,0.30)" : "#C6D9C9"}`,
          }}
        >
          <Trophy className="w-4 h-4 flex-shrink-0" style={{ color: T.green }} strokeWidth={1.8} />
          <span className="text-sm" style={{ color: isDark ? T.dSub : T.lSub }}>Linked to club:</span>
          <span className="text-sm font-semibold" style={{ color: isDark ? T.dText : T.lText }}>
            {data.clubName}
          </span>
        </div>
      )}

    </div>
  );
}

// ─── Step 2: Format ───────────────────────────────────────────────────────────

function StepFormat({
  data,
  onChange,
  isDark,
}: {
  data: WizardData;
  onChange: (p: Partial<WizardData>) => void;
  isDark: boolean;
}) {
  const formats = [
    { value: "swiss" as const, label: "Swiss System", desc: "Paired by score — best for large groups.", icon: Shuffle },
    { value: "doubleswiss" as const, label: "Double Swiss", desc: "Each pairing plays both colors per round — maximum fairness.", icon: Shuffle },
    { value: "roundrobin" as const, label: "Round Robin", desc: "Everyone plays everyone — best for small groups.", icon: Users },
    { value: "elimination" as const, label: "Elimination", desc: "Single knockout bracket — fast and exciting.", icon: Trophy },
    { value: "quads" as const, label: "Quads", desc: "4-player rating sections — each quad plays a 3-round round robin.", icon: Users2 },
  ];

  const roundOptions = [3, 4, 5, 6, 7, 9, 11];
  const playerOptions = [8, 12, 16, 20, 24, 32, 48, 64, 100];

  return (
    <div className="space-y-8">
      <div>
        <Label isDark={isDark}>Tournament Format</Label>
        <div className="space-y-2.5">
          {formats.map((f) => {
            const Icon = f.icon;
            const active = data.format === f.value;
            return (
              <button
                key={f.value}
                type="button"
                onClick={() => onChange({ format: f.value })}
                className="w-full flex items-center gap-5 rounded-2xl border text-left transition-all duration-200"
                style={{
                  padding: "18px 20px",
                  background: active ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                  border: `2px solid ${active ? T.green : isDark ? T.dBorder : T.lBorder}`,
                  boxShadow: active ? `0 0 0 3px ${T.greenRing}` : "none",
                }}
              >
                <div
                  className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0"
                  style={{
                    background: active ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#FBFADA",
                    color: active ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.50)" : "#436850",
                  }}
                >
                  <Icon className="w-6 h-6" strokeWidth={1.8} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-base font-semibold" style={{ color: active ? T.green : isDark ? T.dText : T.lText }}>
                    {f.label}
                  </p>
                  <p className="text-sm mt-1" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                    {f.desc}
                  </p>
                </div>
                {active && (
                  <div className="w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: T.green }}>
                    <Check className="w-4 h-4 text-white" strokeWidth={2.5} />
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-6">
        <div>
          <Label isDark={isDark}>Rounds</Label>
          <div className="flex flex-wrap gap-2">
            {roundOptions.map((r) => {
              const active = data.rounds === r;
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => onChange({ rounds: r })}
                  className="w-12 h-12 rounded-xl text-base font-bold transition-all duration-200"
                  style={{
                    background: active ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#FBFADA",
                    color: active ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.60)" : "#436850",
                    boxShadow: active ? `0 2px 8px ${T.greenRing}` : "none",
                  }}
                >
                  {r}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <Label isDark={isDark}>Max Players</Label>
          <div className="flex flex-wrap gap-2">
            {playerOptions.map((p) => {
              const active = data.maxPlayers === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => onChange({ maxPlayers: p })}
                  className="h-12 px-4 rounded-xl text-base font-bold transition-all duration-200"
                  style={{
                    background: active ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#FBFADA",
                    color: active ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.60)" : "#436850",
                    boxShadow: active ? `0 2px 8px ${T.greenRing}` : "none",
                  }}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div
        className="flex items-start gap-3 rounded-2xl px-5 py-4 text-sm"
        style={{ background: isDark ? "rgba(77,105,64,0.12)" : "#FBFADA", color: isDark ? "rgba(255,255,255,0.55)" : "#436850" }}
      >
        <Zap className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" style={{ color: T.green }} />
        <span>
          {data.format === "swiss"
            ? `Swiss · ${data.rounds} rounds · up to ${data.maxPlayers} players. Optimal for ${Math.pow(2, data.rounds - 1)} players.`
            : data.format === "doubleswiss"
            ? `Double Swiss · ${data.rounds} rounds · ${data.maxPlayers} players. Each round: 2 games per pairing (both colors).`
            : data.format === "roundrobin"
            ? `Round Robin · ${data.maxPlayers} players = ${(data.maxPlayers * (data.maxPlayers - 1)) / 2} total games.`
            : data.format === "quads"
            ? `Quads · ${data.rounds} rounds · up to ${data.maxPlayers} players in rating-grouped sections of 4.`
            : data.format === "swiss_elim"
            ? `Swiss + Elimination · ${data.rounds} qualification rounds, followed by a seeded knockout bracket.`
            : `Elimination · Single knockout bracket for up to ${data.maxPlayers} players.`}
        </span>
      </div>

      {/* Rating Brackets Toggle */}
      <div
        className="rounded-2xl transition-all duration-200"
        style={{
          padding: "16px 18px",
          background: data.isBracketParent ? (isDark ? "rgba(255,180,50,0.08)" : "rgba(255,180,50,0.06)") : (isDark ? "rgba(255,255,255,0.03)" : "#F9FAFB"),
          border: `2px solid ${data.isBracketParent ? "rgba(255,180,50,0.30)" : isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB"}`,
        }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: data.isBracketParent ? "rgba(255,180,50,0.15)" : isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6" }}>
              <BarChart3 className="w-4.5 h-4.5" style={{ color: data.isBracketParent ? "#FFB432" : isDark ? T.dMuted : T.lMuted }} />
            </div>
            <div>
              <span className="text-sm font-semibold" style={{ color: isDark ? T.dText : T.lText }}>Split by Rating</span>
              <p className="text-xs mt-0.5" style={{ color: isDark ? T.dMuted : T.lMuted }}>Auto-group players into ELO brackets after registration</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onChange({ isBracketParent: !data.isBracketParent })}
            className="relative w-11 h-6 rounded-full transition-all duration-200"
            style={{ background: data.isBracketParent ? T.green : isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB" }}
          >
            <div
              className="absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm transition-all duration-200"
              style={{ left: data.isBracketParent ? "calc(100% - 22px)" : "2px" }}
            />
          </button>
        </div>
        {data.isBracketParent && (
          <p className="text-xs mt-3 pl-12" style={{ color: "#FFB432" }}>
            After players register, you'll be able to define bracket thresholds and auto-sort players from the tournament dashboard.
          </p>
        )}
      </div>
    </div>
  );
}

// ─── Step 3: Time Control ─────────────────────────────────────────────────────

const TIME_PRESETS = [
  { label: "Bullet", sub: "1+0", base: 1, inc: 0, tag: "Ultra-fast" },
  { label: "Blitz", sub: "3+2", base: 3, inc: 2, tag: "Fast" },
  { label: "Blitz", sub: "5+3", base: 5, inc: 3, tag: "Popular" },
  { label: "Rapid", sub: "10+5", base: 10, inc: 5, tag: "Recommended" },
  { label: "Rapid", sub: "15+10", base: 15, inc: 10, tag: "Club standard" },
  { label: "Classical", sub: "30+30", base: 30, inc: 30, tag: "Long game" },
  { label: "Classical", sub: "90+30", base: 90, inc: 30, tag: "FIDE standard" },
  { label: "Custom", sub: "custom", base: -1, inc: -1, tag: "" },
];

function StepTime({
  data,
  onChange,
  isDark,
}: {
  data: WizardData;
  onChange: (p: Partial<WizardData>) => void;
  isDark: boolean;
}) {
  const isCustom = data.timePreset === "custom";

  const selectPreset = (p: (typeof TIME_PRESETS)[0]) => {
    if (p.base === -1) {
      onChange({ timePreset: "custom" });
    } else {
      // Auto-suggest rating type based on time control category
      const isBlitzTime = p.label === "Bullet" || p.label === "Blitz";
      onChange({ timePreset: p.sub, timeBase: p.base, timeIncrement: p.inc, ratingType: isBlitzTime ? "blitz" : "rapid" });
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <Label isDark={isDark}>Time Control</Label>
        <div className="grid grid-cols-4 gap-3">
          {TIME_PRESETS.map((p) => {
            const active = data.timePreset === p.sub;
            return (
              <button
                key={p.sub}
                type="button"
                onClick={() => selectPreset(p)}
                className="flex flex-col items-center rounded-2xl border transition-all duration-200"
                style={{
                  padding: "16px 10px",
                  background: active ? T.greenBg : isDark ? T.dCard : "#FAFAFA",
                  border: `2px solid ${active ? T.green : isDark ? T.dBorder : T.lBorder}`,
                  boxShadow: active ? `0 0 0 3px ${T.greenRing}` : "none",
                }}
              >
                <span className="text-base font-bold" style={{ color: active ? T.green : isDark ? T.dText : T.lText }}>
                  {p.sub === "custom" ? "Custom" : p.sub}
                </span>
                <span className="text-xs mt-1 font-medium" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                  {p.sub === "custom" ? "Manual" : p.label}
                </span>
                {p.tag && (
                  <span
                    className="text-[10px] mt-1.5 px-2 py-0.5 rounded-full font-semibold"
                    style={{
                      background: active ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#FBFADA",
                      color: active ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.45)" : "#436850",
                    }}
                  >
                    {p.tag}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {isCustom && (
        <div className="grid grid-cols-2 gap-4">
          {[
            { label: "Base time", unit: "min", value: data.timeBase, min: 1, max: 180, key: "timeBase" as const },
            { label: "Increment", unit: "sec", value: data.timeIncrement, min: 0, max: 60, key: "timeIncrement" as const },
          ].map((field) => (
            <div key={field.key}>
              <Label isDark={isDark}>
                {field.label}{" "}
                <span style={{ color: isDark ? T.dMuted : T.lMuted, fontWeight: 400 }}>({field.unit})</span>
              </Label>
              <div
                className="flex items-center gap-3 rounded-2xl border"
                style={{ padding: "14px 18px", background: isDark ? T.dCard : "#FAFAFA", border: `2px solid ${isDark ? T.dBorder : T.lBorder}` }}
              >
                <button
                  type="button"
                  onClick={() => onChange({ [field.key]: Math.max(field.min, field.value - 1) })}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-lg font-bold transition-colors"
                  style={{ background: isDark ? "rgba(255,255,255,0.08)" : "#FBFADA", color: isDark ? T.dText : T.lText }}
                >
                  −
                </button>
                <span className="flex-1 text-center text-xl font-bold" style={{ color: isDark ? T.dText : T.lText }}>
                  {field.value}
                </span>
                <button
                  type="button"
                  onClick={() => onChange({ [field.key]: Math.min(field.max, field.value + 1) })}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-lg font-bold transition-colors"
                  style={{ background: isDark ? "rgba(255,255,255,0.08)" : "#FBFADA", color: isDark ? T.dText : T.lText }}
                >
                  +
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div
        className="flex items-start gap-3 rounded-2xl px-5 py-4 text-sm"
        style={{ background: isDark ? "rgba(77,105,64,0.12)" : "#FBFADA", color: isDark ? "rgba(255,255,255,0.55)" : "#436850" }}
      >
        <Clock className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" style={{ color: T.green }} />
        <span>
          {isCustom
            ? `Custom · ${data.timeBase}+${data.timeIncrement} · estimated ${(() => {
                const perGame = data.timeBase * 2 + (data.timeIncrement * 40) / 60;
                const totalMins = perGame * data.rounds * 0.6;
                return totalMins < 60 ? `~${Math.round(totalMins)} min` : `~${(totalMins / 60).toFixed(1)} hrs`;
              })()}`
            : `${data.timePreset} · estimated ${(() => {
                const perGame = data.timeBase * 2 + (data.timeIncrement * 40) / 60;
                const totalMins = perGame * data.rounds * 0.6;
                return totalMins < 60 ? `~${Math.round(totalMins)} min` : `~${(totalMins / 60).toFixed(1)} hrs`;
              })()}`}
        </span>
      </div>
    </div>
  );
}

// ─── Animated QR ─────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function AnimatedQR({ inviteUrl, isDark }: { inviteUrl: string; isDark: boolean }) {
  const [phase, setPhase] = useState<"idle" | "scan" | "done">("idle");
  const [scanY, setScanY] = useState(10);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    timerRef.current = setTimeout(() => {
      setPhase("scan");
      let y = 10;
      let dir = 1;
      const animate = () => {
        y += dir * 1.2;
        if (y >= 88) dir = -1;
        if (y <= 10) dir = 1;
        setScanY(y);
        rafRef.current = requestAnimationFrame(animate);
      };
      rafRef.current = requestAnimationFrame(animate);
      setTimeout(() => {
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        setPhase("done");
      }, 2200);
    }, 600);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  return (
    <div className="flex flex-col items-center gap-3">
      <div
        className="relative rounded-2xl overflow-hidden"
        style={{
          width: 180,
          height: 180,
          background: "#FFFFFF",
          boxShadow: phase === "done" ? `0 0 0 3px ${T.green}, 0 8px 24px rgba(77,105,64,0.25)` : `0 4px 16px rgba(0,0,0,0.12)`,
          transition: "box-shadow 0.5s ease",
        }}
      >
        <div className="absolute inset-0 flex items-center justify-center p-3">
          <QRCodeSVG value={inviteUrl} size={154} level="H" includeMargin={false} fgColor="#1a1a1a" bgColor="#ffffff" />
        </div>
        {([
          { vPos: "top", hPos: "left", cls: "border-t-2 border-l-2 rounded-tl-lg" },
          { vPos: "top", hPos: "right", cls: "border-t-2 border-r-2 rounded-tr-lg" },
          { vPos: "bottom", hPos: "left", cls: "border-b-2 border-l-2 rounded-bl-lg" },
          { vPos: "bottom", hPos: "right", cls: "border-b-2 border-r-2 rounded-br-lg" },
        ] as const).map(({ vPos, hPos, cls }) => (
          <div
            key={`${vPos}-${hPos}`}
            className={`absolute w-5 h-5 transition-all duration-700 ${cls}`}
            style={{ borderColor: phase === "done" ? T.green : "rgba(77,105,64,0.4)", opacity: phase === "done" ? 1 : 0.6, [vPos]: 4, [hPos]: 4 }}
          />
        ))}
        {phase === "scan" && (
          <div
            className="absolute left-2 right-2 pointer-events-none"
            style={{
              top: `${scanY}%`,
              height: 2,
              background: "linear-gradient(90deg, transparent 0%, #4CAF50 20%, #4CAF50 80%, transparent 100%)",
              boxShadow: "0 0 8px 2px rgba(76,175,80,0.6)",
              borderRadius: 2,
            }}
          />
        )}
        {phase === "done" && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none" style={{ animation: "fadeInScale 0.35s cubic-bezier(0.34,1.56,0.64,1) forwards" }}>
            <div className="w-11 h-11 rounded-full flex items-center justify-center" style={{ background: T.green, boxShadow: "0 4px 16px rgba(77,105,64,0.45)" }}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
          </div>
        )}
      </div>
      <p className="text-xs font-semibold transition-colors duration-500" style={{ color: phase === "done" ? T.green : isDark ? T.dMuted : T.lMuted }}>
        {phase === "done" ? "Ready to scan!" : phase === "scan" ? "Generating QR…" : "Players scan to join"}
      </p>
    </div>
  );
}

// ─── Spectator Share Section (embedded in Step 4) ───────────────────────────

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function SpectatorShareSection({ data, isDark }: { data: WizardData; isDark: boolean }) {
  const [specCopied, setSpecCopied] = useState(false);
  const tournamentId = makeSlug(data.name, data.date);
  const spectatorUrl = `${window.location.origin}/tournament/${tournamentId}`;

  const copySpectatorLink = () => {
    navigator.clipboard.writeText(spectatorUrl);
    setSpecCopied(true);
    toast.success("Spectator link copied!");
    setTimeout(() => setSpecCopied(false), 2000);
  };

  return (
    <div
      className="rounded-2xl border space-y-4 p-5"
      style={{
        background: isDark ? "rgba(29,78,216,0.08)" : "#EFF6FF",
        border: `2px solid ${isDark ? "rgba(59,130,246,0.25)" : "#BFDBFE"}`,
      }}
    >
      {/* Header */}
      <div className="flex items-center gap-2">
        <div
          className="w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0"
          style={{ background: isDark ? "rgba(59,130,246,0.18)" : "#DBEAFE" }}
        >
          <Tv2 className="w-4 h-4" style={{ color: isDark ? "#93C5FD" : "#2563EB" }} strokeWidth={1.8} />
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold" style={{ color: isDark ? "#93C5FD" : "#1D4ED8" }}>
              Spectator View
            </span>
            <span
              className="flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-semibold"
              style={{ background: isDark ? "rgba(59,130,246,0.15)" : "#DBEAFE", color: isDark ? "#93C5FD" : "#1D4ED8" }}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse inline-block" />
              Live
            </span>
          </div>
          <p className="text-xs mt-0.5" style={{ color: isDark ? "rgba(255,255,255,0.45)" : "#436850" }}>
            Share with coaches, parents &amp; spectators — no account needed.
          </p>
        </div>
      </div>

      {/* Spectator URL row */}
      <div className="flex gap-2">
        <div
          className="flex-1 flex items-center gap-2 rounded-xl border text-xs font-mono truncate"
          style={{
            padding: "11px 14px",
            background: isDark ? "rgba(0,0,0,0.20)" : "#FFFFFF",
            border: `1.5px solid ${isDark ? "rgba(59,130,246,0.20)" : "#BFDBFE"}`,
            color: isDark ? "rgba(255,255,255,0.60)" : "#374151",
          }}
        >
          <Tv2 className="w-3 h-3 flex-shrink-0" style={{ color: isDark ? "#93C5FD" : "#3B82F6" }} />
          <span className="truncate">{spectatorUrl}</span>
        </div>
        <button
          type="button"
          onClick={copySpectatorLink}
          className="flex items-center gap-1.5 rounded-xl text-sm font-semibold transition-all duration-200 flex-shrink-0"
          style={{
            padding: "11px 16px",
            background: specCopied ? "#2563EB" : isDark ? "rgba(59,130,246,0.15)" : "#DBEAFE",
            color: specCopied ? "#FFFFFF" : isDark ? "#93C5FD" : "#1D4ED8",
          }}
        >
          {specCopied ? <Check className="w-4 h-4" strokeWidth={2.5} /> : <Copy className="w-4 h-4" />}
          {specCopied ? "Copied!" : "Copy"}
        </button>
        <a
          href={spectatorUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 rounded-xl text-sm font-semibold transition-all duration-200 flex-shrink-0"
          style={{
            padding: "11px 16px",
            background: isDark ? "rgba(59,130,246,0.10)" : "#EFF6FF",
            color: isDark ? "#93C5FD" : "#2563EB",
            border: `1.5px solid ${isDark ? "rgba(59,130,246,0.20)" : "#BFDBFE"}`,
          }}
          title="Open spectator view"
        >
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>

      {/* Mini QR code */}
      <div className="flex justify-center">
        <div
          className="rounded-2xl p-3"
          style={{ background: "#FFFFFF", border: `1.5px solid ${isDark ? "rgba(59,130,246,0.20)" : "#BFDBFE"}` }}
        >
          <QRCodeSVG
            value={spectatorUrl}
            size={120}
            bgColor="#FFFFFF"
            fgColor="#1D4ED8"
            level="M"
          />
        </div>
      </div>
    </div>
  );
}

// ─── Step 4 / Quickstart final: Share ────────────────────────────────────────

const QUICKSTART_SETTINGS = [
  { step: 1, label: "Date & venue" },
  { step: 3, label: "Competition" },
  { step: 4, label: "Clock" },
  { step: 5, label: "Ratings" },
  { step: 0, label: "Name & cover" },
] as const;
type QuickstartSettingsStep = typeof QUICKSTART_SETTINGS[number]["step"];

function QuickstartSettingsHeader({ settingsStep, onSelect, onBack, isDark, selectedRef }: {
  settingsStep: QuickstartSettingsStep;
  onSelect: (step: QuickstartSettingsStep) => void;
  onBack: () => void;
  isDark: boolean;
  selectedRef: React.RefObject<HTMLButtonElement | null>;
}) {
  return (
    <header aria-label="Quickstart settings navigation" className="shrink-0 border-b px-5 pt-3 sm:px-12 lg:px-16 xl:px-20" style={{ background: isDark ? T.dPanel : "#FFFFFF", borderColor: isDark ? T.dBorder : T.lBorder }}>
      <div className="mx-auto w-full max-w-3xl">
        <button type="button" onClick={onBack} className="flex min-h-11 items-center gap-2 rounded-lg text-sm font-semibold transition-colors hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2" style={{ color: isDark ? T.dSub : T.lSub }}>
          <ChevronLeft aria-hidden="true" className="h-4 w-4" />Back to Quick setup
        </button>
        <nav aria-label="Settings categories" className="overflow-x-auto" style={{ touchAction: "pan-x" }}>
          <div className="flex min-w-full w-max gap-5 sm:gap-6">
            {QUICKSTART_SETTINGS.map((setting) => {
              const active = settingsStep === setting.step;
              return (
                <button key={setting.step} ref={active ? selectedRef : undefined} type="button" aria-pressed={active} aria-controls="quickstart-settings" onClick={() => onSelect(setting.step)} className="flex min-h-12 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-1 text-[15px] font-semibold transition-colors duration-150 hover:bg-black/[0.03] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 dark:hover:bg-white/[0.04] motion-reduce:transition-none" style={{ color: active ? isDark ? "#A8DAB5" : T.greenDark : isDark ? T.dSub : T.lSub, borderColor: active ? isDark ? "#A8DAB5" : T.green : "transparent" }}>
                  {active && <Check aria-hidden="true" className="h-4 w-4 shrink-0" />}{setting.label}
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </header>
  );
}

function QuickstartSetup({ data, onChange, isDark, ownedClubs, loadingClubs, editing, settingsStep, onOpenSettings, returnFocusRef }: {
  data: WizardData;
  onChange: (patch: Partial<WizardData>) => void;
  isDark: boolean;
  ownedClubs: Club[];
  loadingClubs: boolean;
  editing: boolean;
  settingsStep: QuickstartSettingsStep;
  onOpenSettings: (step?: QuickstartSettingsStep) => void;
  returnFocusRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const selectedColor = isDark ? "#A8DAB5" : T.green;
  if (editing) {
    return (
      <section id="quickstart-settings" aria-label="Quickstart settings" className="mx-auto w-full max-w-3xl space-y-5">
        <h2 className="text-2xl font-bold" style={{ fontFamily: "'Clash Display', sans-serif", color: isDark ? T.dText : T.lText }}>{QUICKSTART_SETTINGS.find((setting) => setting.step === settingsStep)?.label}</h2>
        <SegmentedOnboardingStep step={settingsStep} data={data} onChange={onChange} isDark={isDark} ownedClubs={ownedClubs} loadingClubs={loadingClubs} />
        {settingsStep === 1 && <>
          <SegmentedOnboardingStep step={2} data={data} onChange={onChange} isDark={isDark} ownedClubs={ownedClubs} loadingClubs={loadingClubs} />
          <div className="[&>div:first-child]:mb-2">
            <Label isDark={isDark} hint="optional">Description</Label>
            <TextArea value={data.description} onChange={(description) => onChange({ description })} placeholder="Prizes, dress code, parking info…" isDark={isDark} />
          </div>
        </>}
        <LargeEventPlan data={data} isDark={isDark} />
      </section>
    );
  }
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <div>
        <Label isDark={isDark} hint="required">Tournament name</Label>
        <TextInput value={data.name} onChange={(name) => onChange({ name })} ariaLabel="Tournament name" placeholder="e.g. Friday Night Chess" icon={Trophy} isDark={isDark} autoFocus large />
      </div>
      <div className="flex items-center justify-between gap-3 rounded-2xl border p-5" style={{ background: isDark ? T.dCard : "#F3F8F3", borderColor: isDark ? T.dBorder : T.lBorder }}>
        <div>
          <p className="text-sm font-semibold" style={{ color: isDark ? T.dSub : T.lSub }}>Time control</p>
          <p className="mt-1 text-2xl font-bold" style={{ color: isDark ? T.dText : T.lText }}>{data.timeBase}+{data.timeIncrement}</p>
          <p className="mt-1 text-sm" style={{ color: isDark ? T.dMuted : T.lMuted }}>{data.timeBase} minutes + {data.timeIncrement} seconds per move</p>
        </div>
        <button type="button" onClick={() => onOpenSettings(4)} className="min-h-11 rounded-xl px-3 font-semibold focus-visible:outline focus-visible:outline-2" style={{ color: selectedColor }}>Edit clock</button>
      </div>
      <button type="button" onClick={() => onOpenSettings(3)} aria-label="Edit tournament format, rounds and capacity" className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border p-4 text-left text-base font-semibold focus-visible:outline focus-visible:outline-2" style={{ color: isDark ? T.dText : T.lText, borderColor: isDark ? T.dBorder : T.lBorder }}>
        <span>{getTournamentFormatLabel(data.format)} · {data.rounds} rounds · {data.maxPlayers} players</span>
        <ChevronRight aria-hidden="true" className="h-5 w-5 shrink-0" />
      </button>
      <button ref={returnFocusRef} type="button" aria-expanded={false} aria-controls="quickstart-settings" onClick={() => onOpenSettings()} className="flex min-h-11 items-center gap-2 rounded-xl px-2 text-base font-semibold focus-visible:outline focus-visible:outline-2" style={{ color: selectedColor }}>
        Edit settings<ChevronRight aria-hidden="true" className="h-5 w-5" />
      </button>
      <LargeEventPlan data={data} isDark={isDark} />
    </div>
  );
}

function StepShare({ data, isDark, onRetry }: { data: WizardData; isDark: boolean; onRetry: () => void }) {
  const [copied, setCopied] = useState(false);
  const ready = data.creationStatus === "ready";
  const inviteUrl = `${window.location.origin}/join/${encodeURIComponent(data.inviteCode)}`;
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      toast.success("Invite link copied!");
    } catch {
      toast.error("Could not copy the link. Select and copy the invite link below.");
    }
  };
  const formatLabel = getTournamentFormatLabel(data.format);
  const timeLabel = `${data.timeBase}+${data.timeIncrement}`;

  return (
    <div className="space-y-7">

      {/* ── Welcome header ──────────────────────────────────────────────── */}
      <div className="text-center space-y-2">
        <p
          className="text-sm font-bold tracking-[0.18em] uppercase"
          style={{ color: T.green }}
        >
          {ready ? "Tournament created" : "Preparing your invite"}
        </p>
        <h2
          className="text-3xl font-black leading-tight tracking-tight sm:text-4xl"
          style={{ color: isDark ? T.dText : T.lText }}
        >
          {data.name}
        </h2>
        {data.venue && (
          <p className="text-base" style={{ color: isDark ? T.dMuted : T.lMuted }}>
            {data.venue}
          </p>
        )}
      </div>

      {/* ── Summary strip ───────────────────────────────────────────────── */}
      <div
        className="grid grid-cols-3 gap-3 rounded-2xl border p-4"
        style={{
          background: isDark ? T.dCard : "#F9FAF8",
          border: `1.5px solid ${isDark ? T.dBorder : "#EEEED2"}`,
        }}
      >
        {[
          { icon: Shuffle, label: formatLabel, sub: `${data.rounds} ${data.format === "swiss_elim" ? "Swiss rounds" : "rounds"}` },
          { icon: Clock, label: timeLabel, sub: "time control" },
          { icon: Users, label: `${data.maxPlayers}`, sub: "max players" },
        ].map(({ icon: Icon, label, sub }) => (
          <div key={label} className="flex flex-col items-center gap-1 text-center">
            <Icon className="w-5 h-5" style={{ color: T.green }} strokeWidth={1.8} />
            <span className="text-base font-bold" style={{ color: isDark ? T.dText : T.lText }}>{label}</span>
            <span className="text-sm" style={{ color: isDark ? T.dMuted : T.lMuted }}>{sub}</span>
          </div>
        ))}
      </div>

      <LargeEventPlan data={data} isDark={isDark} />

      {!ready ? (
        <div role={data.creationStatus === "error" ? "alert" : "status"} className="space-y-4 rounded-2xl border p-5" style={{ color: isDark ? T.dText : T.lText, borderColor: isDark ? T.dBorder : T.lBorder }}>
          {data.creationStatus === "syncing" ? <p className="flex items-center gap-2"><Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />Syncing your tournament and invite…</p> : <>
            <p className="font-semibold">Sharing is not ready yet</p>
            <p>{data.creationError || "We could not confirm creation. Check your connection and retry."}</p>
            <p className="text-sm">Your event ID, invite and reviewed settings are saved. Retry checks the same tournament, not a new one.</p>
            <button type="button" onClick={onRetry} className="min-h-11 rounded-xl px-5 py-3 font-semibold text-white" style={{ background: T.green }}>Retry</button>
          </>}
        </div>
      ) : (
        <section aria-label="Tournament invite" className="flex flex-col items-center gap-4 rounded-2xl border p-5" style={{ color: isDark ? T.dText : T.lText, borderColor: isDark ? T.dBorder : T.lBorder }}>
          <div className="rounded-2xl bg-white p-4">
            <QRCodeSVG value={inviteUrl} size={192} level="M" marginSize={4} title={`Scan to join ${data.name}`} />
          </div>
          <p className="text-sm">Scan to join {data.name}</p>
          <p className="text-sm font-semibold">Invite code</p>
          <code className="break-all text-2xl font-bold tracking-wider" data-testid="tournament-invite-code">{data.inviteCode}</code>
          <a href={inviteUrl} target="_blank" rel="noopener noreferrer" className="max-w-full break-all text-center text-sm underline">{inviteUrl}</a>
          <button type="button" onClick={() => void copyLink()} className="flex min-h-11 items-center gap-2 rounded-xl border px-5 py-3 font-semibold" style={{ borderColor: isDark ? T.dBorder : T.lBorder }}>{copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}{copied ? "Copied!" : "Copy link"}</button>
          <p className="text-sm text-center">Select <strong>Go to Tournament</strong> below to open your director dashboard.</p>
        </section>
      )}

      {/* ── How it works — 3-step flow ──────────────────────────────────── */}
      {ready && <div className="space-y-2">
        <p
          className="mb-3 text-sm font-bold tracking-[0.14em] uppercase"
          style={{ color: isDark ? T.dMuted : T.lMuted }}
        >
          How it works
        </p>
        <div className="grid grid-cols-3 gap-3">
          {[
            {
              step: "1",
              icon: (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <path d="M7 7h3v3H7zM14 7h3v3h-3zM7 14h3v3H7zM14 14h3v3h-3z" />
                </svg>
              ),
              title: "Scan QR",
              body: "Players scan the code with their phone",
            },
            {
              step: "2",
              icon: (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
                </svg>
              ),
              title: "Register",
              body: "Players enter details allowed by your rating policy",
            },
            {
              step: "3",
              icon: (
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                  <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                  <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                  <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
                  <path d="m9 12 2 2 4-4" />
                </svg>
              ),
              title: "Play",
              body: "Pairings generated when you start Round 1",
            },
          ].map(({ step, icon, title, body }) => (
            <div
              key={step}
              className="flex flex-col items-center gap-2.5 rounded-2xl p-4 text-center"
              style={{
                background: isDark ? "rgba(77,105,64,0.08)" : "#FBFADA",
                border: `1.5px solid ${isDark ? "rgba(77,105,64,0.18)" : "#D4E6D8"}`,
              }}
            >
              {/* Step number + icon */}
              <div
                className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl"
                style={{ background: isDark ? "rgba(77,105,64,0.20)" : "#FFFFFF", color: T.green }}
              >
                {icon}
              </div>
              <div>
                <p className="text-sm font-bold sm:text-base" style={{ color: isDark ? T.dText : T.lText }}>{title}</p>
                <p className="mt-1 text-xs leading-snug sm:text-sm" style={{ color: isDark ? T.dMuted : T.lMuted }}>{body}</p>
              </div>
            </div>
          ))}
        </div>
      </div>}

    </div>
  );
}

// ─── Brackets Step 1: Details ─────────────────────────────────────────────────

function BracketsStepDetails({
  data,
  onChange,
  isDark,
}: {
  data: WizardData;
  onChange: (p: Partial<WizardData>) => void;
  isDark: boolean;
}) {
  return (
    <div className="space-y-6">
      <Label isDark={isDark}>Event Name</Label>
      <TextInput
        value={data.name}
        onChange={(v) => onChange({ name: v })}
        placeholder="e.g. Saturday Rated Brackets"
        isDark={isDark}
        icon={Trophy}
      />

      <Label isDark={isDark} hint="optional">Location</Label>
      <TextInput
        value={data.venue}
        onChange={(v) => onChange({ venue: v })}
        placeholder="e.g. SD Chess Club"
        isDark={isDark}
        icon={MapPin}
      />

      <Label isDark={isDark}>Date</Label>
      <TextInput
        value={data.date}
        onChange={(v) => onChange({ date: v })}
        placeholder="YYYY-MM-DD"
        isDark={isDark}
        type="date"
        icon={Calendar}
      />
    </div>
  );
}

// ─── Brackets Step 2: Bracket Editor ──────────────────────────────────────────

interface BracketDef {
  label: string;
  minElo: number;
  maxElo: number;
}

const BRACKET_PRESETS: { label: string; brackets: BracketDef[] }[] = [
  {
    label: "2 Brackets",
    brackets: [
      { label: "Under 1500", minElo: 0, maxElo: 1499 },
      { label: "1500+", minElo: 1500, maxElo: 9999 },
    ],
  },
  {
    label: "3 Brackets",
    brackets: [
      { label: "Under 1000", minElo: 0, maxElo: 999 },
      { label: "1000–1500", minElo: 1000, maxElo: 1499 },
      { label: "1500+", minElo: 1500, maxElo: 9999 },
    ],
  },
  {
    label: "4 Brackets",
    brackets: [
      { label: "Under 800", minElo: 0, maxElo: 799 },
      { label: "800–1200", minElo: 800, maxElo: 1199 },
      { label: "1200–1600", minElo: 1200, maxElo: 1599 },
      { label: "1600+", minElo: 1600, maxElo: 9999 },
    ],
  },
];

function BracketsStepEditor({
  data,
  onChange,
  isDark,
}: {
  data: WizardData;
  onChange: (p: Partial<WizardData>) => void;
  isDark: boolean;
}) {
  const [brackets, setBrackets] = useState<BracketDef[]>(
    BRACKET_PRESETS[1].brackets // default: 3 brackets
  );
  const [selectedPreset, setSelectedPreset] = useState(1);
  const [editingIdx, setEditingIdx] = useState<number | null>(null);

  // Shared tournament settings for all brackets
  const [format, setFormat] = useState<WizardData["format"]>(data.format);
  const [rounds, setRounds] = useState(data.rounds);
  const [timeBase, setTimeBase] = useState(data.timeBase);
  const [timeIncrement, setTimeIncrement] = useState(data.timeIncrement);
  const [ratingPlatform, setRatingPlatform] = useState<WizardData["ratingSystem"]>(data.ratingSystem);

  // Sync back to parent data
  useEffect(() => {
    const normalizedRounds = format === "quads" ? 3 : rounds;
    onChange({
      format,
      rounds: normalizedRounds,
      timeBase,
      timeIncrement,
      ratingSystem: ratingPlatform,
      ratingType: timeBase < 10 ? "blitz" : "rapid",
    });
  }, [format, rounds, timeBase, timeIncrement, ratingPlatform]);

  const applyPreset = (idx: number) => {
    setSelectedPreset(idx);
    setBrackets(BRACKET_PRESETS[idx].brackets);
    setEditingIdx(null);
  };

  const updateBracket = (idx: number, field: keyof BracketDef, value: string | number) => {
    setBrackets((prev) => prev.map((b, i) => i === idx ? { ...b, [field]: value } : b));
    setSelectedPreset(-1); // custom
  };

  const addBracket = () => {
    const last = brackets[brackets.length - 1];
    const newMin = last ? last.maxElo + 1 : 0;
    setBrackets((prev) => [...prev, { label: `${newMin}+`, minElo: newMin, maxElo: 9999 }]);
    setSelectedPreset(-1);
  };

  const removeBracket = (idx: number) => {
    if (brackets.length <= 2) return;
    setBrackets((prev) => prev.filter((_, i) => i !== idx));
    setSelectedPreset(-1);
  };

  const formatOptions: { value: WizardData["format"]; label: string }[] = [
    { value: "swiss", label: "Swiss" },
    { value: "doubleswiss", label: "Double Swiss" },
    { value: "roundrobin", label: "Round Robin" },
    { value: "elimination", label: "Elimination" },
    { value: "quads", label: "Quads" },
  ];

  const timePresets = [
    { label: "3+2 Blitz", base: 3, inc: 2 },
    { label: "5+0 Blitz", base: 5, inc: 0 },
    { label: "5+3 Blitz", base: 5, inc: 3 },
    { label: "10+0 Rapid", base: 10, inc: 0 },
    { label: "10+5 Rapid", base: 10, inc: 5 },
    { label: "15+10 Rapid", base: 15, inc: 10 },
    { label: "30+0 Classical", base: 30, inc: 0 },
  ];

  return (
    <div className="space-y-8">
      {/* Bracket Presets */}
      <div>
        <Label isDark={isDark}>Number of Brackets</Label>
        <div className="flex gap-2 mt-3">
          {BRACKET_PRESETS.map((p, i) => (
            <button
              key={i}
              type="button"
              onClick={() => applyPreset(i)}
              className="flex-1 py-3 rounded-xl text-sm font-semibold transition-all duration-200"
              style={{
                background: selectedPreset === i ? T.green : isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6",
                color: selectedPreset === i ? "#FFF" : isDark ? T.dSub : T.lSub,
                border: `2px solid ${selectedPreset === i ? T.green : isDark ? "rgba(255,255,255,0.10)" : "#E5E7EB"}`,
              }}
            >
              {p.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => { setSelectedPreset(-1); }}
            className="flex-1 py-3 rounded-xl text-sm font-semibold transition-all duration-200"
            style={{
              background: selectedPreset === -1 ? "rgba(255,180,50,0.15)" : isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6",
              color: selectedPreset === -1 ? "#FFB432" : isDark ? T.dSub : T.lSub,
              border: `2px solid ${selectedPreset === -1 ? "rgba(255,180,50,0.40)" : isDark ? "rgba(255,255,255,0.10)" : "#E5E7EB"}`,
            }}
          >
            Custom
          </button>
        </div>
      </div>

      {/* Bracket Definitions */}
      <div>
        <Label isDark={isDark}>Bracket Thresholds</Label>
        <div className="space-y-3 mt-3">
          {brackets.map((b, i) => (
            <div
              key={i}
              className="flex items-center gap-3 rounded-2xl transition-all duration-200"
              style={{
                padding: "14px 16px",
                background: isDark ? "rgba(255,255,255,0.04)" : "#F9FAFB",
                border: `2px solid ${editingIdx === i ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB"}`,
              }}
            >
              {/* Order badge */}
              <div
                className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold flex-shrink-0"
                style={{ background: "rgba(255,180,50,0.15)", color: "#FFB432" }}
              >
                {i + 1}
              </div>

              {/* Label */}
              {editingIdx === i ? (
                <input
                  aria-label="Bracket label"
                  type="text"
                  value={b.label}
                  onChange={(e) => updateBracket(i, "label", e.target.value)}
                  className="flex-1 bg-transparent outline-none text-sm font-semibold"
                  style={{ color: isDark ? T.dText : T.lText }}
                  autoFocus
                />
              ) : (
                <span
                  className="flex-1 text-sm font-semibold cursor-pointer"
                  style={{ color: isDark ? T.dText : T.lText }}
                  onClick={() => setEditingIdx(i)}
                >
                  {b.label}
                </span>
              )}

              {/* ELO range */}
              {editingIdx === i ? (
                <div className="flex items-center gap-1">
                  <input
                    aria-label="Minimum ELO"
                    type="number"
                    value={b.minElo}
                    onChange={(e) => updateBracket(i, "minElo", parseInt(e.target.value) || 0)}
                    className="w-16 text-center text-xs rounded-lg py-1.5 bg-transparent outline-none"
                    style={{ border: `1px solid ${isDark ? "rgba(255,255,255,0.15)" : "#D1D5DB"}`, color: isDark ? T.dText : T.lText }}
                  />
                  <span className="text-xs" style={{ color: isDark ? T.dMuted : T.lMuted }}>–</span>
                  <input
                    aria-label="Maximum ELO"
                    type="number"
                    value={b.maxElo === 9999 ? "" : b.maxElo}
                    placeholder="∞"
                    onChange={(e) => updateBracket(i, "maxElo", parseInt(e.target.value) || 9999)}
                    className="w-16 text-center text-xs rounded-lg py-1.5 bg-transparent outline-none"
                    style={{ border: `1px solid ${isDark ? "rgba(255,255,255,0.15)" : "#D1D5DB"}`, color: isDark ? T.dText : T.lText }}
                  />
                  <button
                    type="button"
                    onClick={() => setEditingIdx(null)}
                    className="w-7 h-7 rounded-lg flex items-center justify-center"
                    style={{ background: T.green, color: "#FFF" }}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <span
                  className="text-xs font-medium cursor-pointer"
                  style={{ color: isDark ? T.dMuted : T.lMuted }}
                  onClick={() => setEditingIdx(i)}
                >
                  {b.minElo}–{b.maxElo === 9999 ? "∞" : b.maxElo}
                </span>
              )}

              {/* Remove */}
              {brackets.length > 2 && (
                <button
                  type="button"
                  onClick={() => removeBracket(i)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center transition-colors"
                  style={{ color: isDark ? "rgba(255,255,255,0.35)" : "#9CA3AF" }}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}

          {/* Add bracket */}
          <button
            type="button"
            onClick={addBracket}
            className="w-full py-3 rounded-xl text-sm font-medium transition-all duration-200 flex items-center justify-center gap-2"
            style={{
              border: `2px dashed ${isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB"}`,
              color: isDark ? T.dSub : T.lSub,
            }}
          >
            + Add Bracket
          </button>
        </div>
      </div>

      {/* Shared Settings */}
      <div>
        <Label isDark={isDark}>Shared Tournament Settings</Label>
        <p className="text-xs mt-1 mb-3" style={{ color: isDark ? T.dMuted : T.lMuted }}>
          Applied to all brackets. Each bracket runs as its own independent tournament.
        </p>

        {/* Format */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
          {formatOptions.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => {
                setFormat(f.value);
                if (f.value === "quads") setRounds(3);
              }}
              className="py-2.5 rounded-xl text-xs font-semibold transition-all duration-200"
              style={{
                background: format === f.value ? T.green : isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6",
                color: format === f.value ? "#FFF" : isDark ? T.dSub : T.lSub,
                border: `2px solid ${format === f.value ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB"}`,
              }}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Rounds */}
        <div className="flex items-center justify-between mb-4 rounded-xl py-3 px-4" style={{ background: isDark ? "rgba(255,255,255,0.04)" : "#F9FAFB", border: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB"}` }}>
          <span className="text-sm font-medium" style={{ color: isDark ? T.dText : T.lText }}>Rounds</span>
          {format === "quads" ? (
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold" style={{ color: T.green }}>3</span>
              <span className="text-[10px] font-semibold px-2 py-1 rounded-full" style={{ background: isDark ? "rgba(77,105,64,0.25)" : "#D1FAE5", color: T.green }}>Fixed</span>
            </div>
          ) : (
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setRounds(Math.max(1, rounds - 1))} className="w-7 h-7 rounded-lg flex items-center justify-center text-sm font-bold" style={{ background: isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB", color: isDark ? T.dText : T.lText }}>−</button>
            <span className="text-sm font-bold w-6 text-center" style={{ color: isDark ? T.dText : T.lText }}>{rounds}</span>
            <button type="button" onClick={() => setRounds(Math.min(15, rounds + 1))} className="w-7 h-7 rounded-lg flex items-center justify-center text-sm font-bold" style={{ background: isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB", color: isDark ? T.dText : T.lText }}>+</button>
          </div>
          )}
        </div>

        {/* Time Control */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
          {timePresets.map((tp) => (
            <button
              key={tp.label}
              type="button"
              onClick={() => { setTimeBase(tp.base); setTimeIncrement(tp.inc); }}
              className="py-2.5 rounded-xl text-xs font-semibold transition-all duration-200"
              style={{
                background: timeBase === tp.base && timeIncrement === tp.inc ? T.green : isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6",
                color: timeBase === tp.base && timeIncrement === tp.inc ? "#FFF" : isDark ? T.dSub : T.lSub,
                border: `2px solid ${timeBase === tp.base && timeIncrement === tp.inc ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB"}`,
              }}
            >
              {tp.label}
            </button>
          ))}
        </div>

        {/* Rating Platform */}
        <div className="flex items-center justify-between rounded-xl py-3 px-4" style={{ background: isDark ? "rgba(255,255,255,0.04)" : "#F9FAFB", border: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB"}` }}>
          <span className="text-sm font-medium" style={{ color: isDark ? T.dText : T.lText }}>Rating Platform</span>
          <div className="flex gap-1.5">
            {(["chess.com", "lichess"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setRatingPlatform(p)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold transition-all"
                style={{
                  background: ratingPlatform === p ? T.green : "transparent",
                  color: ratingPlatform === p ? "#FFF" : isDark ? T.dSub : T.lSub,
                }}
              >
                {p === "chess.com" ? "Chess.com" : "Lichess"}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Summary */}
      <div
        className="rounded-2xl p-4"
        style={{
          background: isDark ? "rgba(255,180,50,0.06)" : "rgba(255,180,50,0.08)",
          border: `1px solid rgba(255,180,50,0.20)`,
        }}
      >
        <div className="flex items-center gap-2 mb-2">
          <BarChart3 className="w-4 h-4" style={{ color: "#FFB432" }} />
          <span className="text-sm font-bold" style={{ color: "#FFB432" }}>Bracket Summary</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {brackets.map((b, i) => (
            <span
              key={i}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={{ background: "rgba(255,180,50,0.15)", color: "#FFB432" }}
            >
              {b.label}
            </span>
          ))}
        </div>
        <p className="text-xs mt-2" style={{ color: isDark ? T.dMuted : T.lMuted }}>
          {brackets.length} brackets · {format} · {rounds} rounds · {timeBase}+{timeIncrement} · {ratingPlatform === "chess.com" ? "Chess.com" : "Lichess"}
        </p>
      </div>
    </div>
  );
}

// ─── Main Wizard ──────────────────────────────────────────────────────────────

interface TournamentWizardProps {
  open: boolean;
  /** Called when the wizard closes. Created tournaments include the id, name, and linked Club Event id when applicable. */
  onClose: (createdTournamentId?: string, createdTournamentName?: string, createdClubEventId?: string) => void;
  /** Pre-select a club when opening the wizard from a club profile page. */
  initialClubId?: string | null;
  initialClubName?: string | null;
}

export function TournamentWizard({ open, onClose, initialClubId, initialClubName }: TournamentWizardProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const { user, loginAsGuest, loading: authLoading } = useAuthContext();
  const guestUserRef = useRef<typeof user>(null);
  const creationPendingRef = useRef(false);
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<WizardMode>("select");
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [quickstartEditing, setQuickstartEditing] = useState(false);
  const [quickstartSettingsStep, setQuickstartSettingsStep] = useState<QuickstartSettingsStep>(3);
  const quickstartSelectedRef = useRef<HTMLButtonElement>(null);
  const quickstartReturnFocusRef = useRef<HTMLButtonElement>(null);
  const wasQuickstartEditingRef = useRef(false);
  const [data, setData] = useState<WizardData>({
    ...DEFAULT_DATA,
    inviteCode: nanoid(8).toUpperCase(),
    directorCode: generateDirectorCode(),
  });
  const draftReadyRef = useRef(false);
  const draftKey = tournamentWizardDraftKey(initialClubId);
  const { fireConfetti } = useConfetti();
  const [, navigate] = useLocation();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const wizardDialogRef = useRef<HTMLDivElement>(null);
  const returnToModeSelect = useCallback(() => setMode("select"), []);
  useAccessibleOverlay({
    open: open && mode !== "select",
    onClose: returnToModeSelect,
    containerRef: wizardDialogRef,
  });
  useKeyboardScroll(scrollContainerRef, 24);

  useEffect(() => {
    if (mode !== "quickstart" || step !== 0) return;
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
    if (quickstartEditing) {
      quickstartSelectedRef.current?.focus({ preventScroll: true });
      quickstartSelectedRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    } else if (wasQuickstartEditingRef.current) {
      quickstartReturnFocusRef.current?.focus({ preventScroll: true });
    }
    wasQuickstartEditingRef.current = quickstartEditing;
  }, [mode, step, quickstartEditing, quickstartSettingsStep]);

  useEffect(() => {
    if (!open) return;

    setTournamentWizardActive(true);
    return () => setTournamentWizardActive(false);
  }, [open]);

  // Owned clubs for the "Link to Club" dropdown
  const [ownedClubs, setOwnedClubs] = useState<Club[]>([]);
  const [loadingClubs, setLoadingClubs] = useState(false);
  useEffect(() => {
    if (!open || !user || user.isGuest) return;
    setLoadingClubs(true);
    apiListMyClubs()
      .then((clubs) => {
        // Only show clubs where this user is the owner
        setOwnedClubs(clubs.filter((c) => c.ownerId === user.id));
      })
      .catch(() => setOwnedClubs([]))
      .finally(() => setLoadingClubs(false));
  }, [open, user]);

  // Restore an unfinished draft on open + body scroll lock.
  useEffect(() => {
    if (open) {
      const draft = readDraft<TournamentWizardDraft>(draftKey);
      // Older builds aliased Large Event and Quads to "quickstart". Infer only
      // when there is no explicit entry choice; format edits must not change it.
      const entryMode = draft?.entryMode ?? draft?.data?.entryMode ?? (draft?.mode === "quickstart"
        ? draft.data.format === "swiss_elim" ? "large_event" : draft.data.format === "quads" ? "quads" : "quickstart"
        : draft?.mode !== "select" ? draft?.mode : undefined);
      const restoredMode = draft?.mode === "select" ? "select" : entryMode ?? "select";
      const restoredData = draft?.data ? sanitizeTournamentDraftData({
        ...DEFAULT_DATA,
        ...draft.data,
        entryMode,
        date: draft.data.date || todayIso(),
        inviteCode: draft.data.inviteCode || nanoid(8).toUpperCase(),
        directorCode: draft.data.directorCode || generateDirectorCode(),
      }) : {
        ...DEFAULT_DATA,
        inviteCode: nanoid(8).toUpperCase(),
        directorCode: generateDirectorCode(),
        clubId: initialClubId ?? null,
        clubName: initialClubName ?? null,
      };
      if (restoredData.creationStatus === "syncing") {
        restoredData.creationStatus = "error";
        restoredData.creationError = "Creation was interrupted. Retry to confirm the same tournament and invite.";
      }
      setMode(restoredMode);
      setStep(restoredData.creationConfig ? (entryMode === "quickstart" ? 1 : entryMode === "brackets" ? 2 : entryMode === "schedule" ? 3 : 7) : restoredMode === "quickstart" ? 0 : draft?.step ?? 0);
      setDirection(1);
      setData(restoredData);
      setQuickstartEditing(false);
      setQuickstartSettingsStep(3);
      draftReadyRef.current = true;
      // Prevent background scroll on iOS/Android while wizard is open.
      // iOS Safari requires position:fixed + capturing the current scrollY to
      // avoid the page jumping back to top when the lock is released.
      const scrollY = window.scrollY;
      const prevOverflow = document.body.style.overflow;
      const prevPosition = document.body.style.position;
      const prevTop = document.body.style.top;
      const prevWidth = document.body.style.width;
      document.body.style.overflow = "hidden";
      document.body.style.position = "fixed";
      document.body.style.top = `-${scrollY}px`;
      document.body.style.width = "100%";
      return () => {
        document.body.style.overflow = prevOverflow;
        document.body.style.position = prevPosition;
        document.body.style.top = prevTop;
        document.body.style.width = prevWidth;
        // Restore scroll position after releasing the lock
        window.scrollTo(0, scrollY);
      };
    }
  }, [open, initialClubId, initialClubName, draftKey]);

  useEffect(() => {
    if (!open || !draftReadyRef.current) return;
    writeDraft<TournamentWizardDraft>(draftKey, {
      mode,
      entryMode: data.entryMode,
      step,
      data: sanitizeTournamentDraftData(data),
    });
  }, [open, draftKey, mode, step, data]);

  // Switching modes is explicit; editing the format alone never changes entryMode.
  const handleSelectMode = (m: "quickstart" | "schedule" | "large_event" | "brackets" | "quads") => {
    setQuickstartEditing(false);
    setQuickstartSettingsStep(3);
    if (data.creationConfig) {
      const original = data.entryMode ?? "quickstart";
      setMode(original);
      setStep(original === "quickstart" ? 1 : original === "brackets" ? 2 : original === "schedule" ? 3 : 7);
      return;
    }
    setData((d) => {
      if (d.entryMode === m) return { ...d, date: d.date || todayIso() };
      const shared = { ...d, entryMode: m, date: d.date || todayIso(), isBracketParent: m === "brackets", swissRounds: undefined, swissPhaseRounds: undefined, elimCutoff: undefined };
      if (m === "large_event") return { ...shared, format: "swiss_elim", rounds: 3, swissRounds: 3, maxPlayers: 100 };
      if (m === "quads") return { ...shared, format: "quads", rounds: 3, maxPlayers: 16 };
      if (m === "quickstart") return { ...shared, format: "swiss", rounds: 5, maxPlayers: 16 };
      return shared;
    });
    setMode(m);
    setStep(0);
    setDirection(1);
  };

  const scheduleStepCount = SCHEDULE_STEPS.length; // 4
  const quickstartStepCount = 2; // one setup screen + server-confirmed share
  const isSegmentedMode = mode === "large_event" || mode === "quads";
  const segmentedStepCount = ONBOARDING_STEPS.length + 1;
  const bracketsStepCount = 3; // details + bracket editor + share

  const totalSteps = mode === "brackets" ? bracketsStepCount : mode === "quickstart" ? quickstartStepCount : isSegmentedMode ? segmentedStepCount : scheduleStepCount;
  const isShareStep = mode !== "select" && step === totalSteps - 1;
  const isCreateStep = mode !== "select" && step === totalSteps - 2;
  const validClock = Number.isFinite(data.timeBase) && data.timeBase > 0 && Number.isFinite(data.timeIncrement) && data.timeIncrement >= 0;

  const canAdvance =
    creating || authLoading || mode === "select" || (isShareStep && data.creationStatus !== "ready")
      ? false
      : isCreateStep
      ? data.name.trim().length > 0 && data.date.trim().length > 0 && validClock && data.rounds > 0 && data.maxPlayers > 0
      : mode === "brackets"
      ? step === 0
        ? data.name.trim().length > 0
        : true
      : isSegmentedMode
      ? step === 0
        ? data.name.trim().length > 0
        : step === 1
        ? data.date.trim().length > 0
        : step === 4
        ? data.timePreset.trim().length > 0
        : true
      // Legacy Schedule retains its full settings path.
      : step === 0
      ? data.name.trim().length > 0
      : step === 1
      ? true
      : true;

  const persistLinkedClubEvent = useCallback(async (tournamentId: string): Promise<string | undefined> => {
    if (!data.clubId || !user?.id) return undefined;
    const linkedClub = ownedClubs.find((club) => club.id === data.clubId);
    const startAt = data.date
      ? new Date(`${data.date}T00:00:00`).toISOString()
      : new Date().toISOString();
    const event = await ensureTournamentClubEvent({
      clubId: data.clubId,
      tournamentId,
      title: data.name,
      startAt,
      venue: data.venue || undefined,
      creatorId: user.id,
      creatorName: user.displayName,
      accentColor: linkedClub?.accentColor,
    });
    if (!event) {
      toast.error("Tournament created, but its Club Event could not be synced. Please retry from the club dashboard.");
      return undefined;
    }
    return event.id;
  }, [data.clubId, data.date, data.name, data.venue, ownedClubs, user?.displayName, user?.id]);

  // Freeze the identity AND reviewed payload before authentication or creation.
  // A failed/lost response may already have committed, so retries are immutable.
  const registerTournamentNow = useCallback(async () => {
    if (creationPendingRef.current || authLoading || data.creationStatus === "ready") return;
    creationPendingRef.current = true;
    setCreating(true);
    const id = data.tournamentId || `${makeSlug(data.name, data.date)}-${nanoid(10)}`;
    const config: CreationConfig = data.creationConfig ?? {
      id,
      entryMode: data.entryMode ?? (mode === "select" ? "quickstart" : mode),
      inviteCode: data.inviteCode,
      directorCode: data.directorCode,
      name: data.name.trim(),
      venue: data.venue,
      date: data.date,
      description: data.description,
      format: data.format,
      rounds: data.format === "quads" ? 3 : data.rounds,
      ...(data.format === "swiss_elim" ? {
        // Canonical qualification count and backwards-compatible director mirror.
        swissPhaseRounds: data.rounds,
        swissRounds: data.rounds,
        elimCutoff: projectedEliminationCutoff(data),
      } : {}),
      maxPlayers: data.maxPlayers,
      timeBase: data.timeBase,
      timeIncrement: data.timeIncrement,
      timePreset: data.timePreset || `${data.timeBase}+${data.timeIncrement}`,
      ratingSystem: data.ratingSystem,
      ratingType: data.ratingType,
      ...(data.format === "quads" ? { quadRatingSource: data.ratingType } : {}),
      createdAt: new Date().toISOString(),
      ownerId: user?.id ? parseInt(user.id, 10) : null,
      clubId: data.clubId ?? null,
      clubName: data.clubName ?? null,
      customSlug: data.customSlug.trim() || null,
      coverImageUrl: data.coverImageUrl || null,
      ...(data.isBracketParent ? { isBracketParent: true } : {}),
      paymentVenmo: data.paymentVenmo,
      paymentCashapp: data.paymentCashapp,
      paymentPaypal: data.paymentPaypal,
      paymentVenmoEnabled: data.paymentVenmoEnabled,
      paymentCashappEnabled: data.paymentCashappEnabled,
      paymentPaypalEnabled: data.paymentPaypalEnabled,
      paymentVenmoQrUrl: data.paymentVenmoQrUrl,
      paymentCashappQrUrl: data.paymentCashappQrUrl,
      paymentPaypalQrUrl: data.paymentPaypalQrUrl,
      paymentInstructions: data.paymentInstructions,
      paymentMethodOrder: data.paymentMethodOrder,
    };
    const shareStep = totalSteps - 1;
    const pending: WizardData = { ...data, tournamentId: config.id, creationConfig: config, creationStatus: "syncing", creationError: undefined };
    const saveAttempt = (next: WizardData) => writeDraft<TournamentWizardDraft>(draftKey, { mode, entryMode: next.entryMode, step: shareStep, data: sanitizeTournamentDraftData(next) });
    setData(pending);
    setStep(shareStep);
    setDirection(1);
    try {
      if (!saveAttempt(pending)) throw new Error("Your browser could not save this creation attempt. Free some storage or allow site storage, then retry. No tournament request was sent.");
      // loginAsGuest stores the token before it resolves. Do not authenticate
      // merely by opening the wizard, changing a mode, or restoring a draft.
      // Only the derived guest identity has a 30-character limit, not the event title.
      if (!user && !guestUserRef.current) guestUserRef.current = await loginAsGuest(data.name.trim().slice(0, 30));
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 30000);
      let response: Response;
      let result: { ok?: boolean; tournamentId?: string; inviteCode?: string; config?: CreationConfig; state?: DirectorState; revision?: number; error?: string; message?: string };
      try {
        response = await authFetch(`/api/auth/user/tournaments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          signal: controller.signal,
          body: JSON.stringify({
            tournamentId: config.id,
            name: config.name,
            venue: config.venue,
            date: config.date,
            format: config.format,
            rounds: config.rounds,
            ...(config.format === "swiss_elim" ? {
              swissPhaseRounds: config.swissPhaseRounds,
              swissRounds: config.swissRounds,
              elimCutoff: config.elimCutoff,
            } : {}),
            maxPlayers: config.maxPlayers,
            inviteCode: config.inviteCode,
            config,
          }),
        });
        result = await response.json() as typeof result;
      } finally {
        window.clearTimeout(timeout);
      }
      if (!response.ok || !result.ok) throw new Error(result.message || result.error || "Could not confirm creation. Check your connection and retry.");
      const confirmedConfig = result.config;
      if (!confirmedConfig || result.tournamentId !== config.id || confirmedConfig.id !== config.id || !confirmedConfig.inviteCode || confirmedConfig.inviteCode !== result.inviteCode || result.state?.tournamentId !== config.id || typeof result.revision !== "number") {
        throw new Error("The server has not confirmed the tournament and invite yet. Retry to recover the same event.");
      }
      // The server intentionally redacts the private director code from public
      // state. Keep this device's original code, never regenerate it on retry.
      const canonical: CreationConfig = { ...confirmedConfig, entryMode: confirmedConfig.entryMode ?? config.entryMode, directorCode: confirmedConfig.directorCode || config.directorCode };
      registerTournament(canonical);
      grantDirectorSession(canonical.id);
      // Adopt the returned snapshot without fabricating an empty roster. A retry
      // may recover an event that already has participants or tournament history.
      try {
        localStorage.setItem(`otb-director-state-v3-${canonical.id}`, JSON.stringify({ schemaVersion: 3, savedAt: new Date().toISOString(), state: result.state, revision: result.revision }));
      } catch { /* canonical server state remains available to the director */ }
      const ready: WizardData = {
        ...pending,
        tournamentId: canonical.id,
        creationConfig: canonical,
        creationStatus: "ready",
        creationError: undefined,
        name: canonical.name,
        venue: canonical.venue,
        date: canonical.date,
        description: canonical.description,
        format: canonical.format,
        rounds: canonical.rounds,
        swissRounds: canonical.swissRounds,
        swissPhaseRounds: canonical.swissPhaseRounds,
        elimCutoff: canonical.elimCutoff,
        maxPlayers: canonical.maxPlayers,
        timeBase: canonical.timeBase,
        timeIncrement: canonical.timeIncrement,
        timePreset: canonical.timePreset,
        ratingSystem: canonical.ratingSystem,
        ratingType: canonical.ratingType ?? "rapid",
        inviteCode: canonical.inviteCode,
        directorCode: canonical.directorCode,
        clubId: canonical.clubId ?? null,
        clubName: canonical.clubName ?? null,
      };
      saveAttempt(ready);
      setData(ready);
      fireConfetti(130);
    } catch (error) {
      const message = error instanceof DOMException && error.name === "AbortError" ? "The request took too long. Retry to confirm the same tournament and invite." : error instanceof Error ? error.message : "Could not confirm creation. Check your connection and retry.";
      const failed: WizardData = { ...pending, creationStatus: "error", creationError: message };
      saveAttempt(failed);
      setData(failed);
    } finally {
      creationPendingRef.current = false;
      setCreating(false);
    }
  }, [authLoading, data, draftKey, fireConfetti, loginAsGuest, mode, totalSteps, user]);

  const commitTournament = useCallback(async () => {
    if (data.creationStatus !== "ready" || !data.tournamentId || creationPendingRef.current) return;
    creationPendingRef.current = true;
    setCreating(true);
    try {
      let clubEventId: string | undefined;
      try {
        clubEventId = await persistLinkedClubEvent(data.tournamentId);
      } catch {
        toast.error("Tournament created, but its Club Event could not be synced. You can retry from the club dashboard.");
      }
      clearDraft(draftKey);
      // Pass the linked Club Event id back so club entry points do not create a duplicate local event.
      onClose(data.tournamentId, data.name, clubEventId);
      navigate(`/tournament/${data.tournamentId}/manage`);
    } finally {
      creationPendingRef.current = false;
      setCreating(false);
    }
  }, [data, draftKey, navigate, onClose, persistLinkedClubEvent]);

  const handleNext = useCallback((explicitCreate = false) => {
    if (!canAdvance || mode === "select" || creationPendingRef.current) return;
    if (isCreateStep) {
      if (explicitCreate) void registerTournamentNow();
    } else if (step < totalSteps - 1) {
      setDirection(1);
      setStep(step + 1);
    } else {
      void commitTournament();
    }
  }, [canAdvance, mode, isCreateStep, step, totalSteps, commitTournament, registerTournamentNow]);

  const handleBack = useCallback(() => {
    if (creationPendingRef.current) return;
    if (mode === "select") {
      onClose();
      return;
    }
    if (data.creationConfig) { setMode("select"); return; }
    if (step > 0) {
      setDirection(-1);
      setStep((s) => s - 1);
    } else {
      // Back from first step of either path → return to mode select
      setMode("select");
    }
  }, [mode, step, onClose, data.creationConfig]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!open) return;
      if (e.key === "Enter" && canAdvance && !isCreateStep && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLSelectElement)) {
        handleNext();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, canAdvance, isCreateStep, handleNext, mode, onClose]);

  useSwipeGesture(scrollContainerRef, {
    onSwipeLeft: () => { if (canAdvance) handleNext(); },
    onSwipeRight: handleBack,
    threshold: 60,
    maxVerticalDrift: 80,
  });

  const patch = (p: Partial<WizardData>) => setData((d) => {
    if (d.creationConfig) return d;
    const next = { ...d, ...p };
    if (next.format === "swiss_elim") next.swissRounds = next.rounds;
    else { delete next.swissRounds; delete next.swissPhaseRounds; delete next.elimCutoff; }
    return next;
  });

  if (!open) return null;

  // ── Mode selection screen ─────────────────────────────────────────────────
  if (mode === "select") {
    return createPortal(
      <>
        <ModeSelect isDark={isDark} onSelect={handleSelectMode} onClose={onClose} />
        <style>{`
          @keyframes wizardFadeIn { from { opacity: 0; } to { opacity: 1; } }
          @keyframes formatSelectionGlow {
            0%, 100% { box-shadow: inset 0 0 0 1px rgba(92,213,122,0.20), 0 0 8px rgba(92,213,122,0.18); }
            50% { box-shadow: inset 0 0 0 1px rgba(92,213,122,0.50), 0 0 15px rgba(92,213,122,0.32); }
          }
        `}</style>
      </>,
      document.body
    );
  }

  // ── Determine which step component to render ──────────────────────────────
  const heroStep = mode === "schedule" ? step : Math.min(step, ONBOARDING_STEPS.length - 1);

  const stepLabel =
    mode === "brackets"
      ? ["Details", "Brackets", "Share"][step]
      : mode === "quickstart"
      ? isShareStep ? "Share" : "Quick setup"
      : isSegmentedMode
      ? isShareStep ? "Share" : ONBOARDING_STEPS[step]?.label ?? "Tournament setup"
      : SCHEDULE_STEPS[step].label;

  const stepTitle =
    mode === "brackets"
      ? ["Name your event", "Define brackets", ""][step]
      : mode === "quickstart"
      ? isShareStep ? "" : "Quick setup"
      : isSegmentedMode
      ? isShareStep ? "" : ONBOARDING_STEPS[step]?.hero.title.replace("\n", " ") ?? "Tournament setup"
      : SCHEDULE_STEPS[step].hero.title.replace("\n", " ");
  const shareHero = data.creationStatus === "ready" ? SCHEDULE_STEPS[3] : {
    label: "Share",
    hero: {
      eyebrow: data.creationStatus === "syncing" ? "Syncing tournament" : "Confirmation needed",
      title: data.creationStatus === "syncing" ? "Preparing your\ninvite" : "Let's confirm\nyour event",
      body: "Your event identity and reviewed settings are saved. Sharing becomes available after the server confirms creation.",
    },
  };

  return createPortal(
    <div
      ref={wizardDialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Create tournament configuration"
      tabIndex={-1}
      className="fixed inset-0 z-[200] flex"
      style={{ background: isDark ? T.dBg : T.lBg, animation: "wizardFadeIn 0.3s ease both", overscrollBehavior: "contain", touchAction: mode === "quickstart" && quickstartEditing ? "auto" : "pan-y" }}
    >
      {/* ── Left hero panel (hidden on mobile) ── */}
      <div className="hidden lg:flex lg:w-[32%] xl:w-[34%] flex-shrink-0">
        <HeroPanel
          step={heroStep}
          isDark={isDark}
          mode={mode}
          format={data.format}
          onClose={() => onClose()}
          onboardingStep={isSegmentedMode && !isShareStep ? ONBOARDING_STEPS[heroStep] : isShareStep ? shareHero : mode === "quickstart" ? QUICKSTART_HERO : undefined}
          onboardingTotal={isSegmentedMode ? ONBOARDING_STEPS.length : undefined}
        />
      </div>

      {/* ── Right input panel ── */}
      <div className="flex-1 min-w-0 flex flex-col relative overflow-hidden" style={{ background: isDark ? T.dPanel : "#FFFFFF", height: "100%", maxHeight: "100dvh", touchAction: mode === "quickstart" && quickstartEditing ? "auto" : "pan-y" }}>
        {/* Progress bar */}
        <ProgressBar step={step} total={totalSteps} isDark={isDark} />

        {/* ── Mobile top bar ── */}
        <div
          className="lg:hidden flex items-center justify-between px-5 pb-3 flex-shrink-0 border-b"
          style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))", borderColor: isDark ? "rgba(255,255,255,0.07)" : "#F0F0F0" }}
        >
          <div className="flex items-center gap-3">
            <img src={TOURNAMENT_WIZARD_LOGO_URL} alt="OTB Chess" className="h-7 w-auto object-contain" />
            <div className="flex flex-col leading-none gap-0.5">
              <span className="text-[11px] font-semibold tracking-widest uppercase" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                Step {step + 1} of {totalSteps}
              </span>
              <span className="text-[15px] font-bold leading-none" style={{ fontFamily: "'Clash Display', sans-serif", color: isDark ? T.dText : T.lText }}>
                {stepLabel}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {Array.from({ length: totalSteps }).map((_, i) => (
              <div
                key={i}
                className="rounded-full transition-all duration-300"
                style={{
                  width: i === step ? 20 : 6,
                  height: 6,
                  background: i === step ? T.green : i < step ? "rgba(77,105,64,0.5)" : isDark ? "rgba(255,255,255,0.15)" : "#D1D5DB",
                }}
              />
            ))}
          </div>
          {/* 44px close button */}
          <button
            onClick={() => setMode("select")}
            className="w-11 h-11 rounded-full flex items-center justify-center transition-colors flex-shrink-0"
            style={{ background: isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6", color: isDark ? T.dSub : T.lSub, touchAction: "manipulation" }}
            aria-label="Back to mode selection"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* ── Desktop top bar ── */}
        <div className="hidden lg:block px-16 xl:px-20 pt-6 pb-2 flex-shrink-0">
          <div data-testid="wizard-desktop-header-rail" className="mx-auto flex w-full max-w-3xl items-center justify-between">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold tracking-widest uppercase" style={{ color: isDark ? T.dMuted : T.lMuted }}>
                {stepLabel}
              </span>
            </div>
            <button
              onClick={() => setMode("select")}
              aria-label="Back to mode selection"
              className="w-11 h-11 rounded-full flex items-center justify-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ background: isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6", color: isDark ? T.dSub : T.lSub }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = isDark ? "rgba(255,255,255,0.12)" : "#E5E7EB"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6"; }}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {mode === "quickstart" && !isShareStep && quickstartEditing && (
          <QuickstartSettingsHeader settingsStep={quickstartSettingsStep} onSelect={setQuickstartSettingsStep} onBack={() => setQuickstartEditing(false)} isDark={isDark} selectedRef={quickstartSelectedRef} />
        )}

        {/* Step content */}
        <div data-testid="tournament-wizard-content" className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-12 lg:px-16 xl:px-20" ref={scrollContainerRef} style={{ WebkitOverflowScrolling: "touch", overscrollBehavior: "contain", scrollPaddingBottom: "8rem", touchAction: "pan-y" }}>
          <div
            className="mx-auto w-full max-w-3xl py-6 sm:py-8 pb-7"
            key={`${mode}-${step}`}
            style={{ animation: `stepSlideIn${direction > 0 ? "Right" : "Left"} 0.30s cubic-bezier(0.22,1,0.36,1) both` }}
          >
            {/* The mobile top bar owns the only textual progress counter. */}
            {/* Mobile step title */}
            <h2
              className={`${mode === "quickstart" && quickstartEditing ? "hidden" : "lg:hidden"} text-xl font-bold mb-4`}
              style={{ fontFamily: "'Clash Display', sans-serif", color: isDark ? T.dText : T.lText }}
            >
              {stepTitle}
            </h2>

            {/* Quickstart path */}
            {mode === "quickstart" && !isShareStep && <QuickstartSetup data={data} onChange={patch} isDark={isDark} ownedClubs={ownedClubs} loadingClubs={loadingClubs} editing={quickstartEditing} settingsStep={quickstartSettingsStep} onOpenSettings={(settingsStep) => { if (settingsStep !== undefined) setQuickstartSettingsStep(settingsStep); setQuickstartEditing(true); }} returnFocusRef={quickstartReturnFocusRef} />}
            {isSegmentedMode && !isShareStep && (
              <SegmentedOnboardingStep
                step={step}
                data={data}
                onChange={patch}
                isDark={isDark}
                ownedClubs={ownedClubs}
                loadingClubs={loadingClubs}
              />
            )}
            {isShareStep && <StepShare data={data} isDark={isDark} onRetry={() => void registerTournamentNow()} />}

            {/* Schedule path */}
            {mode === "schedule" && step === 0 && <StepDetails data={data} onChange={patch} isDark={isDark} ownedClubs={ownedClubs} loadingClubs={loadingClubs} />}
            {mode === "schedule" && step === 1 && <StepFormat data={data} onChange={patch} isDark={isDark} />}
            {mode === "schedule" && step === 2 && <StepTime data={data} onChange={patch} isDark={isDark} />}

            {/* Brackets path */}
            {mode === "brackets" && step === 0 && <BracketsStepDetails data={data} onChange={patch} isDark={isDark} />}
            {mode === "brackets" && step === 1 && <BracketsStepEditor data={data} onChange={patch} isDark={isDark} />}
          </div>
        </div>

        {/* ── Mobile bottom nav ── */}
        <div
          className="lg:hidden flex-shrink-0 flex flex-col gap-2 px-5 border-t"
          style={{
            paddingTop: '0.875rem',
            paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
            borderColor: isDark ? "rgba(255,255,255,0.08)" : "#F0F0F0",
            background: isDark ? T.dPanel : "#FFFFFF",
            position: "sticky",
            bottom: 0,
            zIndex: 10,
          }}
        >
          {/* Primary CTA — 56px height for easy tap */}
          <button
            type="button"
            onClick={() => handleNext(true)}
            disabled={!canAdvance}
            className="w-full flex items-center justify-center gap-2 text-base font-bold rounded-2xl transition-all duration-200 active:scale-[0.98]"
            style={{
              minHeight: "52px",
              padding: "14px 24px",
              background: canAdvance ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#FBFADA",
              color: canAdvance ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.25)" : T.lMuted,
              cursor: canAdvance ? "pointer" : "not-allowed",
              boxShadow: canAdvance ? `0 4px 18px rgba(77,105,64,0.35)` : "none",
              touchAction: "manipulation",
            }}
          >
            {creating ? (
              <><Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" />Syncing…</>
            ) : isShareStep ? (
              <><ArrowRight className="w-5 h-5" /> Go to Tournament</>
            ) : isCreateStep ? (
              <><CheckCircle2 className="w-5 h-5" /> Create tournament</>
            ) : (
              <>Continue <ChevronRight className="w-5 h-5" /></>
            )}
          </button>
          {/* Back — 44px touch target */}
          <button
            type="button"
            onClick={handleBack}
            className="w-full flex items-center justify-center gap-1.5 text-sm font-medium rounded-xl transition-all duration-200 active:scale-[0.98]"
            style={{ minHeight: "44px", color: isDark ? T.dSub : T.lSub, touchAction: "manipulation" }}
          >
            <ChevronLeft className="w-4 h-4" />
            {step === 0 ? "Back to options" : "Back"}
          </button>
        </div>

        {/* ── Desktop bottom nav ── */}
        <div
          className="hidden lg:block flex-shrink-0 px-16 xl:px-20 py-5 border-t"
          style={{ borderColor: isDark ? "rgba(255,255,255,0.08)" : "#F0F0F0", background: isDark ? T.dPanel : "#FFFFFF" }}
        >
          <div data-testid="wizard-desktop-footer-rail" className="relative mx-auto flex w-full max-w-3xl items-center justify-between">
            <button
              type="button"
              onClick={handleBack}
              className="flex min-h-11 items-center gap-1.5 text-sm font-medium rounded-xl transition-all duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ padding: "10px 16px", color: isDark ? T.dSub : T.lSub }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6"; (e.currentTarget as HTMLButtonElement).style.color = isDark ? T.dText : T.lText; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "transparent"; (e.currentTarget as HTMLButtonElement).style.color = isDark ? T.dSub : T.lSub; }}
            >
              <ChevronLeft className="w-4 h-4" />
              {step === 0 ? "Back to options" : "Back"}
            </button>

            <div aria-hidden="true" className="absolute left-1/2 -translate-x-1/2 flex items-center gap-1.5">
              {Array.from({ length: totalSteps }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-full transition-all duration-300"
                  style={{
                    width: i === step ? 20 : 6,
                    height: 6,
                    background: i === step ? T.green : i < step ? "rgba(77,105,64,0.45)" : isDark ? "rgba(255,255,255,0.15)" : "#D1D5DB",
                  }}
                />
              ))}
            </div>

            <button
              type="button"
              onClick={() => handleNext(true)}
              disabled={!canAdvance}
              className="flex items-center gap-2 text-sm font-semibold rounded-xl transition-all duration-200"
              style={{
                padding: "10px 22px",
                minHeight: 44,
                background: canAdvance ? T.green : isDark ? "rgba(255,255,255,0.08)" : "#FBFADA",
                color: canAdvance ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.25)" : T.lMuted,
                cursor: canAdvance ? "pointer" : "not-allowed",
                boxShadow: canAdvance ? `0 4px 14px rgba(77,105,64,0.30)` : "none",
              }}
              onMouseEnter={(e) => { if (!canAdvance) return; (e.currentTarget as HTMLButtonElement).style.background = T.greenDark; (e.currentTarget as HTMLButtonElement).style.transform = "translateY(-1px)"; (e.currentTarget as HTMLButtonElement).style.boxShadow = "0 6px 20px rgba(77,105,64,0.40)"; }}
              onMouseLeave={(e) => { if (!canAdvance) return; (e.currentTarget as HTMLButtonElement).style.background = T.green; (e.currentTarget as HTMLButtonElement).style.transform = "translateY(0)"; (e.currentTarget as HTMLButtonElement).style.boxShadow = "0 4px 14px rgba(77,105,64,0.30)"; }}
            >
              {creating ? (
                <><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />Syncing…</>
              ) : isShareStep ? (
                <><ArrowRight className="w-4 h-4" /> Go to Tournament</>
              ) : isCreateStep ? (
                <><CheckCircle2 className="w-4 h-4" /> Create tournament</>
              ) : (
                <>Continue <ChevronRight className="w-4 h-4" /></>
              )}
            </button>
          </div>
        </div>
      </div>

      <style>{`
        .wizard-setting-select:focus-within, .wizard-setting-card:focus-visible {
          outline: 3px solid ${isDark ? "#A8DAB5" : T.green};
          outline-offset: 3px;
          border-radius: 1rem;
        }
        @keyframes wizardFadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes heroIn { from { opacity: 0; transform: translateY(16px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes stepSlideInRight { from { opacity: 0; transform: translateX(28px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes stepSlideInLeft { from { opacity: 0; transform: translateX(-28px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes fadeInScale { from { opacity: 0; transform: scale(0.5); } to { opacity: 1; transform: scale(1); } }
      `}</style>
    </div>,
    document.body
  );
}
