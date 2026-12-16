// pages/BusRoutePage.jsx
// Standalone "Bus Route Details — search by bus number" screen. Completely
// separate from the ride-posting / booking workflows. Looks up an
// admin-verified route (never generated/assumed) and shows it in travel order
// with a Google map (start/end markers + sequence polyline).

import { useState, useRef, useEffect } from "react";
import axios from "axios";
import { useNavigate } from "react-router-dom";
import Header from "../components/Header/Header.jsx";
import Footer from "../components/Footer/Footer.jsx";
import BusRouteMap from "../components/BusRouteMap/BusRouteMap.jsx";
import BusStopSelect from "../components/BusStopSelect/BusStopSelect.jsx";

const API_BASE =
  import.meta.env.VITE_APP_URL || "https://travelmate-backend-dzpq.onrender.com";

const normKey = (s) => String(s || "").toUpperCase().replace(/[\s-]+/g, "");

export default function BusRoutePage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState("number");       // "number" | "stop"
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [route, setRoute] = useState(null);         // the ROUTE currently displayed
  const [baseBus, setBaseBus] = useState("");       // the bus the user originally searched
  const [baseStopKeys, setBaseStopKeys] = useState(null); // Set of normalised stop keys of the base route
  const [related, setRelated] = useState([]);       // other buses sharing this route
  const [stopResults, setStopResults] = useState(null); // by-stop search results
  const [nearby, setNearby] = useState(null);       // [{ point, name, landmarks:[...] }] | null
  const [nearbyLoading, setNearbyLoading] = useState(false);
  // Find Ride — posted rides matching the displayed bus route (incl. partial segments)
  const [findRides, setFindRides] = useState(null); // null = not searched, [] = searched/none
  const [findLoading, setFindLoading] = useState(false);
  const [findError, setFindError] = useState("");
  const cacheRef = useRef(new Map());     // cache fetched routes this session

  const normStopKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const stopKeysOf = (r) =>
    new Set(
      [r.from, ...((r.stops || []).map((s) => s.name)), r.to]
        .filter(Boolean).map(normStopKey).filter(Boolean)
    );

  // ── Find Ride: posted rides travelling along the displayed bus route ──────
  // Calls the backend route-overlap matcher, which returns ACTIVE posted rides
  // (and active live rides) that cover a PORTION of this bus route in the same
  // direction — never generated/assumed, always from the real posted-rides DB.
  const findRidesForBus = async () => {
    const busNo = route?.busNumber || baseBus;
    if (!busNo) return;
    setFindError("");
    setFindLoading(true);
    setFindRides(null);
    try {
      const resp = await axios.get(
        `${API_BASE}/api/rides/for-bus/${encodeURIComponent(normKey(busNo))}`,
        { timeout: 12000 }
      );
      const list = Array.isArray(resp.data && resp.data.data) ? resp.data.data : [];
      setFindRides(list);
    } catch (err) {
      setFindRides([]);
      setFindError(
        (err && err.response && err.response.data && err.response.data.message) ||
        "Couldn’t load rides for this route. Please try again."
      );
    } finally {
      setFindLoading(false);
    }
  };

  // Load a bus route by number. `asBase` = true when it's the user's own search
  // (resets the comparison baseline + fetches related buses). Switching to a
  // related bus keeps the original baseline so we can show common/different stops.
  const loadBus = async (busNo, asBase) => {
    const key = normKey(busNo);
    if (!key) return;
    setError("");
    setLoading(true);
    setStopResults(null);
    try {
      let data = cacheRef.current.get(key);
      if (!data) {
        const resp = await axios.get(`${API_BASE}/api/bus-routes/${encodeURIComponent(key)}`, { timeout: 9000 });
        if (!(resp.data && resp.data.success && resp.data.data)) {
          setError(resp.data?.message || "No route found for this bus number.");
          setRoute(null);
          return;
        }
        data = resp.data.data;
        cacheRef.current.set(key, data);
      }
      setRoute(data);
      setFindRides(null);   // reset any previous Find-Ride results for the new route
      setFindError("");
      if (asBase) {
        setBaseBus(data.busNumber || busNo);
        setBaseStopKeys(stopKeysOf(data));
        // Fetch other buses that share this route.
        axios.get(`${API_BASE}/api/bus-routes/${encodeURIComponent(key)}/related`, { timeout: 12000 })
          .then(({ data: rd }) => setRelated(Array.isArray(rd?.data) ? rd.data : []))
          .catch(() => setRelated([]));
      }
    } catch (e) {
      if (e.response?.status === 404) {
        setError(e.response?.data?.message || `No route found for bus number "${String(busNo).trim()}".`);
      } else {
        setError("Couldn’t fetch the bus route. Please check your connection and try again.");
      }
      setRoute(null);
    } finally {
      setLoading(false);
    }
  };

  // Search all buses that pass through a given stop / area.
  const searchByStop = async (qArg) => {
    const q = String(qArg != null ? qArg : query).trim();
    setError("");
    if (q.length < 2) { setError("Enter at least 2 letters of a stop or area."); return; }
    setLoading(true);
    setStopResults(null);
    try {
      const { data } = await axios.get(`${API_BASE}/api/bus-routes/by-stop`, { params: { q }, timeout: 9000 });
      const list = Array.isArray(data?.data) ? data.data : [];
      setStopResults(list);
      if (!list.length) setError(`No Chennai city bus route passes through “${q}”. This searches bus routes only — to find a posted carpool ride to that area, use Find Ride.`);
    } catch (e) {
      setError("Couldn’t search by stop. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const search = () => (mode === "stop" ? searchByStop() : loadBus(query, true));

  // Ordered points (From → stops → To) with coordinates where available.
  const points = route
    ? [
        { name: route.from, lat: route.fromLat, lon: route.fromLon },
        ...((route.stops || []).map((s) => ({ name: s.name, lat: s.lat, lon: s.lon }))),
        { name: route.to, lat: route.toLat, lon: route.toLon },
      ].filter((p) => p.name)
    : [];

  // Fetch REAL nearby landmarks (OpenStreetMap) for the stops that have
  // coordinates — hospitals, colleges, railway/metro/bus stations, malls,
  // temples, attractions. Only verified OSM data, nothing generated.
  useEffect(() => {
    setNearby(null);
    if (!route) return;
    const withCoords = points.filter(
      (p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lon))
    );
    if (!withCoords.length) return;
    let cancelled = false;
    setNearbyLoading(true);
    axios
      .post(
        `${API_BASE}/api/bus-nearby`,
        { points: withCoords.map((p) => ({ lat: p.lat, lon: p.lon, name: p.name })) },
        { timeout: 25000 }
      )
      .then(({ data }) => { if (!cancelled) setNearby(Array.isArray(data?.nearby) ? data.nearby : []); })
      .catch(() => { if (!cancelled) setNearby([]); })
      .finally(() => { if (!cancelled) setNearbyLoading(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);

  const landmarksFor = (name) => {
    if (!Array.isArray(nearby)) return null;
    const hit = nearby.find((n) => String(n.name || "").toLowerCase() === String(name || "").toLowerCase());
    return hit ? hit.landmarks || [] : [];
  };

  return (
    <div style={{ minHeight: "100vh", background: "var(--tm-internal-bg, #f3f0fb)", display: "flex", flexDirection: "column" }}>
      <Header />
      <div style={{ flex: 1, width: "100%", maxWidth: 820, margin: "0 auto", padding: "20px 14px 48px", boxSizing: "border-box" }}>
        <h1 style={{ fontSize: 24, fontWeight: 800, color: "#1a1a2e", margin: "6px 0 4px" }}>Bus Route Details</h1>
        <p style={{ fontSize: 14, color: "#6b7280", margin: "0 0 14px" }}>
          Enter a bus number to see its full route — starting point, all stops and the destination.
        </p>

        {/* Prominent Chennai-only notice */}
        <div style={{
          display: "flex", alignItems: "center", gap: 10,
          background: "#fff7db", border: "1.5px solid #f5c518",
          color: "#8a6d00", borderRadius: 12, padding: "12px 16px",
          fontWeight: 800, fontSize: 14, letterSpacing: "0.02em",
          textTransform: "uppercase", marginBottom: 18, lineHeight: 1.35,
        }}>
          <span aria-hidden="true" style={{ fontSize: 18 }}>🚌</span>
          <span>Bus routes available only in Chennai</span>
        </div>

        {/* Search mode toggle: by bus number OR by stop/area */}
        <div style={{ display: "inline-flex", background: "#efeaf9", borderRadius: 999, padding: 4, marginBottom: 10 }}>
          {[["number", "By bus number"], ["stop", "By stop / area"]].map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => { setMode(m); setError(""); setStopResults(null); }}
              style={{
                border: "none", cursor: "pointer", fontFamily: "inherit",
                fontSize: 12.5, fontWeight: 800, padding: "7px 14px", borderRadius: 999,
                background: mode === m ? "#f5c518" : "transparent",
                color: mode === m ? "#1a1a2e" : "#6b7280",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Search */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-start" }}>
          {mode === "stop" ? (
            <BusStopSelect
              value={query}
              onChange={setQuery}
              onSelect={(name) => { setQuery(name); searchByStop(name); }}
              placeholder="Select or type a Chennai stop / area"
            />
          ) : (
            <input
              type="text"
              inputMode="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") search(); }}
              placeholder="Enter bus number (e.g. 138, TN 47 N)"
              style={{
                flex: "1 1 220px", minWidth: 0, height: 50, padding: "0 16px",
                border: "1px solid #e2e8f0", borderRadius: 12, fontSize: 16,
                background: "#fff", outline: "none", color: "#111827", boxSizing: "border-box",
              }}
            />
          )}
          <button
            type="button"
            onClick={search}
            disabled={loading}
            style={{
              height: 50, padding: "0 24px", border: "none", borderRadius: 12,
              background: "#f5c518", color: "#111", fontWeight: 800, fontSize: 15,
              cursor: loading ? "not-allowed" : "pointer", flex: "0 0 auto",
              boxShadow: "0 4px 12px rgba(245,197,24,0.3)",
            }}
          >
            {loading ? "Searching…" : "Search"}
          </button>
        </div>

        {/* By-stop results: all buses through the searched stop */}
        {stopResults && stopResults.length > 0 && (
          <div style={{ marginTop: 16, background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "14px 16px", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
            <div style={{ fontSize: 14, fontWeight: 800, color: "#111827", marginBottom: 10 }}>
              Buses passing through “{query.trim()}” ({stopResults.length})
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {stopResults.map((b, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => { setMode("number"); setQuery(b.busNumber); loadBus(b.busNumber, true); }}
                  style={{
                    textAlign: "left", cursor: "pointer", fontFamily: "inherit",
                    border: "1px solid #ece9fb", background: "#faf8ff", borderRadius: 12,
                    padding: "10px 12px", display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between",
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                    <span style={{ background: "#1a1a2e", color: "#fff", fontWeight: 800, fontSize: 13, padding: "4px 10px", borderRadius: 8 }}>
                      {b.busNumber}
                    </span>
                    <span style={{ fontSize: 13, color: "#374151", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {b.from} <span style={{ color: "#9ca3af" }}>→</span> {b.to}
                    </span>
                  </span>
                  <span style={{ color: "#7c3aed", fontWeight: 800, fontSize: 16, flexShrink: 0 }}>›</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Error */}
        {error && (
          <div style={{
            marginTop: 16, background: "#fef2f2", border: "1px solid #fecaca",
            color: "#b91c1c", borderRadius: 12, padding: "14px 16px", fontSize: 14, fontWeight: 600,
          }}>
            {error}
          </div>
        )}

        {/* Result */}
        {route && (
          <div style={{ marginTop: 18, display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Summary card */}
            <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "18px 18px", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
                <span style={{ background: "#1a1a2e", color: "#fff", fontWeight: 800, fontSize: 15, padding: "6px 12px", borderRadius: 10, letterSpacing: "0.5px" }}>
                  Bus {route.busNumber}
                </span>
                {route.operator && (
                  <span style={{ background: "#f3effe", color: "#7c3aed", fontWeight: 700, fontSize: 12, padding: "5px 10px", borderRadius: 999 }}>
                    {route.operator}
                  </span>
                )}
                <span style={{ color: "#9ca3af", fontSize: 12, fontWeight: 600 }}>{route.state || "Chennai"}</span>
              </div>

              <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 14px", fontSize: 14 }}>
                <div><span style={{ color: "#6b7280" }}>From: </span><strong style={{ color: "#166534" }}>{route.from}</strong></div>
                <div><span style={{ color: "#6b7280" }}>To: </span><strong style={{ color: "#991b1b" }}>{route.to}</strong></div>
              </div>
              {(route.stops || []).length > 0 && (
                <div style={{ marginTop: 8, fontSize: 13, color: "#4b5563" }}>
                  <span style={{ color: "#6b7280" }}>Via: </span>
                  {(route.stops || []).map((s) => s.name).join(" • ")}
                </div>
              )}
              {route.notes && (
                <div style={{ marginTop: 10, fontSize: 12.5, color: "#9ca3af" }}>ℹ {route.notes}</div>
              )}

              {/* Viewing a related bus — let the user go back to the one they searched. */}
              {baseBus && normKey(route.busNumber || "") !== normKey(baseBus || "") && (
                <div style={{ marginTop: 12, fontSize: 12.5, color: "#4338ca", background: "#eef2ff", border: "1px solid #c7d2fe", borderRadius: 10, padding: "8px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <span>Showing <strong>Bus {route.busNumber}</strong> — stops shared with Bus {baseBus} are marked <span style={{ color: "#166534", fontWeight: 800 }}>COMMON</span>.</span>
                  <button type="button" onClick={() => loadBus(baseBus, true)}
                    style={{ border: "none", background: "#1a1a4e", color: "#fff", borderRadius: 8, padding: "6px 12px", fontWeight: 700, fontSize: 12, cursor: "pointer" }}>
                    ← Back to Bus {baseBus}
                  </button>
                </div>
              )}
            </div>

            {/* Other buses on the same route (shared stops) */}
            {related.length > 0 && (
              <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "16px 18px", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: "#111827", marginBottom: 4 }}>
                  Other buses on the same route
                </div>
                <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 12 }}>
                  These buses share part of this route. Tap one to see its full route and which stops overlap.
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {related.map((b, i) => {
                    const isActive = normKey(b.busNumber) === normKey(route.busNumber || "");
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => loadBus(b.busNumber, false)}
                        style={{
                          textAlign: "left", cursor: "pointer", fontFamily: "inherit",
                          border: isActive ? "2px solid #7c3aed" : "1px solid #ece9fb",
                          background: isActive ? "#f5f3ff" : "#faf8ff", borderRadius: 12, padding: "10px 12px",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 10, justifyContent: "space-between" }}>
                          <span style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                            <span style={{ background: "#1a1a2e", color: "#fff", fontWeight: 800, fontSize: 13, padding: "4px 10px", borderRadius: 8 }}>{b.busNumber}</span>
                            <span style={{ fontSize: 12.5, color: "#374151", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {b.from} <span style={{ color: "#9ca3af" }}>→</span> {b.to}
                            </span>
                          </span>
                          <span style={{ fontSize: 11, fontWeight: 800, color: "#166534", background: "#dcfce7", borderRadius: 999, padding: "3px 9px", flexShrink: 0 }}>
                            {b.commonCount} common
                          </span>
                        </div>
                        {Array.isArray(b.commonStops) && b.commonStops.length > 0 && (
                          <div style={{ fontSize: 11.5, color: "#6b7280", marginTop: 6 }}>
                            Shared: {b.commonStops.slice(0, 6).join(" • ")}{b.commonStops.length > 6 ? " …" : ""}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Sequence (travel order) + nearby landmarks per stop */}
            <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "16px 18px", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 12, flexWrap: "wrap" }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: "#111827" }}>Complete route (in order)</div>
                {nearbyLoading && <span style={{ fontSize: 11.5, color: "#7c3aed", fontWeight: 600 }}>Loading nearby places…</span>}
              </div>
              <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {points.map((p, i) => {
                  const isStart = i === 0, isEnd = i === points.length - 1;
                  const dot = isStart ? "#22c55e" : isEnd ? "#ef4444" : "#7c3aed";
                  const lms = landmarksFor(p.name);
                  return (
                    <li key={i} style={{ display: "flex", alignItems: "flex-start", gap: 12, padding: "6px 0" }}>
                      <span style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0 }}>
                        <span style={{ width: 12, height: 12, borderRadius: "50%", background: dot, border: "2px solid #fff", boxShadow: "0 0 0 1px " + dot }} />
                        {!isEnd && <span style={{ width: 2, height: (lms && lms.length ? 40 : 22), background: "#d1d5db", marginTop: 2 }} />}
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <span style={{ fontSize: 14, color: "#1a1a2e", fontWeight: isStart || isEnd ? 700 : 500 }}>
                          {p.name}
                          {isStart && <span style={{ color: "#16a34a", fontSize: 11, fontWeight: 700, marginLeft: 6 }}>START</span>}
                          {isEnd && <span style={{ color: "#dc2626", fontSize: 11, fontWeight: 700, marginLeft: 6 }}>END</span>}
                          {/* When viewing a DIFFERENT bus than searched, mark common vs different stops. */}
                          {baseStopKeys && normKey(route.busNumber || "") !== normKey(baseBus || "") && (
                            baseStopKeys.has(normStopKey(p.name))
                              ? <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, color: "#166534", background: "#dcfce7", borderRadius: 999, padding: "2px 7px" }}>COMMON</span>
                              : <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 800, color: "#b45309", background: "#fef3c7", borderRadius: 999, padding: "2px 7px" }}>DIFFERENT</span>
                          )}
                        </span>
                        {/* Real nearby landmarks (OpenStreetMap) */}
                        {lms && lms.length > 0 && (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                            {lms.map((lm, j) => (
                              <span key={j} title={lm.category + (lm.dist ? ` · ${lm.dist} m` : "")}
                                style={{ fontSize: 11, color: "#4b5563", background: "#f5f3ff", border: "1px solid #ece9fb", borderRadius: 999, padding: "3px 9px", display: "inline-flex", alignItems: "center", gap: 4 }}>
                                <span style={{ color: "#7c3aed" }}>📍</span>{lm.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
              {Array.isArray(nearby) && !nearbyLoading && nearby.every((n) => !n.landmarks || !n.landmarks.length) && (
                <div style={{ fontSize: 11.5, color: "#9ca3af", marginTop: 10 }}>
                  Nearby landmarks aren’t available for this route yet.
                </div>
              )}
            </div>

            {/* Map */}
            <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "14px", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
              <div style={{ fontSize: 14, fontWeight: 800, color: "#111827", marginBottom: 10, padding: "0 4px" }}>Route map</div>
              <BusRouteMap route={route} />
            </div>

            {/* Travelling this route? — Find a Ride (match posted rides) or Post a Ride */}
            <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "16px 18px", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
              <div style={{ minWidth: 0, marginBottom: 12 }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: "#14163a" }}>Travelling this route?</div>
                <div style={{ fontSize: 12.5, color: "#6b7280", marginTop: 2 }}>Find a shared ride already going this way, or post your own.</div>
              </div>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={findRidesForBus}
                  disabled={findLoading}
                  style={{
                    flex: "1 1 180px", background: "#7c3aed", color: "#fff", border: "none",
                    borderRadius: 12, padding: "13px 18px", fontWeight: 800, fontSize: 14,
                    cursor: findLoading ? "default" : "pointer", opacity: findLoading ? 0.75 : 1,
                    boxShadow: "0 4px 12px rgba(124,58,237,0.28)",
                  }}
                >
                  {findLoading ? "Finding rides…" : "🔎 Find a Ride"}
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/post-ride")}
                  style={{
                    flex: "1 1 180px", background: "#f5c518", color: "#111", border: "none",
                    borderRadius: 12, padding: "13px 18px", fontWeight: 800, fontSize: 14,
                    cursor: "pointer", boxShadow: "0 4px 12px rgba(245,197,24,0.3)",
                  }}
                >
                  Post a Ride →
                </button>
              </div>
            </div>

            {/* Find Ride results — posted rides covering this bus route (incl. partial segments) */}
            {(findRides !== null || findLoading) && (
              <div style={{ display: "grid", gap: 12 }}>
                {findLoading && (
                  <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "18px", textAlign: "center", color: "#6b7280", fontSize: 14 }}>
                    Searching posted rides for this route…
                  </div>
                )}

                {!findLoading && findError && (
                  <div style={{ background: "#fff7f7", border: "1px solid #fecaca", borderRadius: 16, padding: "16px 18px", color: "#b91c1c", fontSize: 13.5 }}>
                    {findError}
                  </div>
                )}

                {!findLoading && !findError && findRides && findRides.length === 0 && (
                  <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "20px 18px", textAlign: "center", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
                    <div style={{ fontSize: 15, fontWeight: 800, color: "#14163a", marginBottom: 4 }}>No rides on this route yet</div>
                    <div style={{ fontSize: 13, color: "#6b7280", marginBottom: 14 }}>Be the first — post your ride and let others join along the way.</div>
                    <button
                      type="button"
                      onClick={() => navigate("/post-ride")}
                      style={{ background: "#f5c518", color: "#111", border: "none", borderRadius: 12, padding: "11px 20px", fontWeight: 800, fontSize: 14, cursor: "pointer" }}
                    >
                      Post a Ride →
                    </button>
                  </div>
                )}

                {!findLoading && !findError && findRides && findRides.length > 0 && (
                  <>
                    <div style={{ fontSize: 13.5, fontWeight: 800, color: "#14163a", padding: "0 2px" }}>
                      {findRides.length} ride{findRides.length > 1 ? "s" : ""} travelling this route
                    </div>
                    {findRides.map((r) => {
                      const live = !!r.isLive;
                      const seats = (typeof r.remainingSeats === "number" ? r.remainingSeats : r.seatsLeft) || 0;
                      const when = live ? (r.scheduledDate || "") : (r.date || "");
                      const atTime = live ? (r.departureTime || "") : (r.time || "");
                      const stops = (r.stops || []).map((s) => s.name).filter(Boolean);
                      return (
                        <div key={r._id} style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "16px 18px", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
                          {/* header: route + covered badge */}
                          <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 15, fontWeight: 800, color: "#14163a", lineHeight: 1.3 }}>
                                {r.from} <span style={{ color: "#7c3aed" }}>→</span> {r.to}
                              </div>
                              <div style={{ fontSize: 12.5, color: "#6b7280", marginTop: 3 }}>
                                {r.vehicle || "Vehicle"} · Verified Vooggly Rider
                              </div>
                            </div>
                            <span style={{ flexShrink: 0, display: "inline-flex", alignItems: "center", gap: 5, background: r.coversFullRoute ? "#ecfdf5" : "#f5f3ff", color: r.coversFullRoute ? "#047857" : "#5b21b6", border: `1px solid ${r.coversFullRoute ? "#a7f3d0" : "#ddd6fe"}`, borderRadius: 999, padding: "4px 10px", fontSize: 11.5, fontWeight: 800 }}>
                              {live && <span style={{ color: "#dc2626" }}>● LIVE</span>}
                              {r.coversFullRoute ? "Covers full route" : "Covers your stretch"}
                            </span>
                          </div>

                          {/* covered portion along the searched bus route */}
                          {(r.coveredFrom || r.coveredTo) && (
                            <div style={{ background: "#faf9ff", border: "1px dashed #e4defb", borderRadius: 10, padding: "8px 11px", fontSize: 12.5, color: "#4b3a86", marginBottom: 10 }}>
                              On this bus route: <strong>{r.coveredFrom}</strong> → <strong>{r.coveredTo}</strong>
                            </div>
                          )}

                          {/* intermediate stops */}
                          {stops.length > 0 && (
                            <div style={{ fontSize: 12, color: "#6b7280", marginBottom: 10 }}>
                              Via: {stops.join(" · ")}
                            </div>
                          )}

                          {/* facts row */}
                          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 16px", fontSize: 12.5, color: "#374151", marginBottom: 12 }}>
                            {when && <span>📅 {when}</span>}
                            {atTime && <span>🕑 {atTime}</span>}
                            <span>💺 {seats} seat{seats === 1 ? "" : "s"} left</span>
                            <span style={{ fontWeight: 800, color: "#14163a" }}>₹{r.farePerSeat || 0} / seat</span>
                          </div>

                          <button
                            type="button"
                            onClick={() => navigate(live ? `/live-rides?rideId=${r.liveRideId || r._id}` : `/ride-detail?rideId=${r._id}`)}
                            disabled={seats <= 0}
                            style={{
                              width: "100%", background: seats <= 0 ? "#e5e7eb" : "#7c3aed",
                              color: seats <= 0 ? "#9ca3af" : "#fff", border: "none",
                              borderRadius: 12, padding: "12px", fontWeight: 800, fontSize: 14,
                              cursor: seats <= 0 ? "default" : "pointer",
                              boxShadow: seats <= 0 ? "none" : "0 4px 12px rgba(124,58,237,0.26)",
                            }}
                          >
                            {seats <= 0 ? "Fully booked" : (live ? "View & Join →" : "View Details & Book →")}
                          </button>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <Footer />
    </div>
  );
}
