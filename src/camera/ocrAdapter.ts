import { Platform } from 'react-native';
import {
  mapMlKitResultToCandidates,
  normalizeMlKitBox,
  type FrameSize,
  type MlKitTextResult,
} from '@/src/anpr/ocrMapper';

export { mapMlKitResultToCandidates, normalizeMlKitBox };
export type { FrameSize, MlKitTextResult };

/**
 * Checks whether the native VisionCamera v5 + ML Kit Nitro modules are linked
 * in the current runtime (false on web, Expo Go, or unsupported builds).
 */
export function isNativeCameraAvailable(): boolean {
  if (Platform.OS === 'web') return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const visionCamera = require('react-native-vision-camera');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mlkit = require('react-native-vision-camera-mlkit');

    if (
      typeof visionCamera?.Camera === 'undefined' ||
      typeof visionCamera?.useCameraDevice !== 'function' ||
      typeof mlkit?.useTextRecognition !== 'function'
    ) {
      return false;
    }

    if (typeof mlkit?.isFeatureAvailable === 'function') {
      return Boolean(mlkit.isFeatureAvailable('TextRecognition'));
    }
    return true;
  } catch {
    return false;
  }
}
