import type { ArtifactRef } from "./schemas.ts";
import type { MediaActionError } from "./ledger.ts";

export type MediaActionResultStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "unknown";

export interface MediaActionResult {
  actionId: string;
  status: MediaActionResultStatus;
  artifacts: ArtifactRef[];
  attempt?: number;
  error?: MediaActionError;
  note?: string;
}
