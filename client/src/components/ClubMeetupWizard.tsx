import { useState, useRef, useCallback } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  ImagePlus,
  MapPin,
  Pencil,
  Repeat,
  Trash2,
} from "lucide-react";
import {
  createPersistedClubEvent,
  createPersistedRecurringEvents,
  getClubEventCreationErrorMessage,
  type ClubEvent,
} from "../lib/clubEventRegistry";
import { toast } from "sonner";
import { ImageCropDialog, readImageFile } from "@/components/ImageCropDialog";
import { useTheme } from "@/contexts/ThemeContext";
import { ClubEventSetupLayout } from "@/components/club/ClubEventSetupLayout";

interface Props {
  clubId: string;
  clubName: string;
  userId: string;
  displayName: string;
  clubAccent?: string;
  onCreated: (event: ClubEvent) => void;
  onClose: () => void;
}

type Frequency = "popup" | "weekly" | "biweekly" | "monthly";
const FREQ_LABELS: Record<Frequency, string> = {
  popup: "One-time",
  weekly: "Weekly",
  biweekly: "Every two weeks",
  monthly: "Monthly",
};
const STEPS = ["Event details", "Date & place", "Review & publish"] as const;
const DESCRIPTIONS = [
  "Give members a clear idea of what you’re planning. You can add a cover photo, too.",
  "Choose when and where members will meet, and whether this is a regular get-together.",
  "Check the details members will see. Your meetup goes live only when you publish.",
];

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export default function ClubMeetupWizard({
  clubId,
  clubName,
  userId,
  displayName,
  clubAccent = "#4CAF50",
  onCreated,
  onClose,
}: Props) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [date, setDate] = useState(localToday);
  const [startTime, setStartTime] = useState("19:00");
  const [endTime, setEndTime] = useState("21:00");
  const [location, setLocation] = useState("");
  const [address, setAddress] = useState("");
  const [frequency, setFrequency] = useState<Frequency>("weekly");
  const [coverImageUrl, setCoverImageUrl] = useState<string | undefined>();
  const [coverCropSrc, setCoverCropSrc] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState("");
  const submittingRef = useRef(false);
  const publishedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const startInputRef = useRef<HTMLInputElement>(null);
  const endInputRef = useRef<HTMLInputElement>(null);

  const muted = isDark ? "text-[#b4c6b9]" : "text-[#506357]";
  const border = isDark ? "border-[#354b3d]" : "border-[#d1dfd4]";
  const surface = isDark ? "bg-[#14251a]" : "bg-white";
  const inputCls = `min-h-12 w-full min-w-0 rounded-xl border px-4 py-3 text-base outline-none transition-colors motion-reduce:transition-none focus:border-[#578366] focus:ring-2 focus:ring-[#578366]/30 ${border} ${surface} ${isDark ? "text-white placeholder:text-[#97af9f] [color-scheme:dark]" : "text-[#163626] placeholder:text-[#627569] [color-scheme:light]"}`;
  const labelCls = "mb-2 block text-base font-semibold";
  const focusCls =
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#578366] focus-visible:ring-offset-2";
  const errorCls = isDark ? "text-[#ffb4b4]" : "text-[#a52424]";
  const recurrenceText =
    frequency === "popup"
      ? "One meetup, on the date you chose."
      : `Publishes this meetup and ${frequency === "monthly" ? "6" : "12"} additional dates, ${frequency === "weekly" ? "one week apart" : frequency === "biweekly" ? "two weeks apart" : "one month apart"}.`;

  function goTo(nextStep: number) {
    if (submittingRef.current) return;
    setErrors({});
    setSubmitError("");
    setStep(nextStep);
  }

  function validate(targetStep: number) {
    const nextErrors: Record<string, string> = {};
    if (targetStep === 0 && !title.trim())
      nextErrors.title = "Give your meetup a title before continuing.";
    if (targetStep === 1) {
      const start = new Date(`${date}T${startTime}`);
      const end = endTime ? new Date(`${date}T${endTime}`) : undefined;
      if (!date || Number.isNaN(new Date(`${date}T12:00`).getTime()))
        nextErrors.date = "Choose a valid meetup date.";
      if (!startTime || Number.isNaN(start.getTime()))
        nextErrors.start = "Choose a valid start time.";
      if (end && (Number.isNaN(end.getTime()) || end <= start))
        nextErrors.end =
          "Choose an end time after the start time, or leave it empty.";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      const field = nextErrors.title
        ? titleInputRef
        : nextErrors.date
          ? dateInputRef
          : nextErrors.start
            ? startInputRef
            : endInputRef;
      field.current?.focus();
      return false;
    }
    return true;
  }

  function continueSetup() {
    if (validate(step)) goTo(step + 1);
  }

  const handleImageFile = useCallback(async (file: File) => {
    if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) {
      toast.error("Please choose an image no larger than 5 MB.");
      return;
    }
    try {
      setCoverCropSrc(await readImageFile(file));
    } catch {
      toast.error("Could not read the cover image. Please try another file.");
    }
  }, []);

  async function publish() {
    if (step !== 2 || submittingRef.current || publishedRef.current) return;
    if (!title.trim() || !date || !startTime) {
      goTo(!title.trim() ? 0 : 1);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError("");
    try {
      const seed = await createPersistedClubEvent({
        clubId,
        title: title.trim(),
        description: description.trim() || undefined,
        startAt: new Date(`${date}T${startTime}`).toISOString(),
        endAt: endTime
          ? new Date(`${date}T${endTime}`).toISOString()
          : undefined,
        venue: location.trim() || undefined,
        address: address.trim() || undefined,
        creatorId: userId,
        creatorName: displayName,
        accentColor: clubAccent,
        isPublished: true,
        eventType: "casual",
        recurrence: frequency === "popup" ? "none" : frequency,
        coverImageUrl: coverImageUrl || undefined,
      });
      // A saved seed is already published. Do not invite a second seed creation
      // if a later recurring date fails; open the saved event with an honest notice.
      if (frequency !== "popup") {
        try {
          await createPersistedRecurringEvents(seed, frequency);
        } catch {
          toast.warning(
            "Your meetup is published, but some repeat dates could not be created. Check your club’s Events page before adding more dates."
          );
        }
      }
      publishedRef.current = true;
      onCreated(seed);
    } catch (error) {
      setSubmitError(
        getClubEventCreationErrorMessage(error) ||
          "We couldn’t confirm publication. Your details are still here. Check your connection and try again."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const reviewDate = new Date(`${date}T${startTime}`);
  const formatTime = (value: string) =>
    new Date(`${date}T${value}`).toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
    });
  const editButton = (target: number, label: string) => (
    <button
      type="button"
      onClick={() => goTo(target)}
      aria-label={label}
      disabled={submitting}
      className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold disabled:opacity-50 ${muted} ${focusCls}`}
    >
      <Pencil className="h-4 w-4" />
      Edit
    </button>
  );

  return (
    <>
      <ClubEventSetupLayout
        clubName={clubName}
        eventTitle={title || "Club Meetup"}
        steps={STEPS}
        activeStep={step}
        title={
          step === 0
            ? "Build your meetup page"
            : step === 1
              ? "Set the date & place"
              : "Review your meetup"
        }
        description={DESCRIPTIONS[step]}
        onStepChange={goTo}
        onClose={onClose}
        busy={submitting}
        actions={
          <>
            <button
              type="button"
              onClick={() => (step === 0 ? onClose() : goTo(step - 1))}
              disabled={submitting}
              className={`flex min-h-12 items-center gap-2 rounded-xl px-3 text-base font-semibold ${focusCls} disabled:opacity-50`}
            >
              <ArrowLeft className="h-4 w-4" />
              {step === 0 ? "Cancel" : "Back"}
            </button>
            <button
              type="button"
              onClick={step === 2 ? () => void publish() : continueSetup}
              disabled={submitting}
              className={`flex min-h-12 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-[#365f44] px-5 py-3 text-base font-semibold text-white transition-colors hover:bg-[#294d36] motion-reduce:transition-none disabled:opacity-60 ${focusCls}`}
            >
              {submitting
                ? "Publishing…"
                : step === 2
                  ? frequency === "popup"
                    ? "Publish meetup"
                    : "Publish series"
                  : "Continue"}
              {step < 2 && <ArrowRight className="h-4 w-4" />}
            </button>
          </>
        }
      >
        <form
          onSubmit={event => {
            event.preventDefault();
            if (step < 2) continueSetup();
          }}
          noValidate
          className="space-y-7"
        >
          {step === 0 && (
            <>
              <section aria-labelledby="meetup-cover-label">
                <div className="mb-3 flex items-baseline justify-between gap-3">
                  <h3
                    id="meetup-cover-label"
                    className="text-base font-semibold"
                  >
                    Cover photo
                  </h3>
                  <span className={`text-sm ${muted}`}>Optional</span>
                </div>
                <div
                  onDragOver={event => {
                    event.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={event => {
                    event.preventDefault();
                    setDragging(false);
                    const file = event.dataTransfer.files[0];
                    if (file) void handleImageFile(file);
                  }}
                >
                  {coverImageUrl ? (
                    <>
                      <img
                        src={coverImageUrl}
                        alt="Cover preview"
                        className="aspect-video w-full rounded-2xl object-cover"
                      />
                      <div className="mt-2 flex gap-3">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${focusCls}`}
                        >
                          Change photo
                        </button>
                        <button
                          type="button"
                          onClick={() => setCoverImageUrl(undefined)}
                          className={`flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-semibold ${focusCls}`}
                        >
                          <Trash2 className="h-4 w-4" />
                          Remove photo
                        </button>
                      </div>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className={`flex min-h-44 w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed p-6 text-center transition-colors ${border} ${surface} ${focusCls} ${dragging ? "ring-2 ring-[#578366]" : ""}`}
                    >
                      <ImagePlus
                        aria-hidden="true"
                        className={`h-7 w-7 ${muted}`}
                      />
                      <span className="text-base font-semibold">
                        Add a cover photo
                      </span>
                      <span className={`text-sm ${muted}`}>
                        Choose or drop a JPG, PNG or WebP, up to 5 MB.
                      </span>
                    </button>
                  )}
                </div>
                <input
                  aria-label="Cover Image Upload"
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) void handleImageFile(file);
                    event.target.value = "";
                  }}
                />
              </section>
              <div>
                <label htmlFor="meetup-title" className={labelCls}>
                  Event title{" "}
                  <span className={`font-normal ${muted}`}>(required)</span>
                </label>
                <input
                  id="meetup-title"
                  ref={titleInputRef}
                  value={title}
                  onChange={event => setTitle(event.target.value)}
                  maxLength={200}
                  autoComplete="off"
                  placeholder="e.g. Thursday Night Open Play"
                  required
                  aria-invalid={Boolean(errors.title)}
                  aria-describedby={
                    errors.title ? "meetup-title-error" : undefined
                  }
                  className={inputCls}
                />
                {errors.title && (
                  <p
                    id="meetup-title-error"
                    role="alert"
                    className={`mt-2 text-sm ${errorCls}`}
                  >
                    {errors.title}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="meetup-description" className={labelCls}>
                  Description{" "}
                  <span className={`font-normal ${muted}`}>(optional)</span>
                </label>
                <textarea
                  id="meetup-description"
                  value={description}
                  onChange={event => setDescription(event.target.value)}
                  maxLength={10000}
                  placeholder="Let members know what to expect and what to bring."
                  rows={4}
                  className={`${inputCls} resize-y`}
                />
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <fieldset className="space-y-5">
                <legend className="mb-5 text-xl font-semibold">
                  Date & time
                </legend>
                <div>
                  <label htmlFor="meetup-date" className={labelCls}>
                    Date{" "}
                    <span className={`font-normal ${muted}`}>(required)</span>
                  </label>
                  <input
                    id="meetup-date"
                    ref={dateInputRef}
                    type="date"
                    value={date}
                    onChange={event => setDate(event.target.value)}
                    required
                    className={inputCls}
                    aria-invalid={Boolean(errors.date)}
                    aria-describedby={
                      errors.date ? "meetup-date-error" : undefined
                    }
                  />
                  {errors.date && (
                    <p
                      id="meetup-date-error"
                      role="alert"
                      className={`mt-2 text-sm ${errorCls}`}
                    >
                      {errors.date}
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="meetup-start" className={labelCls}>
                      Start time{" "}
                      <span className={`font-normal ${muted}`}>(required)</span>
                    </label>
                    <input
                      id="meetup-start"
                      ref={startInputRef}
                      type="time"
                      value={startTime}
                      onChange={event => setStartTime(event.target.value)}
                      required
                      className={inputCls}
                      aria-invalid={Boolean(errors.start)}
                      aria-describedby={
                        errors.start ? "meetup-start-error" : "meetup-timezone"
                      }
                    />
                    {errors.start && (
                      <p
                        id="meetup-start-error"
                        role="alert"
                        className={`mt-2 text-sm ${errorCls}`}
                      >
                        {errors.start}
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="meetup-end" className={labelCls}>
                      End time{" "}
                      <span className={`font-normal ${muted}`}>(optional)</span>
                    </label>
                    <input
                      id="meetup-end"
                      ref={endInputRef}
                      type="time"
                      value={endTime}
                      onChange={event => setEndTime(event.target.value)}
                      className={inputCls}
                      aria-invalid={Boolean(errors.end)}
                      aria-describedby={
                        errors.end ? "meetup-end-error" : "meetup-timezone"
                      }
                    />
                    {errors.end && (
                      <p
                        id="meetup-end-error"
                        role="alert"
                        className={`mt-2 text-sm ${errorCls}`}
                      >
                        {errors.end}
                      </p>
                    )}
                  </div>
                </div>
                <p id="meetup-timezone" className={`text-sm ${muted}`}>
                  Times use your device’s timezone:{" "}
                  {Intl.DateTimeFormat().resolvedOptions().timeZone}.
                </p>
              </fieldset>
              <fieldset>
                <legend className="mb-3 text-base font-semibold">
                  How often?
                </legend>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {(Object.keys(FREQ_LABELS) as Frequency[]).map(value => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setFrequency(value)}
                      aria-pressed={frequency === value}
                      className={`min-h-12 rounded-xl border px-3 py-3 text-base font-semibold ${focusCls} ${frequency === value ? "border-[#578366] bg-[#365f44] text-white" : `${border} ${surface}`}`}
                    >
                      {FREQ_LABELS[value]}
                    </button>
                  ))}
                </div>
                <p className={`mt-3 text-sm leading-relaxed ${muted}`}>
                  {recurrenceText}
                </p>
              </fieldset>
              <fieldset className={`space-y-5 border-t pt-7 ${border}`}>
                <legend className="pr-3 text-xl font-semibold">Location</legend>
                <div>
                  <label htmlFor="meetup-venue" className={labelCls}>
                    Venue{" "}
                    <span className={`font-normal ${muted}`}>(optional)</span>
                  </label>
                  <input
                    id="meetup-venue"
                    value={location}
                    onChange={event => setLocation(event.target.value)}
                    maxLength={200}
                    placeholder="e.g. The Chess Lounge"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="meetup-address" className={labelCls}>
                    Address{" "}
                    <span className={`font-normal ${muted}`}>(optional)</span>
                  </label>
                  <input
                    id="meetup-address"
                    value={address}
                    onChange={event => setAddress(event.target.value)}
                    maxLength={300}
                    autoComplete="street-address"
                    placeholder="Street address for members"
                    className={inputCls}
                  />
                </div>
              </fieldset>
            </>
          )}
          {step === 2 && (
            <>
              <article
                aria-label="Meetup preview"
                className={`overflow-hidden rounded-2xl border ${border} ${surface}`}
              >
                {coverImageUrl && (
                  <img
                    src={coverImageUrl}
                    alt="Meetup cover"
                    className="aspect-video w-full object-cover"
                  />
                )}
                <div className="p-5 sm:p-7">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={`text-sm font-medium ${muted}`}>
                        Club Meetup · {clubName}
                      </p>
                      <h3
                        className="mt-2 break-words text-2xl font-bold sm:text-3xl"
                        style={{ fontFamily: "'Clash Display', sans-serif" }}
                      >
                        {title}
                      </h3>
                    </div>
                    {editButton(0, "Edit event details")}
                  </div>
                  {description && (
                    <p
                      className={`mt-4 whitespace-pre-wrap break-words text-base leading-relaxed ${muted}`}
                    >
                      {description}
                    </p>
                  )}
                </div>
                <div className={`space-y-5 border-t p-5 sm:p-7 ${border}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex gap-3">
                      <Calendar
                        aria-hidden="true"
                        className={`mt-1 h-5 w-5 shrink-0 ${muted}`}
                      />
                      <div>
                        <p className="text-base font-semibold">
                          {reviewDate.toLocaleDateString(undefined, {
                            weekday: "long",
                            month: "long",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </p>
                        <p className={`mt-1 text-base ${muted}`}>
                          {formatTime(startTime)}
                          {endTime && ` – ${formatTime(endTime)}`}
                        </p>
                        <p className={`mt-1 text-sm ${muted}`}>
                          {Intl.DateTimeFormat().resolvedOptions().timeZone}
                        </p>
                      </div>
                    </div>
                    {editButton(1, "Edit date and place")}
                  </div>
                  <div className="flex gap-3">
                    <MapPin
                      aria-hidden="true"
                      className={`mt-1 h-5 w-5 shrink-0 ${muted}`}
                    />
                    <div className="min-w-0">
                      <p className="break-words text-base font-semibold">
                        {location.trim() || "Venue to be announced"}
                      </p>
                      {address.trim() && (
                        <p className={`mt-1 break-words text-base ${muted}`}>
                          {address}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-3">
                    <Repeat
                      aria-hidden="true"
                      className={`mt-1 h-5 w-5 shrink-0 ${muted}`}
                    />
                    <div>
                      <p className="text-base font-semibold">
                        {FREQ_LABELS[frequency]}
                      </p>
                      <p className={`mt-1 text-sm leading-relaxed ${muted}`}>
                        {recurrenceText}
                      </p>
                    </div>
                  </div>
                </div>
              </article>
              <p className={`text-base leading-relaxed ${muted}`}>
                Publishing makes{" "}
                {frequency === "popup" ? "this meetup" : "these dates"} visible
                in your club’s Events page. You’ll land on the event page to
                share it and manage RSVPs.
              </p>
              {submitError && (
                <div
                  role="alert"
                  className={`rounded-xl border p-4 text-base leading-relaxed ${isDark ? "border-red-300/30 bg-red-300/5 text-[#ffb4b4]" : "border-red-200 bg-red-50 text-[#a52424]"}`}
                >
                  {submitError}
                </div>
              )}
            </>
          )}
        </form>
      </ClubEventSetupLayout>
      <ImageCropDialog
        imageSrc={coverCropSrc}
        title="Crop meetup cover"
        description="Move and scale your photo to keep the meetup’s focus visible on every event card."
        aspect={16 / 9}
        output={{
          width: 1200,
          height: 675,
          quality: 0.85,
          maxDataUrlLength: 800_000,
        }}
        onApply={dataUrl => {
          setCoverImageUrl(dataUrl);
          setCoverCropSrc(null);
        }}
        onCancel={() => setCoverCropSrc(null)}
      />
    </>
  );
}
