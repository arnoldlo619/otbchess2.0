import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useParams, useSearch } from "wouter";
import { ArrowLeft, ArrowRight, CalendarDays, Camera, Check, CheckCircle2, Clock, Copy, Loader2, MapPin, Share2, ShieldCheck, Trophy, Users, X } from "lucide-react";
import { parseTournamentInvite, isDemoInvite } from "@shared/tournamentInvite";
import { getTournamentRegistrationPolicy, type TournamentRegistrationPolicy } from "@shared/tournamentRegistration";
import { useTheme } from "@/contexts/ThemeContext";
import { ThemeToggle } from "@/components/ThemeToggle";
import { QrScanner } from "@/components/QrScanner";
import { Button } from "@/components/ui/button";
import { PlayerPaymentMethods } from "@/components/tournament/PlayerPaymentMethods";
import { useAccessibleOverlay } from "@/hooks/useAccessibleOverlay";
import { useKeyboardScroll } from "@/hooks/useKeyboardScroll";
import { useChessComProfile, type ChessComProfile } from "@/hooks/useChessComProfile";
import { useLichessProfile, type LichessProfile } from "@/hooks/useLichessProfile";
import { authFetch } from "@/lib/apiFetch";
import { clearDraft, readDraft, writeDraft } from "@/lib/draftStorage";
import { DEMO_TOURNAMENT, type Player } from "@/lib/tournamentData";
import { getTournamentConfig, registerTournament, type TournamentConfig } from "@/lib/tournamentRegistry";
import { addPlayerToTournament } from "@/lib/directorState";
import { getTournamentFormatLabel } from "@/lib/formatRegistry";
import { acknowledgeRegistration, getRegistrationAttempt, getOrCreateRegistrationAttempt, saveRegistrationAttempt, startAnotherRegistration, type RegistrationAcknowledgment, type RegistrationAttempt } from "@/lib/registrationStore";
import { configFromServerResolution, createManualJoinProfile, formatJoinDate, getRegistrationIssuePresentation, parseManualRating, pickRating, postPlayerToServer, type ServerJoinResolution } from "@/lib/joinRegistrationFlow";
import { participantPlayPath } from "@/lib/participantIdentity";

// Retain public helper imports used by existing callers and regression tests.
export { createManualJoinProfile, createManualJoinUsername, encodeEmbeddedMeta, formatJoinDate, getRegistrationIssuePresentation, isRateLimitError, parseManualRating, postPlayerToServer, type RegistrationIssue } from "@/lib/joinRegistrationFlow";

export function joinDraftKey(code?: string): string { return `otb-join-draft-v1:${code || "manual"}`; }
function getSafeSessionStorage(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}

type Step = "code" | "username" | "confirm" | "success";
type EntryMethod = "chesscom" | "lichess" | "manual" | "unrated";
type JoinProfile = ChessComProfile | LichessProfile | ReturnType<typeof createManualJoinProfile>;
interface JoinDraft {
  step: "code" | "username";
  tournamentCode: string;
  activeCode?: string;
  playerName: string;
  username: string;
  manualRating: string;
  method?: EntryMethod;
  joiningWithoutChessCom?: boolean;
  platform?: "chesscom" | "lichess";
}
interface ResolvedEvent {
  config: TournamentConfig;
  status: string;
  count: number;
  policy: TournamentRegistrationPolicy;
  demo: boolean;
}

function demoEvent(): ResolvedEvent {
  const config: TournamentConfig = {
    id: DEMO_TOURNAMENT.id, inviteCode: "OTB2026", directorCode: "", name: DEMO_TOURNAMENT.name,
    venue: DEMO_TOURNAMENT.venue, date: DEMO_TOURNAMENT.date, description: "Demo tournament",
    format: "swiss", rounds: DEMO_TOURNAMENT.rounds, maxPlayers: 64,
    timeBase: 10, timeIncrement: 5, timePreset: DEMO_TOURNAMENT.timeControl,
    ratingSystem: "chess.com", ratingType: "rapid", createdAt: new Date().toISOString(),
  };
  return { config, status: "registration", count: DEMO_TOURNAMENT.players.length,
    policy: getTournamentRegistrationPolicy(config), demo: true };
}
function initialMethod(policy: TournamentRegistrationPolicy, preferred?: EntryMethod): EntryMethod {
  if (preferred === "manual" && policy.allowManualRating) return "manual";
  if (preferred === "unrated" && policy.allowUnrated) return "unrated";
  if ((preferred === "chesscom" || preferred === "lichess") && policy.providers.includes(preferred)) return preferred;
  return policy.providers[0] ?? (policy.allowUnrated ? "unrated" : "manual");
}

