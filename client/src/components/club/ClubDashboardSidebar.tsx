import { useState, type ElementType, type FocusEvent, type ReactNode } from "react";
import { MessagesSquare, UsersRound } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const OTB_THUMBNAIL_LOGO = "/brand/otb-retro-app-icon-512.png";
const CLUB_SIDEBAR_ICON_OVERRIDES: Record<string, ElementType> = {
  feed: MessagesSquare,
  members: UsersRound,
};
const CLUB_SIDEBAR_ITEM_DESCRIPTIONS: Record<string, string> = {
  feed: "Read club posts and updates.",
  events: "Manage upcoming club events.",
  league: "Open the club league workspace.",
  leagues: "Open the club league workspace.",
  members: "View members, rankings, and attendance.",
  albums: "Browse club photos and albums.",
  settings: "Manage club settings and access.",
};

export type ClubDashboardSidebarItem = {
  id: string;
  label: string;
  description?: string;
  icon: ElementType;
  badge?: number;
  group: "workspace" | "manage";
};

type ClubDashboardSidebarFooterAction = {
  label: string;
  description?: string;
  icon: ElementType;
  onClick: () => void;
};

type ClubDashboardSidebarProps = {
  accent: string;
  background: string;
  expandedBackground?: string;
  borderColor: string;
  compactBrandLogo?: string;
  expandedBrandLogo?: string;
  brandActionLabel?: string;
  brandTooltip?: string;
  showTooltips?: boolean;
  /** Club-only restrained navigation; shared League consumers keep the existing style by default. */
  minimalNavigation?: boolean;
  ariaLabel?: string;
  footerAriaLabel?: string;
  items: ClubDashboardSidebarItem[];
  activeId: string;
  collapsed: boolean;
  temporarilyExpanded: boolean;
  onPointerExpandedChange: (expanded: boolean) => void;
  onFocusExpandedChange: (expanded: boolean) => void;
  onSelect: (id: string) => void;
  onBackToClubs: () => void;
  footerAction?: ClubDashboardSidebarFooterAction;
  /** Optional context control, such as the account menu preserved on member-facing Club profiles. */
  footerContent?: ReactNode;
};

function badgeLabel(value: number) {
  return value > 9 ? "9+" : String(value);
}

