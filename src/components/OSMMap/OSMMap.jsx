// components/OSMMap/OSMMap.jsx
// Keyless map built on Leaflet + OpenStreetMap tiles. Works on EVERY browser
// (iPhone/iPad Safari, old & new Android Chrome, Firefox, desktop) with NO
// Google Maps key, no billing and no referrer config — so it can never show the
// "Map blocked by Google" state. Leaflet is loaded once from CDN via loadLeaflet().
//
// Props (all optional except height is defaulted):
//   points   : [{ lat, lon, label?, color?, title? }]  markers in travel order
//   line     : [[lat, lon], ...]  polyline to draw; if omitted, connects points
//   live     : { lat, lon }  a moving marker (live tracking) that pans into view
//   height   : number (px) | string
//   interactive : boolean  enable drag/zoom gestures (default false = static preview)
//   lineColor : stroke colour for the route line
//
// It renders its own sized box; parents just place it.

import { useEffect, useRef, useState } from "react";
import { loadLeaflet } from "../../utils/leaflet";

const OSM_URL = "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png";
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);
// Plausible India bounds — rejects null, 0,0 and swapped lat/lon (e.g. 80,12)
// so one bad coordinate can't drag the map to the ocean and blank the tiles.
const inIndia = (la, lo) =>
  la != null && lo != null && la >= 6 && la <= 37 && lo >= 68 && lo <= 98;

