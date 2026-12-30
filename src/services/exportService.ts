import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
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
  const content =
    format === 'csv'
      ? formatDetectionsAsCsv(records)
      : formatDetectionsAsJson(records);

  const file = new File(Paths.cache, filename);
  if (file.exists) {
    file.delete();
  }
  file.create({ intermediates: true });
  file.writeSync(content);

  const canShare = await Sharing.isAvailableAsync();
  if (canShare) {
    await Sharing.shareAsync(file.uri, {
      mimeType: format === 'csv' ? 'text/csv' : 'application/json',
      dialogTitle: `Exportera ANPR-historik (${format.toUpperCase()})`,
      UTI: format === 'csv' ? 'public.comma-separated-values-text' : 'public.json',
    });
    return { uri: file.uri, shared: true };
  }

  return { uri: file.uri, shared: false };
}
