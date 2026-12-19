const EARTH_RADIUS_KM = 6371;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  if (
    !Number.isFinite(lat1) || !Number.isFinite(lon1) ||
    !Number.isFinite(lat2) || !Number.isFinite(lon2)
  ) {
    return null;
  }
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Pluggable Maps / Distance / ETA provider.
 * Uses Haversine formula accurately until Google Maps or Mapbox API key is supplied.
 */
export function createMapsProvider(config) {
  return {
    name: config.maps.provider,

    estimateDistanceAndEta({ originLat, originLng, destLat, destLng, prepTimeMin = 25, avgSpeedKmh = 25 }) {
      const distanceKm = haversineKm(originLat, originLng, destLat, destLng);
      if (distanceKm === null) {
        return { distanceKm: null, transitMin: 20, totalEtaMin: prepTimeMin + 20 };
      }
      const roadFactor = 1.25;
      const roadKm = distanceKm * roadFactor;
      const transitMin = Math.max(8, Math.ceil((roadKm / Math.max(5, avgSpeedKmh)) * 60));
      return {
        distanceKm,
        transitMin,
        totalEtaMin: prepTimeMin + transitMin,
      };
    },
  };
}
