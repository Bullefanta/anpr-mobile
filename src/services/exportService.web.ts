import {
  formatDetectionsAsCsv,
  formatDetectionsAsJson,
} from '@/src/anpr/exportFormatter';
import type { PlateRecord } from '@/src/anpr/types';

export { formatDetectionsAsCsv, formatDetectionsAsJson };

function formatFileTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export async function exportDetections(
  records: PlateRecord[],
  format: 'csv' | 'json'
): Promise<{ uri: string; shared: boolean }> {
  const filename = `anpr-export-${formatFileTimestamp(new Date())}.${format}`;
  const mimeType = format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json';
  const content =
    format === 'csv'
      ? formatDetectionsAsCsv(records)
      : formatDetectionsAsJson(records);

  const blob = new Blob([content], { type: mimeType });

  // Prefer native iOS Safari share sheet when file sharing is supported
  if (
    typeof navigator !== 'undefined' &&
    typeof File !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      const file = new File([blob], filename, { type: mimeType });
      const canShareFiles =
        typeof navigator.canShare === 'function'
          ? navigator.canShare({ files: [file] })
          : false;
      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: `ANPR-historik (${format.toUpperCase()})`,
        });
        return { uri: filename, shared: true };
      }
    } catch {
      // User canceled or share unsupported; fall back to download
    }
  }

  // Browser download fallback
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { uri: filename, shared: true };
}
