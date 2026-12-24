export interface AttachableFile {
  extension: string;
}

/**
 * Pick the note the workspace should follow. The active note is authoritative
 * after a deferred leaf finishes loading; the opened file is only a fallback
 * while the workspace has no active file yet (for example during startup).
 */
export function chooseFollowFile<T extends AttachableFile>(active: T | null, opened: T): T | null {
  if (active?.extension === "md") return active;
  if (!active) return opened;
  return null;
}
