/** The complete invite segment is opaque: never strip punctuation or change case. */
const INVITE_SEGMENT = /^[A-Za-z0-9_-]{1,80}$/;
const OFFICIAL_HOSTS = new Set([
  "chessotb.club",
  "www.chessotb.club",
  "chessotb.manus.space",
  "otbchess-ui-j6fsdorm.manus.space",
]);

export function parseTournamentInvite(input: string, currentOrigin?: string): string | null {
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (INVITE_SEGMENT.test(value)) return value;
  if (!value || /\s/.test(value)) return null;
  const origin = currentOrigin ?? (typeof window !== "undefined" ? window.location.origin : undefined);
  const relative = value.startsWith("/join/");
  if (!relative && !/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value, origin ?? "https://chessotb.club");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    const sameOrigin = origin ? url.origin === new URL(origin).origin : false;
    if (!relative && !sameOrigin && (!OFFICIAL_HOSTS.has(url.hostname.toLowerCase()) || url.port)) return null;
    const match = /^\/join\/([^/]+)\/?$/.exec(url.pathname);
    if (!match) return null;
    const segment = decodeURIComponent(match[1]);
    return INVITE_SEGMENT.test(segment) ? segment : null;
  } catch {
    return null;
  }
}

export function isDemoInvite(code: string): boolean {
  return code.trim().toUpperCase() === "OTB2026";
}
