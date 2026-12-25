import { useState, useEffect } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import axios from "axios";
import RideMap from "../components/RideMap/RideMap";
import MapModal from "../components/RideMap/MapModal";
import { enforceSession } from "../services/session";
import { setPendingIntent } from "../services/pendingIntent";
import LocationSearch from "../components/LocationSearch/LocationSearch";
import BusRouteMap from "../components/BusRouteMap/BusRouteMap.jsx";
import Spinner from "../components/Spinner/Spinner.jsx";
import Header from "../components/Header/Header.jsx";
import Footer from "../components/Footer/Footer.jsx";
import { formatTime12h } from "../utils/time.js";
import { checkUserActiveStatus } from "../services/api";

const API_BASE = import.meta.env.VITE_APP_URL || "https://travelmate-backend-dzpq.onrender.com";

/* ── Inject spinner + shimmer keyframes once per page mount ── */
const SpinnerStyles = () => (
  <style>{`
    @keyframes ff-spin { to { transform: rotate(360deg); } }
    @keyframes ff-shimmer {
      0%   { background-position: -400px 0; }
      100% { background-position: 400px 0; }
    }
    .ff-spinner-ring {
      width: 56px; height: 56px;
      border-radius: 50%;
      border: 4px solid #e6e8ec;
      border-top-color: #7c3aed;
      animation: ff-spin 0.9s linear infinite;
    }
    .ff-skel {
      background: linear-gradient(90deg, #1f2937 0%, #2a3447 50%, #1f2937 100%);
      background-size: 800px 100%;
      animation: ff-shimmer 1.4s linear infinite;
      border-radius: 8px;
    }
  `}</style>
);

/* ── Lightweight loading state — shared Spinner + 1 thin skeleton card ── */
const LoadingRides = () => (
  <>
    <SpinnerStyles />
    <Spinner
      label="Finding the best trips for you…"
      sublabel="Hold tight, this only takes a moment."
    />

    {/* Single light skeleton card so the layout doesn't jump when data arrives.
        Three heavy skeletons + map placeholders were too much paint work and made
        the page feel sluggish on slow networks. */}
    <div style={{
      background: "#111827", borderRadius: "20px", padding: "20px",
      display: "flex", gap: "18px",
      border: "1px solid rgba(255,255,255,0.07)",
      opacity: 0.7,
    }}>
      <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div className="ff-skel" style={{ width: 48, height: 48, borderRadius: "50%" }} />
          <div style={{ flex: 1 }}>
            <div className="ff-skel" style={{ height: 14, width: "55%", marginBottom: 6 }} />
            <div className="ff-skel" style={{ height: 10, width: "35%" }} />
          </div>
        </div>
        <div className="ff-skel" style={{ height: 18, width: "75%" }} />
        <div className="ff-skel" style={{ height: 12, width: "45%" }} />
      </div>
    </div>
  </>
);

/* ── Tag chip ── */
const Tag = ({ label }) => (
  <span style={{
    padding: "4px 13px", borderRadius: "20px",
    border: "1px solid rgba(255,255,255,0.22)",
    color: "#c9d1e0", fontSize: "12px", fontWeight: 500
  }}>{label}</span>
);

