export type CachedCreative = {
  source: string;
  html: string;
  desktopWidth: number;
  renderedImages: number;
  omittedImages: number;
  retrievedAt: string;
};

export type CreativeResult =
  | {
      status: "ready";
      creative: CachedCreative;
      cached: boolean;
      warning?: string;
    }
  | { status: "unavailable"; reason: string };
