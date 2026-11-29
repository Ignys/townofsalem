import type { PublicPlayerRecord } from "@/lib/firebase/schema";
import type { NightResolutionRecord, NightSession } from "@/types";

export type ResolutionApplicationDecision = "apply" | "already-applied" | "stale-preview" | "locked";

export const RESOLUTION_CLAIM_LEASE_MS = 30_000;

/**
 * Uma cópia de ação leva poucos segundos. Uma marca mais velha que isso ficou para trás
 * (aba recarregada ou rede caiu no meio da cópia) e não deve segurar a noite.
 */
export const PENDING_ACTION_WRITE_LEASE_MS = 15_000;

/** Há cópia de ação em andamento? Marcas antigas (`true`, sem horário) contam como abandonadas. */
export function hasActivePendingActionWrites(
  pending: NightSession["pendingActionWrites"],
  now: number,
): boolean {
  return Object.values(pending ?? {}).some(
    (startedAt) => typeof startedAt === "number" && now - startedAt < PENDING_ACTION_WRITE_LEASE_MS,
  );
}

export function isResolutionClaimExpired(session: NightSession, now: number): boolean {
  return Boolean(
    session.resolutionApplyingId
    && session.resolutionApplyingAt
    && now - session.resolutionApplyingAt >= RESOLUTION_CLAIM_LEASE_MS,
  );
}

export function getResolutionApplicationDecision(
  session: NightSession,
  resolutionId: string,
  actionsRevision: number,
): ResolutionApplicationDecision {
  if (session.resolutionId === resolutionId && session.resolutionAppliedAt) return "already-applied";
  if (session.resolutionAppliedAt && !session.rolledBackAt) return "locked";
  if ((session.actionsRevision ?? 0) !== actionsRevision) return "stale-preview";
  return "apply";
}

export function captureAliveBefore(
  players: Readonly<Record<string, PublicPlayerRecord>>,
  deaths: readonly string[],
): Readonly<Record<string, boolean>> {
  return Object.fromEntries(deaths.flatMap((uid) => players[uid] ? [[uid, players[uid].alive]] : []));
}

export function canRollbackResolution(
  session: NightSession,
  record: NightResolutionRecord,
  currentPhaseSessionId: string | null | undefined,
): boolean {
  return Boolean(
    session.resolutionAppliedAt &&
    !session.rolledBackAt &&
    session.resolutionId === record.id &&
    session.phaseSessionId === currentPhaseSessionId,
  );
}
