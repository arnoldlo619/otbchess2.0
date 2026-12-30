import { ArrowRight, Trophy, Users } from "lucide-react";
import { useTheme } from "@/contexts/ThemeContext";
import { ClubEventSetupLayout } from "./ClubEventSetupLayout";

interface Props {
  clubName: string;
  onClose: () => void;
  onOpenTournamentWizard: () => void;
  onOpenMeetupWizard: () => void;
}

export function ClubEventTypePicker({
  clubName,
  onClose,
  onOpenTournamentWizard,
  onOpenMeetupWizard,
}: Props) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const choices = [
    {
      title: "Club Meetup",
      description:
        "Bring members together for casual chess. Set a one-time or recurring date, with RSVP and QR check-in.",
      detail: "Open play & community",
      Icon: Users,
      onSelect: onOpenMeetupWizard,
    },
    {
      title: "Club Tournament",
      description:
        "Set up pairings, rounds and time controls, then manage results with the tournament director tools.",
      detail: "Organized competition",
      Icon: Trophy,
      onSelect: onOpenTournamentWizard,
    },
  ];
  return (
    <ClubEventSetupLayout
      clubName={clubName}
      title="What are you hosting?"
      description="Choose the experience for your club. We’ll guide you through the rest."
      onClose={onClose}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-5">
        {choices.map(({ title, description, detail, Icon, onSelect }) => (
          <button
            key={title}
            type="button"
            onClick={() => {
              onClose();
              onSelect();
            }}
            className={`group flex min-w-0 flex-col items-start rounded-2xl border p-6 text-left transition-[border-color,background-color,transform] duration-200 motion-reduce:transition-none motion-safe:hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#578366] focus-visible:ring-offset-2 sm:p-7 ${isDark ? "border-[#354b3d] bg-[#14251a] hover:border-[#84ad8c] hover:bg-[#1a3022] focus-visible:ring-offset-[#0b1710]" : "border-[#d1dfd4] bg-white hover:border-[#578366] hover:bg-[#f0f5ef] focus-visible:ring-offset-[#f7f9f6]"}`}
          >
            <span
              aria-hidden="true"
              className={`mb-6 flex h-12 w-12 items-center justify-center rounded-xl ${isDark ? "bg-[#254330] text-[#b7d9be]" : "bg-[#e7efe6] text-[#355e42]"}`}
            >
              <Icon className="h-6 w-6" strokeWidth={1.7} />
            </span>
            <h3
              className="text-2xl font-semibold"
              style={{ fontFamily: "'Clash Display', sans-serif" }}
            >
              {title}
            </h3>
            <p
              className={`mt-3 text-base leading-relaxed ${isDark ? "text-[#b4c6b9]" : "text-[#506357]"}`}
            >
              {description}
            </p>
            <span
              className={`mt-auto flex w-full items-center justify-between gap-3 pt-7 text-sm font-semibold ${isDark ? "text-[#c5dfca]" : "text-[#365a40]"}`}
            >
              {detail}
              <ArrowRight
                aria-hidden="true"
                className="h-5 w-5 shrink-0 transition-transform motion-safe:group-hover:translate-x-1 motion-reduce:transition-none"
              />
            </span>
          </button>
        ))}
      </div>
      <p
        className={`mt-6 text-sm leading-relaxed ${isDark ? "text-[#b4c6b9]" : "text-[#506357]"}`}
      >
        Nothing is published until you review and confirm.
      </p>
    </ClubEventSetupLayout>
  );
}
