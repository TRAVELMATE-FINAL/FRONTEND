import { useEffect, useState, useRef } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";
import Spinner from "../components/Spinner/Spinner.jsx";
import Header from "../components/Header/Header.jsx";
import Footer from "../components/Footer/Footer.jsx";
import { formatTime12h } from "../utils/time.js";
import UserActions from "../components/UserActions/UserActions.jsx";
import RideMap from "../components/RideMap/RideMap";
import MapModal from "../components/RideMap/MapModal";
import { enforceSession } from "../services/session";
import { setPendingIntent, peekPendingIntent } from "../services/pendingIntent";
import { loadRazorpay } from "../utils/razorpay";
import ConfirmModal from "../components/ConfirmModal/ConfirmModal";
import { checkUserActiveStatus } from "../services/api";

const API_BASE = import.meta.env.VITE_APP_URL || "https://travelmate-backend-dzpq.onrender.com";

/* ─────────────────────────────────────────────────────────
   Inline icon set — kept identical to the design template
   the user uploaded so nothing visually shifts.
───────────────────────────────────────────────────────── */
const MoreIcon = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
    <circle cx="10" cy="5" r="1.5" fill="#9ca3af" />
    <circle cx="10" cy="10" r="1.5" fill="#9ca3af" />
    <circle cx="10" cy="15" r="1.5" fill="#9ca3af" />
  </svg>
);
const CalendarIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <rect x="1.5" y="2.5" width="13" height="12" rx="2" stroke="#6b7280" strokeWidth="1.2" />
    <path d="M1.5 6h13" stroke="#6b7280" strokeWidth="1.2" />
    <path d="M5 1.5v2M11 1.5v2" stroke="#6b7280" strokeWidth="1.2" strokeLinecap="round" />
  </svg>
);
const PersonIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <circle cx="8" cy="5" r="3" stroke="#6b7280" strokeWidth="1.2" />
    <path d="M2 14c0-3.314 2.686-5 6-5s6 1.686 6 5" stroke="#6b7280" strokeWidth="1.2" strokeLinecap="round" />
  </svg>
);
const AlertIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
    <circle cx="8" cy="8" r="6.5" stroke="#ef4444" strokeWidth="1.2" />
    <path d="M8 5v3.5" stroke="#ef4444" strokeWidth="1.5" strokeLinecap="round" />
    <circle cx="8" cy="11" r="0.8" fill="#ef4444" />
  </svg>
);
const BlueDot = () => (
  <div style={{
    width: 12, height: 12, borderRadius: "50%",
    background: "#3b82f6", border: "2px solid #fff",
    boxShadow: "0 0 0 2px #3b82f6", flexShrink: 0,
  }} />
);
const GreenDot = () => (
  <div style={{
    width: 12, height: 12, borderRadius: "50%",
    background: "#22c55e", border: "2px solid #fff",
    boxShadow: "0 0 0 2px #22c55e", flexShrink: 0,
  }} />
);

/* "YYYY-MM-DD" + "HH:MM" → "Today, 3:00 PM" / "Tomorrow, 8:30 AM" / "5 May, 11:00 AM" */
function formatDateTime(date, time) {
  if (!date && !time) return "—";
  const t = formatTime12h(time);
  if (!date) return t;
  const d = new Date(date);
  if (isNaN(d.getTime())) return `${date} ${t}`;

  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    d.getFullYear() === tomorrow.getFullYear() &&
    d.getMonth() === tomorrow.getMonth() &&
    d.getDate() === tomorrow.getDate();
  if (sameDay)    return `Today, ${t}`;
  if (isTomorrow) return `Tomorrow, ${t}`;
  return `${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}, ${t}`;
}

