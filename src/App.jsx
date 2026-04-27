import { useState, useEffect, useCallback } from "react";

// ── Constants ────────────────────────────────────────────────────────────────
const CAT_COLORS = {
  "Geopolitical":      "#ef4444",
  "Monetary Policy":   "#f59e0b",
  "Trade/Tariffs":     "#f97316",
  "Energy":            "#22c55e",
  "Fiscal Policy":     "#3b82f6",
  "Sector Regulation": "#a855f7",
  "Macro Data":        "#06b6d4",
};
const SENT_COLORS = { Bullish: "#22c55e", Bearish: "#ef4444", Mixed: "#f59e0b" };
const STORAGE_KEY = "market_scanner_history";

// ── API helpers (all go through local Express server) ────────────────────────
async function fetchSignals(dateStr) {
  const response = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 6000,
      messages: [{
        role: "user",
        content: `You are a macro analyst. Today is ${dateStr}.

Return ONLY a JSON array of 6 macro trade ideas. Start your response with [ and end with ]. No other text.

IMPORTANT: Include a balance of both long AND short opportunities. At minimum 2 of the 6 stories should be bearish themes with short plays. Actively look for: overvalued sectors, deteriorating fundamentals, policy headwinds, geopolitical risks, earnings landmines, and crowded longs vulnerable to unwind.

Format each item exactly like this:
{
  "headline": "string",
  "category": "Monetary Policy",
  "summary": "string",
  "sentiment": "Bullish",
  "plays": [
    {
      "ticker": "SPY",
      "name": "SPDR S&P 500 ETF",
      "type": "ETF",
      "direction": "Long",
      "rationale": "string",
      "conviction": "High",
      "holdDuration": "1-3 months",
      "riskNote": "string"
    }
  ]
}

Category options: Geopolitical, Monetary Policy, Trade/Tariffs, Energy, Fiscal Policy, Sector Regulation, Macro Data
Sentiment options: Bullish, Bearish, Mixed
Conviction options: High, Medium, Low
Duration options: Intraday, 1-3 days, 1-2 weeks, 1-3 months, 3-12 months
Direction options: Long, Short
Type options: Stock, ETF, Sector ETF, Commodity ETF

Give each story 2-3 plays. For bearish stories, plays should have direction Short. Output ONLY the JSON array.`,
      }],
    }),
  });

  const text = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`Non-JSON response (${response.status}): ${text.slice(0, 150)}`); }
  if (data.error) throw new Error(typeof data.error === "string" ? data.error : `${data.error?.type}: ${data.error?.message}`);
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${JSON.stringify(data)}`);
  if (data.stop_reason === "max_tokens") throw new Error("Response truncated — please try again.");

  const raw = (data.content || []).filter(b => b.type === "text").map(b => b.text).join("").trim();
  if (!raw) throw new Error(`No text in response. stop_reason=${data.stop_reason}`);

  const s = raw.indexOf("["), e = raw.lastIndexOf("]");
  if (s === -1 || e === -1) throw new Error(`No JSON array found. Preview: ${raw.slice(0, 200)}`);
  try { return JSON.parse(raw.slice(s, e + 1)); }
  catch (err) { throw new Error(`JSON parse error: ${err.message}`); }
}

async function fetchPrice(ticker) {
  try {
    const res = await fetch(`/api/price/${encodeURIComponent(ticker)}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.price ?? null;
  } catch { return null; }
}

async function fetchPricesForStories(stories) {
  const tickers = [...new Set(stories.flatMap(s => (s.plays || []).map(p => p.ticker)))];
  const results = {};
  await Promise.all(tickers.map(async t => { results[t] = await fetchPrice(t); }));
  return results;
}

// ── localStorage helpers ──────────────────────────────────────────────────────
function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveHistory(history) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(history)); }
  catch (e) { console.warn("localStorage write failed:", e); }
}

