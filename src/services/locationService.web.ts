export interface LocationSnapshot {
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  hasPermission: boolean;
  updatedAt: number | null;
}

let latestSnapshot: LocationSnapshot = {
  latitude: null,
  longitude: null,
  speedKmh: null,
  hasPermission: false,
  updatedAt: null,
};

let watchId: number | null = null;
const listeners = new Set<(snapshot: LocationSnapshot) => void>();

function notifyListeners(): void {
  const copy = { ...latestSnapshot };
  for (const listener of listeners) {
    listener(copy);
  }
}

export function getLatestLocation(): LocationSnapshot {
  return { ...latestSnapshot };
}

export function subscribeLocation(
  listener: (snapshot: LocationSnapshot) => void
): () => void {
  listeners.add(listener);
  listener({ ...latestSnapshot });
  return () => {
    listeners.delete(listener);
  };
}

export async function startLocationWatcher(): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !('geolocation' in navigator)
  ) {
    return false;
  }
  if (watchId !== null) {
    return latestSnapshot.hasPermission;
  }

  try {
    watchId = navigator.geolocation.watchPosition(
      (position) => {
        latestSnapshot = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          speedKmh:
            position.coords.speed !== null && position.coords.speed >= 0
              ? Math.round(position.coords.speed * 3.6)
              : null,
          hasPermission: true,
          updatedAt: position.timestamp,
        };
        notifyListeners();
      },
      () => {
        latestSnapshot = { ...latestSnapshot, hasPermission: false };
        notifyListeners();
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 10000,
      }
    );
    return true;
  } catch {
    return false;
  }
}

export function stopLocationWatcher(): void {
  if (
    watchId !== null &&
    typeof navigator !== 'undefined' &&
    'geolocation' in navigator
  ) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
}
