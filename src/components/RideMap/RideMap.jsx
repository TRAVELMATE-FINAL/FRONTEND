// components/RideMap/RideMap.jsx
// Route preview for a ride card / detail — keyless (OpenStreetMap via OSMMap).
// Draws the REAL road route through From → stops → To.
//
// Coordinates are resolved robustly so the preview is almost never "unavailable":
//   1. use the stored lat/lon when they're a valid India point,
//   2. auto-correct lat/lon that were saved SWAPPED,
//   3. otherwise GEOCODE the place name via our server (/api/geocode), cached.
// The road geometry comes from our server (/api/route-path, cached) with a
// direct-from-browser OSRM fallback and a straight connector as a last resort,
// so a line always shows. The expand/fullscreen here is provided by MapModal, so
// OSMMap's own fullscreen button is hidden (showFullscreen={false}).

import { useEffect, useState } from "react";
import axios from "axios";
import OSMMap from "../OSMMap/OSMMap";
import { osrmRouteLine } from "../../utils/osrm";
import "./RideMap.css";

const API_BASE = import.meta.env.VITE_APP_URL || "https://travelmate-backend-dzpq.onrender.com";
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
const inIndia = (la, lo) => la != null && lo != null && la >= 6 && la <= 37 && lo >= 68 && lo <= 98;

// Valid {lat,lon} in India, auto-correcting swapped lat/lon. null if unusable.
const fixCoord = (la, lo) => {
  la = num(la); lo = num(lo);
  if (inIndia(la, lo)) return { lat: la, lon: lo };
  if (inIndia(lo, la)) return { lat: lo, lon: la };
  return null;
};

// ── Geocode cache (memory + localStorage) so a place name is looked up once. ──
const geoMem = new Map();
function geoGet(name) {
  const k = "vgeo:" + String(name).toLowerCase();
  if (geoMem.has(k)) return geoMem.get(k);
  try { const r = localStorage.getItem(k); if (r) { const v = JSON.parse(r); geoMem.set(k, v); return v; } } catch {}
  return undefined;
}
function geoSet(name, v) {
  const k = "vgeo:" + String(name).toLowerCase();
  geoMem.set(k, v);
  try { localStorage.setItem(k, JSON.stringify(v)); } catch {}
}
async function geocodeName(name) {
  if (!name) return null;
  const cached = geoGet(name);
  if (cached) return cached; // only reuse a SUCCESSFUL lookup; retry on misses
  try {
    const { data } = await axios.get(`${API_BASE}/api/geocode`, {
      params: { q: `${name}, Chennai, Tamil Nadu, India` }, timeout: 9000,
    });
    const v = inIndia(num(data?.lat), num(data?.lon)) ? { lat: num(data.lat), lon: num(data.lon) } : null;
    if (v) geoSet(name, v); // cache only successes so transient misses can retry
    return v;
  } catch {
    return null; // transient — not cached, will retry next render
  }
}

export default function RideMap({ ride, interactive = false }) {
  const [points, setPoints] = useState([]);
  const [line, setLine] = useState(null);
  const [resolving, setResolving] = useState(true);
  const [info, setInfo] = useState({ distance: ride?.distance || "", duration: ride?.duration || "" });

  // Serialise the ride's route inputs so the effect only re-runs on a change.
  const rideKey = JSON.stringify({
    f: [ride?.from, ride?.fromLat, ride?.fromLon],
    t: [ride?.to, ride?.toLat, ride?.toLon],
    s: (ride?.stops || []).map((s) => [s?.name, s?.lat, s?.lon]),
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setResolving(true);

      // Ordered sequence with names + (optional) stored coords.
      const seq = [
        { name: ride?.from, lat: ride?.fromLat, lon: ride?.fromLon, color: "#22c55e", label: "A", title: ride?.from || "Start" },
        ...((ride?.stops || []).map((s) => ({ name: s?.name, lat: s?.lat, lon: s?.lon, color: "#7c3aed", title: (s && s.name) || "" }))),
        { name: ride?.to, lat: ride?.toLat, lon: ride?.toLon, color: "#ef4444", label: "B", title: ride?.to || "Destination" },
      ].filter((p) => p.name || (num(p.lat) != null && num(p.lon) != null));

      const resolved = [];
      for (const p of seq) {
        let pt = fixCoord(p.lat, p.lon);
        if (!pt && p.name) pt = await geocodeName(p.name); // cached; sequential
        if (pt) resolved.push({ ...p, lat: pt.lat, lon: pt.lon });
      }
      if (cancelled) return;

      // Drop consecutive near-identical points (OSRM rejects repeated waypoints).
      const deduped = [];
      for (const p of resolved) {
        const prev = deduped[deduped.length - 1];
        if (prev && Math.abs(prev.lat - p.lat) < 0.0005 && Math.abs(prev.lon - p.lon) < 0.0005) continue;
        deduped.push(p);
      }
      setPoints(deduped);
      setResolving(false);

      if (deduped.length >= 2) {
        const pathPoints = deduped.map((p) => ({ lat: p.lat, lon: p.lon }));
        const straight = deduped.map((p) => [p.lat, p.lon]);

        // Draw a straight connector IMMEDIATELY so a line is always visible
        // without waiting on routing (which can take seconds or time out). The
        // road geometry below replaces it as soon as it arrives.
        setLine(straight);

        const serverRoad = axios
          .post(`${API_BASE}/api/route-path`, { points: pathPoints }, { timeout: 12000 })
          .then(({ data }) =>
            data && Array.isArray(data.geometry) && data.geometry.length > 1
              ? data.geometry.map((c) => [c[1], c[0]])
              : null
          )
          .catch(() => null);
        const clientRoad = osrmRouteLine(pathPoints).catch(() => null);

        let road = await serverRoad;
        if (!road) road = await clientRoad;
        if (cancelled || !road || road.length < 2) return; // keep the straight line
        setLine(road);

        // Distance / duration overlay (first → last).
        const a = deduped[0], b = deduped[deduped.length - 1];
        axios
          .get(`${API_BASE}/api/route`, {
            params: { fromLat: a.lat, fromLng: a.lon, toLat: b.lat, toLng: b.lon },
            timeout: 9000,
          })
          .then(({ data }) => {
            if (cancelled || !data) return;
            if (data.distance || data.duration) setInfo({ distance: data.distance || "", duration: data.duration || "" });
          })
          .catch(() => {});
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideKey]);

  if (!resolving && points.length < 2) {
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
        lineColor="#4f46e5"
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
