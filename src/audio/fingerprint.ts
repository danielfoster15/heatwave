/** A stable id for an audio file's contents, so the same song is stored only once. */
export async function fingerprint(data: ArrayBuffer, file: File): Promise<string> {
  try {
    if (globalThis.crypto?.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    /* fall through: insecure context */
  }
  return `f-${file.size}-${file.lastModified}-${file.name}`;
}
