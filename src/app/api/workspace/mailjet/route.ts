import { NextResponse, type NextRequest } from "next/server";
import {
  mailjetActionSchema,
  mailjetPeriodSchema,
} from "@/features/mailjet/model";
import {
  canConfigureIntegrations,
  canTriggerSync,
} from "@/lib/auth/permissions";
import { requireActiveUser } from "@/lib/supabase/server";
import { MailjetError } from "@/services/mailjet/errors";
import {
  loadMailjetWorkspace,
  loadMailjetCreative,
  setMailjetConnection,
  syncMailjetCampaigns,
  testMailjetConnection,
} from "@/services/mailjet/workspace";

import { allowsLocalMailjet } from "@/services/mailjet/local-access";
import {
  mailjetSyncResponse,
  startMailjetSync,
} from "@/services/mailjet/sync-stream";
import { localMailjet } from "@/services/mailjet/local-workspace";

const hostedMailjet = {
  load: loadMailjetWorkspace,
  creative: loadMailjetCreative,
  set: setMailjetConnection,
  sync: syncMailjetCampaigns,
  test: testMailjetConnection,
};

export const runtime = "nodejs";
export const maxDuration = 300;

const response = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failure = (error: unknown) =>
  error instanceof MailjetError
    ? response({ error: error.message }, error.status)
    : response(
        { error: "Could not complete the Mailjet request. Try again." },
        500,
      );

async function getAccess(request: NextRequest) {
  if (allowsLocalMailjet(request.headers)) {
    return {
      workspace: localMailjet,
      scope: "local",
      role: "administrator" as const,
    };
  }
  const auth = await requireActiveUser();
  if (!auth.ok) return { denied: response({ error: auth.error }, auth.status) };
  if (auth.user.status !== "active") {
    return {
      denied: response({ error: "An active account is required." }, 403),
    };
  }
  return { workspace: hostedMailjet, scope: "hosted", role: auth.user.role };
}

export async function GET(request: NextRequest) {
  const access = await getAccess(request);
  if (access.denied) return access.denied;

  if (request.nextUrl.searchParams.get("stream") === "1") {
    return mailjetSyncResponse(access.scope);
  }

  const period = request.nextUrl.searchParams.get("period");
  if (
    period !== null &&
    period !== "all" &&
    !mailjetPeriodSchema.safeParse(period).success
  ) {
    return response({ error: "Choose a valid reporting month." }, 400);
  }
  try {
    const campaignId = request.nextUrl.searchParams.get("creative");
    if (campaignId !== null) {
      if (!/^[1-9]\d{0,29}$/.test(campaignId))
        return response({ error: "Invalid campaign ID." }, 400);
      return response(
        await access.workspace.creative(
          campaignId,
          request.nextUrl.searchParams.get("refresh") === "1",
        ),
      );
    }
    return response(await access.workspace.load(period ?? undefined));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  const access = await getAccess(request);
  if (access.denied) return access.denied;
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json"
  ) {
    return response({ error: "Expected a JSON request." }, 415);
  }

  const parsed = mailjetActionSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return response(
      { error: "Invalid Mailjet request. For new keys, enter both values." },
      400,
    );
  const command = parsed.data;
  const permitted =
    command.action === "sync"
      ? canTriggerSync(access.role)
      : canConfigureIntegrations(access.role);
  if (!permitted) return response({ error: "Insufficient permissions." }, 403);

  try {
    switch (command.action) {
      case "test": {
        const { empty } = await access.workspace.test(command.credentials);
        return response({
          message: empty
            ? "Connection verified. Mailjet returned no campaigns."
            : "Connection verified. Mailjet campaign data is accessible.",
        });
      }
      case "save": {
        const { empty } = await access.workspace.set(command.credentials);
        return response({
          message: empty
            ? "Integration saved. Mailjet returned no campaigns."
            : "Mailjet integration saved.",
        });
      }
      case "disconnect":
        await access.workspace.set(null);
        return response({ message: "Mailjet disconnected." });
      case "sync": {
        const work = startMailjetSync(access.scope, (notify) =>
          access.workspace.sync(command.period, notify),
        );
        if (request.headers.get("accept")?.includes("text/event-stream")) {
          void work.completion.catch(() => undefined);
          return mailjetSyncResponse(access.scope, work.run);
        }
        const count = await work.completion;
        return response({
          message: `Synchronized ${count} ${count === 1 ? "campaign" : "campaigns"}.`,
        });
      }
    }
  } catch (error) {
    return failure(error);
  }
}
