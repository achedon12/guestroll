import "server-only";
import { config } from "@/lib/config";
import { and, asc, count, desc, eq, isNotNull, lte, ne } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { outbox, shareLinks, type OutboxRow } from "@/lib/db/schema";
import { newId } from "@/lib/security/ids";
import type { RenderedMail } from "./templates";
import { smtpSend, type SendMail } from "./transport";

// 1 min, 5 min, 15 min, 1 h, 6 h: a server down for a night still delivers in the morning.
const BACKOFF_MS = [60_000, 300_000, 900_000, 3_600_000, 21_600_000];
const MAX_ATTEMPTS = BACKOFF_MS.length + 1;

export interface EnqueueInput {
  to: string;
  mail: RenderedMail;
  kind: string;
  eventId?: string | null;
  /** Same key twice = queued once. Use it for anything a scheduler might retrigger. */
  dedupeKey?: string;
  /** The gallery link the mail carries: once that link is revoked or expired, the mail is dropped instead of sent. */
  shareId?: string;
}

/** Returns false when a mail with the same dedupe key was already queued. */
export function enqueueMail({ to, mail, kind, eventId = null, dedupeKey, shareId }: EnqueueInput): boolean {
  const result = getDb()
    .insert(outbox)
    // Millisecond `createdAt`: the column default has second precision, which loses the order of mails queued together.
    .values({ id: newId(), to, subject: mail.subject, html: mail.html, text: mail.text, kind, eventId, dedupeKey: dedupeKey ?? null, shareId: shareId ?? null, createdAt: Date.now() })
    .onConflictDoNothing({ target: outbox.dedupeKey })
    .run();
  return result.changes > 0;
}

const globalForOutbox = globalThis as unknown as { guestrollOutboxRunning?: boolean; guestrollOutboxAgain?: boolean };

function linkStillLive(shareId: string, now = Date.now()): boolean {
  const share = getDb().select({ revokedAt: shareLinks.revokedAt, expiresAt: shareLinks.expiresAt }).from(shareLinks).where(eq(shareLinks.id, shareId)).get();
  return share !== undefined && share.revokedAt === null && (share.expiresAt === null || share.expiresAt > now);
}

/**
 * Drops the mails still waiting that carry a dead link: `only` the one just
 * revoked, or every one `except` the new live link. Their guests then count as
 * not emailed (no row under their key): the next publish writes to them again.
 */
export function dropPendingMailsWithLink(eventId: string, which: { only: string } | { except: string }): number {
  return getDb()
    .delete(outbox)
    .where(
      and(
        eq(outbox.eventId, eventId),
        eq(outbox.status, "pending"),
        isNotNull(outbox.shareId),
        "only" in which ? eq(outbox.shareId, which.only) : ne(outbox.shareId, which.except),
      ),
    )
    .run().changes;
}

/**
 * Sends what's due, oldest first. A failure is retried later with backoff and
 * gives up after MAX_ATTEMPTS. One run at a time per process: a call made
 * while one is going (a publish right after the scheduler started) asks for
 * another run once it ends, so what it queued doesn't wait for the next tick.
 */
export async function processOutbox(send: SendMail = smtpSend, now = Date.now()): Promise<{ sent: number; failed: number }> {
  // Here rather than at each caller: ending an event flushes the queue too, and a
  // demo visitor can put any address in it.
  if (config.demo.enabled && send === smtpSend) return { sent: 0, failed: 0 };
  if (globalForOutbox.guestrollOutboxRunning) {
    if (send === smtpSend) globalForOutbox.guestrollOutboxAgain = true;
    return { sent: 0, failed: 0 };
  }
  globalForOutbox.guestrollOutboxRunning = true;
  let sent = 0;
  let failed = 0;
  try {
    const due = getDb()
      .select()
      .from(outbox)
      .where(and(eq(outbox.status, "pending"), lte(outbox.nextAttemptAt, now)))
      .orderBy(asc(outbox.createdAt))
      .limit(25)
      .all();
    for (const row of due) {
      // Checked here, just before sending, not when queued: the hosts may have
      // revoked the link since (or it expired). The row goes, so the guest
      // counts as not emailed and the next publish gives them the live link.
      if (row.shareId && !linkStillLive(row.shareId, now)) {
        getDb().delete(outbox).where(and(eq(outbox.id, row.id), eq(outbox.status, "pending"))).run();
        continue;
      }
      try {
        await send({ to: row.to, subject: row.subject, html: row.html, text: row.text });
        const done = { status: "sent" as const, sentAt: Date.now(), attempts: row.attempts + 1, lastError: null };
        // Its link revoked while it was on its way: the row was dropped, yet the
        // email left. Back as sent, so the guest counts as emailed (with the old
        // link) and is never written to twice under the same key.
        if (getDb().update(outbox).set(done).where(eq(outbox.id, row.id)).run().changes === 0) {
          getDb()
            .insert(outbox)
            .values({ ...row, ...done })
            .onConflictDoNothing()
            .run();
        }
        sent++;
      } catch (error) {
        const attempts = row.attempts + 1;
        const giveUp = attempts >= MAX_ATTEMPTS;
        getDb()
          .update(outbox)
          .set({
            attempts,
            status: giveUp ? "failed" : "pending",
            nextAttemptAt: now + (BACKOFF_MS[attempts - 1] ?? BACKOFF_MS.at(-1)!),
            lastError: (error as Error).message.slice(0, 500),
          })
          .where(eq(outbox.id, row.id))
          .run();
        failed++;
      }
    }
  } finally {
    globalForOutbox.guestrollOutboxRunning = false;
  }
  if (globalForOutbox.guestrollOutboxAgain) {
    globalForOutbox.guestrollOutboxAgain = false;
    void processOutbox().catch((error) => console.error("[mail]", error));
  }
  return { sent, failed };
}

export interface OutboxSummary {
  pending: number;
  failed: number;
  recent: Pick<OutboxRow, "id" | "to" | "subject" | "kind" | "status" | "attempts" | "lastError" | "createdAt" | "sentAt">[];
}

/** For the admin's Email settings: what's waiting, what failed, the last messages. */
export function outboxSummary(): OutboxSummary {
  const db = getDb();
  const n = (status: OutboxRow["status"]) => db.select({ n: count() }).from(outbox).where(eq(outbox.status, status)).get()?.n ?? 0;
  const recent = db
    .select({
      id: outbox.id,
      to: outbox.to,
      subject: outbox.subject,
      kind: outbox.kind,
      status: outbox.status,
      attempts: outbox.attempts,
      lastError: outbox.lastError,
      createdAt: outbox.createdAt,
      sentAt: outbox.sentAt,
    })
    .from(outbox)
    .orderBy(desc(outbox.createdAt))
    .limit(10)
    .all()
    .map((row) => (GUEST_KINDS.has(row.kind) ? { ...row, to: MASK, lastError: row.lastError?.replace(EMAIL_IN_TEXT, MASK) ?? null } : row));
  return { pending: n("pending"), failed: n("failed"), recent };
}

/** Guests' emails (end-of-event gallery, souvenir album): their addresses are theirs, never shown in the admin. */
const GUEST_KINDS = new Set(["gallery", "souvenir"]);
const MASK = "•••";
// An SMTP error often quotes the recipient ("550 <lea@x.test>: mailbox unavailable").
const EMAIL_IN_TEXT = /[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g;

/** Puts failed mails back in the queue, for after the admin fixed the SMTP settings. */
export function retryFailedMails(): number {
  return getDb().update(outbox).set({ status: "pending", attempts: 0, nextAttemptAt: Date.now() }).where(eq(outbox.status, "failed")).run().changes;
}
