"use client";

import React, { useEffect, useRef, useState } from "react";
import type { AnimationItem, LottiePlayer } from "lottie-web";
import { cn } from "@/lib/utils/cn";

export interface LottieAnimationProps {
  src: string;
  fallback?: React.ReactNode;
  delayMs?: number;
  className?: string;
}

const animationJsonCache = new Map<string, Promise<object>>();
let lottiePlayerPromise: Promise<LottiePlayer> | null = null;

function loadLottiePlayer(): Promise<LottiePlayer> {
  if (!lottiePlayerPromise) {
    lottiePlayerPromise = import("lottie-web/build/player/lottie_light").then(
      (mod) => {
        const player = (mod.default ?? mod) as unknown as LottiePlayer;
        if (!player || typeof player.loadAnimation !== "function") {
          throw new Error("Lottie player failed to initialize.");
        }
        return player;
      }
    );
  }
  return lottiePlayerPromise;
}

function loadAnimationJson(src: string): Promise<object> {
  const existing = animationJsonCache.get(src);
  if (existing) return existing;

  const request = fetch(src, { cache: "no-cache" })
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load animation asset: ${src}`);
      }
      return (await res.json()) as object;
    })
    .catch((err) => {
      animationJsonCache.delete(src);
      throw err;
    });

  animationJsonCache.set(src, request);
  return request;
}

export const LottieAnimation = React.memo(function LottieAnimation({
  src,
  fallback = null,
  delayMs = 0,
  className,
}: LottieAnimationProps) {
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "fallback">(
    "loading"
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motionQuery.matches) {
      const raf = window.requestAnimationFrame(() => setStatus("fallback"));
      return () => window.cancelAnimationFrame(raf);
    }

    let cancelled = false;
    let started = false;
    let delayTimer: number | null = null;
    let instance: AnimationItem | null = null;

    const handleMotionChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        if (delayTimer !== null) {
          window.clearTimeout(delayTimer);
          delayTimer = null;
        }
        instance?.destroy();
        instance = null;
        setStatus("fallback");
      }
    };
    motionQuery.addEventListener("change", handleMotionChange);

    Promise.all([loadLottiePlayer(), loadAnimationJson(src)])
      .then(([lottie, animationData]) => {
        if (cancelled) return;
        const container = containerRef.current;
        if (!container) return;

        container.innerHTML = "";
        const clonedData = structuredClone(animationData);
        instance = lottie.loadAnimation({
          container,
          renderer: "svg",
          loop: false,
          autoplay: false,
          animationData: clonedData,
          rendererSettings: {
            preserveAspectRatio: "xMidYMid meet",
            progressiveLoad: false,
          },
        });

        const holdFinalFrame = () => {
          if (!instance || cancelled) return;
          const lastFrame = Math.max(0, instance.totalFrames - 1);
          instance.goToAndStop(lastFrame, true);
        };

        const startPlaybackOnce = () => {
          if (cancelled || !instance || started) return;
          started = true;
          setStatus("ready");
          if (delayMs > 0) {
            instance.goToAndStop(0, true);
            delayTimer = window.setTimeout(() => {
              if (!cancelled && instance) {
                instance.goToAndPlay(0, true);
              }
            }, delayMs);
          } else {
            instance.goToAndPlay(0, true);
          }
        };

        const handleDataFailed = () => {
          if (cancelled) return;
          setStatus("fallback");
        };

        instance.addEventListener("DOMLoaded", startPlaybackOnce);
        instance.addEventListener("complete", holdFinalFrame);
        instance.addEventListener("data_failed", handleDataFailed);
        instance.addEventListener("error", handleDataFailed);

        if (instance.isLoaded) {
          startPlaybackOnce();
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus("fallback");
        }
      });

    return () => {
      cancelled = true;
      motionQuery.removeEventListener("change", handleMotionChange);
      if (delayTimer !== null) {
        window.clearTimeout(delayTimer);
      }
      if (instance) {
        instance.destroy();
        instance = null;
      }
    };
  }, [src, delayMs]);

  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center pointer-events-none select-none",
        className
      )}
    >
      <span
        ref={containerRef}
        className={cn(
          "inline-flex h-full w-full items-center justify-center [&>svg]:h-full [&>svg]:w-full",
          status === "ready" ? "opacity-100" : "opacity-0"
        )}
      />
      {status !== "ready" && fallback ? (
        <span className="absolute inset-0 inline-flex items-center justify-center">
          {fallback}
        </span>
      ) : null}
    </span>
  );
});
