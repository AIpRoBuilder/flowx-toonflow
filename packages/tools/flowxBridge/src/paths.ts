const SCHEME_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const DRIVE_PATTERN = /^[A-Za-z]:/;
const CONTROL_PATTERN = /[\u0000-\u001F]/;

/**
 * Normalize and validate a provider-workspace-relative path.
 *
 * Rejected: absolute paths, Windows drive paths, URL schemes, backslashes,
 * control characters, empty segments, "." segments and ".." traversal.
 */
export function normalizeWorkspacePath(value: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("path must be a non-empty string");
  if (CONTROL_PATTERN.test(value)) throw new Error("path must not contain control characters");
  if (value.includes("\\")) throw new Error("path must use forward slashes");
  if (value.startsWith("/")) throw new Error("path must be workspace-relative");
  if (DRIVE_PATTERN.test(value)) throw new Error("path must be workspace-relative");
  if (SCHEME_PATTERN.test(value)) throw new Error("path must not be a URL or scheme reference");
  const parts = value.split("/");
  if (parts.some(part => part === "" || part === "." || part === "..")) {
    throw new Error("path must not contain empty, '.' or '..' segments");
  }
  return parts.join("/");
}

export function joinWorkspacePath(...parts: string[]): string {
  return normalizeWorkspacePath(parts.filter(part => part.length > 0).join("/"));
}

/** A short deterministic FNV-1a hash used only for registry file names. */
export function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function sanitizeFileSegment(value: string, fallback = "item"): string {
  const cleaned = value.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+|[._-]+$/g, "").slice(0, 80);
  return cleaned || fallback;
}

export function actionLedgerPath(actionId: string): string {
  return joinWorkspacePath(".flowx", "media-actions", `${actionId}.json`);
}

export function projectionRegistryPath(canvasId: string): string {
  const name = `${sanitizeFileSegment(canvasId, "canvas")}-${shortHash(canvasId)}.json`;
  return joinWorkspacePath(".flowx", "projection-registry", name);
}

export function inlineArtifactPath(
  workflowId: string,
  runId: string,
  projectionId: string,
  extension: string,
): string {
  const safeExtension = extension.replace(/[^A-Za-z0-9]/g, "").slice(0, 8) || "txt";
  return joinWorkspacePath(
    ".flowx",
    "artifacts",
    sanitizeFileSegment(workflowId, "workflow"),
    sanitizeFileSegment(runId, "run"),
    `${sanitizeFileSegment(projectionId, "artifact")}.${safeExtension}`,
  );
}

export function extensionForMime(mimeType: string): string {
  const normalized = mimeType.toLowerCase();
  if (normalized === "application/json") return "json";
  if (normalized === "text/markdown") return "md";
  if (normalized === "text/csv") return "csv";
  if (normalized === "text/html") return "html";
  if (normalized === "text/plain") return "txt";
  const subtype = normalized.split("/")[1]?.split("+")[0] ?? "";
  return subtype.replace(/[^a-z0-9]/g, "").slice(0, 8) || "bin";
}
