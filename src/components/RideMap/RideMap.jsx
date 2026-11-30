// components/RideMap/RideMap.jsx
// Route preview for a ride card / detail — keyless (OpenStreetMap via OSMMap).
// Draws the REAL road route through From → stops → To. The geometry comes from
// our server (/api/route-path, cached) with a direct-from-browser OSRM fallback,
// so a slow/failing server on mobile can't leave the map without a line; a
// straight connector is the final fallback so a line ALWAYS shows. Distance /
// duration come from /api/route. Expects `ride` with fromLat/fromLon/toLat/toLon
// (+ optional stops[]). The expand/fullscreen here is provided by MapModal, so
// OSMMap's own fullscreen button is hidden (showFullscreen={false}).

import { useEffect, useState } from "react";
import axios from "axios";
import OSMMap from "../OSMMap/OSMMap";
import { osrmRouteLine } from "../../utils/osrm";
import "./RideMap.css";

const API_BASE = import.meta.env.VITE_APP_URL || "https://travelmate-backend-dzpq.onrender.com";
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
// Plausible India bounds.
const inIndia = (la, lo) => la != null && lo != null && la >= 6 && la <= 37 && lo >= 68 && lo <= 98;
// Return a valid {lat,lon} in India, auto-correcting lat/lon that were stored
// swapped (a common data issue that otherwise sends the line into the sea or
// makes the preview look unavailable). null when the point can't be salvaged.
const fixCoord = (la, lo) => {
  la = num(la); lo = num(lo);
  if (inIndia(la, lo)) return { lat: la, lon: lo };
  if (inIndia(lo, la)) return { lat: lo, lon: la }; // swapped → correct it
  return null;
};

export default function RideMap({ ride, interactive = false }) {
  const fromPt = fixCoord(ride?.fromLat, ride?.fromLon);
  const toPt = fixCoord(ride?.toLat, ride?.toLon);
  const haveCoords = !!fromPt && !!toPt;

  const [line, setLine] = useState(null);
  const [info, setInfo] = useState({ distance: ride?.distance || "", duration: ride?.duration || "" });

  // Valid stop points in travel order (swapped coords auto-corrected).
  const stops = Array.isArray(ride?.stops)
    ? ride.stops
        .map((s) => ({ ...fixCoord(s?.lat, s?.lon), title: (s && s.name) || "" }))
        .filter((s) => s.lat != null && s.lon != null)
    : [];

  const points = haveCoords
    ? [
        { lat: fromPt.lat, lon: fromPt.lon, label: "A", color: "#22c55e", title: ride?.from || "Start" },
        ...stops.map((s) => ({ ...s, color: "#7c3aed" })),
        { lat: toPt.lat, lon: toPt.lon, label: "B", color: "#ef4444", title: ride?.to || "Destination" },
      ]
    : [];

  // Key so the routing effect only re-runs when the actual coordinates change.
  const ptsKey = JSON.stringify(points.map((p) => [p.lat, p.lon]));

  useEffect(() => {
    if (!haveCoords) return;
    let cancelled = false;

    // Drop consecutive near-identical points (OSRM rejects repeated waypoints).
    const deduped = [];
    for (const p of points) {
      const prev = deduped[deduped.length - 1];
      if (prev && Math.abs(prev.lat - p.lat) < 0.0005 && Math.abs(prev.lon - p.lon) < 0.0005) continue;
      deduped.push(p);
    }
    const pathPoints = deduped.map((p) => ({ lat: p.lat, lon: p.lon }));
    const straight = deduped.map((p) => [p.lat, p.lon]);

    (async () => {
      // Road geometry through ALL points — server + client at once, first valid
      // road route wins; straight connector only if both fail.
      const serverRoad = axios
        .post(`${API_BASE}/api/route-path`, { points: pathPoints }, { timeout: 15000 })
        .then(({ data }) =>
          data && Array.isArray(data.geometry) && data.geometry.length > 1
            ? data.geometry.map((c) => [c[1], c[0]])
            : null
        )
        .catch(() => null);
      const clientRoad = osrmRouteLine(pathPoints).catch(() => null);

      let road = await serverRoad;
      if (!road) road = await clientRoad;
      if (cancelled) return;
      setLine(road && road.length > 1 ? road : straight);
    })();

    // Distance / duration overlay (from → to) — independent of the line.
    axios
      .get(`${API_BASE}/api/route`, {
        params: { fromLat: fromPt.lat, fromLng: fromPt.lon, toLat: toPt.lat, toLng: toPt.lon },
        timeout: 9000,
      })
      .then(({ data }) => {
        if (cancelled || !data) return;
        if (data.distance || data.duration) {
          setInfo({ distance: data.distance || "", duration: data.duration || "" });
        }
      })
      .catch(() => {});

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [haveCoords, ptsKey]);

  if (!haveCoords) {
    return (
      <div className="ridemap ridemap--empty">
        <div className="ridemap__empty-text">Route preview unavailable</div>
      </div>
    );
  }

  return (
    <div className="ridemap">
      <OSMMap
        points={points}
        line={line}
        height="100%"
        interactive={interactive}
        lineColor="#FFD93D"
        connectPoints={false}
        showFullscreen={false}
      />
      {(info.distance || info.duration) && (
        <div className="ridemap__info">
          {info.distance && (
            <span className="ridemap__info-item"><span className="ridemap__info-icon">📍</span>{info.distance}</span>
          )}
          {info.duration && (
            <span className="ridemap__info-item"><span className="ridemap__info-icon">⏱</span>{info.duration}</span>
          )}
        </div>
      )}
    </div>
  );
}
