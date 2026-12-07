"use client";

import React, { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { ReactLenis, useLenis } from "lenis/react";
import type { LenisOptions } from "lenis";
import "lenis/dist/lenis.css";

const LENIS_OPTIONS: LenisOptions = {
  lerp: 0.15,
  smoothWheel: true,
  wheelMultiplier: 1,
  syncTouch: false,
  orientation: "vertical",
  gestureOrientation: "vertical",
  autoRaf: true,
};

function subscribeReducedMotion(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getReducedMotionServerSnapshot(): boolean {
  return false;
}

function RouteScrollReset() {
  const pathname = usePathname();
  const prevPathnameRef = useRef(pathname);
  const lenis = useLenis();

  useEffect(() => {
    if (prevPathnameRef.current === pathname) return;
    prevPathnameRef.current = pathname;
    if (!lenis) return;
    lenis.scrollTo(0, { immediate: true });
  }, [pathname, lenis]);

  return null;
}

export interface SmoothScrollProviderProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Container-scoped Lenis smooth scrolling provider for PM Cortex's main workspace area.
 * Targets the main content scroll container (never window), respects prefers-reduced-motion,
 * and preserves native scrolling on nested elements marked with data-lenis-prevent.
 */
export function SmoothScrollProvider({
  children,
  className,
}: SmoothScrollProviderProps) {
  const prefersReducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot
  );

  if (prefersReducedMotion) {
    return <div className={className}>{children}</div>;
  }

  return (
    <ReactLenis root={false} options={LENIS_OPTIONS} className={className}>
      <RouteScrollReset />
      {children}
    </ReactLenis>
  );
}
