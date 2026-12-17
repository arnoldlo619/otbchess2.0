import { useEffect, useRef, useState } from "react";

const POSTER_SOURCE = "/videos/chess-integration-poster.webp";

/** Decorative first-party media: the poster stays visible until frames are playing. */
export function LandingIntegrationVideo({ src, isDark }: { src: string; isDark: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let failed = false;
    let disposed = false;

    const syncPlayback = () => {
      if (disposed) return;
      if (!visible || document.hidden || motionQuery.matches || failed) {
        video.pause();
        setPlaying(false);
        return;
      }

      // Do not download below-fold media until it is visible and motion is allowed.
      if (!video.hasAttribute("src")) {
        video.src = src;
        video.load();
      }
      void video.play().catch(() => {
        if (!disposed) setPlaying(false);
      });
    };
    const handleError = () => {
      failed = true;
      syncPlayback();
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      syncPlayback();
    }, { threshold: 0.1 });

    observer.observe(video);
    video.addEventListener("canplay", syncPlayback);
    video.addEventListener("error", handleError);
    motionQuery.addEventListener("change", syncPlayback);
    document.addEventListener("visibilitychange", syncPlayback);

    return () => {
      disposed = true;
      observer.disconnect();
      video.pause();
      video.removeEventListener("canplay", syncPlayback);
      video.removeEventListener("error", handleError);
      motionQuery.removeEventListener("change", syncPlayback);
      document.removeEventListener("visibilitychange", syncPlayback);
    };
  }, [src]);

  return (
    <>
      <img
        data-testid="integration-video-poster"
        src={POSTER_SOURCE}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        width={960}
        height={540}
        className="absolute inset-0 h-full w-full object-cover transition-opacity duration-700 motion-reduce:transition-none"
        style={{ opacity: playing ? 0.16 : 0.42 }}
      />
      <video
        ref={videoRef}
        data-testid="integration-background-video"
        className="absolute inset-0 h-full w-full object-cover transition-opacity duration-700 motion-reduce:transition-none motion-reduce:hidden"
        style={{ opacity: playing ? (isDark ? 0.62 : 0.55) : 0 }}
        poster={POSTER_SOURCE}
        loop
        muted
        playsInline
        preload="none"
        aria-hidden="true"
        tabIndex={-1}
        onPlaying={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onWaiting={() => setPlaying(false)}
      />
    </>
  );
}
