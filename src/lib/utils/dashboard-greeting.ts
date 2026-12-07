export const DASHBOARD_SUPPORTING_MESSAGES = [
  "What are we working on today?",
  "Ready to make things happen?",
  "Let's see what's on your agenda today.",
  "What's next on your project list?",
  "Ready to keep things moving?",
  "Here's what's happening across your projects.",
  "Let's get things done today.",
  "What would you like to focus on today?",
  "Ready to tackle today's priorities?",
  "Let's keep your projects on track.",
] as const;

export const DEFAULT_DASHBOARD_DESCRIPTION = DASHBOARD_SUPPORTING_MESSAGES[0];

const LAST_MESSAGE_STORAGE_KEY = "pm-cortex:dashboard-greeting-last-idx";
let lastModuleMessageIdx = -1;

export function pickNextSupportingDescription(): string {
  const total = DASHBOARD_SUPPORTING_MESSAGES.length;
  let previousIdx = lastModuleMessageIdx;

  if (typeof window !== "undefined") {
    try {
      const stored = window.sessionStorage.getItem(LAST_MESSAGE_STORAGE_KEY);
      if (stored !== null) {
        const parsed = Number.parseInt(stored, 10);
        if (!Number.isNaN(parsed) && parsed >= 0 && parsed < total) {
          previousIdx = parsed;
        }
      }
    } catch {
      // Ignore sessionStorage errors
    }
  }

  let nextIdx = Math.floor(Math.random() * total);
  if (total > 1 && nextIdx === previousIdx) {
    const step = 1 + Math.floor(Math.random() * (total - 1));
    nextIdx = (previousIdx + step) % total;
  }

  lastModuleMessageIdx = nextIdx;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(LAST_MESSAGE_STORAGE_KEY, String(nextIdx));
    } catch {
      // Ignore sessionStorage errors
    }
  }

  return (
    DASHBOARD_SUPPORTING_MESSAGES[nextIdx] ?? DASHBOARD_SUPPORTING_MESSAGES[0]
  );
}