// ── Utility ───────────────────────────────────────────────────────────────────
function getNextRun() {
  const now = new Date();
  for (const h of [8, 15]) {
    const t = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, 30, 0);
    if (t > now) return t;
  }
  const tom = new Date(now);
  tom.setDate(tom.getDate() + 1);
  tom.setHours(8, 30, 0, 0);
  return tom;
}

function pctColor(pct) {
  if (pct === null || pct === undefined) return "#475569";
  return pct >= 0 ? "#22c55e" : "#ef4444";
}

function fmtPct(pct) {
  if (pct === null || pct === undefined) return "N/A";
  return (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%";
}

function calcPnl(play, currentPrice) {
  if (!play.entryPrice || !currentPrice) return null;
  const raw = (currentPrice - play.entryPrice) / play.entryPrice * 100;
  return play.direction === "Short" ? -raw : raw;
}

// ── Small UI components ───────────────────────────────────────────────────────
function Dots({ level }) {
  const n = { High: 3, Medium: 2, Low: 1 }[level] ?? 1;
  return (
    <span style={{ display: "inline-flex", gap: 3 }}>
      {[1,2,3].map(i => <span key={i} style={{ width: 6, height: 6, borderRadius: "50%", background: i <= n ? "#f59e0b" : "#1e293b", display: "inline-block" }} />)}
    </span>
  );
}

function Tag({ children, color }) {
  return (
    <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color, background: `${color}18`, border: `1px solid ${color}40`, borderRadius: 4, padding: "2px 7px" }}>
      {children}
    </span>
  );
}

// ── Scanner play card ─────────────────────────────────────────────────────────
function PlayCard({ play, i }) {
  const long = play.direction === "Long";
  const c = long ? "#22c55e" : "#ef4444";
  return (
    <div style={{ background: long ? "#0c1623" : "#150d0d", border: `1px solid ${long ? "#1e293b" : "#2d1515"}`, borderRadius: 8, padding: "12px 14px", animation: `up .35s ease ${i * 0.06}s both` }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontFamily: "monospace", fontSize: 16, fontWeight: 700, color: c }}>{play.ticker}</span>
          <span style={{ fontSize: 10, color: c, background: `${c}18`, border: `1px solid ${c}40`, borderRadius: 4, padding: "1px 6px", fontWeight: 600 }}>{long ? "▲" : "▼"} {play.direction}</span>
          {play.entryPrice && <span style={{ fontSize: 10, color: "#475569", fontFamily: "monospace" }}>@ ${play.entryPrice}</span>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <span style={{ fontSize: 10, color: "#475569" }}>CVX</span>
          <Dots level={play.conviction} />
        </div>
      </div>
      <div style={{ fontSize: 11, color: "#475569", marginBottom: 6 }}>{play.name} · {play.type}</div>
      <p style={{ margin: "0 0 9px", fontSize: 12, color: "#94a3b8", lineHeight: 1.6 }}>{play.rationale}</p>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 10, fontFamily: "monospace", color: "#38bdf8", background: "rgba(56,189,248,.08)", border: "1px solid rgba(56,189,248,.2)", borderRadius: 4, padding: "2px 7px" }}>⏱ {play.holdDuration}</span>
        <span style={{ fontSize: 10, color: "#f59e0b", background: "rgba(245,158,11,.08)", border: "1px solid rgba(245,158,11,.2)", borderRadius: 4, padding: "2px 7px" }}>⚠ {play.riskNote}</span>
      </div>
    </div>
  );
}

