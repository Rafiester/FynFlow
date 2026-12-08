"use client";

import { useEffect, useRef, useState } from "react";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useAuthSession } from "@/hooks/use-auth-context";
import type {
  MailjetStatus,
  MailjetSyncEvent,
  SavedMailjetCampaign,
  mailjetActionSchema,
} from "./model";
import type { z } from "zod";

const ENDPOINT = "/api/workspace/mailjet";
type Command = z.infer<typeof mailjetActionSchema>;
type WorkspaceState = {
  status: MailjetStatus;
  campaigns: SavedMailjetCampaign[];
};
export type ManualSyncState =
  | MailjetSyncEvent
  | { type: "starting" | "paused" | "idle" };
export type SyncToastState =
  | { kind: "success"; count: number; id: number }
  | { kind: "error"; message: string; id: number }
  | null;

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(
      typeof body?.error === "string"
        ? body.error
        : "Could not contact the Mailjet integration. Try again.",
    );
  }
  return body as T;
}

function active(state?: ManualSyncState) {
  return state?.type === "progress" || state?.type === "starting";
}

async function streamSync(
  client: QueryClient,
  identity: string | undefined,
  command?: Extract<Command, { action: "sync" }>,
) {
  const key = ["mailjet-sync", identity];
  if (active(client.getQueryData<ManualSyncState>(key))) return false;
  const publish = (state: ManualSyncState) =>
    client.setQueryData<ManualSyncState>(key, state);
  publish({ type: "starting" });
  try {
    const response = command
      ? await fetch(ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify(command),
        })
      : await fetch(`${ENDPOINT}?stream=1`, { cache: "no-store" });
    if (response.status === 204) {
      publish({ type: "paused" });
      return false;
    }
    if (!response.ok) await readResponse(response);
    if (!response.body)
      throw new Error("The synchronization stream is unavailable.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const line = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (line.startsWith("data: ")) {
            const event = JSON.parse(line.slice(6)) as MailjetSyncEvent;
            publish(event);
            if (event.type === "complete") {
              const toastId = Date.now();
              const toastKey = ["mailjet-sync-toast", identity];
              client.setQueryData<SyncToastState>(toastKey, {
                kind: "success",
                count: event.count,
                id: toastId,
              });
              window.setTimeout(() => {
                if (client.getQueryData<SyncToastState>(toastKey)?.id === toastId)
                  client.setQueryData<SyncToastState>(toastKey, null);
              }, 4500);
              window.setTimeout(() => {
                if (client.getQueryData<ManualSyncState>(key)?.type === "complete")
                  publish({ type: "idle" });
              }, 750);
              return true;
            }
            if (event.type === "failure") {
              publish({ type: "idle" });
              const toastId = Date.now();
              const toastKey = ["mailjet-sync-toast", identity];
              client.setQueryData<SyncToastState>(toastKey, {
                kind: "error",
                message: event.message,
                id: toastId,
              });
              window.setTimeout(() => {
                if (client.getQueryData<SyncToastState>(toastKey)?.id === toastId)
                  client.setQueryData<SyncToastState>(toastKey, null);
              }, 5000);
              return false;
            }
          }
          boundary = buffer.indexOf("\n\n");
        }
      }
      publish({ type: "paused" });
      return false;
    } finally {
      void reader.cancel().catch(() => undefined);
    }
  } catch (error) {
    publish({ type: "idle" });
    if (command) {
      const toastId = Date.now();
      const toastKey = ["mailjet-sync-toast", identity];
      client.setQueryData<SyncToastState>(toastKey, {
        kind: "error",
        message:
          error instanceof Error
            ? error.message
            : "Could not start synchronization.",
        id: toastId,
      });
      window.setTimeout(() => {
        if (client.getQueryData<SyncToastState>(toastKey)?.id === toastId)
          client.setQueryData<SyncToastState>(toastKey, null);
      }, 5000);
    } else {
      publish({ type: "paused" });
    }
    return false;
  } finally {
    await client.invalidateQueries({ queryKey: ["mailjet", identity] });
  }
}

export function useMailjet(period?: string, local = false) {
  const { supabaseConfigured, user } = useAuthSession();
  const client = useQueryClient();
  const available = local || (supabaseConfigured && Boolean(user));
  const identity = local ? "local" : user?.id;
  const workspaceKey = ["mailjet", identity];
  const query = useQuery({
    queryKey: [...workspaceKey, period ?? null],
    enabled: available,
    retry: false,
    queryFn: async ({ signal }) =>
      readResponse<WorkspaceState>(
        await fetch(
          period
            ? `${ENDPOINT}?period=${encodeURIComponent(period)}`
            : ENDPOINT,
          { signal, cache: "no-store" },
        ),
      ),
  });
  const shared = useQuery({
    queryKey: ["mailjet-sync", identity],
    queryFn: (): ManualSyncState => ({ type: "idle" }),
    enabled: false,
    gcTime: Infinity,
  });
  const toastQuery = useQuery({
    queryKey: ["mailjet-sync-toast", identity],
    queryFn: (): SyncToastState => null,
    enabled: false,
    gcTime: Infinity,
  });
  const [busy, setBusy] = useState<Command["action"] | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const attached = useRef<string | undefined>(undefined);
  const state = shared.data;
  const current = query.data?.status;
  const startedAt = current?.syncStartedAt;
  const running = active(state);
  useEffect(() => {
    if (state?.type !== "complete") return;
    const timer = window.setTimeout(() => {
      if (
        client.getQueryData<ManualSyncState>(["mailjet-sync", identity])?.type ===
        "complete"
      ) {
        client.setQueryData<ManualSyncState>(["mailjet-sync", identity], {
          type: "idle",
        });
      }
    }, 750);
    return () => window.clearTimeout(timer);
  }, [client, identity, state?.type]);

  useEffect(() => {
    if (
      !current?.syncing ||
      running ||
      state?.type === "complete" ||
      state?.type === "failure" ||
      !startedAt ||
      attached.current === startedAt
    )
      return;
    attached.current = startedAt;
    void streamSync(client, identity);
  }, [client, current?.syncing, identity, running, startedAt, state?.type]);

  async function run(command: Command) {
    setMessage("");
    setError("");
    if (command.action === "sync") return streamSync(client, identity, command);

    setBusy(command.action);
    try {
      const result = await readResponse<{ message: string }>(
        await fetch(ENDPOINT, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(command),
        }),
      );
      setMessage(result.message);
      return true;
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not complete the Mailjet request.",
      );
      return false;
    } finally {
      if (local || command.action !== "test") {
        await client.invalidateQueries({ queryKey: workspaceKey });
      }
      setBusy(null);
    }
  }

  return {
    query,
    run,
    sync: state,
    syncToast: toastQuery.data ?? null,
    dismissSyncToast: () =>
      client.setQueryData<SyncToastState>(["mailjet-sync-toast", identity], null),
    clearCompletedSync: () => {
      if (
        client.getQueryData<ManualSyncState>(["mailjet-sync", identity])?.type ===
        "complete"
      ) {
        client.setQueryData<ManualSyncState>(["mailjet-sync", identity], {
          type: "idle",
        });
      }
    },
    reconnect: () => streamSync(client, identity),
    busy: running ? ("sync" as const) : busy,
    error,
    message,
    available,
  };
}