/* ── Live ride card — Figma redesign (template only; same data + logic) ── */
const RideCard = ({ ride, onConnect, myBooking, onPay, userActiveStatus }) => {
  const navigate = useNavigate();
  const [mapOpen, setMapOpen] = useState(false);
  const isLive = !!ride.isLive;
  // The viewer's own booking state for THIS ride (if any).
  const bookingConfirmed = myBooking?.status === "accepted";
  const bookingPaid = bookingConfirmed && myBooking?.paymentStatus === "paid";
  const bookingNeedsPay = bookingConfirmed && myBooking?.paymentStatus !== "paid";
  const driver  = ride.driverName?.trim() || "Vooggly Rider";
  const photo   = ride.driverPhoto || "";
  const initial = driver.charAt(0).toUpperCase();
  // Ride is full when all seats are confirmed. Backend sends isFull /
  // remainingSeats (occupied = accepted requests only). Fall back gracefully
  // for older payloads that don't include the seat fields.
  const rideFull =
    typeof ride.isFull === "boolean"
      ? ride.isFull
      : typeof ride.remainingSeats === "number"
      ? ride.remainingSeats <= 0
      : false;
  // Live seat figures from the backend — occupied = CONFIRMED (accepted)
  // requests only. Pending / rejected / cancelled never count.
  const confirmedUsers =
    typeof ride.confirmedSeats === "number" ? ride.confirmedSeats : 0;
  const availableSeats =
    typeof ride.remainingSeats === "number"
      ? ride.remainingSeats
      : typeof ride.seatsAvailable === "number"
      ? ride.seatsAvailable
      : 0;
  // Show whatever the driver typed in the "Notes & preferences" field
  // when publishing the ride (additionalInfo). Split on commas /
  // newlines so they render as separate pills. When the driver didn't
  // add any notes, we render nothing here — no hardcoded defaults.
  const tagsRaw = (() => {
    const note = (ride.additionalInfo || "").trim();
    if (!note) return [];
    return note
      .split(/[,\n]+/)
      .map((t) => t.trim())
      .filter(Boolean)
      // Defense-in-depth: never render a tag that looks like a phone number
      // or the backend's redaction marker (backend already strips these).
      .filter((t) => t.replace(/\D/g, "").length < 7 && !/contact hidden/i.test(t));
  })();
  // "30 Apr • 06:00 AM" — same field values, more compact rendering
  const dateLabel = (() => {
    if (!ride.date) return "";
    const d = new Date(ride.date);
    if (isNaN(d.getTime())) return ride.date;
    return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  })();
  // Gender preference exactly as the poster selected it (not hardcoded).
  const genderLabel = (() => {
    const g = String(ride.gender || "").trim().toLowerCase();
    if (g === "male") return "Male only";
    if (g === "female") return "Female only";
    if (g === "any" || g === "all") return "Any";
    return ride.gender ? String(ride.gender) : "";
  })();

  return (
    <div className="ff-ride-card" style={{
      background: "#1a1a4e",
      borderRadius: "20px",
      padding: "22px 24px 20px",
      display: "flex", flexDirection: "column", gap: "16px",
      border: "1px solid rgba(255,255,255,0.06)",
      boxShadow: "0 10px 30px rgba(15, 15, 46, 0.18)",
    }}>
      <div className="ff-ride-row" style={{ display: "flex", gap: "20px", alignItems: "flex-start" }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "14px", minWidth: 0 }}>
          {/* Driver row — avatar + name + green tick + rating · rides */}
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div style={{
              width: "44px", height: "44px", borderRadius: "50%", flexShrink: 0,
              overflow: "hidden",
              background: photo ? "#1f2937" : "linear-gradient(135deg,#6366f1,#a78bfa)",
              display: "flex", alignItems: "center", justifyContent: "center",
              color: "#fff", fontWeight: 700, fontSize: "17px",
            }}>
              {photo
                ? <img src={photo} alt={driver} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                : initial}
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ color: "#ffffff", fontWeight: 700, fontSize: "17px",
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{driver}</span>
                {/* Green verified tick — same as Figma */}
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <circle cx="8" cy="8" r="7" fill="#22c55e" />
                  <polyline points="4.5,8 7,10.5 11.5,5.5" stroke="white" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <div style={{ color: "#a5acc4", fontSize: "13px", marginTop: 1, fontWeight: 500 }}>
                <span style={{ color: "#ffcb05" }}>★</span> 4.9 &nbsp;•&nbsp; Verified rider
              </div>
            </div>
          </div>

          {/* Live badge for ongoing live-tracking rides */}
          {isLive && (
            <span style={{
              display: "inline-flex", alignItems: "center", gap: 6, alignSelf: "flex-start",
              background: "#133a26", color: "#7ef0a2", border: "1px solid #1f6b45",
              fontSize: 12, fontWeight: 800, padding: "4px 11px", borderRadius: 999,
            }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#22c55e", display: "inline-block" }} />
              LIVE · tracking now
            </span>
          )}

          {/* Route — bold white with yellow arrow */}
          <div style={{ color: "#ffffff", fontWeight: 800, fontSize: "21px", letterSpacing: "-0.3px", lineHeight: 1.25 }}>
            {ride.from} <span style={{ color: "#ffcb05" }}>→</span> {ride.to}
          </div>

          {/* Via — intermediate stops so passengers see the full journey */}
          {Array.isArray(ride.stops) && ride.stops.length > 0 && (
            <div style={{ color: "rgba(255,255,255,0.72)", fontSize: "13px", fontWeight: 500, marginTop: "-4px" }}>
              Via: {ride.stops.map((s) => (s && s.name) || s).filter(Boolean).join(" • ")}
            </div>
          )}

          {/* Date / time line — soft chip on navy */}
          <div style={{
            display: "inline-flex", alignSelf: "flex-start", alignItems: "center", gap: "8px",
            color: "#d6dafc", fontSize: "14px", fontWeight: 700,
            background: "#2b2b63",
            padding: "6px 12px", borderRadius: 999,
          }}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ffcb05" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
            </svg>
            {isLive ? "Live now" : <>{dateLabel} &nbsp;•&nbsp; {formatTime12h(ride.time)}</>}
          </div>

          {/* Gender preference — shows exactly what the poster selected */}
          {genderLabel && (
            <div>
              <span style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                background: "#2b2b63", color: "#d6dafc",
                fontSize: 12, fontWeight: 700, padding: "5px 12px", borderRadius: 999,
              }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" />
                </svg>
                {genderLabel}
              </span>
            </div>
          )}

          {/* Tag pills — only when the driver wrote a note while
              publishing. No hardcoded defaults. */}
          {tagsRaw.length > 0 && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {tagsRaw.slice(0, 5).map((t, i) => (
                <span key={i} style={{
                  background: "#2b2b63",
                  color: "#d6dafc",
                  fontSize: 12, fontWeight: 600,
                  padding: "5px 14px",
                  borderRadius: 999,
                }}>{t}</span>
              ))}
            </div>
          )}
        </div>

        {/* Map preview on the right — tap to open the zoomable map modal */}
        <div
          className="ff-ride-map"
          onClick={() => setMapOpen(true)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setMapOpen(true); }}
          title="Tap to enlarge & zoom"
          style={{
            position: "relative",
            width: "220px", height: "200px", flexShrink: 0,
            borderRadius: "14px", overflow: "hidden",
            border: "1px solid rgba(255,255,255,0.08)",
            cursor: "pointer",
          }}
        >
          <RideMap ride={ride} />
          {/* Expand affordance + click-catcher so the whole preview opens the
              modal (the inner map has gestures disabled in preview mode). */}
          <div style={{ position: "absolute", inset: 0 }} />
          <div style={{
            position: "absolute", bottom: 8, right: 8,
            width: 28, height: 28, borderRadius: 8,
            background: "rgba(15,18,38,0.82)", color: "#fff",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 15, pointerEvents: "none",
          }} aria-hidden="true">⛶</div>
          {/* Hint: open fullscreen to see the full route */}
          <div style={{
            position: "absolute", bottom: 8, left: 8,
            background: "rgba(15,18,38,0.82)", color: "#e7e9f5",
            padding: "4px 9px", borderRadius: 8,
            fontSize: 11, fontWeight: 600, pointerEvents: "none",
            display: "flex", alignItems: "center", gap: 5,
          }} aria-hidden="true">⛶ Tap to view full route</div>
        </div>
      </div>

      {/* Zoomable map popup for this ride */}
      <MapModal ride={ride} open={mapOpen} onClose={() => setMapOpen(false)} />

      {/* Confirmed passengers + available seats — always visible on the card,
          straight from live backend data (no hardcoded values). */}
      <div style={{
        display: "flex", flexWrap: "wrap", alignItems: "center", gap: "10px",
        padding: "14px 0 4px", marginTop: "2px",
        borderTop: "1px solid rgba(255,255,255,0.08)",
      }}>
        <span style={{
          display: "inline-flex", alignItems: "center", gap: 5,
          fontSize: 12.5, fontWeight: 700, padding: "5px 11px", borderRadius: 999,
          background: "#2b2b63", color: "#d6dafc",
        }}>
          {rideFull && confirmedUsers > 0
            ? "All seats confirmed"
            : `${confirmedUsers} confirmed`}
        </span>
        <span style={{
          display: "inline-flex", alignItems: "center", gap: 5,
          fontSize: 12.5, fontWeight: 700, padding: "5px 11px", borderRadius: 999,
          background: availableSeats > 0 ? "#133a26" : "#4a1620",
          color: availableSeats > 0 ? "#7ef0a2" : "#ff9c9c",
        }}>
          {availableSeats} {availableSeats === 1 ? "seat" : "seats"} left
        </span>
        {Number(ride.farePerSeat) > 0 && (
          <span style={{
            display: "inline-flex", alignItems: "center", gap: 5,
            fontSize: 12.5, fontWeight: 700, padding: "5px 11px", borderRadius: 999,
            background: "#3a310f", color: "#ffd93d",
          }}>
            ₹{Number(ride.farePerSeat)} / seat
          </span>
        )}
      </div>

      {/* Footer row — 👁 viewers + Connect button */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", paddingTop: "8px" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, color: "#7d83a3", fontSize: 12, fontWeight: 500 }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#7d83a3" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
            {ride.viewCount || 0} people viewing
          </div>
        </div>
        {/* Live rides route to the live join + track flow (not the posted-ride
            booking). Everything else uses the normal booking buttons below. */}
        {isLive ? (
          <button
            type="button"
            onClick={() => navigate(`/live-rides?rideId=${ride.liveRideId || ride._id}`)}
            style={{
              background: "#16a34a", color: "#fff", border: "none",
              borderRadius: "28px", padding: "13px 26px",
              fontWeight: 800, fontSize: "15px", cursor: "pointer",
              display: "flex", alignItems: "center", gap: 6,
              boxShadow: "0 6px 18px rgba(22,163,74,0.32)", fontFamily: "inherit",
            }}>
            Join Live Ride <span style={{ fontSize: 17, lineHeight: 1 }}>→</span>
          </button>
        ) : bookingPaid ? (
          <button
            type="button"
            disabled
            style={{
              background: "#dcfce7", color: "#166534", border: "1px solid #bbf7d0",
              borderRadius: "28px", padding: "13px 24px",
              fontWeight: 700, fontSize: "14px", cursor: "default",
              display: "flex", alignItems: "center", gap: 6, fontFamily: "inherit",
            }}>
            ✓ Payment Completed
          </button>
        ) : bookingNeedsPay ? (
          <button
            type="button"
            onClick={() => onPay(ride._id)}
            style={{
              background: "#f5c518", color: "#111", border: "none",
              borderRadius: "28px", padding: "13px 30px",
              fontWeight: 800, fontSize: "15px", cursor: "pointer",
              display: "flex", alignItems: "center", gap: 6,
              boxShadow: "0 6px 18px rgba(245, 197, 24, 0.35)", fontFamily: "inherit",
              letterSpacing: "0.3px",
            }}>
            {myBooking?.paymentStatus === "failed" ? "RETRY PAYMENT" : "PAY NOW"}
          </button>
        ) : rideFull ? (
          <button
            type="button"
            disabled
            style={{
              background: "#e5e7eb", color: "#6b7280", border: "none",
              borderRadius: "28px", padding: "13px 28px",
              fontWeight: 700, fontSize: "15px", cursor: "not-allowed",
              display: "flex", alignItems: "center", gap: 6,
              fontFamily: "inherit",
            }}>
            Ride Full
          </button>
        ) : userActiveStatus?.hasActiveCreatedRide ? (
          <button
            type="button"
            onClick={() => onConnect(ride._id)}
            style={{
              background: "#ffedd5", color: "#c2410c", border: "1px solid #fed7aa",
              borderRadius: "28px", padding: "13px 20px",
              fontWeight: 700, fontSize: "14px", cursor: "pointer",
              display: "flex", alignItems: "center", gap: 6,
              fontFamily: "inherit",
            }}
            title="You have already started a ride. You cannot join another ride until your current ride is completed or cancelled."
          >
            ⚠️ Ride Active
          </button>
        ) : (
          <button
            onClick={() => onConnect(ride._id)}
            style={{
              background: "#f5c518", color: "#111", border: "none",
              borderRadius: "28px", padding: "13px 28px",
              fontWeight: 700, fontSize: "15px", cursor: "pointer",
              display: "flex", alignItems: "center", gap: 6,
              boxShadow: "0 6px 18px rgba(245, 197, 24, 0.35)",
              fontFamily: "inherit",
            }}>
            Book Ride <span style={{ fontSize: 17, lineHeight: 1 }}>→</span>
          </button>
        )}
      </div>
    </div>
  );
};

/* ── Custom 12-hour time picker (Hour / Minute / AM-PM) ──────────
   The native <input type="time"> shows 24h on some OS locales, so we
   use three pill-style dropdowns. Internally we still emit "HH:MM" in
   24h form so the existing filter / sort logic keeps working. */
function Time12hPicker({ value, onChange }) {
  const parsed = (() => {
    const [hStr = "", mStr = "00"] = String(value || "").split(":");
    const h24 = parseInt(hStr, 10);
    const m   = parseInt(mStr, 10);
    if (Number.isNaN(h24)) return { h12: "", min: "", ap: "AM" };
    const ap  = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return { h12: String(h12), min: String(Number.isNaN(m) ? 0 : m).padStart(2, "0"), ap };
  })();

  const emit = (h12, mm, ap) => {
    if (!h12 || mm === "") { onChange(""); return; }
    let h = parseInt(h12, 10);
    if (ap === "PM" && h !== 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    const out = String(h).padStart(2, "0") + ":" + String(parseInt(mm, 10)).padStart(2, "0");
    onChange(out);
  };

  const selectStyle = {
    border: "none", outline: "none",
    background: "transparent",
    fontFamily: "inherit",
    fontSize: 13, color: "#1a1a2e",
    cursor: "pointer",
    appearance: "none",
    WebkitAppearance: "none",
    MozAppearance: "none",
    paddingRight: 4,
    fontWeight: 600,
  };

  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
      border: "1px solid #e5e7eb", borderRadius: 999,
      padding: "10px 14px", background: "#fff",
    }}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6b7280" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 4 }}>
        <circle cx="12" cy="12" r="10" /><polyline points="12 6 12 12 16 14" />
      </svg>
      <select aria-label="Hour" value={parsed.h12}
        onChange={(e) => emit(e.target.value, parsed.min || "00", parsed.ap)}
        style={selectStyle}>
        <option value="">--</option>
        {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
          <option key={h} value={h}>{String(h).padStart(2, "0")}</option>
        ))}
      </select>
      <span style={{ fontWeight: 700, color: "#1a1a2e" }}>:</span>
      <select aria-label="Minutes" value={parsed.min}
        onChange={(e) => emit(parsed.h12 || "12", e.target.value, parsed.ap)}
        style={selectStyle}>
        <option value="">--</option>
        {Array.from({ length: 12 }, (_, i) => i * 5).map((m) => (
          <option key={m} value={String(m).padStart(2, "0")}>{String(m).padStart(2, "0")}</option>
        ))}
      </select>
      <select aria-label="AM or PM" value={parsed.ap}
        onChange={(e) => emit(parsed.h12 || "12", parsed.min || "00", e.target.value)}
        style={{ ...selectStyle, fontWeight: 700 }}>
        <option value="AM">AM</option>
        <option value="PM">PM</option>
      </select>
    </div>
  );
}

