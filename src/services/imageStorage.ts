import { Directory, File, Paths } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import type { NormalizedBox } from '@/src/anpr/types';

function getPlatesDir(): Directory {
  const dir = new Directory(Paths.document, 'plates');
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

/**
 * Crops (when bounding box and source dimensions are known), resizes to max
 * 640px wide, and stores the plate image in the persistent `plates/` directory.
 */
export async function savePlateImage(
  sourceUri: string,
  options?: {
    box?: NormalizedBox;
    sourceWidth?: number;
    sourceHeight?: number;
  }
): Promise<string | null> {
  try {
    const normalizedSource = sourceUri.startsWith('file://')
      ? sourceUri
      : `file://${sourceUri}`;

    const actions: ImageManipulator.Action[] = [];

    if (
      options?.box &&
      options.sourceWidth &&
      options.sourceHeight &&
      options.sourceWidth > 0 &&
      options.sourceHeight > 0
    ) {
      const { box, sourceWidth, sourceHeight } = options;
      const padX = box.width * 0.3;
      const padY = box.height * 0.65;

      const xNorm = Math.max(0, box.x - padX);
      const yNorm = Math.max(0, box.y - padY);
      const rightNorm = Math.min(1, box.x + box.width + padX);
      const bottomNorm = Math.min(1, box.y + box.height + padY);

      const originX = Math.floor(xNorm * sourceWidth);
      const originY = Math.floor(yNorm * sourceHeight);
      const width = Math.max(16, Math.floor((rightNorm - xNorm) * sourceWidth));
      const height = Math.max(16, Math.floor((bottomNorm - yNorm) * sourceHeight));

      if (
        originX + width <= sourceWidth &&
        originY + height <= sourceHeight
      ) {
        actions.push({ crop: { originX, originY, width, height } });
      }
    }

    actions.push({ resize: { width: 640 } });

    const manipulated = await ImageManipulator.manipulateAsync(
      normalizedSource,
      actions,
      { compress: 0.78, format: ImageManipulator.SaveFormat.JPEG }
    );

    const dir = getPlatesDir();
    const filename = `plate-${Date.now()}-${Math.floor(Math.random() * 10000)}.jpg`;
    const tempFile = new File(manipulated.uri);
    const destFile = new File(dir, filename);
    tempFile.copySync(destFile);

    try {
      tempFile.delete();
    } catch {
      // Cache cleanup is best-effort
    }

    return destFile.uri;
  } catch (err) {
    console.warn('[imageStorage] Kunde inte spara skyltbild:', err);
    return null;
  }
}

export async function deletePlateImage(uri?: string | null): Promise<void> {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore missing files
  }
}

export async function clearAllPlateImages(): Promise<void> {
  try {
    const dir = new Directory(Paths.document, 'plates');
    if (dir.exists) {
      dir.delete();
    }
  } catch {
    // Ignore cleanup errors
  }
}
