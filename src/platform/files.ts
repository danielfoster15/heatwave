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

/** Whether this device can hand a file straight to other apps or nearby devices (the share sheet, AirDrop…). */
export function canShareFile(file: File): boolean {
  try {
    return typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareFile(file: File): Promise<void> {
  try {
    await navigator.share({ files: [file], title: file.name });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return; // closed the share sheet
    throw err;
  }
}