/* ── Filter panel — Figma redesign (template only; same data + logic) ── */
const FilterPanel = ({ filters, setFilters, onApply, onReset }) => {
  const { vehicleType = "", femaleOnly = false, departTime, amenity, minSeats } = filters;
  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));

  const anyActive =
    vehicleType !== "" || femaleOnly ||
    (departTime && departTime !== "") ||
    (amenity && amenity !== "") ||
    (minSeats && minSeats > 0);

  // Inline section heading helper — keeps Figma's vertical rhythm
  const sectionLabel = {
    fontSize: 13, fontWeight: 600, color: "#1a1a2e",
    marginBottom: 10, marginTop: 0,
  };

  return (
    <div style={{
      background: "#fff",
      borderRadius: "20px",
      padding: "22px 22px 24px",
      width: "260px",
      flexShrink: 0,
      boxShadow: "0 4px 24px rgba(15, 15, 46, 0.06)",
      border: "1px solid #eef0f4",
    }}>
      {/* Header row — funnel + "Filters" + Clear (always visible) */}
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        marginBottom: "18px", gap: 8,
      }}>
        <div style={{ fontWeight: 700, fontSize: "15px", color: "#1a1a2e", display: "flex", alignItems: "center", gap: "8px" }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1a1a2e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
          </svg>
          Filters
        </div>
        <button type="button" onClick={onReset} style={{
          background: "transparent", border: "none",
          color: anyActive ? "#7c3aed" : "#9ca3af",
          fontSize: 12, fontWeight: 600,
          cursor: "pointer", padding: 0, fontFamily: "inherit",
        }}>
          Clear filter
        </button>
      </div>

      {/* ── Ride Type — horizontal Car | Bike pills ─────────────── */}
      <div style={{ marginBottom: "18px" }}>
        <div style={sectionLabel}>Vehicle Type</div>
        <div style={{
          display: "flex", gap: 6,
          background: "#f3f4f6", padding: 4, borderRadius: 999,
        }}>
          {[
            { key: "car",  label: "Car",  icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M5 11l1.4-3.7A2 2 0 0 1 8.3 6h7.4a2 2 0 0 1 1.9 1.3L19 11h.5a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H19a2 2 0 1 1-4 0H9a2 2 0 1 1-4 0H4.5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1H5zm2-1h10l-1-2.7a.5.5 0 0 0-.5-.3H8.5a.5.5 0 0 0-.5.3L7 10zm.5 5a1 1 0 1 0 0-2 1 1 0 0 0 0 2zm9 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2z"/></svg>
              ) },
            { key: "bike", label: "Bike", icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M5.5 18a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zm0-2a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zm13 2a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7zm0-2a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM14 6h3a1 1 0 0 1 0 2h-2.4l1.6 3.2 1.3 2A4.5 4.5 0 1 0 19.4 14h-1.66l-3-6L13.1 6H14zM11 9h-.74L9.2 11H7a4.5 4.5 0 1 0 1.4 1.55L9.94 10H12l-1-1z"/></svg>
              ) },
          ].map(({ key, label, icon }) => {
            const active = vehicleType === key;
            return (
              <button key={key} type="button"
                onClick={() => set({ vehicleType: active ? "" : key })}
                style={{
                  flex: 1,
                  display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
                  padding: "8px 14px",
                  borderRadius: 999,
                  border: "none",
                  background: active ? "#1a1a2e" : "transparent",
                  color: active ? "#fff" : "#6b7280",
                  fontSize: 13, fontWeight: 600,
                  cursor: "pointer", fontFamily: "inherit",
                }}>
                {icon}
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ── Female Rider — standalone centred pill ──────────────── */}
      <div style={{ marginBottom: "18px", display: "flex", justifyContent: "center" }}>
        <button type="button"
          onClick={() => set({ femaleOnly: !femaleOnly })}
          style={{
            display: "flex", alignItems: "center", gap: 8,
            padding: "9px 18px",
            borderRadius: 999,
            border: "1px solid " + (femaleOnly ? "#ec4899" : "#e5e7eb"),
            background: femaleOnly ? "#ec4899" : "#ffffff",
            color: femaleOnly ? "#fff" : "#1a1a2e",
            fontSize: 13, fontWeight: 600,
            cursor: "pointer", fontFamily: "inherit",
          }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="8" r="5" />
            <path d="M12 13v8M8 18h8" />
          </svg>
          Female Rider
        </button>
      </div>

      {/* ── Amenities — round icon chips (Figma) ─────────────────
            Each option sits inside a small round colored circle that
            holds the cigarette / paw glyph. The whole row is clickable
            and the circle goes solid-navy + lifts when active. */}
      <div style={{ marginBottom: "20px" }}>
        <div style={sectionLabel}>Amenities</div>
        {[
          {
            key: "smoking",
            label: "Smoking Allowed",
            tint: "#fef2f2",       // soft red tile inactive
            iconColor: "#ef4444",  // red cigarette glyph
            icon: (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="2"  y="14" width="14" height="4" rx="1" />
                <rect x="18" y="14" width="2"  height="4" rx="0.5" />
                <path d="M17 11a3 3 0 0 1-3-3V5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
                <path d="M20 11a3 3 0 0 0-3-3"   stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
              </svg>
            ),
          },
          {
            key: "no-smoking",
            label: "No Smoking",
            tint: "#ecfdf5",       // soft green tile inactive
            iconColor: "#10b981",  // green glyph
            icon: (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <rect x="2"  y="14" width="14" height="4" rx="1" />
                <rect x="18" y="14" width="2"  height="4" rx="0.5" />
                <path d="M4 4l16 16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            ),
          },
          {
            key: "pets",
            label: "Pets Allowed",
            tint: "#fff7ed",       // soft amber tile inactive
            iconColor: "#f59e0b",  // amber paw glyph
            icon: (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5"  cy="10" r="1.8" />
                <circle cx="9"  cy="6"  r="1.8" />
                <circle cx="15" cy="6"  r="1.8" />
                <circle cx="19" cy="10" r="1.8" />
                <path d="M12 11c-2.6 0-5 2-5 4.6 0 1.6 1.2 2.9 2.8 2.9.8 0 1.4-.3 2.2-.3s1.4.3 2.2.3c1.6 0 2.8-1.3 2.8-2.9 0-2.6-2.4-4.6-5-4.6z" />
              </svg>
            ),
          },
        ].map(({ key, label, tint, iconColor, icon }) => {
          const active = amenity === key;
          return (
            <button key={key} type="button"
              onClick={() => set({ amenity: active ? "" : key })}
              style={{
                display: "flex", alignItems: "center", gap: 12,
                width: "100%", padding: "8px 0",
                background: "transparent", border: "none", cursor: "pointer",
                fontSize: 13, color: "#1a1a2e", textAlign: "left",
                fontFamily: "inherit",
              }}>
              {/* Round icon tile */}
              <span style={{
                width: 32, height: 32, borderRadius: "50%",
                background: active ? "#1a1a2e" : tint,
                color: active ? "#ffffff" : iconColor,
                display: "inline-flex", alignItems: "center", justifyContent: "center",
                flexShrink: 0,
                border: active ? "2px solid #1a1a2e" : "1px solid " + tint,
                boxShadow: active ? "0 2px 6px rgba(26,26,46,0.18)" : "none",
                transition: "all 0.15s",
              }}>
                {icon}
              </span>
              <span style={{ flex: 1, fontWeight: active ? 700 : 500 }}>{label}</span>
              {/* Tiny purple check on the right when selected */}
              {active && (
                <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                  <circle cx="7" cy="7" r="7" fill="#7c3aed" />
                  <polyline points="3.5,7 6,9.5 10.5,4.5" stroke="white" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          );
        })}
      </div>

      {/* ── Minimum Seats — inline stepper ──────────────────────── */}
      <div style={{ marginBottom: "22px" }}>
        <div style={sectionLabel}>Minimum Seats</div>
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "center",
          gap: 8,
        }}>
          <button type="button"
            onClick={() => set({ minSeats: Math.max(0, minSeats - 1) })}
            style={{
              width: 34, height: 34, borderRadius: "50%",
              border: "none", background: "#1a1a2e",
              color: "#fff", cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 18, fontWeight: 700, fontFamily: "inherit",
              boxShadow: "0 2px 6px rgba(26,26,46,0.2)",
            }}>−</button>
          <div style={{
            minWidth: 56, padding: "8px 16px",
            background: "#1a1a2e", color: "#fff",
            borderRadius: 999, textAlign: "center",
            fontSize: 14, fontWeight: 700,
          }}>{minSeats || 1}</div>
          <button type="button"
            onClick={() => set({ minSeats: Math.min(8, (minSeats || 0) + 1) })}
            style={{
              width: 34, height: 34, borderRadius: "50%",
              border: "none", background: "#1a1a2e",
              color: "#fff", cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
              fontSize: 18, fontWeight: 700, fontFamily: "inherit",
              boxShadow: "0 2px 6px rgba(26,26,46,0.2)",
            }}>+</button>
        </div>
      </div>

      {/* Round dark search button at the bottom — same as Figma */}
      <div style={{ display: "flex", justifyContent: "center" }}>
        <button type="button" onClick={onApply} title="Apply filters" style={{
          background: "#1a1a2e", color: "#fff", border: "none",
          borderRadius: "50%", width: "52px", height: "52px",
          cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
          boxShadow: "0 6px 18px rgba(26,26,46,0.28)",
        }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="11" cy="11" r="8" />
            <line x1="21" y1="21" x2="16.65" y2="16.65" />
          </svg>
        </button>
      </div>
    </div>
  );
};

/* ── Horizontal filter bar (option 2: filters on top) ──
   Same data + logic as FilterPanel; just a compact top row of pill controls
   bound to the shared `filters` state. */
const FilterBar = ({ filters, setFilters }) => {
  const { vehicleType = "", femaleOnly = false, departTime, amenity, minSeats } = filters;
  const set = (patch) => setFilters((f) => ({ ...f, ...patch }));
  const chip = (active) => ({
    display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer",
    fontFamily: "inherit", fontSize: 13, fontWeight: 600,
    padding: "8px 14px", borderRadius: 999,
    border: "1px solid " + (active ? "#1a1a2e" : "#e5e7eb"),
    background: active ? "#1a1a2e" : "#fff",
    color: active ? "#fff" : "#374151",
    transition: "all 0.15s",
  });
  const stepBtn = {
    width: 24, height: 24, borderRadius: "50%", border: "none",
    background: "#1a1a2e", color: "#fff", cursor: "pointer",
    fontFamily: "inherit", fontSize: 15, lineHeight: 1,
    display: "inline-flex", alignItems: "center", justifyContent: "center",
  };
  return (
    <div style={{
      background: "#fff", border: "1px solid #eef0f4", borderRadius: 16,
      padding: "12px 14px", marginBottom: 18,
      display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center",
      boxShadow: "0 4px 16px rgba(15,15,46,0.05)",
    }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: "#9ca3af", letterSpacing: "0.07em", textTransform: "uppercase", marginRight: 2 }}>Filters</span>
      <button type="button" style={chip(vehicleType === "car")} onClick={() => set({ vehicleType: vehicleType === "car" ? "" : "car" })}>Car</button>
      <button type="button" style={chip(vehicleType === "bike")} onClick={() => set({ vehicleType: vehicleType === "bike" ? "" : "bike" })}>Bike</button>
      <button type="button" style={chip(femaleOnly)} onClick={() => set({ femaleOnly: !femaleOnly })}>Female rider</button>
      <button type="button" style={chip(amenity === "pets")} onClick={() => set({ amenity: amenity === "pets" ? "" : "pets" })}>Pets</button>
      <button type="button" style={chip(amenity === "no-smoking")} onClick={() => set({ amenity: amenity === "no-smoking" ? "" : "no-smoking" })}>No smoking</button>
      <button type="button" style={chip(amenity === "smoking")} onClick={() => set({ amenity: amenity === "smoking" ? "" : "smoking" })}>Smoking</button>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 8, border: "1px solid #e5e7eb", borderRadius: 999, padding: "4px 10px" }}>
        <span style={{ fontSize: 13, color: "#6b7280", fontWeight: 600 }}>Seats</span>
        <button type="button" aria-label="Fewer seats" style={stepBtn} onClick={() => set({ minSeats: Math.max(0, (minSeats || 0) - 1) })}>−</button>
        <span style={{ fontSize: 13, fontWeight: 700, minWidth: 14, textAlign: "center" }}>{minSeats || 0}</span>
        <button type="button" aria-label="More seats" style={stepBtn} onClick={() => set({ minSeats: Math.min(8, (minSeats || 0) + 1) })}>+</button>
      </span>
    </div>
  );
};

