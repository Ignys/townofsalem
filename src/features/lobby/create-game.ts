"use client";

import { serverTimestamp } from "firebase/database";

import { createId } from "@/lib/utils/create-id";
import { ensureAnonymousUser } from "@/features/auth";
import { firebaseAuth } from "@/lib/firebase/auth";
import { firebasePaths } from "@/lib/firebase/paths";
import { applyAtomicUpdate } from "@/lib/firebase/realtime-database-repository";
import {
  releaseRoomCodeReservation,
  reserveRoomCode,
} from "@/lib/firebase/room-code-repository";
import type {
  GamePublicRecord,
  RoomCodeReservation,
} from "@/lib/firebase/schema";
import { generateRoomCode } from "@/lib/utils/room-code";

import { CreateGameError } from "./create-game-error";
import { hostPreferencesUpdate } from "./host-preferences";

const MAX_ROOM_CODE_ATTEMPTS = 12;

export interface CreateGameResult {
  code: string;
  gameId: string;
}

function createInitialPublicGame(code: string): GamePublicRecord {
  return {
    code,
    status: "lobby",
    phase: "lobby",
    day: 0,
    phaseEndsAt: null,
    timerPaused: false,
    timerRemainingMs: null,
  };
}

async function reserveAvailableCode(
  gameId: string,
  uid: string,
): Promise<{ code: string; reservation: RoomCodeReservation }> {
  const reservation = { gameId, reservedByUid: uid };

  for (let attempt = 0; attempt < MAX_ROOM_CODE_ATTEMPTS; attempt += 1) {
    const code = generateRoomCode();

    if (await reserveRoomCode(code, reservation)) {
      return { code, reservation };
    }
  }

  throw new CreateGameError("code-generation-exhausted");
}

export const ROOM_NAME_MAX_LENGTH = 30;

export async function createGame(roomNameInput: string): Promise<CreateGameResult> {
  const name = roomNameInput.trim().replace(/\s+/g, " ");

  if (name.length === 0 || name.length > ROOM_NAME_MAX_LENGTH) {
    throw new CreateGameError("invalid-room-name");
  }

  let uid: string;

  try {
    uid = (await ensureAnonymousUser(firebaseAuth)).uid;
  } catch (error: unknown) {
    throw new CreateGameError("authentication-failed", error);
  }

  const gameId = createId();
  let reservedCode: Awaited<ReturnType<typeof reserveAvailableCode>>;

  try {
    reservedCode = await reserveAvailableCode(gameId, uid);
  } catch (error: unknown) {
    if (error instanceof CreateGameError) {
      throw error;
    }

    throw new CreateGameError("persistence-failed", error);
  }

  const { code, reservation } = reservedCode;

  try {
    await applyAtomicUpdate({
      [firebasePaths.roomCode(code)]: gameId,
      [firebasePaths.gameHostUid(gameId)]: uid,
      [firebasePaths.gamePublic(gameId)]: createInitialPublicGame(code),
      [firebasePaths.openRoom(code)]: { name, createdAt: serverTimestamp() as unknown as number },
    });
  } catch (error: unknown) {
    try {
      await releaseRoomCodeReservation(code, reservation);
    } catch {
      // Cleanup is best-effort; another UID cannot finalize this reservation.
    }

    throw new CreateGameError("persistence-failed", error);
  }

  // Separado da criação: a regra de settings só aceita escrita com a sala já no lobby.
  const preferences = hostPreferencesUpdate(gameId);
  if (preferences) {
    try {
      await applyAtomicUpdate(preferences);
    } catch {
      // A sala já existe; sem as preferências ela só começa com os padrões.
    }
  }

  return { code, gameId };
}
