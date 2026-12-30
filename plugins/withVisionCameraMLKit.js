const {
  createRunOncePlugin,
  withPodfile,
  withProjectBuildGradle,
} = require('expo/config-plugins');
const MLKIT_FEATURE_KEYS = [
  'textRecognition',
  'textRecognitionChinese',
  'textRecognitionDevanagari',
  'textRecognitionJapanese',
  'textRecognitionKorean',
  'faceDetection',
  'faceMeshDetection',
  'poseDetection',
  'poseDetectionAccurate',
  'selfieSegmentation',
  'subjectSegmentation',
  'documentScanner',
  'barcodeScanning',
  'imageLabeling',
  'objectDetection',
  'digitalInkRecognition',
];

const ANDROID_ONLY_KEYS = new Set([
  'faceMeshDetection',
  'subjectSegmentation',
  'documentScanner',
]);

function parseMLKitConfig(props = {}) {
  const unknownKeys = Object.keys(props).filter(
    (key) => !MLKIT_FEATURE_KEYS.includes(key)
  );
  if (unknownKeys.length > 0) {
    throw new Error(
      `withVisionCameraMLKit: unknown option(s) ${unknownKeys
        .map((key) => `"${key}"`)
        .join(', ')}.`
    );
  }
  const config = {};
  for (const key of MLKIT_FEATURE_KEYS) {
    if (props[key] !== undefined) config[key] = Boolean(props[key]);
  }
  return config;
}

const IOS_MARKER =
  '# react-native-vision-camera-mlkit selective ML Kit dependencies';
const ANDROID_MARKER =
  '// react-native-vision-camera-mlkit selective ML Kit dependencies';

function insertIOSConfig(contents, mlkitConfig) {
  if (contents.includes(IOS_MARKER)) return contents;

  const entries = Object.entries(mlkitConfig)
    .filter(([key]) => !ANDROID_ONLY_KEYS.has(key))
    .map(([key, value]) => `  '${key}' => ${value},`)
    .join('\n');

  const block = `${IOS_MARKER}\n$VisionCameraMLKit = {\n${entries}\n}\n`;
  const targetIndex = contents.search(/^target\s/m);
  if (targetIndex === -1) {
    throw new Error(
      'withVisionCameraMLKit: could not find a `target` block in ios/Podfile.'
    );
  }
  return (
    contents.slice(0, targetIndex) + block + '\n' + contents.slice(targetIndex)
  );
}

function insertAndroidConfig(contents, mlkitConfig, language) {
  if (language !== 'groovy') {
    throw new Error(
      'withVisionCameraMLKit: only Groovy android/build.gradle files are supported.'
    );
  }
  if (contents.includes(ANDROID_MARKER)) return contents;

  const entries = Object.entries(mlkitConfig)
    .map(([key, value]) => `    ${key}: ${value},`)
    .join('\n');

  const block = `${ANDROID_MARKER}\next["react-native-vision-camera-mlkit"] = [\n  mlkit: [\n${entries}\n  ]\n]\n`;
  return `${block}\n${contents}`;
}

/**
 * Local Expo SDK 58-compatible config plugin for react-native-vision-camera-mlkit.
 * Uses `expo/config-plugins` directly to avoid npm hoisting conflicts against the
 * library's optional `@expo/config-plugins@^57` peer dependency.
 */
const withVisionCameraMLKit = (config, props = {}) => {
  const mlkitConfig = parseMLKitConfig(props);

  config = withProjectBuildGradle(config, (modConfig) => {
    modConfig.modResults.contents = insertAndroidConfig(
      modConfig.modResults.contents,
      mlkitConfig,
      modConfig.modResults.language
    );
    return modConfig;
  });

  config = withPodfile(config, (modConfig) => {
    modConfig.modResults.contents = insertIOSConfig(
      modConfig.modResults.contents,
      mlkitConfig
    );
    return modConfig;
  });

  return config;
};

module.exports = createRunOncePlugin(
  withVisionCameraMLKit,
  'react-native-vision-camera-mlkit',
  '2.0.1'
);
