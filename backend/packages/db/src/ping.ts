// One cheap read that says "Firestore is answering", for GET /v1/health/ready.
// It must fail rather than hang: the Admin SDK retries a dead connection for
// far longer than a health probe is willing to wait.

import type { Firestore } from "firebase-admin/firestore";

export async function pingDb(db: Firestore, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Firestore did not answer within ${timeoutMs}ms`)), timeoutMs);
  });
  try {
    // The doc need not exist: a miss still proves the round trip.
    await Promise.race([db.collection("systemHealth").doc("ready").get(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
