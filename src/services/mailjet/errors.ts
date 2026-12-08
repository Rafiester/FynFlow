export class MailjetError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function publicMailjetSyncError(error: unknown) {
  return error instanceof MailjetError
    ? error.message
    : "Could not complete Mailjet synchronization. Try again.";
}
