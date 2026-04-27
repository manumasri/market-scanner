# Market Signal Scanner

AI-powered macro trade idea scanner with history tracking and P&L performance.

## Requirements

- Node.js 18+ (https://nodejs.org)
- An Anthropic API key (https://console.anthropic.com)

## Setup

```bash
# 1. Install dependencies
npm install

# 2. Add your API key
cp .env.example .env
# Then open .env and replace sk-ant-your-key-here with your real key

# 3. Start (development — hot reload)
npm run dev
# Opens at http://localhost:5173

# OR build + run production
npm run build
npm start
# Opens at http://localhost:3000
```

## How it works

| Component | Role |
|---|---|
| `server.js` | Express server — proxies Anthropic API & Yahoo Finance (keeps your API key secure) |
| `src/App.jsx` | React frontend |
| `vite.config.js` | Dev server with proxy to Express |

## Features

- **Scanner tab** — AI-generated macro trade ideas (long & short), auto-scans at 8:30 AM and 3:30 PM
- **History tab** — all past scans saved to localStorage, live P&L vs entry price, win rate, avg return
- Entry prices fetched from Yahoo Finance at scan time
- Up to 30 scans retained in history

## Customization

- Change scan times: edit the `830` and `1530` values in `App.jsx`
- Change number of stories: edit `6 macro trade ideas` in the prompt
- Change history limit: edit `.slice(0, 30)` in `App.jsx`