export default function RideDetailsPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Prefer ?rideId=… in the URL, else fall back to whatever the user
  // most-recently published or unlocked.
  const rideId =
    searchParams.get("rideId") ||
    localStorage.getItem("lastPostedRideId") ||
    peekPendingIntent("pendingUnlockRideId") ||
    "";

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Whether the *viewer* (current logged-in user) has paid — only
  // then do we reveal the full driver phone. Default false until the
  // subscription endpoint confirms an active plan.
  const [hasPaid, setHasPaid] = useState(false);

  // Request-to-ride state: this viewer's request for this ride (if any).
  const [myReq, setMyReq] = useState(null);
  const [reqBusy, setReqBusy] = useState(false);
  const [reqMsg, setReqMsg] = useState("");
  const [mapOpen, setMapOpen] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  const [payMsg, setPayMsg] = useState("");
  // Find Ride Daily plan price (admin-configured) — shown on Pay Now + in the
  // payment confirmation popup. Never hardcoded.
  const [findDailyPrice, setFindDailyPrice] = useState(null);
  const [payConfirmOpen, setPayConfirmOpen] = useState(false);
  const [reqSentOpen, setReqSentOpen] = useState(false);
  const [activeRideStatus, setActiveRideStatus] = useState(null);
  // Rider's chosen boarding / dropping point (along the route, in order) and
  // how many seats to book. Defaulted to the full journey / 1 seat once the
  // ride loads (see the effect below).
  const [boarding, setBoarding] = useState("");
  const [dropping, setDropping] = useState("");
  const [seatCount, setSeatCount] = useState(1);

  useEffect(() => {
    const ph = localStorage.getItem("phone") || "";
    const uid = localStorage.getItem("userId") || "";
    if (!ph && !uid) return;
    checkUserActiveStatus(ph, uid).then((st) => {
      setActiveRideStatus(st || null);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    axios
      .get(`${API_BASE}/api/plans/find-fee`, { timeout: 6000 })
      .then(({ data }) => {
        if (cancelled) return;
        if (Number.isFinite(Number(data?.dailyPrice))) setFindDailyPrice(Number(data.dailyPrice));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // Load the viewer's existing request for this ride (status + revealed contact).
  useEffect(() => {
    const ph = (() => { try { return localStorage.getItem("phone") || ""; } catch { return ""; } })();
    if (!rideId || !ph) return;
    let cancelled = false;
    axios
      .get(`${API_BASE}/api/rides/requests/outgoing`, { params: { phone: ph } })
      .then(({ data }) => {
        if (cancelled) return;
        const mine = (data?.data || []).find((r) => r.ride && String(r.ride._id) === String(rideId));
        setMyReq(mine || null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [rideId]);

  // PAY-FIRST request flow: the rider pays the booking fee up front; only after
  // the payment is verified does the backend create & send the request to the
  // owner. Not logged in → route through Login and return to this ride.
  const sendRequest = async () => {
    const ph = enforceSession();
    if (!ph) {
      setPendingIntent("pendingPayRideId", rideId);
      navigate("/login");
      return;
    }
    const uid = localStorage.getItem("userId") || "";
    if (activeRideStatus?.hasActiveCreatedRide) {
      setReqMsg("You have already started a ride. You cannot join another ride until your current ride is completed or cancelled.");
      return;
    }
    if (activeRideStatus?.hasActiveJoinedRide) {
      setReqMsg("You have already joined an active ride. You cannot join another ride until your current ride is completed or cancelled.");
      return;
    }

    setReqBusy(true); setReqMsg("");
    try {
      // 1) Ask the backend to book. Booking is covered by the Find Ride plan:
      //    • active Find plan  → booking confirmed instantly (no payment)
      //    • no Find plan      → 402 FIND_PLAN_REQUIRED → send them to buy it
      const { data: order } = await axios.post(
        `${API_BASE}/api/rides/${rideId}/request-order`,
        {
          riderPhone: ph, riderUserId: uid, userId: uid, message: "",
          boardingPoint: boarding || undefined,
          droppingPoint: dropping || undefined,
          seatsRequested: seatCount || 1,
        },
        { timeout: 12000 }
      );

      // Covered by an active Find Ride plan → confirmed instantly, no payment.
      if (order?.covered && order?.confirmed) {
        setMyReq({ status: "accepted", paymentStatus: "paid", bookingCode: order.bookingCode || "" });
        setReqSentOpen(true);
        setReqBusy(false);
        return;
      }

      // Legacy per-booking payment path (kept for backward-compat if the backend
      // ever returns an order). New flow confirms above or 402s below.
      await loadRazorpay();
      if (!order?.orderId) throw new Error(order?.message || "Could not start payment");

      // 2) Open Razorpay checkout.
      const rzp = new window.Razorpay({
        key: order.key,
        amount: order.amount,
        currency: order.currency || "INR",
        order_id: order.orderId,
        name: "Vooggly",
        description: "Ride request fee",
        theme: { color: "#f5c518" },
        modal: { ondismiss: () => setReqBusy(false) },
        handler: async (resp) => {
          try {
            // 3) Verify → the request is now sent to the owner.
            const { data: v } = await axios.post(
              `${API_BASE}/api/rides/requests/${order.bookingId}/request-pay-verify`,
              {
                riderPhone: ph,
                riderUserId: uid,
                userId: uid,
                razorpay_order_id: resp.razorpay_order_id,
                razorpay_payment_id: resp.razorpay_payment_id,
                razorpay_signature: resp.razorpay_signature,
              },
              { timeout: 12000 }
            );
            if (v?.success) {
              // Instant confirmation — no driver approval step.
              setMyReq({ status: "accepted", paymentStatus: "paid", bookingCode: v.bookingCode || "" });
              setReqSentOpen(true);
            } else {
              setReqMsg(v?.message || "Payment could not be confirmed. If you were charged it will be refunded.");
            }
          } catch (e) {
            setReqMsg(e.response?.data?.message || "Payment verification failed. If you were charged it will be refunded.");
          } finally {
            setReqBusy(false);
          }
        },
      });
      rzp.on("payment.failed", () => {
        setReqMsg("Payment failed. Please try again.");
        setReqBusy(false);
      });
      rzp.open();
    } catch (e) {
      if (e.response?.data?.code === "FIND_PLAN_REQUIRED") {
        // No active Find Ride plan → send them to buy it, then return here to
        // book. SecurePayment reads findReturnRideId to come back to this ride.
        try { localStorage.setItem("findReturnRideId", rideId); } catch (_e) {}
        setReqMsg("");
        navigate("/findrideplan");
      } else if (e.response?.data?.code === "ACTIVE_RIDE_EXISTS" || e.response?.data?.code === "ACTIVE_JOINED_RIDE_EXISTS") {
        setReqMsg(e.response?.data?.message || "You have already started a ride. You cannot join another ride until your current ride is completed or cancelled.");
      } else if (e.response?.status === 409) {
        setMyReq({ status: "pending" });
        setReqMsg(e.response?.data?.message || "You have already requested this ride.");
      } else {
        setReqMsg(e.response?.data?.message || "Could not start the request. Please try again.");
      }
      setReqBusy(false);
    }
  };

  // Pay Now — for a CONFIRMED (accepted) booking. Hands off to the EXISTING
  // find-ride plan / payment page (no new payment UI), which then continues
  // the existing flow back to the ride details page. Seat availability does
  // NOT gate this — the rider already holds a confirmed seat.
  //
  // Auth is preserved: if the session is missing/expired we stash the ride and
  // route through Login, returning here (?pay=1) afterward — no re-search, no
  // duplicate booking, and no profile-completion gate.
  const payNow = () => {
    const ph = enforceSession();
    if (!ph) {
      setPendingIntent("pendingPayRideId", rideId);
      try {
        if (myReq?._id) localStorage.setItem("pendingPayBookingId", String(myReq._id));
      } catch (_e) {}
      navigate("/login");
      return;
    }
    // Breadcrumb the existing plan/payment pages already read.
    setPendingIntent("pendingUnlockRideId", rideId);
    navigate(`/findrideplan?rideId=${rideId}`);
  };

  // Auto-resume payment: if we arrived with ?pay=1 (from the ride card's PAY
  // NOW, or returning here after Login), and the viewer's booking is confirmed
  // but not yet paid, open the payment window automatically — once.
  const autoPayTriggered = useRef(false);
  useEffect(() => {
    if (autoPayTriggered.current) return;
    const wantPay = searchParams.get("pay") === "1";
    if (!wantPay) return;
    if (myReq?.status === "accepted" && myReq?.paymentStatus !== "paid") {
      autoPayTriggered.current = true;
      payNow();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myReq, searchParams]);

  useEffect(() => {
    if (!rideId) {
      setLoading(false);
      setError("Nothing selected — open a trip from the Find list.");
      return;
    }
    let cancelled = false;
    const ctrl = new AbortController();
    setLoading(true);
    setError("");

    const safetyTimer = setTimeout(() => {
      if (cancelled) return;
      setLoading(false);
      setError((cur) => cur || "Backend is taking too long to respond. Please try again.");
    }, 10000);

    // Pass the viewer's own phone so the backend can decide whether to reveal
    // the driver's identity + vehicle details (only for a confirmed, paid
    // booking). Before payment the API returns neutral, non-identifying data.
    const viewerPh = (typeof window !== "undefined" && localStorage.getItem("phone")) || "";
    axios
      .get(`${API_BASE}/api/rides/${rideId}/details`, {
        params: viewerPh ? { phone: viewerPh } : undefined,
        timeout: 8000,
        signal: ctrl.signal,
      })
      .then(({ data: resp }) => {
        if (cancelled) return;
        setData(resp?.data || null);
      })
      .catch((err) => {
        if (cancelled || axios.isCancel(err)) return;
        const isTimeout = err?.code === "ECONNABORTED" || err?.message?.includes("timeout");
        const isNetDown = err?.code === "ERR_NETWORK" || err?.message === "Network Error";
        setError(
          isTimeout
            ? `Server at ${API_BASE} is taking too long. Try again in 15s.`
            : isNetDown
            ? `Could not reach the backend at ${API_BASE}. Make sure the server is running.`
            : err?.response?.data?.message || "Could not load ride details."
        );
        console.error("[RideDetail] fetch failed:", err);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          clearTimeout(safetyTimer);
        }
      });

    return () => {
      cancelled = true;
      ctrl.abort();
      clearTimeout(safetyTimer);
    };
    // Re-fetch once the booking becomes confirmed + paid so the now-unlocked
    // driver identity + vehicle details load in (the API only returns them
    // to a confirmed, paid rider).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideId, myReq?.status, myReq?.paymentStatus]);

  // Check whether the viewer has an active paid subscription — that's
  // what unlocks the contact number reveal. If they're the rider's
  // own ride (their phone matches the driver's phone) we always
  // reveal it without payment.
  //
  // Race-condition fix: when the user just finished payment in
  // UnlockContact / SecurePayment, the backend may not have flushed
  // the new Subscription doc to MongoDB by the time we hit /plans/me.
  // To dodge that, we (1) trust a localStorage `subEndDate` written
  // right after a successful Razorpay verify, and (2) retry the API
  // call once after 2.5s if the first response said "inactive".
  useEffect(() => {
    const phone =
      (typeof window !== "undefined" && localStorage.getItem("phone")) || "";
    if (!phone) {
      setHasPaid(false);
      return;
    }

    // ── 1. Instant local proof ────────────────────────────────────
    // If we wrote subEndDate when payment succeeded, and it's still
    // in the future, the contact is unlocked immediately while the
    // API call below resolves in the background.
    try {
      const end = localStorage.getItem("subEndDate");
      if (end && new Date(end).getTime() > Date.now()) {
        setHasPaid(true);
      }
    } catch (_e) {}

    let cancelled = false;
    const checkSubscription = (attempt = 0) =>
      axios
        .get(`${API_BASE}/api/plans/me`, { params: { phone }, timeout: 6000 })
        .then(({ data: resp }) => {
          if (cancelled) return;
          const status = resp?.subscription?.status;
          const isActive = status === "active";
          if (isActive) {
            setHasPaid(true);
            // Refresh the local proof so future page loads stay unlocked
            // without waiting on the API.
            try {
              if (resp?.subscription?.endDate) {
                localStorage.setItem("subEndDate", resp.subscription.endDate);
              }
            } catch (_e) {}
          } else if (attempt === 0) {
            // First attempt said inactive — wait 2.5s and retry once
            // in case Mongo just hadn't committed yet.
            setTimeout(() => { if (!cancelled) checkSubscription(1); }, 2500);
          }
          // Note: don't flip hasPaid to false if local proof says true —
          // the user clearly just paid; let the next page load reconcile.
        })
        .catch(() => {
          // Network error — leave hasPaid as whatever local proof said.
        });
    checkSubscription();

    return () => { cancelled = true; };
  }, [rideId]);

  // Once the viewer has unlocked the contact (active subscription), record
  // the unlock as a booking so it appears in the admin panel. Fires at most
  // once per ride per page session; the backend upserts so repeats are safe.
  const [bookingLogged, setBookingLogged] = useState(false);
  useEffect(() => {
    if (!hasPaid || bookingLogged || !rideId) return;
    const phone =
      (typeof window !== "undefined" && localStorage.getItem("phone")) || "";
    if (!phone) return;
    setBookingLogged(true);
    axios
      .post(`${API_BASE}/api/rides/${rideId}/unlock`, { riderPhone: phone }, { timeout: 6000 })
      .catch(() => { /* non-fatal — booking is a side effect, never block the UI */ });
  }, [hasPaid, bookingLogged, rideId]);

  const ride = data?.ride;
  const driver = data?.driver;

  // Ordered route sequence: origin → intermediate stops → destination. Used
  // for the boarding/dropping selectors (boarding must precede dropping) and
  // the route timeline.
  const routeSeq = ride
    ? [ride.from, ...((ride.stops || []).map((s) => (s && s.name) || s).filter(Boolean)), ride.to]
    : [];

  // Seed the boarding/dropping defaults to the full journey once the ride is
  // known. Runs unconditionally (stable hook order); no early returns above.
  useEffect(() => {
    if (!ride) return;
    setBoarding((b) => b || ride.from || "");
    setDropping((d) => d || ride.to || "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ride?._id]);

  // ── Contact-number gate ──────────────────────────────────────
  // Reveal the full phone when ANY of these are true:
  //   1. The viewer has an active subscription (hasPaid)
  //   2. The viewer IS the driver (looking at their own ride)
  // Otherwise show the masked phone + Unlock Contact CTA.
  const viewerPhone =
    (typeof window !== "undefined" && localStorage.getItem("phone")) || "";
  const viewerUserId =
    (typeof window !== "undefined" && localStorage.getItem("userId")) || "";
  const isOwnRide = (() => {
    // Backend is authoritative: it sets isViewerOwner by matching the viewer's
    // phone to the ride's poster. Trust it first, then fall back to local checks.
    if (data?.isViewerOwner === true) return true;
    if (viewerUserId && (ride?.userId || driver?._id)) {
      if (String(ride?.userId) === String(viewerUserId) || String(driver?._id) === String(viewerUserId)) return true;
    }
    if (!driver?.phone || !viewerPhone) return false;
    const onlyDigits = (s) => String(s).replace(/\D/g, "").slice(-10);
    return onlyDigits(driver.phone) === onlyDigits(viewerPhone);
  })();
  const contactUnlocked = hasPaid || isOwnRide;

  // Friendly fallbacks for every text field — never render raw "—" in
  // a UI that's supposed to look populated.
  const driverName  = driver?.fullName?.trim() || "Vooggly Rider";
  const initial     = driverName.charAt(0).toUpperCase();
  const vehicleType = (ride?.vehicle || "").toLowerCase() === "car" ? "Car" : "Bike";
  // Seat availability is driven by CONFIRMED (accepted) requests on the
  // backend. `remainingSeats` = totalSeats − confirmedSeats. Fall back to the
  // raw seatsAvailable for older API payloads that don't send remainingSeats.
  const totalSeats  = typeof ride?.seatsAvailable === "number" ? ride.seatsAvailable : 0;
  const seats       = typeof ride?.remainingSeats === "number" ? ride.remainingSeats : totalSeats;
  const rideFull    = typeof ride?.isFull === "boolean" ? ride.isFull : seats <= 0;
  const seatsLabel  = rideFull
    ? "No seats available"
    : `${seats} ${seats === 1 ? "seat" : "seats"} available`;
  // Only show the real number once the viewer has paid (or is the
  // ride's own poster). Otherwise show the masked version so the
  // last few digits are visible but the full number stays locked.
  const contactNum  = contactUnlocked
    ? (driver?.phone || driver?.maskedPhone || "—")
    : (driver?.maskedPhone || "•••• •••• ••");

  return (
    <div
      className="ride-detail-page"
      style={{
        background: "var(--tm-internal-bg)",
        minHeight: "100vh",
        fontFamily: "'Segoe UI', system-ui, -apple-system, sans-serif",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Header />

      {/* Polish: scoped interaction feedback for the detail/booking CTAs and
          cards. Purely visual (hover lift, soft shadow) — no logic change. */}
      <style>{`
        @media (pointer: fine) {
          .ride-detail-page button:not(:disabled):hover {
            transform: translateY(-2px);
            filter: brightness(1.04);
          }
          .ride-detail-page button:not(:disabled):active { transform: translateY(0); }
          .ride-detail-grid > div > div {
            transition: box-shadow 220ms ease, transform 220ms ease;
          }
          .ride-detail-grid > div > div:hover {
            box-shadow: 0 12px 30px rgba(15, 15, 46, 0.10);
          }
        }
        .ride-detail-page button { transition: transform 160ms ease, box-shadow 160ms ease, filter 160ms ease; }

        /* The sticky booking column (2nd child) spans BOTH rows so the left
           column's first row is only as tall as its own content. Otherwise the
           tall booking column stretched row 1 and left a big empty gap between
           Vehicle Details and Trip Route. Trip Route (3rd child) then sits
           directly under the left column in row 2. */
        .ride-detail-grid > div:nth-child(2) { grid-row: 1 / span 2; }

        /* Responsive: below 900px collapse the two-column layout into a single
           stacked column so nothing is squeezed or overflows on tablets/phones. */
        @media (max-width: 900px) {
          .ride-detail-grid { grid-template-columns: 1fr !important; padding: 18px 14px !important; }
          .ride-detail-grid > * { grid-column: 1 / -1 !important; }
          .ride-detail-grid > div:nth-child(2) { position: static !important; top: auto !important; grid-row: auto !important; }
        }
      `}</style>

      {/* Loading / error states */}
      {loading && (
        <div style={{ flex: 1, padding: "60px 20px" }}>
          <Spinner label="Loading details…" sublabel="Fetching driver info & route" />
        </div>
      )}

      {!loading && error && (
        <div style={{ flex: 1, maxWidth: 720, margin: "32px auto", padding: 16, width: "100%" }}>
          <div style={{
            background: "#fff5f5", border: "1px solid #fecaca",
            color: "#dc2626", borderRadius: 12, padding: 16, textAlign: "center",
          }}>
            {error}
          </div>
          <div style={{ textAlign: "center", marginTop: 14 }}>
            <button
              onClick={() => navigate("/find-friend")}
              style={{
                background: "#7c3aed", color: "#fff", border: "none",
                borderRadius: 10, padding: "12px 22px", fontWeight: 700,
                fontSize: 14, cursor: "pointer",
              }}
            >
              Back to Find
            </button>
          </div>
        </div>
      )}

      {/* ── Body — uses the design template the user uploaded ── */}
      {!loading && !error && ride && (
        <div
          className="ride-detail-grid"
          style={{
            flex: 1,
            maxWidth: 1100,
            margin: "0 auto",
            width: "100%",
            padding: "28px 24px",
            display: "grid",
            gridTemplateColumns: "1fr 340px",
            gap: 20,
            alignItems: "start",
            boxSizing: "border-box",
          }}
        >

          {/* LEFT COLUMN */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

            {/* Driver Profile Card */}
            <div style={{
              background: "#fff",
              borderRadius: 16,
              border: "1px solid #e5e7eb",
              padding: "20px 24px",
              display: "flex",
              alignItems: "center",
              gap: 20,
              flexWrap: "wrap",
            }}>
              {/* Avatar — real photo if present, otherwise an initial-on-gradient tile */}
              <div style={{ position: "relative", flexShrink: 0 }}>
                <div style={{
                  width: 80, height: 80, borderRadius: 14,
                  background: driver?.photo
                    ? "transparent"
                    : "linear-gradient(135deg, #c7d2fe 0%, #a5b4fc 100%)",
                  overflow: "hidden",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  color: "#1e1b4b", fontSize: 30, fontWeight: 800,
                }}>
                  {driver?.photo
                    ? <img src={driver.photo} alt={driverName} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    : initial}
                </div>
                <div style={{
                  position: "absolute", bottom: 4, right: 4,
                  width: 12, height: 12, borderRadius: "50%",
                  background: "#22c55e", border: "2px solid #fff",
                }} />
              </div>

              {/* Info */}
              <div style={{ flex: 1, minWidth: 180 }}>
                <h2 style={{ fontSize: 20, fontWeight: 700, color: "#111827", margin: "0 0 4px" }}>
                  {driverName}
                </h2>
                {driver?.city && (
                  <p style={{ fontSize: 12, color: "#9ca3af", margin: "3px 0 0" }}>
                    📍 {driver.city}
                  </p>
                )}
              </div>

              {/* Badges */}
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div style={{
                  background: "#ede9fe", color: "#7c3aed",
                  fontSize: 12, fontWeight: 600,
                  padding: "5px 12px", borderRadius: 20,
                  border: "1px solid #ddd6fe",
                  display: "flex", alignItems: "center", gap: 5,
                }}>
                  <svg width="13" height="13" viewBox="0 0 13 13" fill="none">
                    <circle cx="6.5" cy="6.5" r="5.5" stroke="#7c3aed" strokeWidth="1.2" />
                    <path d="M4 6.5l1.5 1.5L9 5" stroke="#7c3aed" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {ride.vehicleModel || vehicleType}
                </div>
                {driver?.stats?.totalPostedRides > 0 && (
                  <div style={{
                    background: "#fefce8", color: "#92400e",
                    fontSize: 12, fontWeight: 600,
                    padding: "5px 12px", borderRadius: 20,
                    border: "1px solid #fde68a",
                    display: "flex", alignItems: "center", gap: 4,
                  }}>
                    🚗 {driver.stats.totalPostedRides} {driver.stats.totalPostedRides === 1 ? "trip" : "trips"}
                  </div>
                )}
              </div>

              <UserActions
                targetPhone={driver?.phone || ""}
                targetName={driverName}
              />
            </div>

            {/* Vehicle Details Card */}
            <div style={{
              background: "#fff",
              borderRadius: 16,
              border: "1px solid #e5e7eb",
              padding: "24px",
            }}>
              <h2 style={{ fontSize: 22, fontWeight: 700, color: "#111827", margin: "0 0 20px" }}>
                Vehicle Details
              </h2>

              {(() => {
                // The vehicle registration is revealed by the backend to the
                // ride's OWNER (always) and to a PAID passenger. Prefer the
                // owner/paid value the API returns (ride.plateNumber); fall back
                // to the rider's own confirmed request; otherwise show Locked.
                const plate = ride.plateNumber || (myReq?.paymentStatus === "paid" ? myReq?.vehicle?.number : "") || "";
                const plateUnlocked = !!plate || isOwnRide || myReq?.paymentStatus === "paid";
                const cell = (label, value, locked) => (
                  <div style={{ minWidth: 0 }}>
                    <p style={{ fontSize: 12.5, fontWeight: 600, color: "#6b7280", margin: "0 0 4px", textTransform: "uppercase", letterSpacing: "0.03em" }}>{label}</p>
                    <p style={{ fontSize: 15, fontWeight: 600, color: locked ? "#9ca3af" : "#111827", margin: 0, wordBreak: "break-word" }}>{value}</p>
                  </div>
                );
                return (
                  <>
                    {/* Clean 2×2 definition grid, all left-aligned */}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", rowGap: 18, columnGap: 24 }}>
                      {cell("Vehicle", ride.vehicleModel || "—", false)}
                      {cell("Color", ride.vehicleColor || "—", false)}
                      {cell("Plate Number", plateUnlocked ? (plate || "—") : "🔒 Locked", !plateUnlocked)}
                      {cell("Type", vehicleType, false)}
                    </div>

                    {/* Unlock hint — only for a viewer who must still pay (not the
                        owner, not an already-paid passenger). */}
                    {!plateUnlocked && (
                      <div style={{ marginTop: 18, background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 10, padding: "12px 14px" }}>
                        <p style={{ fontSize: 12.5, color: "#92400e", margin: 0, lineHeight: 1.5 }}>
                          🔒 The plate number and contact details will be unlocked after your ride request is confirmed and the payment is completed.
                        </p>
                      </div>
                    )}
                  </>
                );
              })()}
            </div>

            {/* Additional Information Card — shown only when the rider added a note */}
            {ride.additionalInfo && (
              <div style={{
                background: "#fff",
                borderRadius: 16,
                border: "1px solid #e5e7eb",
                padding: "20px 24px",
              }}>
                <p style={{ fontSize: 14, fontWeight: 600, color: "#374151", margin: "0 0 8px" }}>
                  Additional Information
                </p>
                <p style={{ fontSize: 14, color: "#6b7280", margin: 0, lineHeight: 1.6 }}>
                  {ride.additionalInfo}
                </p>
              </div>
            )}
          </div>

          {/* RIGHT COLUMN — sticky summary so it stays in view while the
              left column scrolls (standard booking-page pattern). */}
          <div style={{ display: "flex", flexDirection: "column", gap: 16, position: "sticky", top: 24, alignSelf: "start" }}>

            {/* Time & Seats Card */}
            <div style={{
              background: "#fff",
              borderRadius: 16,
              border: "1px solid #e5e7eb",
              padding: "20px 22px",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                <CalendarIcon />
                <span style={{ fontSize: 14, color: "#374151", fontWeight: 500 }}>
                  {formatDateTime(ride.date, ride.time)}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: Number(ride?.farePerSeat) > 0 ? 10 : 18 }}>
                <PersonIcon />
                <span style={{ fontSize: 14, color: "#374151", fontWeight: 500 }}>{seatsLabel}</span>
              </div>
              {Number(ride?.farePerSeat) > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 18 }}>
                  <span style={{ fontSize: 16, fontWeight: 800, color: "#7c3aed", width: 20, textAlign: "center" }}>₹</span>
                  <span style={{ fontSize: 14, color: "#374151", fontWeight: 500 }}>
                    <strong style={{ fontWeight: 800, color: "#1a1a2e" }}>₹{Number(ride.farePerSeat)}</strong> per seat
                  </span>
                </div>
              )}

              {/* Contact / Request to Ride — contact is revealed only after
                  the ride owner ACCEPTS the request (no payment). */}
              {(() => {
                const rideStatus = ride?.status || "active";
                const rideClosed = rideStatus === "expired" || rideStatus === "closed";
                const box = (bg, border, children) => (
                  <div style={{ background: bg, border: `1px solid ${border}`, borderRadius: 12, padding: "14px 16px", marginBottom: 12 }}>{children}</div>
                );
                if (isOwnRide) {
                  return box("#f9fafb", "#e5e7eb", (
                    <div style={{ fontSize: 14, color: "#374151" }}>
                      This is your ride. Manage requests in{" "}
                      <span onClick={() => navigate("/requests")} style={{ color: "#7c3aed", fontWeight: 700, cursor: "pointer" }}>Ride Requests</span>.
                    </div>
                  ));
                }
                if (activeRideStatus?.hasActiveCreatedRide) {
                  return box("#fff7ed", "#fed7aa", (
                    <div>
                      <div style={{ fontSize: 13, color: "#9a3412", fontWeight: 700, marginBottom: 4, display: "flex", alignItems: "center", gap: 6 }}>
                        <span>⚠️</span> Active Ride in Progress
                      </div>
                      <div style={{ fontSize: 13, color: "#c2410c", lineHeight: 1.5, marginBottom: 10 }}>
                        You have already started a ride. You cannot join another ride until your current ride is completed or cancelled.
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/ride-live?rideId=${activeRideStatus.activeCreatedRide?._id || activeRideStatus.activeCreatedRide?.rideId || ""}`)}
                        style={{
                          background: "#ea580c",
                          color: "#fff",
                          border: "none",
                          borderRadius: 8,
                          padding: "8px 14px",
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: "pointer",
                          fontFamily: "inherit"
                        }}
                      >
                        View Your Active Ride →
                      </button>
                    </div>
                  ));
                }
                if (activeRideStatus?.hasActiveJoinedRide && String(activeRideStatus.activeJoinedRide?.rideId) !== String(rideId)) {
                  return box("#f0fdf4", "#bbf7d0", (
                    <div>
                      <div style={{ fontSize: 13, color: "#166534", fontWeight: 700, marginBottom: 4 }}>
                        Active Booking in Progress
                      </div>
                      <div style={{ fontSize: 13, color: "#15803d", lineHeight: 1.5, marginBottom: 10 }}>
                        You have already joined an active ride. You cannot join another ride until your current ride is completed or cancelled.
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/ride-live?rideId=${activeRideStatus.activeJoinedRide?.rideId || ""}`)}
                        style={{
                          background: "#16a34a",
                          color: "#fff",
                          border: "none",
                          borderRadius: 8,
                          padding: "8px 14px",
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: "pointer",
                          fontFamily: "inherit"
                        }}
                      >
                        View Your Joined Ride →
                      </button>
                    </div>
                  ));
                }
                if (rideClosed) {
                  return box("#f3f4f6", "#e5e7eb", (
                    <div style={{ fontSize: 14, color: "#6b7280", fontWeight: 600 }}>
                      This ride is {rideStatus === "closed" ? "closed" : "expired"} and no longer accepting requests.
                    </div>
                  ));
                }
                if (myReq?.status === "accepted") {
                  // Paid → booking CONFIRMED instantly (no driver approval). The
                  // driver's contact + vehicle are revealed (via the re-fetched
                  // /details once status is accepted + paid).
                  const drvName = driver?.fullName?.trim() || myReq.owner?.name || "Driver";
                  const drvPhone = driver?.phone || myReq.owner?.phone || "";
                  return box("#f0fdf4", "#bbf7d0", (
                    <div>
                      <div style={{ fontSize: 14, color: "#15803d", fontWeight: 800, marginBottom: 4 }}>
                        ✅ Booking confirmed
                      </div>
                      {myReq.bookingCode && (
                        <div style={{ fontSize: 12, color: "#166534", marginBottom: 8 }}>
                          Booking ID: <strong>{myReq.bookingCode}</strong>
                        </div>
                      )}
                      <div style={{ fontSize: 13, color: "#166534", fontWeight: 600 }}>{drvName}</div>
                      <a href={`tel:${drvPhone}`} style={{ fontSize: 20, fontWeight: 800, color: "#166534" }}>
                        {drvPhone || "—"}
                      </a>
                      <div style={{ fontSize: 12, color: "#15803d", marginTop: 8, lineHeight: 1.5 }}>
                        Contact the driver to coordinate your trip. Vehicle details are shown below.
                      </div>
                    </div>
                  ));
                }
                if (myReq?.status === "pending") {
                  return box("#fef9c3", "#fde68a", (
                    <div style={{ fontSize: 14, color: "#854d0e", fontWeight: 600 }}>
                      {(boarding || dropping) && (
                        <div style={{ marginBottom: 6, fontWeight: 700 }}>
                          {boarding} → {dropping} · {seatCount} {seatCount === 1 ? "seat" : "seats"}
                        </div>
                      )}
                      Payment successful — your request has been sent. Waiting for the owner to respond (auto-expires with a refund if not answered within 1 hour).{" "}
                      <span onClick={() => navigate("/requests?tab=sent")} style={{ color: "#7c3aed", fontWeight: 700, cursor: "pointer" }}>View</span>
                    </div>
                  ));
                }
                if (myReq?.status === "rejected") {
                  return box("#fee2e2", "#fecaca", (
                    <div style={{ fontSize: 14, color: "#991b1b", fontWeight: 600 }}>Your request was declined. Your payment has been refunded.</div>
                  ));
                }
                if (myReq?.status === "expired") {
                  return box("#f3f4f6", "#e5e7eb", (
                    <div style={{ fontSize: 14, color: "#6b7280", fontWeight: 600 }}>The owner didn't respond in time. Your payment has been refunded.</div>
                  ));
                }
                // No seats left (all confirmed) — disable the request button.
                if (rideFull) {
                  return (
                    <div style={{ marginBottom: 12 }}>
                      <button type="button" disabled style={{
                        width: "100%", background: "#e5e7eb", color: "#6b7280", border: "none", borderRadius: 10,
                        padding: "12px 14px", fontWeight: 700, fontSize: 14, cursor: "not-allowed", fontFamily: "inherit",
                      }}>
                        Ride Full
                      </button>
                      <div style={{ marginTop: 8, fontSize: 13, color: "#6b7280" }}>
                        All seats for this ride have been confirmed.
                      </div>
                    </div>
                  );
                }
                // Boarding options = every route point except the final
                // destination; dropping options = every point strictly AFTER
                // the chosen boarding (enforces boarding-before-dropping).
                const boardIdx = Math.max(0, routeSeq.indexOf(boarding));
                const boardOptions = routeSeq.slice(0, Math.max(1, routeSeq.length - 1));
                const dropOptions = routeSeq.filter((_, i) => i > boardIdx);
                const selFieldStyle = {
                  width: "100%", border: "1.5px solid #e5e7eb", borderRadius: 10,
                  // Extra right padding leaves room for the custom chevron so long
                  // addresses truncate cleanly instead of running under the arrow.
                  padding: "10px 38px 10px 12px", fontSize: 14, fontFamily: "inherit", color: "#1a1a2e",
                  background: "#fff url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='%236b7280' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E\") no-repeat right 12px center",
                  WebkitAppearance: "none", MozAppearance: "none", appearance: "none",
                  outline: "none", boxSizing: "border-box",
                  textOverflow: "ellipsis", whiteSpace: "nowrap", overflow: "hidden",
                };
                const selLabel = { fontSize: 12, fontWeight: 700, color: "#1a1a2e", marginBottom: 6, display: "block" };
                return (
                  <div style={{ marginBottom: 12 }}>
                    {/* ── Booking selection: boarding, dropping, seats ── */}
                    <div style={{
                      border: "1px solid #eef0f4", borderRadius: 12, padding: 14,
                      marginBottom: 12, background: "#fafaff",
                      display: "flex", flexDirection: "column", gap: 12,
                    }}>
                      <div>
                        <label style={selLabel}>Boarding point</label>
                        <select
                          value={boarding}
                          onChange={(e) => {
                            const v = e.target.value;
                            setBoarding(v);
                            // Keep dropping after boarding in route order.
                            const bi = routeSeq.indexOf(v);
                            const di = routeSeq.indexOf(dropping);
                            if (di <= bi) setDropping(routeSeq[routeSeq.length - 1] || "");
                          }}
                          style={selFieldStyle}
                        >
                          {boardOptions.map((p, i) => <option key={`b${i}`} value={p}>{p}</option>)}
                        </select>
                      </div>
                      <div>
                        <label style={selLabel}>Dropping point</label>
                        <select value={dropping} onChange={(e) => setDropping(e.target.value)} style={selFieldStyle}>
                          {dropOptions.map((p, i) => <option key={`d${i}`} value={p}>{p}</option>)}
                        </select>
                      </div>
                      <div>
                        <label style={selLabel}>Seats</label>
                        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                          <button type="button" aria-label="Fewer seats"
                            onClick={() => setSeatCount((n) => Math.max(1, n - 1))}
                            disabled={seatCount <= 1}
                            style={{
                              width: 36, height: 36, borderRadius: "50%", border: "none",
                              background: seatCount <= 1 ? "#e5e7eb" : "#1a1a2e",
                              color: seatCount <= 1 ? "#9ca3af" : "#fff",
                              fontSize: 20, fontWeight: 700, lineHeight: 1,
                              cursor: seatCount <= 1 ? "not-allowed" : "pointer", fontFamily: "inherit",
                            }}>−</button>
                          <span style={{ minWidth: 28, textAlign: "center", fontSize: 16, fontWeight: 800, color: "#1a1a2e" }}>{seatCount}</span>
                          <button type="button" aria-label="More seats"
                            onClick={() => setSeatCount((n) => Math.min(Math.max(1, seats), n + 1))}
                            disabled={seatCount >= Math.max(1, seats)}
                            style={{
                              width: 36, height: 36, borderRadius: "50%", border: "none",
                              background: seatCount >= Math.max(1, seats) ? "#e5e7eb" : "#1a1a2e",
                              color: seatCount >= Math.max(1, seats) ? "#9ca3af" : "#fff",
                              fontSize: 20, fontWeight: 700, lineHeight: 1,
                              cursor: seatCount >= Math.max(1, seats) ? "not-allowed" : "pointer", fontFamily: "inherit",
                            }}>+</button>
                          <span style={{ fontSize: 12, color: "#6b7280", marginLeft: 2 }}>
                            of {seats} available
                          </span>
                        </div>
                        {Number(ride?.farePerSeat) > 0 && (
                          <div style={{ marginTop: 8, fontSize: 13, color: "#374151" }}>
                            Fare: <strong style={{ color: "#1a1a2e" }}>₹{Number(ride.farePerSeat) * seatCount}</strong>
                            <span style={{ color: "#9ca3af" }}> ({seatCount} × ₹{Number(ride.farePerSeat)}, paid to driver)</span>
                          </div>
                        )}
                      </div>
                    </div>
                    <button type="button" onClick={() => setPayConfirmOpen(true)} disabled={reqBusy} style={{
                      width: "100%", background: "#f5c518", color: "#111", border: "none", borderRadius: 10,
                      padding: "12px 14px", fontWeight: 700, fontSize: 14, cursor: reqBusy ? "not-allowed" : "pointer", fontFamily: "inherit",
                      boxShadow: "0 4px 12px rgba(245,197,24,0.30)",
                    }}>
                      {reqBusy ? "Processing…" : `Book & Pay${findDailyPrice != null ? ` • ₹${findDailyPrice}` : ""}`}
                    </button>
                    <div style={{ marginTop: 8, fontSize: 12, color: "#6b7280" }}>
                      Pay now to confirm your booking instantly — no driver approval needed. The driver's contact and vehicle details are revealed right after payment.
                    </div>
                    {reqMsg && <div style={{ marginTop: 8, fontSize: 13, color: "#b91c1c" }}>{reqMsg}</div>}
                  </div>
                );
              })()}

              {/* Low-seat alert — surfaces only if 1–2 seats remain, and only
                  for viewers who don't already hold a confirmed booking. */}
              {seats > 0 && seats <= 2 && myReq?.status !== "accepted" && (
                <div style={{
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  borderRadius: 12,
                  padding: "12px 16px",
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                }}>
                  <AlertIcon />
                  <span style={{ fontSize: 13, fontWeight: 600, color: "#ef4444" }}>
                    Only {seats} {seats === 1 ? "seat" : "seats"} left!
                  </span>
                </div>
              )}
            </div>

          </div>

          {/* Trip Route — aligned under the left column (same width as the
              Vehicle Details card above) for a clean, professional column. */}
          <div style={{
            gridColumn: "1 / 2",
            background: "#fff",
            borderRadius: 16,
            border: "1px solid #e5e7eb",
            padding: "24px",
          }}>
            <p style={{ fontSize: 18, fontWeight: 700, color: "#111827", margin: "0 0 18px" }}>
              Trip Route
            </p>

            {/* Map preview — tap to open the zoomable map. Only shown when
                the ride has usable coordinates. */}
            {ride.fromLat != null && ride.fromLon != null &&
             ride.toLat != null && ride.toLon != null && (
              <div
                onClick={() => setMapOpen(true)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setMapOpen(true); }}
                title="Tap to enlarge & zoom"
                style={{
                  position: "relative",
                  width: "100%", height: 320,
                  borderRadius: 12, overflow: "hidden",
                  border: "1px solid #e5e7eb", marginBottom: 20,
                  cursor: "pointer",
                }}
              >
                <RideMap ride={ride} />
                <div style={{ position: "absolute", inset: 0 }} />
                <div style={{
                  position: "absolute", bottom: 10, right: 10,
                  width: 30, height: 30, borderRadius: 8,
                  background: "rgba(15,18,38,0.82)", color: "#fff",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 16, pointerEvents: "none",
                }} aria-hidden="true">⛶</div>
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
              {/* Origin */}
              <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                  <BlueDot />
                  <div style={{
                    width: 2, height: 44, background: "#d1d5db",
                    margin: "4px 0", borderRadius: 2,
                  }} />
                </div>
                <div style={{ paddingBottom: 16 }}>
                  <p style={{ fontSize: 15, fontWeight: 600, color: "#111827", margin: "0 0 3px" }}>
                    {ride.from || "—"}
                  </p>
                </div>
              </div>

              {/* Intermediate stops (in travel order) */}
              {Array.isArray(ride.stops) && ride.stops.map((s, i) => (
                <div key={i} style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                    <span style={{ width: 10, height: 10, borderRadius: "50%", background: "#7c3aed", border: "2px solid #fff", boxShadow: "0 0 0 1px #7c3aed" }} />
                    <div style={{ width: 2, height: 32, background: "#d1d5db", margin: "4px 0", borderRadius: 2 }} />
                  </div>
                  <div style={{ paddingBottom: 12 }}>
                    <p style={{ fontSize: 14, fontWeight: 500, color: "#374151", margin: 0 }}>
                      {(s && s.name) || s}
                    </p>
                  </div>
                </div>
              ))}

              {/* Destination */}
              <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
                <GreenDot />
                <div>
                  <p style={{ fontSize: 15, fontWeight: 600, color: "#111827", margin: "0 0 3px" }}>
                    {ride.to || "—"}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {ride && <MapModal ride={ride} open={mapOpen} onClose={() => setMapOpen(false)} />}

      {/* Instant booking — pay and the booking is confirmed (no driver approval). */}
      <ConfirmModal
        open={payConfirmOpen}
        title="Confirm & pay for your booking"
        message="Your booking is confirmed as soon as your payment is verified — no driver approval or waiting."
        rows={[
          { label: "Route", value: `${boarding || ride?.from || ""} → ${dropping || ride?.to || ""}` },
          { label: "Seats", value: String(seatCount || 1) },
          { label: "Booking fee", value: findDailyPrice != null ? `₹${findDailyPrice}` : "—" },
        ]}
        note="After successful payment your booking is confirmed instantly and the driver's contact and vehicle details are revealed."
        cancelLabel="Cancel"
        confirmLabel="Pay & Confirm Booking"
        busy={reqBusy}
        onCancel={() => setPayConfirmOpen(false)}
        onConfirm={() => { setPayConfirmOpen(false); sendRequest(); }}
      />

      {/* Booking-confirmed acknowledgement popup. */}
      <ConfirmModal
        open={reqSentOpen}
        title="Booking confirmed"
        message={`Your payment was successful and your booking is confirmed${myReq?.bookingCode ? ` (Booking ID: ${myReq.bookingCode})` : ""}. The driver's contact and vehicle details are now available below.`}
        hideCancel
        confirmLabel="OK"
        onCancel={() => setReqSentOpen(false)}
        onConfirm={() => setReqSentOpen(false)}
      />

      <Footer />
    </div>
  );
}
