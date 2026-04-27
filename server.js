import express from "express";
import cors from "cors";
import fetch from "node-fetch";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

// Load .env manually (no dotenv dependency needed)
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, "utf8")
    .split("\n")
    .filter(line => line.trim() && !line.startsWith("#"))
    .forEach(line => {
      const [key, ...rest] = line.split("=");
      if (key) process.env[key.trim()] = rest.join("=").trim();
    });
}

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
if (!ANTHROPIC_API_KEY) {
  console.warn("⚠️  ANTHROPIC_API_KEY not set in .env — /api/scan will fail.");
}

app.use(cors());
app.use(express.json());

// ── POST /api/scan — proxy to Anthropic ──────────────────────────────────────
app.post("/api/scan", async (req, res) => {
  if (!ANTHROPIC_API_KEY) {
    return res.status(500).json({ error: "ANTHROPIC_API_KEY not configured. Add it to your .env file." });
  }
  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(req.body),
    });
    const data = await response.json();
    res.status(response.status).json(data);
  } catch (err) {
    console.error("[/api/scan]", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/price/:ticker — proxy to Yahoo Finance ──────────────────────────
app.get("/api/price/:ticker", async (req, res) => {
  const { ticker } = req.params;
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1d`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "application/json",
      },
    });
    if (!response.ok) return res.status(response.status).json({ price: null });
    const data = await response.json();
    const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice ?? null;
    res.json({ ticker, price: price ? parseFloat(price.toFixed(2)) : null });
  } catch (err) {
    console.error(`[/api/price/${ticker}]`, err.message);
    res.json({ ticker, price: null });
  }
});

// ── Serve built frontend in production ───────────────────────────────────────
const distPath = path.join(__dirname, "dist");
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get("*", (_req, res) => res.sendFile(path.join(distPath, "index.html")));
} else {
  app.get("/", (_req, res) =>
    res.send("Run `npm run build` to build the frontend, then restart the server.")
  );
}

app.listen(PORT, () => {
  console.log(`\n🚀 Market Signal Scanner running at http://localhost:${PORT}`);
  console.log(`   API key: ${ANTHROPIC_API_KEY ? "✅ loaded" : "❌ missing — add to .env"}\n`);
});
