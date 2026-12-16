// components/BusStopSelect/BusStopSelect.jsx
// Searchable dropdown of Chennai bus stops / locations, populated ENTIRELY from
// the bus-route database (/api/bus-routes/locations) — no Google Places or any
// external location service. Used by the "By stop / area" search on the Bus
// Route Finder. Shows all locations on focus, filters as the user types, is
// scrollable, mobile tap-safe, and sits above other page elements.

import { useState, useEffect, useRef, useMemo } from "react";
import axios from "axios";

const API_BASE = import.meta.env.VITE_APP_URL || "https://travelmate-backend-dzpq.onrender.com";

// Module-level cache so the location list is fetched once per session.
let LOCATIONS_CACHE = null;

export default function BusStopSelect({ value, onChange, onSelect, placeholder }) {
  const [open, setOpen] = useState(false);
  const [locations, setLocations] = useState(LOCATIONS_CACHE || []);
  const [highlight, setHighlight] = useState(0);
  const wrapRef = useRef(null);
  const listRef = useRef(null);

  // Fetch the distinct location list once.
  useEffect(() => {
    if (LOCATIONS_CACHE) { setLocations(LOCATIONS_CACHE); return; }
    let cancelled = false;
    axios.get(`${API_BASE}/api/bus-routes/locations`, { timeout: 9000 })
      .then(({ data }) => {
        const list = Array.isArray(data && data.data) ? data.data : [];
        LOCATIONS_CACHE = list;
        if (!cancelled) setLocations(list);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const q = (value || "").trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q) return locations;
    // Prefix matches first, then any-substring — easier navigation.
    const pre = [], sub = [];
    for (const l of locations) {
      const ll = l.toLowerCase();
      if (ll.startsWith(q)) pre.push(l);
      else if (ll.includes(q)) sub.push(l);
    }
    return [...pre, ...sub];
  }, [locations, q]);

  useEffect(() => { setHighlight(0); }, [q, open]);

  // Close on outside click / tap.
  useEffect(() => {
    const onDoc = (e) => { if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("touchstart", onDoc);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("touchstart", onDoc);
    };
  }, []);

  const choose = (name) => {
    if (onSelect) onSelect(name);
    else if (onChange) onChange(name);
    setOpen(false);
  };

  const onKey = (e) => {
    if (!open) { if (e.key === "ArrowDown") setOpen(true); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => Math.min(h + 1, filtered.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
    else if (e.key === "Enter") { if (filtered[highlight]) { e.preventDefault(); choose(filtered[highlight]); } }
    else if (e.key === "Escape") { setOpen(false); }
  };

  return (
    <div ref={wrapRef} style={{ position: "relative", flex: "1 1 220px", minWidth: 0 }}>
      <input
        type="text"
        inputMode="text"
        value={value}
        onChange={(e) => { onChange && onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        placeholder={placeholder || "Select or type a stop / area"}
        autoComplete="off"
        style={{
          width: "100%", height: 50, padding: "0 16px",
          border: "1px solid #e2e8f0", borderRadius: 12, fontSize: 16,
          background: "#fff", outline: "none", color: "#111827", boxSizing: "border-box",
          WebkitAppearance: "none", appearance: "none",
        }}
      />

      {open && filtered.length > 0 && (
        <ul
          ref={listRef}
          role="listbox"
          style={{
            position: "absolute", top: "calc(100% + 6px)", left: 0, right: 0,
            margin: 0, padding: 6, listStyle: "none",
            maxHeight: 300, overflowY: "auto", WebkitOverflowScrolling: "touch",
            background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12,
            boxShadow: "0 12px 28px rgba(15,23,42,0.18)", zIndex: 4000,
          }}
        >
          {filtered.map((l, i) => {
            const active = i === highlight;
            return (
              <li
                key={l + i}
                role="option"
                aria-selected={active}
                onMouseEnter={() => setHighlight(i)}
                onMouseDown={(e) => e.preventDefault()}  /* keep focus; don't block list scroll */
                onClick={() => choose(l)}
                style={{
                  display: "flex", alignItems: "center", gap: 8,
                  padding: "10px 12px", borderRadius: 8, cursor: "pointer",
                  fontSize: 14, color: active ? "#5b21b6" : "#0f172a",
                  background: active ? "#f5f3ff" : "transparent",
                  touchAction: "manipulation", userSelect: "none",
                }}
              >
                <span aria-hidden="true" style={{ color: "#7c3aed" }}>📍</span>
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l}</span>
              </li>
            );
          })}
        </ul>
      )}

      {open && locations.length > 0 && filtered.length === 0 && (
        <div style={{
          position: "absolute", top: "calc(100% + 6px)", left: 0, right: 0, zIndex: 4000,
          background: "#fff", border: "1px solid #e2e8f0", borderRadius: 12, padding: "10px 14px",
          fontSize: 13, color: "#64748b", boxShadow: "0 8px 20px rgba(15,23,42,0.08)",
        }}>
          No matching bus stop. This lists Chennai city bus stops — to find a posted ride, use Find Ride.
        </div>
      )}
    </div>
  );
}