/* ── Main ── */
export default function TravelMate() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // ── Auth + profile check before connecting to a ride ────────────────
  // Returns true if the user is logged in AND has a complete profile.
  // If either condition fails, stashes the rideId and routes the user
  // through /login → /otp → /profile-setup → /findrideplan (chain is
  // driven by pendingUnlockRideId breadcrumb set here).
  const handleConnect = async (rideId) => {
    if (userActiveStatus?.hasActiveCreatedRide) {
      setNotice("You already have a ride in progress. You can join another ride once your current ride is completed or cancelled.");
      return;
    }
    if (userActiveStatus?.hasActiveJoinedRide && String(userActiveStatus.activeJoinedRide?.rideId) !== String(rideId)) {
      setNotice("You’ve already joined an active ride. You can join another once your current ride is completed or cancelled.");
      return;
    }

    const phone = localStorage.getItem("phone") || "";
    const phoneLooksValid = /^\+?\d{10,13}$/.test(phone);

    // ── Step 1: Not logged in → send to login ──
    if (!phoneLooksValid) {
      setPendingIntent("pendingUnlockRideId", rideId);
      navigate("/login");
      return;
    }

    // ── Step 2: Logged in — check profile completeness ──
    try {
      const API_BASE = import.meta.env.VITE_APP_URL || "https://travelmate-backend-dzpq.onrender.com";
      const r = await axios.get(
        `${API_BASE}/api/auth/profile?phone=${encodeURIComponent(phone)}`,
        { timeout: 6000 }
      );
      const u = r?.data?.user || r?.data || {};
      const hasProfile = !!(u.fullName && u.city);

      if (!hasProfile) {
        // Logged in but profile incomplete → set up profile first, then plan
        setPendingIntent("pendingUnlockRideId", rideId);
        navigate("/profile-setup");
        return;
      }
    } catch (e) {
      // Profile check failed → route through login to be safe
      setPendingIntent("pendingUnlockRideId", rideId);
      navigate("/login");
      return;
    }

    // ── Step 3: Logged in + profile complete → open ride details, where the
    // free "Request to Ride" flow lives (no paid unlock). ──
    setPendingIntent("pendingUnlockRideId", rideId);
    navigate(`/ride-detail?rideId=${rideId}`);
  };

  const queryFrom = searchParams.get("from") || "";
  const queryTo   = searchParams.get("to")   || "";
  // Selected vehicle type (car | bike) carried in the URL for backend filtering.
  const queryVehicle = (searchParams.get("vehicle") || "").toLowerCase();
  // Selected-place coordinates carried in the URL for geographic/nearby search.
  const queryFromLat = searchParams.get("fromLat") || "";
  const queryFromLon = searchParams.get("fromLon") || "";
  const queryToLat   = searchParams.get("toLat")   || "";
  const queryToLon   = searchParams.get("toLon")   || "";

  // Helper kept for the date input's `min` attribute below.
  const todayISO = () => new Date().toISOString().split("T")[0];

  // IMPORTANT: do NOT pre-fill the date with today when the URL doesn't
  // carry one. Auto-defaulting to today silently hides every ride the
  // user posted for a future date — which is the most common case.
  // Mirror exactly what's in the URL (empty = no date filter).
  const [from, setFrom] = useState(queryFrom);
  const [to,   setTo]   = useState(queryTo);
  // Coordinates of the place the user picked from the suggestions (for
  // geographic/nearby matching). Cleared when they edit the text manually.
  const [fromCoords, setFromCoords] = useState(
    queryFromLat && queryFromLon ? { lat: queryFromLat, lon: queryFromLon } : null
  );
  const [toCoords, setToCoords] = useState(
    queryToLat && queryToLon ? { lat: queryToLat, lon: queryToLon } : null
  );

  const [rides, setRides] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  // Bumped whenever the tab regains focus so seat counts (confirmed /
  // available) refresh after a request is accepted / rejected / cancelled
  // elsewhere — keeps the card in sync with the latest backend data.
  const [reloadKey, setReloadKey] = useState(0);
  // Map of rideId -> the viewer's own booking { reqId, status, paymentStatus }
  // for this ride, so a confirmed booking can show PAY NOW / Payment Completed
  // right on the card. Only fetched when the viewer is logged in.
  const [bookingByRide, setBookingByRide] = useState({});
  const [userActiveStatus, setUserActiveStatus] = useState(null);
  // Result sort order for the toolbar: earliest | fare | seats
  const [sortBy, setSortBy] = useState("earliest");

  // Styled in-app notice (replaces the browser's native alert()).
  const [notice, setNotice] = useState("");

  // ── Search mode: "area" (from/to, existing) | "bus" (by bus number) ──
  // Opens straight on the Bus Number tab when the URL has ?mode=bus (used by the
  // homepage "Find Bus Route" button and the old /bus-routes redirect).
  const [searchMode, setSearchMode] = useState(
    searchParams.get("mode") === "bus" ? "bus" : "area"
  );
  const [busNo, setBusNo] = useState("");
  const [busRoute, setBusRoute] = useState(null);   // the matched admin bus route
  const [busRides, setBusRides] = useState(null);   // posted rides along that route
  const [busLoading, setBusLoading] = useState(false);
  const [busError, setBusError] = useState("");
  const busKey = (s) => String(s || "").toUpperCase().replace(/[\s-]+/g, "");

  // Search by bus number: show the admin route AND the user-posted rides that
  // travel along it (reuses the existing bus-route lookup + for-bus matcher — no
  // duplicate search system).
  const runBusSearch = async () => {
    const key = busKey(busNo);
    if (!key) { setBusError("Please enter a bus number."); return; }
    setBusError(""); setBusLoading(true); setBusRoute(null); setBusRides(null);
    try {
      const [routeRes, ridesRes] = await Promise.allSettled([
        axios.get(`${API_BASE}/api/bus-routes/${encodeURIComponent(key)}`, { timeout: 12000 }),
        axios.get(`${API_BASE}/api/rides/for-bus/${encodeURIComponent(key)}`, { timeout: 12000 }),
      ]);
      const route = routeRes.status === "fulfilled" && routeRes.value?.data?.data ? routeRes.value.data.data : null;
      setBusRoute(route);
      const rlist = ridesRes.status === "fulfilled" && Array.isArray(ridesRes.value?.data?.data) ? ridesRes.value.data.data : [];
      setBusRides(rlist);
      if (!route) {
        setBusError(`No Chennai bus route found for number “${busNo.trim()}”. Check the number and try again.`);
      }
    } catch (e) {
      setBusError("Couldn’t load this bus route. Please try again.");
      setBusRides([]);
    } finally {
      setBusLoading(false);
    }
  };

  useEffect(() => {
    const ph = localStorage.getItem("phone") || "";
    const uid = localStorage.getItem("userId") || "";
    if (!ph && !uid) return;
    checkUserActiveStatus(ph, uid).then((st) => {
      setUserActiveStatus(st || null);
    }).catch(() => {});
  }, [reloadKey]);

  // Sidebar filters (applied client-side to the rides list)
  // vehicleType + femaleOnly are independent — they combine with AND.
  const [filters, setFilters] = useState({
    vehicleType: queryVehicle || "",     // "" | "car" | "bike" (seeded from URL)
    femaleOnly: false,   // true = require Female rider
    departTime: "",      // "" or "HH:MM" (rides ≥ this time)
    amenity: "",         // "" | "smoking" | "pets"
    minSeats: 0,
  });
  const resetFilters = () =>
    setFilters({ vehicleType: "", femaleOnly: false, departTime: "", amenity: "", minSeats: 0 });

  // The round Search button just scrolls to the top of the cards list
  const applyFilters = () => {
    const cards = document.getElementById("ff-cards");
    if (cards) cards.scrollIntoView({ behavior: "auto", block: "start" });
  };

  // Apply filters
  const matchesAmenity = (r, amenity) => {
    if (!amenity) return true;
    const t = (r.additionalInfo || "").toLowerCase();
    // Smoking uses the real backend boolean; fall back to notes text for older
    // API responses that don't include the field yet.
    const smokingOK = typeof r.smokingAllowed === "boolean"
      ? r.smokingAllowed
      : (/\bsmok/.test(t) && !/\bno\s+smok/.test(t) && !/non[-\s]?smok/.test(t) && !/smoking\s+(is\s+)?not\s+allowed/.test(t));
    if (amenity === "smoking")     return smokingOK === true;
    if (amenity === "no-smoking")  return smokingOK === false;
    if (amenity === "pets") {
      // Prefer the real backend boolean; fall back to notes text for older
      // API responses that don't include the field yet.
      if (typeof r.petAllowed === "boolean") return r.petAllowed;
      return /\bpets?\b/.test(t) && !/\bno\s+pets?\b/.test(t) && !/pets?\s+not\s+allowed/.test(t);
    }
    return true;
  };
  const visibleRides = rides.filter((r) => {
    const v = (r.vehicle || "").trim().toLowerCase();
    const g = (r.gender || "").trim().toLowerCase();

    // Vehicle filter — single-select Car or Bike (independent of femaleOnly)
    if (filters.vehicleType === "car"  && v !== "car")  return false;
    if (filters.vehicleType === "bike" && v !== "bike") return false;

    // Female-only — independent toggle, combines with Car/Bike via AND
    if (filters.femaleOnly && g !== "female") return false;

    if (!matchesAmenity(r, filters.amenity)) return false;
    // Seats filter must compare against REMAINING (free) seats, not the ride's
    // original total — otherwise a ride with 2 free seats still shows when the
    // user asks for 3.
    if (filters.minSeats > 0) {
      const remaining =
        typeof r.remainingSeats === "number" ? r.remainingSeats
        : typeof r.seatsAvailable === "number" ? r.seatsAvailable : 0;
      if (remaining < filters.minSeats) return false;
    }

    return true;
  });

  // Free seats on a ride, preferring live backend figures.
  const seatsOf = (r) =>
    typeof r.remainingSeats === "number" ? r.remainingSeats
    : typeof r.seatsAvailable === "number" ? r.seatsAvailable : 0;

  // Apply the toolbar sort on top of the filtered list.
  const sortedRides = [...visibleRides].sort((a, b) => {
    if (sortBy === "fare") return (Number(a.farePerSeat) || 0) - (Number(b.farePerSeat) || 0);
    if (sortBy === "seats") return seatsOf(b) - seatsOf(a);
    return `${a.date || ""} ${a.time || ""}`.localeCompare(`${b.date || ""} ${b.time || ""}`);
  });

  // Mirror URL params back into local state whenever they change so
  // the search-bar inputs reflect the active query (e.g. when the user
  // navigates here from another page with ?from=…&to=…&date=…).
  useEffect(() => {
    setFrom(queryFrom);
    setTo(queryTo);
  }, [queryFrom, queryTo]);

  // Fetch rides ONLY when the user has actually clicked Find Ride —
  // detected by the presence of AT LEAST one filter (from / to / date)
  // in the URL. From-only, To-only, Date-only and any combination all
  // work. With nothing in the URL we render a "fill the form and tap
  // Find Ride" empty state instead of hammering the API.
  // 8-second axios timeout + 10-second safety timer so the spinner
  // can never get stuck if the backend hangs.
  useEffect(() => {
    const hasAnyFilter = !!(queryFrom || queryTo);
    if (!hasAnyFilter) {
      // No search yet — clear any previous results and bail out
      setRides([]);
      setLoading(false);
      setError("");
      setNotFound(false);
      return;
    }

    let cancelled = false;
    const ctrl = new AbortController();

    setLoading(true);
    setError("");
    setNotFound(false);

    const safetyTimer = setTimeout(() => {
      if (cancelled) return;
      setLoading(false);
      setError((cur) =>
        cur || "Backend is taking too long to respond. Please try again."
      );
    }, 10000);

    const qp = new URLSearchParams();
    if (queryFrom) qp.set("from", queryFrom);
    if (queryTo)   qp.set("to",   queryTo);
    // NOTE: we intentionally do NOT send `vehicle` to the backend. Fetch ALL
    // rides for the route regardless of vehicle, then let the sidebar Car/Bike
    // toggle filter them client-side. Otherwise, searching Bike on the front
    // page would lock the fetch to bike-only, and switching to Car in the
    // sidebar could never reveal a Car ride that was never fetched.
    if (queryFromLat && queryFromLon) { qp.set("fromLat", queryFromLat); qp.set("fromLon", queryFromLon); }
    if (queryToLat && queryToLon)     { qp.set("toLat", queryToLat);     qp.set("toLon", queryToLon); }
    const url = `${API_BASE}/api/rides/search?${qp.toString()}`;

    axios
      .get(url, { timeout: 8000, signal: ctrl.signal })
      .then(({ data }) => {
        if (cancelled) return;
        setRides(data?.data || []);
        if (!data?.data || data.data.length === 0) {
          setNotFound(true);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (axios.isCancel(err)) return;
        const isTimeout =
          err?.code === "ECONNABORTED" || err?.message?.includes("timeout");
        const isNetworkDown =
          err?.code === "ERR_NETWORK" || err?.message === "Network Error";
        const status = err?.response?.status;
        const apiMsg = err?.response?.data?.message || err?.response?.data?.error;

        let msg;
        if (isTimeout) {
          msg = `Server at ${API_BASE} is taking too long. If it's hosted on Render free-tier it may be cold-starting — try again in 15s.`;
        } else if (isNetworkDown) {
          msg = `Could not reach the backend at ${API_BASE}. Make sure the server is running (cd server && node server.js) and that VITE_APP_URL in client/.env points to it.`;
        } else if (status >= 500) {
          msg = `Server error (HTTP ${status}): ${apiMsg || "check the backend terminal for details"}.`;
        } else if (apiMsg) {
          msg = `${apiMsg}${status ? ` (HTTP ${status})` : ""}`;
        } else {
          msg = `Could not load rides${status ? ` (HTTP ${status})` : ""}. URL: ${url}`;
        }
        setError(msg);
        // Also log full error to console so you can inspect it in DevTools
        console.error("[Findfriend] search failed:", { url, err });
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
        clearTimeout(safetyTimer);
      });

    return () => {
      cancelled = true;
      ctrl.abort();
      clearTimeout(safetyTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryFrom, queryTo, queryVehicle, queryFromLat, queryFromLon, queryToLat, queryToLon, reloadKey]);

  // Refresh seat counts when the user returns to this tab (e.g. after
  // accepting / cancelling a request on the Requests page). Re-runs the
  // fetch above via reloadKey so confirmed / available seats stay current.
  useEffect(() => {
    const onFocus = () => setReloadKey((k) => k + 1);
    const onVisible = () => { if (document.visibilityState === "visible") setReloadKey((k) => k + 1); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Load the viewer's own bookings (outgoing requests) so cards can show
  // PAY NOW for a confirmed-but-unpaid booking. Refreshes with reloadKey.
  useEffect(() => {
    const ph = enforceSession();
    if (!ph) { setBookingByRide({}); return; }
    let cancelled = false;
    axios
      .get(`${API_BASE}/api/rides/requests/outgoing`, { params: { phone: ph }, timeout: 7000 })
      .then(({ data }) => {
        if (cancelled) return;
        const map = {};
        (data?.data || []).forEach((r) => {
          if (r.ride && r.ride._id) {
            map[String(r.ride._id)] = {
              reqId: r._id,
              status: r.status,
              paymentStatus: r.paymentStatus || "none",
            };
          }
        });
        setBookingByRide(map);
      })
      .catch(() => { if (!cancelled) setBookingByRide({}); });
    return () => { cancelled = true; };
  }, [reloadKey]);

  // PAY NOW from a card → go to the ride detail and auto-open payment (?pay=1).
  // The detail page's payNow enforces the session and preserves context if the
  // user needs to log in first.
  const handlePay = (rideId) => {
    navigate(`/ride-detail?rideId=${rideId}&pay=1`);
  };

  // Submit search bar → at LEAST one filter (From or To or Date) is
  // enough. Date-only, From+Date, To+Date, full trio, etc. all work.
  // Whatever the user filled gets written to the URL which kicks off
  // the fetch above.
  const handleSearch = (e) => {
    e?.preventDefault?.();
    const f = from.trim(), t = to.trim();

    if (!f && !t) {
      setError("Please fill at least one of From or To before searching.");
      return;
    }
    if (f && t && f.toLowerCase() === t.toLowerCase()) {
      setError("'From' and 'To' cannot be the same.");
      return;
    }

    setError("");
    const params = {};
    if (f) params.from = f;
    if (t) params.to   = t;
    if (fromCoords) { params.fromLat = fromCoords.lat; params.fromLon = fromCoords.lon; }
    if (toCoords)   { params.toLat = toCoords.lat;     params.toLon = toCoords.lon; }
    setSearchParams(params);
  };

  const clearFilter = () => {
    setFrom(""); setTo(""); setFromCoords(null); setToCoords(null);
    setSearchParams({});
  };

  return (
    <div className="ff-page" style={{ minHeight: "100vh", background: "var(--tm-internal-bg)", fontFamily: "'DM Sans', 'Segoe UI', system-ui, sans-serif" }}>

      {/* Shared Header — same navbar across the whole app */}
      <Header />

      {/* Styled notice dialog (replaces native alert) */}
      {notice && (
        <div
          onClick={() => setNotice("")}
          style={{ position: "fixed", inset: 0, zIndex: 100000, background: "rgba(15,15,30,0.55)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
        >
          <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{
            width: "100%", maxWidth: 400, background: "#fff", borderRadius: 16,
            boxShadow: "0 24px 60px rgba(0,0,0,0.3)", padding: "24px 22px", textAlign: "center",
          }}>
            <div style={{ width: 52, height: 52, borderRadius: "50%", margin: "0 auto 14px", background: "#fff7ed", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 26 }} aria-hidden="true">⚠️</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: "#14163a", marginBottom: 6 }}>Ride in progress</div>
            <div style={{ fontSize: 14, color: "#4b5563", lineHeight: 1.6, marginBottom: 20 }}>{notice}</div>
            <button type="button" onClick={() => setNotice("")} style={{
              width: "100%", background: "#7c3aed", color: "#fff", border: "none", borderRadius: 12,
              padding: "12px", fontWeight: 800, fontSize: 14, cursor: "pointer", fontFamily: "inherit",
            }}>Got it</button>
          </div>
        </div>
      )}

      {/* ── Hero strip ──
          Dark navy section behind the search bar with the same
          floating pink icons as the FindRide hero. Position:relative
          + overflow:hidden are required so the FloatingIconsBg layer
          can clip its icons to this section. */}
      <section
        className="ff-hero"
        style={{
          position: "relative",
          overflow: "hidden",
          background:
            "linear-gradient(160deg, #e9e0fb 0%, #efe6fb 48%, #fbe3f0 100%)",
          borderBottom: "1px solid rgba(124,58,237,0.10)",
          padding: "34px 48px 44px",
        }}
      >
        {/* Heading above the search bar */}
        <div style={{ position: "relative", zIndex: 2, textAlign: "center", marginBottom: 18 }}>
          <h1 style={{ color: "#2a1a66", fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em", margin: 0 }}>Find your ride</h1>
          <p style={{ color: "#6b5a98", fontSize: 14, margin: "6px 0 0" }}>
            {searchMode === "bus"
              ? "Enter a bus number to see its route and rides along it"
              : "Enter where you're starting from and where you're headed"}
          </p>

          {/* Search-mode toggle: By Area (from/to) | By Bus Number */}
          <div style={{ display: "inline-flex", gap: 6, marginTop: 14, background: "rgba(255,255,255,0.7)", border: "1px solid rgba(124,58,237,0.18)", borderRadius: 999, padding: 4 }}>
            {[["area", "📍 By Area"], ["bus", "🚌 By Bus Number"]].map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setSearchMode(m)}
                style={{
                  border: "none", cursor: "pointer", borderRadius: 999,
                  padding: "8px 18px", fontSize: 13.5, fontWeight: 800, fontFamily: "inherit",
                  background: searchMode === m ? "#7c3aed" : "transparent",
                  color: searchMode === m ? "#fff" : "#5b21b6",
                  boxShadow: searchMode === m ? "0 4px 12px rgba(124,58,237,0.28)" : "none",
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* ── Search Bar ── */}
        {/* Override LocationSearch's chunky default styling so From/To match Date + Find Ride */}
        <style>{`
          .ff-search-bar .locsearch__input {
            border: none !important;
            padding: 0 !important;
            background: transparent !important;
            font-size: 14px !important;
            color: #333 !important;
            height: auto !important;
          }
          .ff-search-bar .locsearch__input:focus {
            box-shadow: none !important;
          }
          /* keep the search bar above the floating icons */
          .ff-hero .ff-search-bar { position: relative; z-index: 2; }

          /* The field being typed in must sit ABOVE the sibling field after
             it, otherwise the (later-in-DOM) "To" field paints over the
             "From" suggestions dropdown (dropdown appears cut off / behind). */
          .ff-search-card .ff-field { z-index: 1; }
          .ff-search-card .ff-field:focus-within { z-index: 3000; }
          .ff-search-card .ff-field .locsearch__dropdown,
          .ff-search-card .ff-field .locsearch__empty { z-index: 99999; }

          /* Never allow horizontal scroll on the Find Ride page (mobile). */
          .ff-page { overflow-x: hidden; }

          /* ─── RESPONSIVE BREAKDOWN (page-local, beats inline styles) ───
             Inline style props on each field force height: 64, padding:
             "0 20px", flex: "1 1 0" etc. — those need to be defeated on
             tablet/mobile. Class-on-element + !important wins reliably. */

          /* TABLET ≤ 1024px — 2-col grid, slightly shorter fields */
          @media (max-width: 1024px) {
            .ff-search-card {
              flex-wrap: wrap !important;
              gap: 10px !important;
              padding: 14px !important;
              border-radius: 18px !important;
            }
            .ff-search-card .ff-field,
            .ff-search-card .ff-find-btn {
              flex: 1 1 calc(50% - 5px) !important;
              min-width: 0 !important;
              height: 56px !important;
              padding: 0 14px !important;
              border-radius: 14px !important;
              box-sizing: border-box !important;
            }
            .ff-search-card .ff-find-btn { padding: 0 20px !important; font-size: 15px !important; }
          }

          /* PHONE ≤ 640px — stack 1-per-row, full-width, snug fields */
          @media (max-width: 640px) {
            .ff-search-card {
              flex-direction: column !important;
              flex-wrap: nowrap !important;
              align-items: stretch !important;   /* full-width, no side shift */
              gap: 10px !important;
              padding: 12px !important;
              border-radius: 16px !important;
              max-width: 100% !important;
              width: 100% !important;
              box-sizing: border-box !important;
            }
            .ff-search-card .ff-field,
            .ff-search-card .ff-find-btn {
              /* flex:0 0 auto — in a column, a % flex-basis would apply to the
                 VERTICAL axis and mis-size the field; auto respects height. */
              flex: 0 0 auto !important;
              width: 100% !important;
              height: 52px !important;
              min-width: 0 !important;
              margin: 0 !important;
              padding: 0 14px !important;
              border-radius: 12px !important;
              box-sizing: border-box !important;
            }
            /* keep icon + input on one baseline, text vertically centred */
            .ff-search-card .ff-field {
              display: flex !important;
              align-items: center !important;
              gap: 10px !important;
            }
            .ff-search-card .ff-find-btn {
              display: flex !important;
              align-items: center !important;
              justify-content: center !important;
            }
            .ff-search-card .ff-field svg {
              width: 18px !important;
              height: 18px !important;
              flex-shrink: 0 !important;
            }
            .ff-search-card .ff-find-btn {
              padding: 0 16px !important;
              font-size: 15px !important;
              min-width: 0 !important;
            }
          }

          /* SMALL PHONE ≤ 380px — tighter still */
          @media (max-width: 380px) {
            .ff-search-card { padding: 10px !important; gap: 6px !important; }
            .ff-search-card .ff-field,
            .ff-search-card .ff-find-btn { height: 46px !important; font-size: 14px !important; }
          }

          /* ── Hero strip padding shrinks on smaller screens ── */
          @media (max-width: 1024px) { .ff-hero { padding: 28px 22px 36px !important; } }
          @media (max-width: 640px)  { .ff-hero { padding: 22px 12px 28px !important; } }
          @media (max-width: 380px)  { .ff-hero { padding: 18px 10px 22px !important; } }

          /* ── Filter chip area — tighten side gutters on mobile ── */
          @media (max-width: 640px) {
            .ff-page > div[style*="padding: \\"12px 48px 0\\""] {
              padding: 10px 12px 0 !important;
            }
          }

          /* ── Results body (full width; filters live in the top bar) ── */
          .ff-cards-col { width: 100%; }
          @media (max-width: 720px) {
            .ff-body-flex { padding: 10px 12px 44px !important; }
          }
          @media (max-width: 480px) {
            .ff-body-flex { padding: 8px 10px 36px !important; }
          }

          /* ── Ride card — stack route info above the map ── */
          @media (max-width: 720px) {
            .ff-ride-card { padding: 16px !important; border-radius: 18px !important; }
            .ff-ride-row { flex-direction: column !important; gap: 12px !important; }
            .ff-ride-map { width: 100% !important; height: 180px !important; border-radius: 14px !important; }
          }
          @media (max-width: 480px) { .ff-ride-map { height: 160px !important; } }
          @media (max-width: 360px) { .ff-ride-map { height: 140px !important; } }
        `}</style>
        <form className="ff-search-bar" onSubmit={(e) => { e.preventDefault(); if (searchMode === "bus") runBusSearch(); else handleSearch(e); }} style={{ display: "flex", justifyContent: "center" }}>
        <div className="ff-search-card" style={{
          background: "#ffffff",
          borderRadius: "16px",
          padding: "10px 10px",
          display: "flex",
          alignItems: "center",
          gap: "10px",
          width: "100%",
          maxWidth: "860px",
          boxShadow: "0 12px 30px rgba(15, 15, 46, 0.12)",
        }}>
          {/* ── BUS NUMBER mode: single bus-number input ── */}
          {searchMode === "bus" && (
            <div className="ff-field ff-field--bus" style={{
              background: "#fff", border: "1px solid #e5e7eb", borderRadius: "12px",
              padding: "0 14px", height: 48, display: "flex", alignItems: "center", gap: "10px",
              flex: "1 1 0", minWidth: 0, boxSizing: "border-box",
            }}>
              <span aria-hidden="true" style={{ fontSize: 18 }}>🚌</span>
              <input
                type="text"
                value={busNo}
                onChange={(e) => setBusNo(e.target.value)}
                placeholder="Bus number (e.g. 102, 21G, 91C)"
                autoComplete="off"
                style={{ flex: 1, minWidth: 0, border: "none", outline: "none", background: "transparent", fontSize: 14, color: "#333", fontFamily: "inherit" }}
              />
            </div>
          )}

          {/* ── AREA mode: From + To autocomplete (existing) ── */}
          {searchMode === "area" && (<>
          {/* From — Tamil Nadu district autocomplete */}
          <div className="ff-field ff-field--from" style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: "12px",
            padding: "0 14px",
            height: 48,
            display: "flex",
            alignItems: "center",
            gap: "10px",
            flex: "1 1 0",
            minWidth: 0,
            position: "relative",
            boxSizing: "border-box",
          }}>
            {/* Open-circle pin icon — matches Figma "From" glyph */}
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#7a8294" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
            </svg>
            <div style={{ flex: 1, minWidth: 0 }}>
              <LocationSearch
                placeholder="From"
                value={from}
                onChange={(v) => { setFrom(v); setFromCoords(null); }}
                onSelect={(item) => { setFrom(item.display_name); setFromCoords({ lat: item.lat, lon: item.lon }); }}
              />
            </div>
          </div>

          {/* To — Tamil Nadu district autocomplete */}
          <div className="ff-field ff-field--to" style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: "12px",
            padding: "0 14px",
            height: 48,
            display: "flex",
            alignItems: "center",
            gap: "10px",
            flex: "1 1 0",
            minWidth: 0,
            position: "relative",
            boxSizing: "border-box",
          }}>
            {/* Map-pin glyph for "To" */}
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#7a8294" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            <div style={{ flex: 1, minWidth: 0 }}>
              <LocationSearch
                placeholder="To"
                value={to}
                onChange={(v) => { setTo(v); setToCoords(null); }}
                onSelect={(item) => { setTo(item.display_name); setToCoords({ lat: item.lat, lon: item.lon }); }}
              />
            </div>
          </div>

          </>)}

          {/* Find Ride — yellow rounded CTA, matches Figma */}
          <button type="submit" className="ff-find-btn" style={{
            background: "#f5c518",
            color: "#111",
            border: "none",
            borderRadius: "12px",
            padding: "0 26px",
            height: 48,
            fontWeight: 700,
            fontSize: "15px",
            cursor: "pointer",
            whiteSpace: "nowrap",
            flex: "0 0 auto",
            minWidth: 130,
            boxSizing: "border-box",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            fontFamily: "inherit",
            boxShadow: "0 4px 14px rgba(245, 197, 24, 0.35)",
          }}>
            Find
          </button>
        </div>
      </form>
      </section>

      {/* Results toolbar (count + sort) + horizontal filter bar — option 2 */}
      {searchMode === "area" && (queryFrom || queryTo) && (
        <div style={{ maxWidth: 1180, margin: "0 auto", width: "100%", padding: "16px clamp(12px,4vw,48px) 0", boxSizing: "border-box" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
            <div style={{ fontSize: 14, color: "#374151" }}>
              {!loading && !error && (
                <><b style={{ color: "#1a1a2e", fontWeight: 800 }}>{sortedRides.length}</b> {sortedRides.length === 1 ? "ride" : "rides"} </>
              )}
              <span style={{ color: "#6b7280" }}>{queryFrom || "Anywhere"} → {queryTo || "Anywhere"}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "#6b7280", background: "#fff", border: "1px solid #e5e7eb", borderRadius: 999, padding: "7px 12px" }}>
                Sort
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} style={{ border: "none", background: "transparent", fontFamily: "inherit", fontSize: 13, fontWeight: 700, color: "#1a1a2e", cursor: "pointer", outline: "none" }}>
                  <option value="earliest">Earliest</option>
                  <option value="fare">Lowest fare</option>
                  <option value="seats">Most seats</option>
                </select>
              </span>
              <button onClick={clearFilter} style={{ background: "transparent", border: "none", color: "#7c3aed", fontWeight: 700, cursor: "pointer", fontSize: 13 }}>Clear</button>
            </div>
          </div>
          <FilterBar filters={filters} setFilters={setFilters} />
        </div>
      )}

      {/* Body — full-width results (filters now live in the top bar) */}
      <div className="ff-body-flex" style={{
        maxWidth: 1180, margin: "0 auto", width: "100%",
        padding: "6px clamp(12px,4vw,48px) 60px", boxSizing: "border-box",
      }}>
        <div id="ff-cards" className="ff-cards-col" style={{ display: "flex", flexDirection: "column", gap: "20px" }}>

          {/* ───────── BUS NUMBER mode results ───────── */}
          {searchMode === "bus" && (
            <>
              {busLoading && <LoadingRides />}

              {!busLoading && busError && !busRoute && (
                <div style={{ background: "#fff7ed", border: "1px solid #fed7aa", color: "#9a3412", borderRadius: 12, padding: 18, textAlign: "center", lineHeight: 1.7 }}>
                  {busError}
                </div>
              )}

              {!busLoading && !busRoute && busRides === null && !busError && (
                <div style={{ background: "#fff", border: "1px dashed #cbd5e1", borderRadius: 14, padding: "44px 24px", textAlign: "center", color: "#475569" }}>
                  <div style={{ fontSize: 36, marginBottom: 10 }}>🚌</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: "#1a1a2e", marginBottom: 6 }}>Search by bus number</div>
                  <div style={{ fontSize: 13, lineHeight: 1.6 }}>Enter a Chennai <b>bus number</b> above and tap <b>Find</b> to see its full route and any rides travelling along it.</div>
                </div>
              )}

              {/* Matched bus route: full route + stops + timings */}
              {!busLoading && busRoute && (
                <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "18px", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
                    <span style={{ background: "#7c3aed", color: "#fff", borderRadius: 8, padding: "3px 10px", fontWeight: 800, fontSize: 13 }}>Bus {busRoute.busNumber}</span>
                    {busRoute.operator && <span style={{ fontSize: 12.5, color: "#6b7280" }}>{busRoute.operator}</span>}
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 800, color: "#14163a", marginBottom: 10 }}>
                    {busRoute.from} <span style={{ color: "#7c3aed" }}>→</span> {busRoute.to}
                  </div>
                  {/* Stop sequence with timings */}
                  <div style={{ display: "grid", gap: 4, marginBottom: 12 }}>
                    {[{ name: busRoute.from, departureTime: busRoute.stops?.[0]?.departureTime },
                      ...(busRoute.stops || []),
                      { name: busRoute.to }]
                      .filter((s, i, a) => s && s.name && !(i > 0 && a[i - 1] && a[i - 1].name === s.name))
                      .map((s, i, arr) => (
                        <div key={i} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
                          <span style={{ width: 9, height: 9, borderRadius: "50%", flexShrink: 0, background: i === 0 ? "#22c55e" : i === arr.length - 1 ? "#ef4444" : "#7c3aed" }} />
                          <span style={{ color: "#1f2937", fontWeight: i === 0 || i === arr.length - 1 ? 700 : 500 }}>{s.name}</span>
                          {(s.arrivalTime || s.departureTime) && (
                            <span style={{ fontSize: 11.5, color: "#9ca3af", marginLeft: "auto" }}>{s.arrivalTime || s.departureTime}</span>
                          )}
                        </div>
                      ))}
                  </div>
                  <BusRouteMap route={busRoute} height={260} />

                  {/* Post-a-ride CTA — sits directly under the route map. Always
                      shown for a loaded bus route, whether or not rides already
                      exist. Multiple users can post rides for the same bus number;
                      this never hides when someone has already posted. The bus
                      number is passed so Post Ride prefills + links the new ride. */}
                  <div style={{
                    display: "flex", flexDirection: "column", alignItems: "center", gap: 8,
                    marginTop: 14, paddingTop: 14, borderTop: "1px dashed #e5e7eb", textAlign: "center",
                  }}>
                    <div style={{ fontSize: 13.5, color: "#6b7280" }}>
                      Travelling on bus {busRoute.busNumber}? Share your seats with others.
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/post-ride?bus=${encodeURIComponent(busRoute.busNumber)}`)}
                      style={{
                        background: "#f5c518", color: "#111", border: "none", borderRadius: 12,
                        padding: "12px 22px", fontWeight: 800, fontSize: 14.5, cursor: "pointer",
                      }}
                    >
                      + Post a Ride for Bus {busRoute.busNumber}
                    </button>
                  </div>
                </div>
              )}

              {/* Posted rides travelling along this bus route */}
              {!busLoading && busRoute && busRides && busRides.length > 0 && (
                <>
                  <div style={{ fontSize: 14, color: "#374151", padding: "2px 2px 0" }}>
                    <b style={{ color: "#1a1a2e", fontWeight: 800 }}>{busRides.length}</b> {busRides.length === 1 ? "ride" : "rides"} travelling this route
                  </div>
                  <div className="ff-cards-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 440px), 1fr))", gap: "20px" }}>
                    {busRides.map((ride) => (
                      <RideCard
                        key={ride._id}
                        ride={ride}
                        onConnect={handleConnect}
                        myBooking={bookingByRide[String(ride._id)]}
                        onPay={handlePay}
                        userActiveStatus={userActiveStatus}
                      />
                    ))}
                  </div>
                </>
              )}

              {!busLoading && busRoute && busRides && busRides.length === 0 && (
                <div style={{ background: "#fff", border: "1px solid #eceef6", borderRadius: 16, padding: "20px 18px", textAlign: "center", boxShadow: "0 4px 14px rgba(15,15,46,0.05)" }}>
                  <div style={{ fontSize: 15, fontWeight: 800, color: "#14163a", marginBottom: 4 }}>No rides on this route yet</div>
                  <div style={{ fontSize: 13, color: "#6b7280" }}>No posted carpool rides currently travel along bus {busRoute.busNumber}. Be the first to post one.</div>
                </div>
              )}
            </>
          )}

          {searchMode === "area" && loading && <LoadingRides />}

          {searchMode === "area" && !loading && error && (
            <div style={{ background: "#fff5f5", border: "1px solid #fecaca", color: "#dc2626", borderRadius: 12, padding: 16, textAlign: "center" }}>
              {error}
            </div>
          )}

          {searchMode === "area" && !loading && !error && notFound && (
            <div style={{
              background: "#fff", border: "1px solid #eef0f4", borderRadius: 18,
              padding: "40px 28px", textAlign: "center",
              boxShadow: "0 10px 30px rgba(15,15,46,0.06)",
            }}>
              <div style={{
                width: 64, height: 64, margin: "0 auto 16px", borderRadius: "50%",
                background: "#f3effe", display: "flex", alignItems: "center", justifyContent: "center",
              }}>
                <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" />
                </svg>
              </div>
              <div style={{ fontSize: 18, fontWeight: 800, color: "#1a1a2e", marginBottom: 6 }}>
                No trips found{queryFrom && <> from <b>{queryFrom}</b></>}{queryTo && <> to <b>{queryTo}</b></>}
              </div>
              <div style={{ fontSize: 14, color: "#6b7280", marginBottom: 18, lineHeight: 1.6 }}>
                Try a nearby city or a different date — or post this trip yourself and let others join you.
              </div>
              <button type="button" onClick={() => navigate("/post-ride")} style={{
                background: "#f5c518", color: "#111", border: "none", borderRadius: 999,
                padding: "12px 24px", fontWeight: 800, fontSize: 14, cursor: "pointer",
                boxShadow: "0 8px 20px rgba(245,197,24,0.32)", fontFamily: "inherit",
              }}>
                Post a ride →
              </button>
            </div>
          )}

          {/* No search yet → prompt the user to fill the form.
              "No search" = none of the URL filters are set yet. */}
          {searchMode === "area" && !loading && !error && !notFound && rides.length === 0 && !queryFrom && !queryTo && (
            <div style={{
              background: "#fff", border: "1px dashed #cbd5e1",
              borderRadius: 14, padding: "44px 24px", textAlign: "center",
              color: "#475569",
            }}>
              <div style={{ fontSize: 36, marginBottom: 10 }}>🚗</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "#1a1a2e", marginBottom: 6 }}>
                Find your next trip
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                Enter <b>From</b>, <b>To</b> or just a <b>Date</b> in the search bar above,
                then tap <b>Find</b> to see matching trips.
              </div>
            </div>
          )}

          {searchMode === "area" && !loading && !error && rides.length > 0 && visibleRides.length === 0 && (
            <div style={{ background: "#fff7ed", border: "1px solid #fed7aa", color: "#9a3412", borderRadius: 12, padding: 24, textAlign: "center", lineHeight: 1.7 }}>
              No trips match the current filters.{" "}
              <button onClick={resetFilters} style={{ background: "transparent", border: "none", color: "#7c3aed", fontWeight: 600, cursor: "pointer" }}>Reset filters</button>
            </div>
          )}

          {userActiveStatus?.hasActiveCreatedRide && (
            <div style={{
              background: "#fff7ed",
              border: "1.5px solid #f97316",
              borderRadius: 16,
              padding: "16px 20px",
              marginBottom: 20,
              color: "#9a3412",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 12,
              fontFamily: "inherit"
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 22 }}>⚠️</span>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>Active Ride in Progress</div>
                  <div style={{ fontSize: 13, color: "#c2410c", marginTop: 2 }}>
                    You have already started a ride. You cannot join another ride until your current ride is completed or cancelled.
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const id = userActiveStatus.activeRideId || userActiveStatus.activeRide?._id || "";
                  if (!id) { navigate(userActiveStatus.activeType === "live" ? "/live-rides" : "/find-friend"); return; }
                  navigate(userActiveStatus.activeType === "live" ? `/live-rides?rideId=${id}` : `/ride-live?rideId=${id}`);
                }}
                style={{
                  background: "#ea580c",
                  color: "#fff",
                  border: "none",
                  borderRadius: 8,
                  padding: "8px 14px",
                  fontSize: 13,
                  fontWeight: 700,
                  cursor: "pointer",
                  fontFamily: "inherit"
                }}
              >
                View Active Ride →
              </button>
            </div>
          )}

          {searchMode === "area" && !loading && !error && sortedRides.length > 0 && (
            <div className="ff-cards-grid" style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 440px), 1fr))",
              gap: "20px",
            }}>
              {sortedRides.map((ride) => (
                <RideCard
                  key={ride._id}
                  ride={ride}
                  onConnect={handleConnect}
                  myBooking={bookingByRide[String(ride._id)]}
                  onPay={handlePay}
                  userActiveStatus={userActiveStatus}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      <Footer />
    </div>
  );
}