export default function JoinPage() {
  const { code: urlCode } = useParams<{ code: string }>();
  const [, navigate] = useLocation();
  const search = useSearch();
  const rejoinParams = new URLSearchParams(search);
  const rejoinUsername = rejoinParams.get("u") ?? "";
  const rejoinPlayerId = rejoinParams.get("playerId");
  const rejoinPlatform = rejoinParams.get("platform");
  const [viewportHeight, setViewportHeight] = useState<number | undefined>(undefined);
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const draftKey = joinDraftKey(urlCode);
  const [draft] = useState(() => {
    const storage = getSafeSessionStorage();
    return storage ? readDraft<JoinDraft>(draftKey, storage) : null;
  });
  const [tournamentCode, setTournamentCode] = useState(urlCode ?? draft?.tournamentCode ?? "");
  const [requestedCode, setRequestedCode] = useState<string | null>(() => urlCode ?? (draft?.step === "username" ? draft.activeCode ?? draft.tournamentCode : null) ?? null);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);
  const [event, setEvent] = useState<ResolvedEvent | null>(null);
  const [resolving, setResolving] = useState(Boolean(requestedCode));
  const [resolveIssue, setResolveIssue] = useState<"invalid" | "network" | null>(null);
  const [step, setStep] = useState<Step>(requestedCode ? "username" : "code");
  const [playerName, setPlayerName] = useState(draft?.playerName ?? "");
  const [username, setUsername] = useState(draft?.username ?? "");
  const [manualRating, setManualRating] = useState(draft?.manualRating ?? "");
  const [method, setMethod] = useState<EntryMethod>(draft?.method ?? (draft?.joiningWithoutChessCom ? "manual" : draft?.platform ?? "chesscom"));
  const [profile, setProfile] = useState<JoinProfile | null>(null);
  const [reviewPlayer, setReviewPlayer] = useState<Player | null>(null);
  const [attempt, setAttempt] = useState<RegistrationAttempt | null>(null);
  const [ack, setAck] = useState<RegistrationAcknowledgment | null>(null);
  const [error, setError] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const [refreshingReceipt, setRefreshingReceipt] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [lookupRequested, setLookupRequested] = useState(false);
  const [showQrScanner, setShowQrScanner] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);
  const shareRef = useRef<HTMLDivElement>(null);
  const closeShareRef = useRef<HTMLButtonElement>(null);
  useAccessibleOverlay({ open: showShare, onClose: () => setShowShare(false), containerRef: shareRef, initialFocusRef: closeShareRef });
  const submissionLock = useRef(false);
  const lookupLock = useRef(false);
  const resolverSequence = useRef(0);
  const previousUrlCode = useRef(urlCode);
  const contentRef = useRef<HTMLElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const ratingRef = useRef<HTMLInputElement>(null);
  const chesscom = useChessComProfile();
  const lichess = useLichessProfile();
  const active = method === "lichess" ? lichess : chesscom;
  const loading = lookupRequested || active.status === "loading";
  useKeyboardScroll(contentRef, 24);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () => setViewportHeight(viewport.height);
    resize();
    viewport.addEventListener("resize", resize);
    return () => viewport.removeEventListener("resize", resize);
  }, []);

  // Explicit roster rejoin links retain their existing board shortcut, only after
  // canonical resolution. Ordinary registration always stops on confirmation.
  useEffect(() => {
    if (event && urlCode && rejoinUsername) {
      navigate(participantPlayPath(event.config.id, { username: rejoinUsername, playerId: rejoinPlayerId, platform: rejoinPlatform }));
    }
  }, [event, urlCode, rejoinUsername, rejoinPlayerId, rejoinPlatform, navigate]);

  useEffect(() => {
    if (previousUrlCode.current === urlCode) return;
    previousUrlCode.current = urlCode;
    setRequestedCode(urlCode ?? null);
    setTournamentCode(urlCode ?? "");
    setProfile(null); setReviewPlayer(null); setAttempt(null); setAck(null); setEvent(null);
    setStep(urlCode ? "username" : "code");
    setResolving(Boolean(urlCode)); setResolveIssue(null); setError("");
  }, [urlCode]);

  // The same resolver handles direct links, pasted URLs, typed codes and QR scans.
  // Embedded URL metadata and local host caches are never registration authority.
  useEffect(() => {
    if (requestedCode === null) return;
    const sequence = ++resolverSequence.current;
    const controller = new AbortController();
    const code = parseTournamentInvite(requestedCode);
    setResolving(true);
    setResolveIssue(null);
    setEvent(null);
    setAck(null);
    setAttempt(null);
    setError("");
    setStorageWarning("");
    setRefreshingReceipt(false);
    function accept(resolved: ResolvedEvent) {
      if (sequence !== resolverSequence.current || controller.signal.aborted) return;
      setEvent(resolved);
      setResolving(false);
      setTournamentCode(code ?? requestedCode ?? "");
      setMethod(current => initialMethod(resolved.policy, current));
      const cached = getTournamentConfig(resolved.config.id);
      registerTournament({ ...resolved.config, directorCode: cached?.directorCode || resolved.config.directorCode }); // optional read cache, after canonical resolution only
      const saved = getRegistrationAttempt(resolved.config.id);
      setAttempt(saved);
      if (saved?.acknowledgment) {
        setAck(saved.acknowledgment);
        setStep("success");
        if (saved.player && !resolved.demo) {
          setRefreshingReceipt(true);
          // The original immutable intent is also the receipt refresh request.
          // Existing registrations recover before closed/full validation server-side.
          void postPlayerToServer(resolved.config.id, saved.player, saved.registrationKey).then(sync => {
            if (sequence !== resolverSequence.current || controller.signal.aborted) return;
            setRefreshingReceipt(false);
            if (sync.success) {
              setAck(sync.acknowledgment);
              try { setAttempt(acknowledgeRegistration(saved, sync.acknowledgment, resolved.config.name)); }
              catch { setStorageWarning("The server refreshed this confirmation, but the updated receipt could not be saved on this browser."); }
              if (typeof sync.acknowledgment.count === "number") setEvent(previous => previous ? { ...previous, count: sync.acknowledgment.count! } : previous);
            } else setStorageWarning("Showing your last confirmed registration. We could not refresh its check-in or board status. Check your connection and refresh confirmation.");
          });
        }
      } else if (saved?.player) {
        setReviewPlayer(saved.player);
        setStep("confirm");
      } else setStep("username");
    }
    if (!code) {
      setResolveIssue("invalid");
      setResolving(false);
      return () => controller.abort();
    }
    if (isDemoInvite(code)) {
      accept(demoEvent());
      return () => controller.abort();
    }
    void authFetch(`/api/auth/join/resolve/${encodeURIComponent(code)}`, { cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]) })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 404 || response.status === 400 ? "invalid" : "network");
        const data = await response.json() as ServerJoinResolution;
        if (!data.tournamentId || !data.name) throw new Error("network");
        const config = configFromServerResolution(data, code);
        accept({ config, status: data.status ?? "registration", count: data.playerCount ?? data.count ?? 0,
          policy: data.registrationPolicy ?? getTournamentRegistrationPolicy(config), demo: false });
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted || sequence !== resolverSequence.current) return;
        setResolving(false);
        setResolveIssue(cause instanceof Error && cause.message === "invalid" ? "invalid" : "network");
      });
    return () => controller.abort();
  }, [requestedCode, bootstrapAttempt]);

  useEffect(() => {
    const storage = getSafeSessionStorage();
    if (!storage || step === "success") return;
    writeDraft<JoinDraft>(draftKey, { step: step === "code" ? "code" : "username", tournamentCode,
      activeCode: requestedCode ?? undefined, playerName, username, manualRating, method }, storage);
  }, [draftKey, step, tournamentCode, requestedCode, playerName, username, manualRating, method]);

  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [error]);

  // A provider error remains distinct from a missing account. Neither clears inputs.
  useEffect(() => {
    if (!lookupRequested) return;
    if (active.status === "success" && active.profile) {
      const onlineRatings = [active.profile.rapid, active.profile.blitz, active.profile.bullet,
        "daily" in active.profile ? active.profile.daily : 0];
      if (!onlineRatings.some(rating => Number.isFinite(rating) && rating > 0)) {
        setError("This account has no usable pairing rating. Choose the manual rating option and enter a rating permitted by the director; unrated entry is not allowed for this event.");
        setLookupRequested(false);
        lookupLock.current = false;
        return;
      }
      setProfile(active.profile);
      setReviewPlayer(null);
      setStep("confirm");
      setLookupRequested(false);
      lookupLock.current = false;
    } else if (active.status === "not_found" || active.status === "error") {
      setError(active.status === "not_found"
        ? `Account not found on ${method === "lichess" ? "Lichess" : "Chess.com"}. Check your username, retry, or use the permitted manual rating option.`
        : `${method === "lichess" ? "Lichess" : "Chess.com"} is temporarily unavailable. Your details are saved. Retry the lookup or use the permitted manual rating option.`);
      setLookupRequested(false);
      lookupLock.current = false;
    }
  }, [lookupRequested, active.status, active.profile, method]);

  const config = event?.config;
  const hasPendingRequest = Boolean(attempt?.player && !attempt.acknowledgment);
  const isTournamentClosed = Boolean(event && !event.demo && event.status !== "registration");
  const isTournamentFull = Boolean(event && !event.demo && event.count >= event.config.maxPlayers);
  const blocked = !hasPendingRequest && (isTournamentClosed || isTournamentFull);
  const blockPresentation = blocked ? getRegistrationIssuePresentation(isTournamentClosed ? "closed" : "full") : null;
  const tournamentDisplay = config ? { name: config.name, venue: config.venue,
    format: getTournamentFormatLabel(config.format), timeControl: config.timePreset,
    date: formatJoinDate(config.date) } : null;

  const changeTournament = useCallback(() => {
    resolverSequence.current += 1;
    setRequestedCode(null);
    setRefreshingReceipt(false);
    setEvent(null);
    setResolveIssue(null);
    setResolving(false);
    setStep("code");
    setError("");
    setProfile(null);
    setReviewPlayer(null);
    setAck(null);
    setAttempt(null);
  }, []);

  function resolveInput(input: string) {
    const code = parseTournamentInvite(input);
    if (!code) { setError("Enter the complete invite code or a ChessOTB /join/ invite link. Keep any hyphens and underscores."); return; }
    setTournamentCode(code);
    setError("");
    setStep("username");
    if (code === requestedCode) setBootstrapAttempt(value => value + 1);
    else setRequestedCode(code);
  }

  async function handleReview(e: FormEvent) {
    e.preventDefault();
    if (!event || blocked || lookupLock.current) return;
    setError("");
    if (!playerName.trim()) { setError("Enter your name as it should appear on the roster."); nameRef.current?.focus(); return; }
    if (method === "manual" || method === "unrated") {
      if ((method === "manual" && !event.policy.allowManualRating) || (method === "unrated" && !event.policy.allowUnrated)) {
        setError("Choose a rating source permitted for this tournament."); return;
      }
      const rating = method === "unrated" ? 1200 : parseManualRating(manualRating);
      if (rating === null) { setError("Enter a manual pairing rating from 100 to 3500."); ratingRef.current?.focus(); return; }
      setProfile(createManualJoinProfile("", playerName, rating, event.policy.providers[0] ?? "chesscom"));
      setReviewPlayer(null);
      setStep("confirm");
      return;
    }
    if (!event.policy.providers.includes(method)) { setError("Choose a rating source permitted for this tournament."); return; }
    if (!username.trim()) { setError(`Enter your ${method === "lichess" ? "Lichess" : "Chess.com"} username, or choose manual rating.`); usernameRef.current?.focus(); return; }
    lookupLock.current = true;
    active.reset();
    setLookupRequested(true);
    await active.lookup(username.trim());
  }

  function makePlayer(currentAttempt: RegistrationAttempt): Player | null {
    if (!event || !profile) return null;
    const manual = method === "manual";
    const unrated = method === "unrated";
    const rating = unrated ? 1200 : manual ? profile.elo : pickRating(profile, event.policy.ratingType);
    return {
      id: currentAttempt.playerId,
      name: playerName.trim() || profile.name || profile.username,
      username: manual || unrated ? currentAttempt.manualUsername : profile.username,
      elo: rating, pairingRating: rating,
      ...(manual ? { ratingSource: "manual" as const, manualPairingRating: rating } : unrated ? { ratingSource: "default" as const } : {
        ratingSource: event.policy.ratingType,
        rapidElo: profile.rapid || undefined, blitzElo: profile.blitz || undefined, bulletElo: profile.bullet || undefined,
      }),
      ...(!unrated ? { platform: manual ? event.policy.providers[0] ?? "chesscom" : profile.platform } : {}),
      title: "title" in profile ? profile.title as Player["title"] : undefined, country: "country" in profile ? profile.country ?? "" : "",
      points: 0, wins: 0, draws: 0, losses: 0, buchholz: 0, colorHistory: [],
      avatarUrl: "avatar" in profile ? profile.avatar : undefined,
      joinedAt: Date.parse(currentAttempt.createdAt),
    };
  }

  async function handleConfirm() {
    if (!event || submissionLock.current) return;
    submissionLock.current = true;
    setConfirming(true);
    setError("");
    try {
      // Refresh the durable record too: a second tab must reuse a pending identity.
      let current = getRegistrationAttempt(event.config.id) ?? getOrCreateRegistrationAttempt(event.config.id, event.config.inviteCode);
      if (current.acknowledgment) { setAttempt(current); setAck(current.acknowledgment); setStep("success"); return; }
      // Pending replays MUST reach the server even if resolution now says closed/full.
      if (!current.player) {
        if (isTournamentClosed || isTournamentFull) {
          setError(getRegistrationIssuePresentation(isTournamentClosed ? "closed" : "full").message); return;
        }
        const player = makePlayer(current);
        if (!player) { setError("Review your details before registering."); return; }
        current = { ...current, player };
      }
      saveRegistrationAttempt(current); // persist original intent BEFORE POST
      setAttempt(current);
      setReviewPlayer(current.player ?? null);
      const player = current.player!;
      const sync = event.demo
        ? { success: true as const, acknowledgment: { player, registrationStatus: "registered" as const, alreadyRegistered: false, nextAction: "waiting_for_pairings" } }
        : await postPlayerToServer(event.config.id, player, current.registrationKey);
      if (!sync.success) {
        const presentation = getRegistrationIssuePresentation(sync.reason, sync.retryAfterSeconds);
        setError(`${presentation.title}. ${presentation.message}`);
        // Only explicit server rejections allow editing; network/lost ACK retains exact intent.
        if (sync.reason !== "network" && sync.reason !== "rate_limited") {
          const editable = { ...current, player: undefined };
          saveRegistrationAttempt(editable);
          setAttempt(editable);
        }
        return;
      }
      const acknowledgment = sync.acknowledgment;
      try {
        current = acknowledgeRegistration(current, acknowledgment, event.config.name);
      } catch {
        setStorageWarning("The server confirmed your registration, but this browser could not save the confirmation. Retry this same invite if you return.");
        current = { ...current, acknowledgment };
      }
      setAttempt(current);
      setAck(acknowledgment);
      // No optimistic roster mutation: only use the canonical saved player after success.
      if (!event.demo) {
        try { addPlayerToTournament(event.config.id, acknowledgment.player); } catch { /* optional local cache */ }
      }
      const storage = getSafeSessionStorage();
      if (storage) {
        clearDraft(draftKey, storage);
        // /join without a URL code must also restore its saved confirmation.
        writeDraft<JoinDraft>(draftKey, { step: "username", tournamentCode: event.config.inviteCode,
          activeCode: event.config.inviteCode, playerName: "", username: "", manualRating: "", method }, storage);
      }
      setStep("success"); // keep confirmation visible; never auto-navigate after POST
      if (typeof acknowledgment.count === "number") setEvent(previous => previous ? { ...previous, count: acknowledgment.count! } : previous);
    } catch {
      setError("Your registration could not be saved safely on this device. Enable browser storage, then retry. No new registration request was sent without a saved identity.");
    } finally {
      submissionLock.current = false;
      setConfirming(false);
    }
  }

  function registerAnotherPerson() {
    if (!event) return;
    try {
      setAttempt(startAnotherRegistration(event.config.id, event.config.inviteCode));
      setAck(null); setProfile(null); setReviewPlayer(null); setPlayerName(""); setUsername(""); setManualRating("");
      setMethod(initialMethod(event.policy)); setError(""); setStorageWarning("");
      chesscom.reset(); lichess.reset(); setStep("username");
    } catch { setError("Confirm the pending registration before registering another person."); }
  }

  const shareUrl = config ? `${window.location.origin}/join/${encodeURIComponent(config.inviteCode)}` : "";
  const shareMessage = ack && config ? `${ack.player.name} is ${ack.registrationStatus === "checked_in" ? "checked in" : "registered"} for ${config.name} on ChessOTB.` : "";
  const displayPlayer = ack?.player ?? reviewPlayer;
  const displayName = displayPlayer?.name ?? (playerName.trim() || profile?.name || profile?.username || "");
  const displayRating = displayPlayer?.elo ?? (profile ? method === "manual" || method === "unrated" ? profile.elo : pickRating(profile, event?.policy.ratingType) : 1200);
  const isManualReview = displayPlayer ? displayPlayer.ratingSource === "manual" : method === "manual";
  const isUnratedReview = displayPlayer ? displayPlayer.ratingSource === "default" : method === "unrated";
  const providerLabel = method === "lichess" ? "Lichess" : "Chess.com";
  const nextAction = ack?.nextAction ?? "waiting_for_pairings";
  const boardReady = nextAction === "view_my_board" || nextAction === "view_board" || nextAction === "my_board";
  const bg = isDark ? "bg-[oklch(0.18_0.05_145)]" : "bg-[#F7FAF8]";
  const card = isDark ? "bg-[oklch(0.22_0.06_145)] border-white/15" : "bg-white border-[#ADBC9F]/70";
  const textMain = isDark ? "text-white" : "text-[#12372A]";
  const textMuted = isDark ? "text-white/70" : "text-[#436850]";
  const inputClass = `mobile-input w-full text-base ${isDark ? "!bg-white/5 !border-white/25 !text-white placeholder:text-white/45" : "!bg-white !border-[#ADBC9F] !text-[#12372A]"}`;
  const optionClass = (selected: boolean) => `flex w-full min-h-12 items-center gap-3 rounded-xl border px-3 py-3 text-left text-sm font-semibold transition-colors ${selected ? isDark ? "border-[#4CAF50] bg-[#4CAF50]/15 text-white" : "border-[#436850] bg-[#436850]/10 text-[#12372A]" : isDark ? "border-white/20 text-white/80" : "border-[#ADBC9F] text-[#436850]"}`;
  const formVisible = Boolean(event && !resolving && !resolveIssue);
  const formId = "join-participant-form";

  return (
    <div className={`h-dvh flex flex-col overflow-hidden ${bg} ${textMain}`} style={viewportHeight ? { height: viewportHeight } : undefined}>
      <header className={`shrink-0 border-b px-4 pb-3 ${isDark ? "border-white/10" : "border-[#ADBC9F]/50"}`} style={{ paddingTop: "max(env(safe-area-inset-top), 0.75rem)" }}>
        <div className="mx-auto flex w-full max-w-lg items-center justify-between gap-3">
          <Link href="/" className="inline-flex min-h-11 items-center"><img src="/brand/otb-retro-cream-green-wordmark.webp" alt="OTB Chess" className="h-8 w-auto" /></Link>
          <ThemeToggle />
        </div>
      </header>
      <div className="h-0.5 bg-[#ADBC9F]/30" aria-hidden="true"><div className="h-full bg-[#436850] transition-[width] motion-reduce:transition-none" style={{ width: step === "success" ? "100%" : step === "confirm" ? "66%" : step === "username" ? "33%" : "0%" }} /></div>
      <main ref={contentRef} className="min-h-0 flex-1 overflow-y-auto" id="join-main" style={{ paddingBottom: "max(env(safe-area-inset-bottom), 1.5rem)" }}>
        <div className="mx-auto w-full max-w-lg space-y-5 px-4 py-6 sm:py-10">
          {step === "code" ? (
            <>
              <div className="space-y-2"><h1 className="font-display text-3xl font-bold">Join Tournament</h1><p className={`text-sm ${textMuted}`}>Enter the code or invite link from your host.</p></div>
              <form onSubmit={e => { e.preventDefault(); resolveInput(tournamentCode); }} className={`mobile-card space-y-4 border p-5 ${card}`}>
                <div><label htmlFor="tournament-code" className="mb-2 block text-sm font-semibold">Tournament Code</label>
                  <input id="tournament-code" aria-label="Tournament Code" type="text" value={tournamentCode} onChange={e => { setTournamentCode(e.target.value); setError(""); }}
                    onPaste={e => { const raw = e.clipboardData.getData("text"); const code = parseTournamentInvite(raw); if (code) { e.preventDefault(); setTournamentCode(code); setError(""); } }}
                    className={`${inputClass} font-mono`} placeholder="e.g. AB-CD_E7 or invite link" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" />
                  <p className={`mt-2 text-xs ${textMuted}`}>Use the complete code, including hyphens and underscores.</p>
                </div>
                {error && <div ref={errorRef} role="alert" className="rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
                <Button type="submit" disabled={!tournamentCode.trim()} className="mobile-cta w-full">Continue <ArrowRight /></Button>
                <Button type="button" variant="outline" className="min-h-12 w-full" onClick={() => setShowQrScanner(true)}><Camera /> Scan QR code</Button>
                <p className={`text-center text-xs ${textMuted}`}>Camera access is requested only after you tap Scan QR code.</p>
                <Button type="button" variant="link" className="min-h-11 w-full" onClick={() => resolveInput("OTB2026")}>Try the demo · OTB2026</Button>
              </form>
            </>
          ) : (
            <>
              {step !== "success" && <Button type="button" variant="ghost" className="min-h-11 -ml-3" onClick={() => {
                if (step === "confirm" && !hasPendingRequest) { setStep("username"); setError(""); }
                else changeTournament();
              }} disabled={confirming || loading}><ArrowLeft />{step === "confirm" && !hasPendingRequest ? "Edit profile" : "Change tournament"}</Button>}
              {resolving && <div role="status" className={`mobile-card flex items-center gap-3 border p-5 ${card}`}><Loader2 className="h-5 w-5 animate-spin" /> Loading tournament…</div>}
              {resolveIssue && <section data-qr-resolve-recovery className={`mobile-card space-y-4 border p-5 ${card}`}>
                <h1 className="text-xl font-bold">{resolveIssue === "invalid" ? "Tournament Not Found" : "Could not load tournament"}</h1>
                <p role="alert" className={`text-sm ${textMuted}`}>{resolveIssue === "invalid" ? "Check the complete invite code. Ask the director to share a new one if it still does not work." : "Check your connection, then try again. Your entered details are still here."}</p>
                <Button type="button" className="mobile-cta w-full" onClick={() => setBootstrapAttempt((attempt) => attempt + 1)}>Try again</Button>
                <Button type="button" variant="outline" className="min-h-12 w-full" onClick={changeTournament}>Enter code manually</Button>
              </section>}
              {formVisible && config && tournamentDisplay && <>
                <section aria-label="Tournament details" className={`mobile-card space-y-3 border p-5 ${card}`}>
                  <div className="flex items-start gap-3"><Trophy className="mt-1 h-5 w-5 shrink-0 text-[#4CAF50]" /><div className="min-w-0"><h1 className="font-display break-words text-2xl font-bold">{tournamentDisplay.name}</h1><p className={`mt-1 text-sm ${textMuted}`}>{event?.demo ? "Demo · no live roster submission" : isTournamentClosed ? "Registration closed" : isTournamentFull ? "Registration full" : "Registration open"}</p></div></div>
                  <div className={`flex flex-wrap gap-x-4 gap-y-2 text-sm ${textMuted}`}>
                    <span className="inline-flex items-center gap-1.5"><Clock className="h-4 w-4" />{tournamentDisplay.timeControl}</span><span>{tournamentDisplay.format} · {config.rounds} rounds</span>
                    <span className="inline-flex items-center gap-1.5"><Users className="h-4 w-4" />{event?.count} / {config.maxPlayers} players</span>
                    <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" />{tournamentDisplay.date}</span>
                    {tournamentDisplay.venue && <span className="inline-flex items-center gap-1.5"><MapPin className="h-4 w-4 shrink-0" />{tournamentDisplay.venue}</span>}
                  </div>
                  <p className={`border-t pt-3 text-xs ${isDark ? "border-white/15" : "border-[#ADBC9F]/50"} ${textMuted}`}>
                    {event?.policy.ratingSystem === "unrated" ? "Unrated event · name only · pairing seed 1200" : `${event?.policy.ratingSystem === "fide" ? "FIDE" : event?.policy.ratingSystem === "lichess" ? "Lichess" : "Chess.com"} ${event?.policy.ratingType} ratings · manual rating permitted · no unrated entry`}
                  </p>
                </section>
                {blockPresentation && step !== "success" && <section role="status" className={`mobile-card space-y-3 border p-4 ${card}`}><h2 className="font-bold">{blockPresentation.title}</h2><p className={`text-sm ${textMuted}`}>{blockPresentation.message}</p><Link href={`/tournament/${config.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold underline">View pairings and results</Link><Button variant="outline" type="button" className="min-h-11 w-full" onClick={() => setBootstrapAttempt(value => value + 1)}>Refresh registration status</Button></section>}
                {step === "username" && <form id={formId} onSubmit={handleReview} className={`mobile-card space-y-5 border p-5 ${card}`}>
                  <div><h2 className="text-xl font-bold">Your chess profile</h2><p className={`mt-1 text-sm ${textMuted}`}>Add your name and an eligible pairing rating.</p></div>
                  <fieldset disabled={loading || blocked} className="space-y-5 disabled:opacity-60">
                    <div><label htmlFor="player-name" className="mb-2 block text-sm font-semibold">Your name</label><input ref={nameRef} id="player-name" aria-label="Player Name" value={playerName} onChange={e => { setPlayerName(e.target.value); setError(""); }} className={inputClass} maxLength={100} autoComplete="name" enterKeyHint="next" placeholder="Name on the roster" /></div>
                    <fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">Rating source</legend>
                      {event?.policy.providers.map(provider => <button type="button" key={provider} aria-pressed={method === provider} className={optionClass(method === provider)} onClick={() => { setMethod(provider); setError(""); chesscom.reset(); lichess.reset(); }}><span className="flex-1">{provider === "chesscom" ? "Chess.com" : "Lichess"} profile</span>{method === provider && <Check className="h-5 w-5" aria-hidden="true" />}</button>)}
                      {event?.policy.allowManualRating && <button type="button" aria-pressed={method === "manual"} className={optionClass(method === "manual")} onClick={() => { setMethod("manual"); setError(""); chesscom.reset(); lichess.reset(); }}><span className="flex-1">{event.policy.providers.length ? `I don’t have a ${event.policy.providers[0] === "chesscom" ? "Chess.com" : "Lichess"} username` : "Enter my rating manually"}<span className={`mt-1 block text-xs font-normal ${textMuted}`}>Use a manual pairing rating</span></span>{method === "manual" && <Check className="h-5 w-5" aria-hidden="true" />}</button>}
                      {event?.policy.allowUnrated && <div className={optionClass(true)}><span className="flex-1">Unrated · name only</span><Check className="h-5 w-5" aria-label="Selected" /></div>}
                    </fieldset>
                    {(method === "chesscom" || method === "lichess") && <div><label htmlFor="platform-username" className="mb-2 block text-sm font-semibold">{providerLabel} username</label><input ref={usernameRef} id="platform-username" aria-label={`${providerLabel} username`} value={username} onChange={e => { setUsername(e.target.value); setError(""); active.reset(); }} className={inputClass} maxLength={80} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="go" placeholder="Your online username" /><p className={`mt-2 text-xs ${textMuted}`}>We’ll look up your {event?.policy.ratingType} pairing rating. No ChessOTB account is required.</p></div>}
                    {method === "manual" && <div><label htmlFor="manual-pairing-rating" className="mb-2 block text-sm font-semibold">Your ELO rating</label><input ref={ratingRef} id="manual-pairing-rating" type="number" inputMode="numeric" min={100} max={3500} step={1} value={manualRating} onChange={e => { setManualRating(e.target.value); setError(""); }} className={inputClass} aria-invalid={manualRating.length > 0 && parseManualRating(manualRating) === null} aria-describedby="manual-rating-help" placeholder="e.g. 1650" enterKeyHint="go" /><p id="manual-rating-help" className={`mt-2 text-xs ${textMuted}`}>Used for tournament pairings; not platform or federation verified. Enter 100–3500.</p></div>}
                    {method === "unrated" && <p className={`text-sm ${textMuted}`}>No account or rating needed. The tournament uses 1200 as the initial pairing seed.</p>}
                  </fieldset>
                  {error && <div ref={errorRef} role="alert" className="rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
                  <Button type="submit" className="mobile-cta w-full" disabled={loading || blocked}>{loading ? <><Loader2 className="animate-spin" />Looking up rating…</> : <>{active.status === "error" || active.status === "not_found" ? "Retry lookup" : "Continue"}<ArrowRight /></>}</Button>
                </form>}
                {step === "confirm" && (profile || reviewPlayer) && <section className={`mobile-card space-y-5 border p-5 ${card}`}>
                  <div><h2 className="text-xl font-bold">Review your registration</h2><p className={`mt-1 text-sm ${textMuted}`}>{hasPendingRequest ? "A registration is awaiting confirmation. Retry the same saved request; it will not add a second player." : "Check your details before joining the roster."}</p></div>
                  <div className="space-y-3">{profile && "avatar" in profile && profile.avatar && <img src={`/api/avatar-proxy?url=${encodeURIComponent(profile.avatar)}`} crossOrigin="anonymous" alt={`${displayName} profile`} className="h-14 w-14 rounded-2xl object-cover" />}<p className="break-words text-xl font-bold">{displayName}</p>{!isManualReview && !isUnratedReview && <p className={`text-sm ${textMuted}`}>@{displayPlayer?.username ?? profile?.username}</p>}<div className="flex items-center justify-between gap-3 rounded-xl bg-[#436850]/10 p-3"><span className="text-sm">Pairing rating</span><strong>{isUnratedReview ? "Unrated · 1200" : `${isManualReview ? "Manual" : event?.policy.ratingType === "blitz" ? "Blitz" : "Rapid"} · ${displayRating}`}</strong></div><p className={`flex items-start gap-2 text-xs ${textMuted}`}><ShieldCheck className="h-4 w-4 shrink-0" />{isManualReview ? "Rating entered manually; not platform or federation verified" : isUnratedReview ? "Unrated entry permitted by this event" : `Profile matched on ${reviewPlayer?.platform === "lichess" || method === "lichess" ? "Lichess" : "Chess.com"}; not federation verification`}</p></div>
                  {error && <div ref={errorRef} role="alert" className="rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">{error}</div>}
                  <Button type="button" onClick={() => void handleConfirm()} disabled={confirming || blocked} className="mobile-cta w-full">{confirming ? <><Loader2 className="animate-spin" />Confirming registration…</> : <><CheckCircle2 />{hasPendingRequest ? "Retry registration" : "Confirm registration"}</>}</Button>
                  {!hasPendingRequest && <Button variant="ghost" type="button" className="min-h-11 w-full" disabled={confirming} onClick={() => { setStep("username"); setError(""); }}>Edit profile</Button>}
                </section>}
                {step === "success" && ack && <section className={`mobile-card space-y-5 border p-5 ${card}`} aria-label="Registration confirmation">
                  <div className="space-y-2"><CheckCircle2 className="h-12 w-12 text-[#4CAF50]" /><h2 className="font-display text-3xl font-bold">{ack.registrationStatus === "checked_in" ? "Checked in" : "Registered"}</h2><p className="break-words text-lg font-semibold">{ack.player.name}</p><p className={`text-sm ${textMuted}`}>{event?.demo ? "Demo registration saved on this device only." : "Your place is saved on the tournament roster."}</p></div>
                  <div className="flex items-center justify-between gap-3 rounded-xl bg-[#436850]/10 p-3"><span className="text-sm">Pairing rating</span><strong>{ack.player.ratingSource === "default" ? "Unrated · 1200" : ack.player.elo}</strong></div>
                  <div className={`space-y-2 text-sm ${textMuted}`}><h3 className={`font-semibold ${textMain}`}>{boardReady ? "Your board is ready" : "Waiting for pairings"}</h3><p>{ack.registrationStatus === "registered" ? "Check in with the director when you arrive." : "You are checked in. Follow the director’s round announcements."}</p><p>Round timing is announced by the director. Open the tournament dashboard to find your board and pairings.</p></div>
                  {refreshingReceipt && <p role="status" className={`text-sm ${textMuted}`}>Refreshing saved check-in and board status…</p>}
                  {storageWarning && <div className="space-y-2"><p role="status" className={`text-sm ${textMuted}`}>{storageWarning}</p><Button type="button" variant="outline" className="min-h-11 w-full" onClick={() => setBootstrapAttempt(value => value + 1)}>Refresh confirmation</Button></div>}
                  <Button type="button" className="mobile-cta w-full" onClick={() => navigate(`${participantPlayPath(config.id, { username: ack.player.username, playerId: ack.player.id, platform: ack.player.platform })}&name=${encodeURIComponent(ack.player.name)}`)}>{boardReady ? "View my board" : "Waiting for pairings"}<ArrowRight /></Button>
                  <Button type="button" variant="outline" className="min-h-12 w-full" disabled={refreshingReceipt} onClick={registerAnotherPerson}>Register another person</Button>
                  <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => { setShareCopied(false); setShowShare(true); }}><Share2 />Share registration</Button>
                  {error && <div ref={errorRef} role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</div>}
                  <PlayerPaymentMethods payments={config} isDark={isDark} />
                </section>}
              </>}
            </>
          )}
        </div>
      </main>
      {showShare && <div ref={shareRef} role="dialog" aria-modal="true" aria-label="Share your registration" tabIndex={-1} className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center">
        <button type="button" aria-label="Close sharing backdrop" className="absolute inset-0" onClick={() => setShowShare(false)} />
        <div className={`relative w-full max-w-lg space-y-4 rounded-2xl border p-5 ${card}`} style={{ paddingBottom: "max(env(safe-area-inset-bottom), 1.25rem)" }}>
          <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold">Share your registration</h2><Button ref={closeShareRef} type="button" variant="ghost" className="min-h-11 min-w-11" aria-label="Close sharing" onClick={() => setShowShare(false)}><X /></Button></div>
          <p className={`text-sm ${textMuted}`}>{shareMessage}</p>
          <Button type="button" className="mobile-cta w-full" onClick={() => { void navigator.clipboard.writeText(`${shareMessage}\n${shareUrl}`).then(() => setShareCopied(true)).catch(() => setError("Could not copy the invite link. Try again or copy the address from your browser.")); }}><Copy />{shareCopied ? "Copied" : "Copy message and invite link"}</Button>
          {typeof navigator.share === "function" && <Button variant="outline" type="button" className="min-h-12 w-full" onClick={() => { void navigator.share({ title: config?.name, text: shareMessage, url: shareUrl }).catch(() => {}); }}><Share2 />More sharing options</Button>}
          {shareCopied && <p role="status" className={`text-sm ${textMuted}`}>Registration message and invite link copied.</p>}
        </div>
      </div>}
      {showQrScanner && <QrScanner isDark={isDark} onClose={() => setShowQrScanner(false)} onScan={code => { setShowQrScanner(false); resolveInput(code); }} />}
    </div>
  );
}
