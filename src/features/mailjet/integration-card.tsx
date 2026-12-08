"use client";

import { Eye, EyeOff, Mail, RefreshCw } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAuthSession } from "@/hooks/use-auth-context";
import {
  canConfigureIntegrations,
  canTriggerSync,
} from "@/lib/auth/permissions";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { credentialsSchema } from "./model";
import { MailjetSyncProgressView } from "./sync-progress";
import { useMailjet } from "./use-mailjet";

const MASK = "••••••••";
const number = new Intl.NumberFormat("en-US");

export function MailjetIntegrationCard({ local }: { local: boolean }) {
  const { effectiveRole } = useAuthSession();
  const canConfigure = canConfigureIntegrations(effectiveRole);
  const canSync = canTriggerSync(effectiveRole);
  const { query, run, busy, error, message, available, sync, reconnect } =
    useMailjet(undefined, local);
  const status = query.data?.status;
  const hasKeys = status?.credentialsConfigured ?? status?.connected;
  const [editing, setEditing] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [inputError, setInputError] = useState("");

  function clearKeys() {
    setApiKey("");
    setSecretKey("");
    setVisible(false);
  }

  async function verify(action: "test" | "save") {
    setInputError("");
    if (action === "test" && !apiKey && !secretKey && hasKeys) {
      await run({ action });
      return;
    }
    const credentials = credentialsSchema.safeParse({ apiKey, secretKey });
    if (!credentials.success) {
      setInputError("Enter a valid Mailjet API Key and Secret Key.");
      return;
    }
    const success = await run({ action, credentials: credentials.data });
    setVisible(false);
    if (success && action === "save") {
      clearKeys();
      setEditing(false);
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void verify("save");
  }

  const locked = Boolean(busy || status?.syncing);

  return (
    <Card id="mailjet" className="scroll-mt-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Mail className="size-4 text-primary" aria-hidden="true" />
          Mailjet
        </CardTitle>
        <Badge variant={status?.connected ? "success" : "secondary"}>
          {available && query.isPending
            ? "Checking…"
            : status?.connected
              ? "Connected"
              : query.isError
                ? "Unavailable"
                : hasKeys
                  ? "Ready to test"
                  : "Disconnected"}
        </Badge>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <dl className="flex flex-wrap gap-x-8 gap-y-2 text-xs">
            <div>
              <dt className="text-muted-foreground">Last successful sync</dt>
              <dd className="mt-0.5 font-medium">
                {status?.lastSyncAt
                  ? `${formatTimestampJakarta(status.lastSyncAt)} WIB`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Retrieved campaigns</dt>
              <dd className="mt-0.5 font-medium tabular-nums">
                {number.format(status?.campaignCount ?? 0)}
              </dd>
            </div>
          </dl>
          {(local || hasKeys) && canSync ? (
            <Button
              variant="outline"
              disabled={locked || !hasKeys || !status?.encryptionReady}
              onClick={() => void run({ action: "sync" })}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              {busy === "sync" ? "Syncing…" : "Sync Now"}
            </Button>
          ) : null}
        </div>

        {!available ? (
          <p className="text-xs text-muted-foreground">
            Connect your Mailjet account to retrieve campaign statistics.
          </p>
        ) : null}
        {query.isError ? (
          <p role="alert" className="text-xs text-error">
            {query.error.message}{" "}
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void query.refetch()}
            >
              Retry
            </Button>
          </p>
        ) : null}
        {available && canConfigure && status && !status.encryptionReady ? (
          <p className="text-xs text-muted-foreground">
            Set the server encryption key before saving or using stored Mailjet
            credentials.
          </p>
        ) : null}
        <MailjetSyncProgressView
          state={sync}
          status={status}
          reconnect={() => void reconnect()}
        />

        {status?.connected ? (
          <div className="space-y-3 border-t border-border pt-4 text-xs">
            {status.secureStorage ? (
              <Badge variant="success">Credentials encrypted at rest</Badge>
            ) : null}
            {canConfigure ? (
              <>
                <dl className="flex flex-wrap gap-x-8 gap-y-2">
                  <div>
                    <dt className="text-muted-foreground">Saved API Key</dt>
                    <dd aria-label="Masked API Key">{MASK}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Saved Secret Key</dt>
                    <dd aria-label="Masked Secret Key">{MASK}</dd>
                  </div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  {!editing ? (
                    <Button
                      variant="outline"
                      disabled={locked}
                      onClick={() => {
                        clearKeys();
                        setInputError("");
                        setEditing(true);
                      }}
                    >
                      Update Credentials
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    className="text-error"
                    disabled={locked}
                    onClick={() => setConfirmDisconnect(true)}
                  >
                    Disconnect
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}

        {available && canConfigure && (!status?.connected || editing) ? (
          <form
            onSubmit={save}
            autoComplete="off"
            className="space-y-3 border-t border-border pt-4"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-medium">
                <span>API Key</span>
                <Input
                  type="text"
                  spellCheck={false}
                  autoCapitalize="none"
                  maxLength={256}
                  disabled={locked}
                  value={apiKey}
                  onChange={(event) => {
                    setInputError("");
                    setApiKey(event.target.value);
                  }}
                />
              </label>
              <div className="space-y-1">
                <label htmlFor="mailjet-secret" className="text-xs font-medium">
                  Secret Key
                </label>
                <div className="relative">
                  <Input
                    id="mailjet-secret"
                    className="pr-9"
                    type={visible ? "text" : "password"}
                    autoComplete="new-password"
                    disabled={locked}
                    spellCheck={false}
                    autoCapitalize="none"
                    maxLength={256}
                    value={secretKey}
                    onChange={(event) => {
                      setInputError("");
                      setSecretKey(event.target.value);
                    }}
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="absolute right-0.5 top-0.5"
                    aria-label={visible ? "Hide Secret Key" : "Show Secret Key"}
                    onClick={() => setVisible(!visible)}
                  >
                    {visible ? (
                      <EyeOff className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="size-3.5" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={locked}
                onClick={() => void verify("test")}
              >
                {busy === "test" ? "Testing…" : "Test Connection"}
              </Button>
              <Button
                type="submit"
                disabled={locked || !status?.encryptionReady}
              >
                {busy === "save" ? "Saving…" : "Save Integration"}
              </Button>
              {editing ? (
                <Button
                  variant="ghost"
                  disabled={locked}
                  onClick={() => {
                    clearKeys();
                    setInputError("");
                    setEditing(false);
                  }}
                >
                  Cancel Update
                </Button>
              ) : null}
            </div>
          </form>
        ) : null}
        {inputError || error ? (
          <p role="alert" className="text-xs text-error">
            {inputError || error}
          </p>
        ) : null}
        {message && !inputError ? (
          <p role="status" className="text-xs text-foreground">
            {message}
          </p>
        ) : null}
      </CardContent>

      <Dialog open={confirmDisconnect} onOpenChange={setConfirmDisconnect}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Disconnect Mailjet?</DialogTitle>
            <DialogDescription>
              PM Cortex will remove the saved credentials. Previously
              synchronized reports are retained. Reconnect the same Mailjet
              account to access them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmDisconnect(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmDisconnect(false);
                setInputError("");
                clearKeys();
                setEditing(false);
                void run({ action: "disconnect" });
              }}
            >
              Disconnect Mailjet
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