export default function OSMMap({
  points = [],
  line = null,
  live = null,
  height = 320,
  interactive = false,
  lineColor = "#7c3aed",
  connectPoints = true, // when false, don't draw a straight connector between
                        // markers — only the real road `line` is drawn (avoids a
                        // misleading straight line before road geometry loads)
  showFullscreen = true, // set false where the parent already provides its own
                         // expand/fullscreen (e.g. inside a map modal)
}) {
  const boxRef = useRef(null);
  const mapRef = useRef(null);
  const layersRef = useRef([]);
  const liveMarkerRef = useRef(null);
  const LRef = useRef(null);
  const roRef = useRef(null);
  const drawAllRef = useRef(null); // always points at the LATEST drawAll closure
  const [full, setFull] = useState(false); // fullscreen (mobile + desktop)

  // Clean, valid points (lat/lon present AND within India — drops swapped/garbage).
  const pts = (points || [])
    .map((p) => ({ ...p, lat: num(p.lat ?? p.latitude), lon: num(p.lon ?? p.lng ?? p.longitude) }))
    .filter((p) => inIndia(p.lat, p.lon));

  // Serialise props so the drawing effect only re-runs when something changes.
  const ptsKey = JSON.stringify(pts.map((p) => [p.lat, p.lon, p.label || "", p.color || ""]));
  const lineKey = JSON.stringify(line || []);

  // ── Create the map once Leaflet is ready and the box is in the DOM. ──
  useEffect(() => {
    let cancelled = false;
    loadLeaflet()
      .then((L) => {
        if (cancelled || !boxRef.current || mapRef.current) return;
        LRef.current = L;
        const map = L.map(boxRef.current, {
          zoomControl: interactive,
          dragging: interactive,
          scrollWheelZoom: interactive,
          doubleClickZoom: interactive,
          boxZoom: interactive,
          keyboard: interactive,
          tap: interactive,
          touchZoom: interactive,
          attributionControl: true,
          // Canvas renderer repaints the route line on every resize/move, so the
          // polyline can't get clipped by a stale SVG viewport and stay hidden
          // until the user enters fullscreen.
          preferCanvas: true,
        });
        L.tileLayer(OSM_URL, { maxZoom: 19, attribution: OSM_ATTR }).addTo(map);
        map.setView([13.0827, 80.2707], 11); // Chennai default until points load
        mapRef.current = map;
        // Leaflet renders BLANK tiles if the container is sized AFTER the map
        // initialises (common when the map sits in a card that grows as data
        // loads). Recalculate the size several times as the layout settles, and
        // keep it in sync with a ResizeObserver, then (re)draw + fit.
        // Call the LATEST drawAll (via ref) — not the stale one captured here on
        // mount, which would redraw with the initial (empty) points and wipe a
        // route that another render has since drawn (the "line blinks then
        // disappears after ~1s" bug).
        const refresh = () => { try { map.invalidateSize(false); } catch (_e) {} if (drawAllRef.current) drawAllRef.current(); };
        [0, 150, 350, 700].forEach((ms) => setTimeout(refresh, ms));
        if (typeof ResizeObserver !== "undefined" && boxRef.current) {
          roRef.current = new ResizeObserver(() => { try { map.invalidateSize(false); } catch (_e) {} });
          roRef.current.observe(boxRef.current);
        }
      })
      .catch(() => {/* CDN unreachable — the box just stays empty, route text still shows */});

    return () => {
      cancelled = true;
      if (roRef.current) { try { roRef.current.disconnect(); } catch (_e) {} roRef.current = null; }
      if (mapRef.current) { try { mapRef.current.remove(); } catch (_e) {} mapRef.current = null; }
      layersRef.current = [];
      liveMarkerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── (Re)draw markers + line whenever points/line change. ──
  const drawAll = () => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!L || !map) return;

    // Clear previous markers/line (but keep the live marker — handled separately).
    layersRef.current.forEach((l) => { try { map.removeLayer(l); } catch (_e) {} });
    layersRef.current = [];

    const latlngs = [];

    // Route line: use the provided road geometry. If none is given, connect the
    // points in order ONLY when connectPoints is true — otherwise draw no line
    // (so a map awaiting its real road route never shows a misleading straight
    // line through the stops).
    const path = Array.isArray(line) && line.length
      ? line.map((c) => [num(c[0]), num(c[1])]).filter((c) => c[0] != null && c[1] != null)
      : (connectPoints ? pts.map((p) => [p.lat, p.lon]) : []);
    if (path.length >= 2) {
      // White casing underneath + coloured line on top, so the route stays
      // clearly visible over any map colour.
      const casing = L.polyline(path, { color: "#ffffff", weight: 8, opacity: 0.9 }).addTo(map);
      const poly = L.polyline(path, { color: lineColor, weight: 5, opacity: 1 }).addTo(map);
      layersRef.current.push(casing, poly);
      path.forEach((c) => latlngs.push(c));
    }

    // Markers: start = green, intermediate = numbered purple pins, end = red.
    // Clicking a marker shows the stop name (popup); hover shows a tooltip.
    let interN = 0;
    pts.forEach((p, i) => {
      const isStart = i === 0;
      const isEnd = i === pts.length - 1;
      let color, label;
      if (isStart) { color = p.color || "#22c55e"; label = ""; }
      else if (isEnd) { color = p.color || "#ef4444"; label = ""; }
      else { interN += 1; color = p.color || "#7c3aed"; label = String(interN); }
      const size = label ? 24 : 18;
      const icon = L.divIcon({
        className: "osm-pin",
        html:
          `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};` +
          `color:#fff;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45);` +
          `display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;` +
          `font-family:inherit;">${label}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const m = L.marker([p.lat, p.lon], { icon }).addTo(map);
      if (p.title) {
        m.bindTooltip(String(p.title), { direction: "top", offset: [0, -10] });
        m.bindPopup(String(p.title));
      }
      layersRef.current.push(m);
      latlngs.push([p.lat, p.lon]);
    });

    // Make sure the map knows its real pixel size before fitting, otherwise it
    // fits to a stale/zero size and shows blank tiles.
    try { map.invalidateSize(false); } catch (_e) {}
    if (latlngs.length === 1) {
      map.setView(latlngs[0], 14);
    } else if (latlngs.length >= 2) {
      try { map.fitBounds(L.latLngBounds(latlngs), { padding: [28, 28], maxZoom: 15 }); } catch (_e) {}
    }
  };

  // Redraw whenever points/line change. The route line is an SVG path, and
  // Leaflet sizes its SVG renderer from the container — if the geometry arrives
  // AFTER the map first laid out (common on slower networks), the path can be
  // clipped by a stale renderer size and stay invisible until something forces a
  // resize (e.g. entering fullscreen). So after each redraw we re-run
  // invalidateSize a few times to repaint the line without any user action.
  // Keep the ref pointing at the current drawAll so delayed timers (map init,
  // fullscreen) always redraw with the latest points/line, never stale ones.
  drawAllRef.current = drawAll;

  useEffect(() => {
    drawAll();
    const m = mapRef.current;
    if (m) {
      [0, 120, 300, 600].forEach((ms) =>
        setTimeout(() => { try { m.invalidateSize(false); } catch (_e) {} }, ms)
      );
    }
    /* eslint-disable-next-line */
  }, [ptsKey, lineKey]);

  // ── Live moving marker (live tracking): create once, then move it. ──
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    const lat = num(live && live.lat);
    const lon = num(live && live.lon);
    if (!L || !map || lat == null || lon == null) return;
    if (!liveMarkerRef.current) {
      liveMarkerRef.current = L.circleMarker([lat, lon], {
        radius: 9, color: "#fff", weight: 3, fillColor: "#7c3aed", fillOpacity: 1,
      }).addTo(map);
      map.setView([lat, lon], 15);
    } else {
      liveMarkerRef.current.setLatLng([lat, lon]);
      map.panTo([lat, lon]);
    }
  }, [live && live.lat, live && live.lon]);

  // ── Fullscreen (works on mobile + desktop): the wrapper goes position:fixed
  // over the whole viewport. We enable pan/zoom gestures while expanded (even if
  // the inline map was a static preview), lock body scroll, support the Esc key,
  // and recompute Leaflet's size so tiles fill the new area.
  useEffect(() => {
    const map = mapRef.current;
    // Enable/disable gestures to match the current view.
    const on = full || interactive;
    if (map) {
      const set = (handler, enable) => { try { enable ? handler.enable() : handler.disable(); } catch (_e) {} };
      set(map.dragging, on);
      set(map.scrollWheelZoom, on);
      set(map.doubleClickZoom, on);
      set(map.touchZoom, on);
      set(map.boxZoom, on);
      set(map.keyboard, on);
      try {
        if (full && !map.zoomControl?._map) map.zoomControl?.addTo(map);
      } catch (_e) {}
    }
    // Body scroll lock while fullscreen.
    let prevOverflow;
    if (full && typeof document !== "undefined") {
      prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    // Esc to exit.
    const onKey = (e) => { if (e.key === "Escape") setFull(false); };
    if (full) document.addEventListener("keydown", onKey);
    // Recompute size + refit a few times as the layout settles.
    const refit = () => {
      if (!mapRef.current) return;
      try { mapRef.current.invalidateSize(false); } catch (_e) {}
      if (drawAllRef.current) drawAllRef.current();
    };
    [0, 120, 300, 550].forEach((ms) => setTimeout(refit, ms));
    return () => {
      document.removeEventListener("keydown", onKey);
      if (full && typeof document !== "undefined") document.body.style.overflow = prevOverflow || "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [full]);

  const wrapStyle = full
    ? { position: "fixed", inset: 0, zIndex: 100000, borderRadius: 0, background: "#eef2f7" }
    : { position: "relative", width: "100%", height, background: "#eef2f7", borderRadius: 14 };

  const btnLabel = full ? "✕ Close map" : "⛶ Fullscreen";

  return (
    <div style={wrapStyle}>
      <div
        ref={boxRef}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          borderRadius: full ? 0 : 14,
          overflow: "hidden",
          border: full ? "none" : "1px solid #e5e7eb",
          background: "#eef2f7",
        }}
      />
      {(showFullscreen || full) && (
      <button
        type="button"
        onClick={() => setFull((v) => !v)}
        aria-label={full ? "Close fullscreen map" : "Open map in fullscreen"}
        style={{
          position: full ? "fixed" : "absolute",
          top: full ? 16 : 10,
          right: full ? 16 : 10,
          zIndex: 100001,
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          background: "#fff",
          color: "#111827",
          border: "1px solid #d7dbe7",
          borderRadius: 10,
          padding: "7px 11px",
          fontSize: 13,
          fontWeight: 700,
          lineHeight: 1,
          cursor: "pointer",
          boxShadow: "0 2px 8px rgba(15,15,46,0.18)",
          WebkitTapHighlightColor: "transparent",
        }}
      >
        {btnLabel}
      </button>
      )}
    </div>
  );
}
