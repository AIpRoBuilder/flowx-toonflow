import type { ToolFiles } from "@toonflow/tools-scaffold/runtime";
import type { GeneratedMedia } from "@toonflow/tools-scaffold/runtime";
import type { ArtifactRef } from "./schemas.ts";
import { normalizeWorkspacePath } from "./paths.ts";
import { BridgeError } from "./errors.ts";

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export function mimeMatchesMediaType(mimeType: string, mediaType: ArtifactRef["mediaType"]): boolean {
  const normalized = mimeType.toLowerCase();
  if (mediaType === "image") return normalized.startsWith("image/");
  if (mediaType === "video") return normalized.startsWith("video/");
  if (mediaType === "audio") return normalized.startsWith("audio/");
  if (mediaType === "text") return normalized.startsWith("text/");
  return normalized === "application/json" || normalized === "text/json" || normalized.endsWith("+json");
}

export async function statSize(files: ToolFiles, path: string): Promise<number> {
  const info = await files.stat(path);
  return Number(info.size);
}

export async function fileArtifact(
  files: ToolFiles,
  path: string,
  mimeType: string,
  mediaType: ArtifactRef["mediaType"],
  maxHashBytes: number,
): Promise<ArtifactRef> {
  const normalizedPath = normalizeWorkspacePath(path);
  if (!mimeMatchesMediaType(mimeType, mediaType)) {
    throw new BridgeError("INVALID_ARTIFACT_REF", `MIME type ${mimeType} does not match media type ${mediaType}`);
  }
  let sizeBytes: number;
  try {
    const info = await files.stat(normalizedPath);
    if (typeof info.isFile === "function" && !info.isFile()) {
      throw new BridgeError("INVALID_ARTIFACT_REF", `Artifact is not a file: ${normalizedPath}`);
    }
    sizeBytes = Number(info.size);
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    throw new BridgeError("INVALID_ARTIFACT_REF", `Artifact does not exist or cannot be read: ${normalizedPath}`, {
      cause: error, details: { path: normalizedPath },
    });
  }
  const ref: ArtifactRef = {
    provider: "toonflow",
    path: normalizedPath,
    mimeType,
    mediaType,
    sizeBytes,
  };
  if (maxHashBytes > 0 && sizeBytes <= maxHashBytes) {
    try {
      ref.sha256 = await sha256Bytes(await files.readFile(normalizedPath));
    } catch (error) {
      throw new BridgeError("INVALID_ARTIFACT_REF", `Artifact cannot be hashed: ${normalizedPath}`, {
        cause: error, details: { path: normalizedPath },
      });
    }
  }
  return ref;
}

export async function generatedMediaArtifact(
  files: ToolFiles,
  media: GeneratedMedia,
  maxHashBytes: number,
): Promise<ArtifactRef> {
  return fileArtifact(files, media.path, media.mimeType, media.mediaType, maxHashBytes);
}

export async function validateToonflowReference(files: ToolFiles, ref: ArtifactRef): Promise<void> {
  if (ref.provider !== "toonflow") {
    throw new BridgeError(
      "INVALID_ARTIFACT_REF",
      `Media references must be owned by Toonflow; ${ref.provider} paths are not shared with the Toonflow workspace`,
      { details: { provider: ref.provider, path: ref.path } },
    );
  }
  if (!mimeMatchesMediaType(ref.mimeType, ref.mediaType)) {
    throw new BridgeError("INVALID_ARTIFACT_REF", `MIME type ${ref.mimeType} does not match ${ref.mediaType}`, {
      details: { path: ref.path },
    });
  }
  try {
    const info = await files.stat(ref.path);
    if (typeof info.isFile === "function" && !info.isFile()) {
      throw new BridgeError("INVALID_ARTIFACT_REF", `Reference is not a file: ${ref.path}`);
    }
  } catch (error) {
    if (error instanceof BridgeError) throw error;
    throw new BridgeError("INVALID_ARTIFACT_REF", `Reference does not exist in the Toonflow workspace: ${ref.path}`, {
      cause: error, details: { path: ref.path },
    });
  }
}

export function ensureWithinRoot(directory: string, root: string): string {
  const normalizedDirectory = normalizeWorkspacePath(directory);
  const normalizedRoot = normalizeWorkspacePath(root);
  if (normalizedDirectory !== normalizedRoot && !normalizedDirectory.startsWith(`${normalizedRoot}/`)) {
    throw new BridgeError(
      "WORKSPACE_PATH_DENIED",
      `Output directory ${normalizedDirectory} is outside the configured output root ${normalizedRoot}`,
      { details: { outputDirectory: normalizedDirectory, outputRoot: normalizedRoot } },
    );
  }
  return normalizedDirectory;
}

export async function readTextCapped(files: ToolFiles, path: string, maxBytes: number): Promise<{ text: string; truncated: boolean }> {
  const size = await statSize(files, path);
  const limit = Math.max(0, maxBytes);
  if (size > limit) {
    if (limit === 0) return { text: "", truncated: true };
    const bytes = await files.readFile(path, false, { maxBytes: limit });
    return { text: new TextDecoder().decode(bytes), truncated: true };
  }
  const bytes = await files.readFile(path);
  return { text: new TextDecoder().decode(bytes), truncated: false };
}

export function inlineTextMediaType(mimeType: string): "text" | "json" {
  return mimeType.toLowerCase() === "application/json" || mimeType.toLowerCase().endsWith("+json") ? "json" : "text";
}
