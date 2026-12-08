import type {
  CachedCreative,
  CreativeResult,
} from "@/features/mailjet/creative-model";
import { MailjetClient } from "./client";
import { renderMailjetCreative } from "./creative-html";
import type { MailjetCredentials } from "@/features/mailjet/model";

export async function retrieveCreative({
  campaignId,
  refresh,
  getCredentials,
  read,
  write,
}: {
  campaignId: string;
  refresh: boolean;
  getCredentials: () => MailjetCredentials | Promise<MailjetCredentials>;
  read: () => Promise<CachedCreative | null>;
  write: (entry: CachedCreative) => Promise<unknown>;
}): Promise<CreativeResult> {
  const prior = await read();
  if (prior && !refresh)
    return { status: "ready", creative: prior, cached: true };

  try {
    const client = new MailjetClient(await getCredentials());
    const source = await client.getCampaignCreative(campaignId);
    if (source.reason !== undefined) {
      if (prior)
        return {
          status: "ready",
          creative: prior,
          cached: true,
          warning: source.reason,
        };
      return { status: "unavailable", reason: source.reason };
    }
    const rendered = await renderMailjetCreative(source.html, source.text);
    const creative = {
      ...rendered,
      source: source.source,
      retrievedAt: new Date().toISOString(),
    };
    if (
      prior?.source === source.source &&
      creative.omittedImages > prior.omittedImages
    ) {
      return {
        status: "ready",
        creative: prior,
        cached: true,
        warning:
          "Some Mailjet images could not be refreshed. Showing the saved creative.",
      };
    }
    await write(creative);
    return { status: "ready", creative, cached: false };
  } catch (error) {
    if (prior)
      return {
        status: "ready",
        creative: prior,
        cached: true,
        warning: "Refresh failed. Showing the saved creative.",
      };
    throw error;
  }
}
