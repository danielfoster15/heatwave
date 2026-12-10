import type { ExportFormat } from '../worker/protocol';

/**
 * How a finished set leaves the app. This is the plain-browser version: a normal download.
 * Other hosts (e.g. a Capacitor build for Android/iOS, which would use the share sheet or
 * Filesystem plugin) provide their own module with the same exports.
 */

/** Formats this platform can hand to the user. */
export const exportFormats: readonly ExportFormat[] = ['wav', 'mp3'];

export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
