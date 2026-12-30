import type { NormalizedBox } from '@/src/anpr/types';

/**
 * On web, thumbnails are already compact JPEG data URLs produced by canvas
 * inside CameraViewport.web.tsx and stored inline in localStorage.
 */
export async function savePlateImage(
  sourceUri: string,
  _options?: {
    box?: NormalizedBox;
    sourceWidth?: number;
    sourceHeight?: number;
  }
): Promise<string | null> {
  if (sourceUri && sourceUri.startsWith('data:image/')) {
    return sourceUri;
  }
  return null;
}

export async function deletePlateImage(_uri?: string | null): Promise<void> {
  // No filesystem cleanup needed on web
}

export async function clearAllPlateImages(): Promise<void> {
  // No filesystem cleanup needed on web
}