export function ClubDashboardSidebar({
  accent,
  background,
  expandedBackground,
  borderColor,
  compactBrandLogo = OTB_THUMBNAIL_LOGO,
  expandedBrandLogo,
  brandActionLabel = "Back to all clubs",
  brandTooltip,
  showTooltips = true,
  minimalNavigation = false,
  ariaLabel = "Club dashboard sidebar",
  footerAriaLabel = "Club dashboard footer navigation",
  items,
  activeId,
  collapsed,
  temporarilyExpanded,
  onPointerExpandedChange,
  onFocusExpandedChange,
  onSelect,
  onBackToClubs,
  footerAction,
  footerContent,
}: ClubDashboardSidebarProps) {
  const expanded = !collapsed || temporarilyExpanded;
  const shouldShowTooltips = showTooltips && !(minimalNavigation && expanded);
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  const workspaceItems = items.filter((item) => item.group === "workspace");
  const settingsItem = items.find((item) => item.group === "manage" && item.id === "settings");
  const primaryItems = [...workspaceItems, ...items.filter((item) => item.group === "manage" && item.id !== "settings")];

  function handleBlur(event: FocusEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      onFocusExpandedChange(false);
    }
  }

  function renderTooltipContent(label: string, description?: string, badge?: number) {
    return (
      <TooltipContent
        side="right"
        sideOffset={12}
        className="max-w-56 border border-white/10 bg-[#101d15] px-3 py-2 text-white shadow-[0_12px_28px_rgb(0_0_0_/_0.28)]"
      >
        <span className="grid gap-0.5">
          <span className="text-xs font-semibold leading-4">
            {label}{badge ? ` · ${badgeLabel(badge)}` : ""}
          </span>
          {description && <span className="text-[11px] font-normal leading-4 text-white/70">{description}</span>}
        </span>
      </TooltipContent>
    );
  }

  function renderItem(item: ClubDashboardSidebarItem) {
    const Icon = CLUB_SIDEBAR_ICON_OVERRIDES[item.id] ?? item.icon;
    const active = activeId === item.id;
    const badge = item.badge ?? 0;
    const description = item.description ?? CLUB_SIDEBAR_ITEM_DESCRIPTIONS[item.id];
    const button = (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelect(item.id)}
        onPointerEnter={(event) => {
          if (event.pointerType !== "touch") setHoveredItemId(item.id);
        }}
        onPointerLeave={() => setHoveredItemId(null)}
        aria-label={item.label}
        aria-current={active ? "page" : undefined}
        className="group relative flex cursor-pointer items-center rounded-xl text-left outline-none transition-[width,height,margin,padding,gap,background-color,border-color,color,box-shadow,transform] duration-200 ease-out active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#07140c] motion-reduce:transition-none"
        style={{
          justifyContent: expanded ? "flex-start" : "center",
          gap: expanded ? "12px" : 0,
          paddingInline: expanded ? "12px" : 0,
          width: expanded ? "calc(100% - 4px)" : "52px",
          height: "52px",
          alignSelf: "center",
          marginInlineStart: expanded ? "2px" : 0,
          color: active ? "#ffffff" : "rgba(229, 238, 232, 0.68)",
          background: active ? `color-mix(in srgb, ${accent} ${minimalNavigation ? 12 : 14}%, transparent)` : hoveredItemId === item.id ? `color-mix(in srgb, ${accent} ${minimalNavigation ? 5 : 11}%, transparent)` : "transparent",
          border: minimalNavigation ? "1px solid transparent" : active ? `1px solid color-mix(in srgb, ${accent} 52%, transparent)` : hoveredItemId === item.id ? `1px solid color-mix(in srgb, ${accent} 34%, transparent)` : "1px solid transparent",
          boxShadow: minimalNavigation ? "none" : active ? `inset 0 1px 0 color-mix(in srgb, ${accent} 32%, transparent), 0 5px 14px rgb(0 0 0 / 0.13)` : hoveredItemId === item.id ? `inset 0 1px 0 color-mix(in srgb, ${accent} 18%, transparent), 0 7px 18px rgb(0 0 0 / 0.12)` : "none",
          // @ts-expect-error CSS custom property is supported by React at runtime.
          "--tw-ring-color": accent,
        }}
      >
        <span
          aria-hidden="true"
          className="flex shrink-0 items-center justify-center rounded-xl transition-[background-color,border-color,color,transform,opacity] duration-200 ease-out motion-reduce:transition-none"
          style={{
            width: "40px",
            height: "40px",
            color: active || hoveredItemId === item.id ? accent : "inherit",
            background: minimalNavigation ? "transparent" : active ? `color-mix(in srgb, ${accent} 17%, transparent)` : hoveredItemId === item.id ? `color-mix(in srgb, ${accent} 8%, rgba(255,255,255,0.045))` : "transparent",
            border: minimalNavigation ? "none" : active ? `1px solid color-mix(in srgb, ${accent} 24%, transparent)` : "1px solid transparent",
            opacity: active || hoveredItemId === item.id ? 1 : 0.82,
            transform: minimalNavigation ? "none" : hoveredItemId === item.id ? "translateY(-1px) scale(1.04)" : "scale(1)",
          }}
        >
          <Icon size={22} strokeWidth={active ? 2 : 1.7} />
        </span>
        <span
          className="min-w-0 flex-1 truncate text-base font-semibold tracking-[-0.01em] transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
          style={{
            flex: expanded ? "1 1 0%" : "0 0 0",
            overflow: expanded ? "visible" : "hidden",
            opacity: expanded ? 1 : 0,
            transform: expanded ? "translateX(0)" : "translateX(-5px)",
            transitionDelay: expanded ? "95ms" : "0ms",
            pointerEvents: "none",
          }}
          aria-hidden={!expanded}
        >
          {item.label}
        </span>
        {badge > 0 && (
          <span
            className={`flex shrink-0 items-center justify-center rounded-md border font-semibold tabular-nums ${expanded ? "h-5 min-w-5 px-1.5 text-[10px]" : "absolute right-1 top-1 h-4 min-w-4 px-1 text-[9px]"}`}
            style={{
              color: "#fecaca",
              background: "rgba(239,68,68,0.12)",
              borderColor: "rgba(248,113,113,0.24)",
            }}
            aria-label={`${badge} upcoming`}
          >
            {badgeLabel(badge)}
          </span>
        )}
        {minimalNavigation && active && (
          <span
            aria-hidden="true"
            data-club-sidebar-indicator="true"
            className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-full"
            style={{ backgroundColor: accent }}
          />
        )}
      </button>
    );

    if (!showTooltips) return button;

    return (
      <Tooltip key={item.id} delayDuration={expanded ? 600 : 350}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        {shouldShowTooltips && renderTooltipContent(item.label, description, badge)}
      </Tooltip>
    );
  }

  function renderGroup(groupItems: ClubDashboardSidebarItem[]) {
    if (groupItems.length === 0) return null;
    return (
      <div className="space-y-1">{groupItems.map(renderItem)}</div>
    );
  }

  function renderFooter() {
    return settingsItem ? renderItem(settingsItem) : null;
  }

  function renderFooterAction() {
    if (!footerAction) return null;
    const Icon = footerAction.icon;
    const isHovered = hoveredItemId === "footer-action";

    const button = (
      <button
        type="button"
        onClick={footerAction.onClick}
        onPointerEnter={(event) => {
          if (event.pointerType !== "touch") setHoveredItemId("footer-action");
        }}
        onPointerLeave={() => setHoveredItemId(null)}
        aria-label={footerAction.label}
        className="group relative flex cursor-pointer items-center rounded-xl text-left outline-none transition-[width,height,margin,padding,gap,background-color,border-color,color,box-shadow,transform] duration-200 ease-out active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-[#07140c] motion-reduce:transition-none"
        style={{
          justifyContent: expanded ? "flex-start" : "center",
          gap: expanded ? "12px" : 0,
          paddingInline: expanded ? "12px" : 0,
          width: expanded ? "calc(100% - 4px)" : "52px",
          height: "52px",
          alignSelf: "center",
          marginInlineStart: expanded ? "2px" : 0,
          color: isHovered ? accent : "rgba(229, 238, 232, 0.68)",
          background: isHovered ? `color-mix(in srgb, ${accent} ${minimalNavigation ? 5 : 11}%, transparent)` : "transparent",
          border: !minimalNavigation && isHovered ? `1px solid color-mix(in srgb, ${accent} 34%, transparent)` : "1px solid transparent",
          boxShadow: !minimalNavigation && isHovered ? `inset 0 1px 0 color-mix(in srgb, ${accent} 18%, transparent), 0 7px 18px rgb(0 0 0 / 0.12)` : "none",
          // @ts-expect-error CSS custom property is supported by React at runtime.
          "--tw-ring-color": accent,
        }}
      >
        <span
          aria-hidden="true"
          className="flex shrink-0 items-center justify-center rounded-xl transition-[background-color,border-color,color,transform,opacity] duration-200 ease-out motion-reduce:transition-none"
          style={{
            width: "40px",
            height: "40px",
            color: isHovered ? accent : "inherit",
            background: !minimalNavigation && isHovered ? `color-mix(in srgb, ${accent} 8%, rgba(255,255,255,0.045))` : "transparent",
            border: minimalNavigation ? "none" : "1px solid transparent",
            opacity: isHovered ? 1 : 0.82,
            transform: minimalNavigation ? "none" : isHovered ? "translateY(-1px) scale(1.04)" : "scale(1)",
          }}
        >
          <Icon size={22} strokeWidth={1.7} />
        </span>
        <span
          className="min-w-0 flex-1 truncate text-base font-semibold tracking-[-0.01em] transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
          style={{
            flex: expanded ? "1 1 0%" : "0 0 0",
            overflow: expanded ? "visible" : "hidden",
            opacity: expanded ? 1 : 0,
            transform: expanded ? "translateX(0)" : "translateX(-5px)",
            transitionDelay: expanded ? "95ms" : "0ms",
            pointerEvents: "none",
          }}
          aria-hidden={!expanded}
        >
          {footerAction.label}
        </span>
      </button>
    );

    if (!showTooltips) return button;

    return (
      <Tooltip delayDuration={expanded ? 600 : 350}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        {shouldShowTooltips && renderTooltipContent(footerAction.label, footerAction.description)}
      </Tooltip>
    );
  }

  function renderFooterContent() {
    if (!footerContent) return null;

    return (
      <div
        className="flex h-[52px] items-center"
        style={{
          justifyContent: expanded ? "flex-start" : "center",
          paddingInlineStart: expanded ? "10px" : 0,
        }}
      >
        {footerContent}
      </div>
    );
  }

  function renderBrandAction() {
    const showExpandedWordmark = expanded && Boolean(expandedBrandLogo);
    const button = (
      <button
        type="button"
        onClick={onBackToClubs}
        aria-label={brandActionLabel}
        data-club-sidebar-brand-state={showExpandedWordmark ? "expanded" : "compact"}
        className="group/brand relative flex h-16 shrink-0 items-center overflow-hidden rounded-2xl bg-transparent outline-none transition-[width,opacity,transform] duration-200 ease-out hover:-translate-y-px hover:opacity-100 active:scale-[0.96] focus-visible:ring-2 motion-reduce:transform-none motion-reduce:transition-none"
        style={{
          width: showExpandedWordmark ? "80px" : "64px",
          color: accent,
          // @ts-expect-error CSS custom property is supported by React at runtime.
          "--tw-ring-color": accent,
        }}
      >
        <img
          src={compactBrandLogo}
          alt="OTB!!"
          aria-hidden={showExpandedWordmark}
          className="absolute h-14 w-14 origin-center object-contain transition-[opacity,transform] duration-200 ease-out group-hover/brand:scale-[1.08] motion-reduce:transition-none"
          style={{
            opacity: showExpandedWordmark ? 0 : 1,
            transform: showExpandedWordmark ? "scale(0.88)" : "scale(1)",
          }}
          draggable={false}
        />
        {expandedBrandLogo && (
          <img
            src={expandedBrandLogo}
            alt="OTB!!"
            aria-hidden={!showExpandedWordmark}
            className="absolute left-0 top-1/2 w-20 object-contain transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none"
            style={{
              opacity: showExpandedWordmark ? 1 : 0,
              transform: showExpandedWordmark ? "translateY(-50%) translateX(0) scale(1)" : "translateY(-50%) translateX(-8px) scale(0.97)",
            }}
            draggable={false}
          />
        )}
      </button>
    );

    if (!showTooltips) return button;

    return (
      <Tooltip delayDuration={expanded ? 600 : 350}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        {shouldShowTooltips && renderTooltipContent(brandActionLabel, brandTooltip ?? "Return to your club dashboard.")}
      </Tooltip>
    );
  }

  return (
    // Pointer hover temporarily reveals labels; the equivalent focus-capture path preserves keyboard access.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <aside
      aria-label={ariaLabel}
      data-club-sidebar-expanded={expanded ? "true" : "false"}
      className="absolute inset-y-0 left-0 z-[60] isolate hidden flex-col overflow-hidden border-r shadow-none transition-[width,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none lg:flex"
      onMouseEnter={() => onPointerExpandedChange(true)}
      onMouseLeave={() => onPointerExpandedChange(false)}
      onFocusCapture={() => onFocusExpandedChange(true)}
      onBlurCapture={handleBlur}
      style={{
        width: expanded ? "264px" : "72px",
        // The compact rail may retain a translucent tint. Once labels are exposed, use an opaque
        // surface so glass header chrome can never visually bleed through the expanded navigation.
        backgroundColor: expanded ? (expandedBackground ?? background) : background,
        backgroundImage: "repeating-conic-gradient(rgb(255 255 255 / 0.018) 0% 25%, transparent 0% 50%)",
        backgroundSize: "12px 12px",
        borderColor,
        boxShadow: expanded && collapsed ? "12px 0 36px rgba(0,0,0,0.26)" : "none",
      }}
      >
      <div className="px-1 py-3">
        <div
          className="flex h-16 items-center overflow-hidden"
          style={{ justifyContent: expanded ? "flex-start" : "center", paddingInlineStart: expanded ? "10px" : 0 }}
        >
          {renderBrandAction()}
        </div>
      </div>

      {/* Header bottom padding (12px) plus minimal nav top padding (12px) leaves a 24px logo-to-row gap. */}
      <nav
        aria-label="Club dashboard navigation"
        className={`flex flex-1 flex-col overflow-y-auto px-3 ${minimalNavigation ? "justify-start pt-3 pb-5" : "justify-center py-5"}`}
      >
        {renderGroup(primaryItems)}
      </nav>

      {(settingsItem || footerAction || footerContent) && (
        <footer aria-label={footerAriaLabel} className="border-t border-white/[0.065] px-3 py-3">
          {renderFooterContent()}
          {renderFooter()}
          {renderFooterAction()}
        </footer>
      )}
    </aside>
  );
}
