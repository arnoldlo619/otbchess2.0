import { clubWorkspaceTabUrl } from "@/lib/clubDashboardNavigation";

interface ClubFeedNavigationProps {
  activeTab: "feed" | "album";
  onSelect: (tab: "feed" | "album") => void;
  pathname: string;
  search?: string;
  isDark: boolean;
}

/** Ordinary links preserve keyboard access, open-in-new-tab and copied Album URLs. */
export function ClubFeedNavigation({ activeTab, onSelect, pathname, search = "", isDark }: ClubFeedNavigationProps) {
  return (
    <nav
      aria-label="Feed sections"
      className="flex w-fit max-w-full items-center gap-6 rounded-lg"
      style={{ background: isDark ? "transparent" : "#eef6ef", paddingInline: isDark ? 0 : "12px" }}
    >
      {([{ id: "feed", label: "Posts" }, { id: "album", label: "Albums" }] as const).map((item) => {
        const active = activeTab === item.id;
        return (
          <a
            key={item.id}
            href={clubWorkspaceTabUrl(item.id, pathname, search)}
            aria-current={active ? "page" : undefined}
            onClick={(event) => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              onSelect(item.id);
            }}
            className="inline-flex min-h-12 items-center border-b-2 px-1 text-base font-semibold transition-colors duration-200 hover:text-[#4CAF50] focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4CAF50] focus-visible:ring-offset-2 motion-reduce:transition-none"
            style={{
              color: active ? (isDark ? "#f5fff8" : "#173a26") : (isDark ? "#abbfb1" : "#476450"),
              borderColor: active ? "#4CAF50" : "transparent",
            }}
          >
            {item.label}
          </a>
        );
      })}
    </nav>
  );
}
