import * as Location from 'expo-location';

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

let subscription: Location.LocationSubscription | null = null;
let listeners = new Set<(snapshot: LocationSnapshot) => void>();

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
  if (subscription) {
    return latestSnapshot.hasPermission;
  }

  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    const granted = status === Location.PermissionStatus.GRANTED;
    latestSnapshot = { ...latestSnapshot, hasPermission: granted };
    notifyListeners();

    if (!granted) return false;

    const last = await Location.getLastKnownPositionAsync();
    if (last) {
      latestSnapshot = {
        latitude: last.coords.latitude,
        longitude: last.coords.longitude,
        speedKmh:
          last.coords.speed !== null && last.coords.speed >= 0
            ? Math.round(last.coords.speed * 3.6)
            : null,
        hasPermission: true,
        updatedAt: last.timestamp,
      };
      notifyListeners();
    }

    subscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.Balanced,
        timeInterval: 2000,
        distanceInterval: 5,
      },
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
      }
    );

    return true;
  } catch (err) {
    console.warn('[locationService] GPS-fel:', err);
    return false;
  }
}

export function stopLocationWatcher(): void {
  if (subscription) {
    subscription.remove();
    subscription = null;
  }
}