// ── Scanner story card ────────────────────────────────────────────────────────
function StoryCard({ story, idx }) {
  const [open, setOpen] = useState(false);
  const cc = CAT_COLORS[story.category] ?? "#64748b";
  const sc = SENT_COLORS[story.sentiment] ?? "#94a3b8";
  return (
    <div style={{ background: "#0a1220", border: "1px solid #1e293b", borderRadius: 12, overflow: "hidden", animation: `up .45s ease ${idx * 0.09}s both` }}>
      <div style={{ padding: "16px 20px", cursor: "pointer" }} onClick={() => setOpen(o => !o)}>
        <div style={{ display: "flex", gap: 7, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
          <Tag color={cc}>{story.category}</Tag>
          <Tag color={sc}>{story.sentiment}</Tag>
          <span style={{ fontSize: 10, color: "#334155", marginLeft: "auto" }}>{story.plays?.length ?? 0} plays {open ? "▲" : "▼"}</span>
        </div>
        <h3 style={{ margin: "0 0 7px", fontSize: 14, fontWeight: 600, color: "#e2e8f0", lineHeight: 1.4 }}>{story.headline}</h3>
        <p style={{ margin: 0, fontSize: 12, color: "#64748b", lineHeight: 1.6 }}>{story.summary}</p>
      </div>
      {open && story.plays?.length > 0 && (
        <div style={{ borderTop: "1px solid #1e293b", padding: "14px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "#334155", fontWeight: 700 }}>Trade Ideas</div>
          {story.plays.map((p, i) => <PlayCard key={i} play={p} i={i} />)}
        </div>
      )}
    </div>
  );
}

// ── History play row ──────────────────────────────────────────────────────────
function HistPlayRow({ play, currentPrices }) {
  const long = play.direction === "Long";
  const c = long ? "#22c55e" : "#ef4444";
  const curPrice = currentPrices?.[play.ticker];
  const pnl = calcPnl(play, curPrice);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 14px", background: long ? "#0c1623" : "#150d0d", border: `1px solid ${long ? "#1e293b" : "#2d1515"}`, borderRadius: 7, flexWrap: "wrap" }}>
      <span style={{ fontFamily: "monospace", fontSize: 14, fontWeight: 700, color: c, minWidth: 55 }}>{play.ticker}</span>
      <span style={{ fontSize: 10, color: c, background: `${c}18`, border: `1px solid ${c}40`, borderRadius: 4, padding: "1px 6px", fontWeight: 600 }}>{long ? "▲" : "▼"} {play.direction}</span>
      <span style={{ fontSize: 11, color: "#475569", flex: 1 }}>{play.name}</span>
      <div style={{ display: "flex", gap: 12, alignItems: "center", marginLeft: "auto" }}>
        {play.entryPrice && <span style={{ fontSize: 11, color: "#475569", fontFamily: "monospace" }}>Entry: ${play.entryPrice}</span>}
        {curPrice   && <span style={{ fontSize: 11, color: "#94a3b8", fontFamily: "monospace" }}>Now: ${curPrice}</span>}
        <span style={{ fontSize: 13, fontWeight: 700, color: pctColor(pnl), fontFamily: "monospace", minWidth: 60, textAlign: "right" }}>
          {pnl !== null ? fmtPct(pnl) : "—"}
        </span>
      </div>
    </div>
  );
}

// ── History scan card ─────────────────────────────────────────────────────────
function HistScanCard({ scan, currentPrices, idx }) {
  const [open, setOpen] = useState(idx === 0);
  const allPlays = scan.stories.flatMap(s => s.plays || []);
  const withPnl  = allPlays.filter(p => p.entryPrice && currentPrices?.[p.ticker]);
  const avgPnl   = withPnl.length
    ? withPnl.reduce((sum, p) => sum + (calcPnl(p, currentPrices[p.ticker]) ?? 0), 0) / withPnl.length
    : null;
  const winners  = withPnl.filter(p => (calcPnl(p, currentPrices[p.ticker]) ?? 0) > 0).length;
  const winRate  = withPnl.length ? Math.round(winners / withPnl.length * 100) : null;
  const date     = new Date(scan.timestamp);
  const dateStr  = date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  const timeStr  = date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });

  return (
    <div style={{ background: "#0a1220", border: "1px solid #1e293b", borderRadius: 12, overflow: "hidden", animation: `up .4s ease ${idx * 0.07}s both` }}>
      <div style={{ padding: "14px 18px", cursor: "pointer", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }} onClick={() => setOpen(o => !o)}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: "#e2e8f0", marginBottom: 2 }}>{dateStr} <span style={{ color: "#334155", fontWeight: 400, fontSize: 11 }}>{timeStr}</span></div>
          <div style={{ fontSize: 11, color: "#475569" }}>{scan.stories.length} themes · {allPlays.length} plays</div>
        </div>
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          {avgPnl !== null && (
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: 10, color: "#334155", marginBottom: 1 }}>AVG P&L</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: pctColor(avgPnl), fontFamily: "monospace" }}>{fmtPct(avgPnl)}</div>
            </div>
          )}
          {winRate !== null && (
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: 10, color: "#334155", marginBottom: 1 }}>WIN RATE</div>
              <div style={{ fontSize: 14, fontWeight: 700, color: winRate >= 50 ? "#22c55e" : "#ef4444", fontFamily: "monospace" }}>{winRate}%</div>
            </div>
          )}
          <span style={{ fontSize: 11, color: "#334155" }}>{open ? "▲" : "▼"}</span>
        </div>
      </div>
      {open && (
        <div style={{ borderTop: "1px solid #1e293b" }}>
          {scan.stories.map((story, si) => {
            const cc = CAT_COLORS[story.category] ?? "#64748b";
            const sc = SENT_COLORS[story.sentiment] ?? "#94a3b8";
            return (
              <div key={si} style={{ borderBottom: si < scan.stories.length - 1 ? "1px solid #0f1f33" : "none", padding: "14px 18px" }}>
                <div style={{ display: "flex", gap: 7, marginBottom: 8, flexWrap: "wrap" }}>
                  <Tag color={cc}>{story.category}</Tag>
                  <Tag color={sc}>{story.sentiment}</Tag>
                </div>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#cbd5e1", marginBottom: 10 }}>{story.headline}</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                  {(story.plays || []).map((p, pi) => <HistPlayRow key={pi} play={p} currentPrices={currentPrices} />)}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Stats bar ─────────────────────────────────────────────────────────────────
function StatsBar({ history, currentPrices }) {
  const allPlays = history.flatMap(s => s.stories.flatMap(st => st.plays || []));
  const withPnl  = allPlays.filter(p => p.entryPrice && currentPrices?.[p.ticker]);
  const pnls     = withPnl.map(p => calcPnl(p, currentPrices[p.ticker]) ?? 0);
  if (!pnls.length) return null;

  const avg     = pnls.reduce((a, b) => a + b, 0) / pnls.length;
  const winners = pnls.filter(p => p > 0).length;
  const winRate = Math.round(winners / pnls.length * 100);
  const best    = Math.max(...pnls);
  const worst   = Math.min(...pnls);

  const Stat = ({ label, value, color }) => (
    <div style={{ textAlign: "center", padding: "10px 16px" }}>
      <div style={{ fontSize: 10, color: "#334155", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 4 }}>{label}</div>
      <div style={{ fontSize: 18, fontWeight: 700, color, fontFamily: "monospace" }}>{value}</div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexWrap: "wrap", background: "#0a1220", border: "1px solid #1e293b", borderRadius: 12, marginBottom: 20, justifyContent: "space-around", animation: "up .4s ease both" }}>
      <Stat label="Total Plays" value={pnls.length}       color="#94a3b8" />
      <Stat label="Avg P&L"     value={fmtPct(avg)}       color={pctColor(avg)} />
      <Stat label="Win Rate"    value={`${winRate}%`}     color={winRate >= 50 ? "#22c55e" : "#ef4444"} />
      <Stat label="Best"        value={fmtPct(best)}      color="#22c55e" />
      <Stat label="Worst"       value={fmtPct(worst)}     color="#ef4444" />
      <Stat label="Scans"       value={history.length}    color="#38bdf8" />
    </div>
  );
}

// ── Main App ──────────────────────────────────────────────────────────────────
export default function App() {
  const [tab,          setTab]          = useState("scanner");
  const [stories,      setStories]      = useState([]);
  const [loading,      setLoading]      = useState(false);
  const [error,        setError]        = useState(null);
  const [lastRun,      setLastRun]      = useState(null);
  const [nextRun,      setNextRun]      = useState(getNextRun());
  const [countdown,    setCountdown]    = useState("");
  const [history,      setHistory]      = useState(() => loadHistory());
  const [curPrices,    setCurPrices]    = useState({});
  const [priceLoading, setPriceLoading] = useState(false);

  // Fetch current prices when switching to history tab
  useEffect(() => {
    if (tab !== "history" || !history.length) return;
    const tickers = [...new Set(history.flatMap(s => s.stories.flatMap(st => (st.plays || []).map(p => p.ticker))))];
    if (!tickers.length) return;
    setPriceLoading(true);
    Promise.all(tickers.map(async t => [t, await fetchPrice(t)]))
      .then(pairs => {
        const map = {};
        pairs.forEach(([t, p]) => { if (p) map[t] = p; });
        setCurPrices(map);
      })
      .finally(() => setPriceLoading(false));
  }, [tab, history]);

  // Countdown clock
  useEffect(() => {
    const iv = setInterval(() => {
      const d = nextRun - new Date();
      if (d <= 0) { setCountdown("Now"); return; }
      const h = Math.floor(d / 3600000);
      const m = Math.floor((d % 3600000) / 60000);
      const s = Math.floor((d % 60000) / 1000);
      setCountdown(`${h}h ${String(m).padStart(2,"0")}m ${String(s).padStart(2,"0")}s`);
    }, 1000);
    return () => clearInterval(iv);
  }, [nextRun]);

  const runScan = useCallback(async () => {
    if (loading) return;
    setLoading(true);
    setError(null);
    setStories([]);
    const dateStr = new Date().toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
    try {
      const result      = await fetchSignals(dateStr);
      const entryPrices = await fetchPricesForStories(result);
      const stamped     = result.map(story => ({
        ...story,
        plays: (story.plays || []).map(p => ({ ...p, entryPrice: entryPrices[p.ticker] ?? null })),
      }));
      setStories(stamped);
      setLastRun(new Date());
      setNextRun(getNextRun());
      const updated = [{ timestamp: Date.now(), stories: stamped }, ...history].slice(0, 30);
      setHistory(updated);
      saveHistory(updated);
    } catch (err) {
      console.error("[Scanner]", err.message);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [loading, history]);

  // Auto-scan at 8:30 and 15:30
  useEffect(() => {
    const iv = setInterval(() => {
      const n = new Date();
      if (n.getSeconds() === 0) {
        const hm = n.getHours() * 100 + n.getMinutes();
        if (hm === 830 || hm === 1530) runScan();
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [runScan]);

  const dotBg      = loading ? "#f59e0b" : stories.length ? "#22c55e" : "#334155";
  const totalTrades = stories.reduce((a, s) => a + (s.plays?.length ?? 0), 0);

  const TabBtn = ({ id, label, badge }) => (
    <button onClick={() => setTab(id)} style={{
      background: "none", border: "none", cursor: "pointer", padding: "8px 16px",
      fontSize: 13, fontWeight: 600,
      color: tab === id ? "#38bdf8" : "#475569",
      borderBottom: `2px solid ${tab === id ? "#38bdf8" : "transparent"}`,
      display: "flex", alignItems: "center", gap: 6, transition: "all .2s",
    }}>
      {label}
      {badge > 0 && <span style={{ fontSize: 10, background: "#1e293b", color: "#64748b", borderRadius: 10, padding: "1px 6px" }}>{badge}</span>}
    </button>
  );

  return (
    <>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Syne:wght@800&family=Inter:wght@400;500;600&display=swap');
        @keyframes up     { from { opacity:0; transform:translateY(8px) } to { opacity:1; transform:translateY(0) } }
        @keyframes pulse  { 0%,100%{opacity:1} 50%{opacity:.3} }
        @keyframes spin   { to { transform:rotate(360deg) } }
        @keyframes ticker { 0%{transform:translateX(0)} 100%{transform:translateX(-50%)} }
      `}</style>

      <div style={{ minHeight: "100vh", background: "#050c16", fontFamily: "'Inter', sans-serif", color: "#e2e8f0" }}>

        {/* Header */}
        <div style={{ padding: "18px 20px 0", borderBottom: "1px solid #1e293b", background: "linear-gradient(180deg,#07111f,#050c16)" }}>
          <div style={{ maxWidth: 860, margin: "0 auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12, paddingBottom: 14 }}>
              <div>
                <div style={{ display: "flex", alignItems: "center", gap: 7, marginBottom: 4 }}>
                  <span style={{ width: 7, height: 7, borderRadius: "50%", background: dotBg, display: "inline-block", animation: loading ? "pulse 1s infinite" : "none" }} />
                  <span style={{ fontSize: 10, letterSpacing: "0.13em", color: "#334155", fontFamily: "'DM Mono',monospace", textTransform: "uppercase" }}>
                    {loading ? "Generating signals…" : stories.length ? "Signals Ready" : "Standby"}
                  </span>
                </div>
                <h1 style={{ fontFamily: "'Syne',sans-serif", fontSize: 24, fontWeight: 800, background: "linear-gradient(135deg,#e2e8f0 30%,#38bdf8)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", letterSpacing: "-0.02em" }}>
                  Market Signal Scanner
                </h1>
                {lastRun && <div style={{ marginTop: 3, fontSize: 10, color: "#334155", fontFamily: "'DM Mono',monospace" }}>Last scan {lastRun.toLocaleTimeString()} · {stories.length} themes · {totalTrades} plays</div>}
              </div>
              <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
                {!loading && (
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 10, color: "#334155", fontFamily: "'DM Mono',monospace" }}>NEXT AUTO</div>
                    <div style={{ fontSize: 12, color: "#38bdf8", fontFamily: "'DM Mono',monospace" }}>{countdown}</div>
                  </div>
                )}
                <button onClick={runScan} disabled={loading} style={{ background: loading ? "#1e293b" : "linear-gradient(135deg,#0ea5e9,#38bdf8)", border: "none", borderRadius: 8, padding: "9px 20px", color: loading ? "#475569" : "#fff", fontSize: 13, fontWeight: 600, cursor: loading ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: 7 }}>
                  {loading
                    ? <><span style={{ width: 12, height: 12, border: "2px solid #334155", borderTopColor: "#38bdf8", borderRadius: "50%", display: "inline-block", animation: "spin .8s linear infinite" }} />Scanning…</>
                    : "▶  Run Scan"}
                </button>
              </div>
            </div>
            <div style={{ display: "flex" }}>
              <TabBtn id="scanner" label="Scanner" badge={0} />
              <TabBtn id="history" label="History" badge={history.length} />
            </div>
          </div>
        </div>

        {/* Ticker strip */}
        {tab === "scanner" && stories.length > 0 && (
          <div style={{ overflow: "hidden", borderBottom: "1px solid #1e293b", padding: "5px 0", background: "#070d17" }}>
            <span style={{ display: "inline-block", whiteSpace: "nowrap", animation: "ticker 35s linear infinite", fontFamily: "monospace", fontSize: 11, color: "#475569" }}>
              {[...stories, ...stories].flatMap(s => (s.plays ?? []).map(p => `${p.ticker} ${p.direction === "Long" ? "▲" : "▼"}  ·  ${s.category.toUpperCase()}`)).join("     |     ")}
            </span>
          </div>
        )}

        {/* Body */}
        <div style={{ maxWidth: 860, margin: "0 auto", padding: "20px 20px 48px" }}>

          {/* ── SCANNER TAB ── */}
          {tab === "scanner" && (
            <>
              {error && (
                <div style={{ background: "rgba(239,68,68,.07)", border: "1px solid rgba(239,68,68,.3)", borderRadius: 8, padding: "14px 16px", marginBottom: 18 }}>
                  <div style={{ color: "#ef4444", fontWeight: 700, fontSize: 13, marginBottom: 6 }}>Scan failed</div>
                  <div style={{ color: "#fca5a5", fontSize: 11, fontFamily: "monospace", whiteSpace: "pre-wrap", wordBreak: "break-word", lineHeight: 1.6 }}>{error}</div>
                </div>
              )}
              {loading && [1,2,3].map(i => (
                <div key={i} style={{ background: "#0a1220", border: "1px solid #1e293b", borderRadius: 12, padding: "18px 20px", marginBottom: 12, animation: "pulse 1.4s ease infinite" }}>
                  <div style={{ width: "55%", height: 11, background: "#1e293b", borderRadius: 4, marginBottom: 9 }} />
                  <div style={{ width: "88%", height: 10, background: "#1e293b", borderRadius: 4, marginBottom: 6 }} />
                  <div style={{ width: "70%", height: 10, background: "#1e293b", borderRadius: 4 }} />
                </div>
              ))}
              {!loading && !error && !stories.length && (
                <div style={{ textAlign: "center", padding: "80px 20px" }}>
                  <div style={{ fontSize: 40, marginBottom: 12, color: "#1e293b" }}>◈</div>
                  <div style={{ fontFamily: "'Syne',sans-serif", fontSize: 16, color: "#334155", marginBottom: 6 }}>No signals loaded</div>
                  <div style={{ fontSize: 12, color: "#1e293b" }}>Press Run Scan · Auto-scans at 8:30 AM &amp; 3:30 PM</div>
                </div>
              )}
              {!loading && stories.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div style={{ fontSize: 10, color: "#334155", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 2 }}>Tap story to expand plays</div>
                  {stories.map((s, i) => <StoryCard key={i} story={s} idx={i} />)}
                  <div style={{ marginTop: 10, padding: "12px 16px", background: "rgba(245,158,11,.04)", border: "1px solid rgba(245,158,11,.13)", borderRadius: 8, fontSize: 11, color: "#92400e", lineHeight: 1.6 }}>
                    ⚠ <strong>Disclaimer:</strong> AI-generated macro trade ideas. Not financial advice. Do your own research.
                  </div>
                </div>
              )}
            </>
          )}

          {/* ── HISTORY TAB ── */}
          {tab === "history" && (
            !history.length ? (
              <div style={{ textAlign: "center", padding: "80px 20px" }}>
                <div style={{ fontSize: 40, marginBottom: 12, color: "#1e293b" }}>📋</div>
                <div style={{ fontFamily: "'Syne',sans-serif", fontSize: 16, color: "#334155", marginBottom: 6 }}>No history yet</div>
                <div style={{ fontSize: 12, color: "#1e293b" }}>Run your first scan and it will appear here.</div>
              </div>
            ) : (
              <>
                {priceLoading && (
                  <div style={{ fontSize: 11, color: "#334155", fontFamily: "monospace", marginBottom: 14, display: "flex", alignItems: "center", gap: 7 }}>
                    <span style={{ width: 10, height: 10, border: "2px solid #334155", borderTopColor: "#38bdf8", borderRadius: "50%", display: "inline-block", animation: "spin .8s linear infinite" }} />
                    Fetching current prices…
                  </div>
                )}
                <StatsBar history={history} currentPrices={curPrices} />
                <div style={{ fontSize: 10, color: "#334155", letterSpacing: "0.1em", textTransform: "uppercase", marginBottom: 12 }}>
                  {history.length} scan{history.length !== 1 ? "s" : ""} · Last 30 saved
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {history.map((scan, i) => <HistScanCard key={scan.timestamp} scan={scan} currentPrices={curPrices} idx={i} />)}
                </div>
                <div style={{ marginTop: 14, padding: "12px 16px", background: "rgba(245,158,11,.04)", border: "1px solid rgba(245,158,11,.13)", borderRadius: 8, fontSize: 11, color: "#92400e", lineHeight: 1.6 }}>
                  ⚠ P&L is simulated based on entry price at scan time vs current market price. Not financial advice.
                </div>
              </>
            )
          )}
        </div>
      </div>
    </>
  );
}
