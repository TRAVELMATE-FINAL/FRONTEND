// utils/osrm.js
// Client-side road routing via OSRM (OpenStreetMap-based). The FOSSGIS OSRM
// instance (routing.openstreetmap.de) is public, keyless and CORS-enabled, so
// the browser can call it directly. This is used as a fallback when our own
// server can't reach a routing engine — so the map shows the ACTUAL road route
// through every stop regardless of server-side reachability. Returns the road
// geometry as [[lat, lon], ...] (ready for Leaflet) or null.

import axios from "axios";

const HOSTS = [
  "https://routing.openstreetmap.de/routed-car",
  "https://router.project-osrm.org",
];

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

// points: [{ lat, lon }, ... in travel order]. Draws a driving route THROUGH
// every point (From → stops → To), following real roads.
export async function osrmRouteLine(points) {
  const valid = (points || [])
    .map((p) => ({ lat: num(p.lat), lon: num(p.lon) }))
    .filter((p) => p.lat != null && p.lon != null)
    .slice(0, 25);
  if (valid.length < 2) return null;

  const coords = valid.map((p) => `${p.lon},${p.lat}`).join(";");
  for (const h of HOSTS) {
    try {
      const { data } = await axios.get(
        `${h}/route/v1/driving/${coords}?overview=full&geometries=geojson`,
        { timeout: 15000 }
      );
      if (data && data.code === "Ok" && data.routes && data.routes[0] &&
          data.routes[0].geometry && Array.isArray(data.routes[0].geometry.coordinates)) {
        // GeoJSON is [lon, lat] → Leaflet wants [lat, lon].
        return data.routes[0].geometry.coordinates.map((c) => [c[1], c[0]]);
      }
      // eslint-disable-next-line no-console
      console.warn("[osrm] host returned no route:", h, data && data.code);
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn("[osrm] host failed (CORS/network/down):", h, e && e.message);
    }
  }
  return null;
}
