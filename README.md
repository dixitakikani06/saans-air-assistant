# Saans: Urban Air Quality Assistant

Saans (Hindi for "breath") is an AI assistant that helps families and communities get through severe winter smog. It uses live air data for your location to suggest low-exposure daily routines, indoor air fixes and lower-emission swaps, and it shows how much each choice changes your exposure.

## What it does

| Feature | How |
|---|---|
| **Live air for any city** | Open-Meteo air-quality and weather APIs (free, no key): AQI, PM2.5, PM10, NO₂, O₃, wind, and **mixing height**, which shows when smog is trapped near the ground |
| **24-hour PM2.5 forecast** | Hourly bars coloured by AQI band, with the cleanest and worst hours marked |
| **Personalised daily plan (GenAI)** | Claude gets the live data and your household profile (children, elderly, asthma, commute, cooking fuel, budget, language) and returns a timed routine, indoor air hacks, low-emission swaps, advice for each household member, and a community action |
| **Impact simulator** | Turn actions on or off (filter the bedroom, shut windows at peak hours, N95, move exercise, switch commute, stop burning) to see your daily PM2.5 dose, the cigarette equivalent, kg CO₂ avoided each week and grams of PM2.5 not emitted. The model is deterministic and its assumptions are shown on the page |
| **Ask Saans chat** | Follow-up questions answered using the live context |
| **Works without AI** | If no API key is set or the AI call fails, a built-in rule engine still produces a full plan and answers, so a demo never breaks |
| **7 languages** | English, Hindi, Urdu, Bengali, Punjabi, Marathi, Tamil (AI mode) |

## Architecture

```
index.html, styles.css, js/app.js   static front end (no build step)
js/engine.js                        data fetching, AQI maths, impact model, offline plan
api/plan.js                         POST /api/plan  -> Claude -> JSON plan
api/chat.js                         POST /api/chat  -> Claude -> answer
api/health.js                       GET  /api/health -> is AI configured?
api/_lib.js                         Anthropic SDK client, prompt, input limits
dev-server.mjs                      local server that mimics Vercel
```

The API key stays on the server, in the serverless functions, and never reaches the browser.

## Run locally

```powershell
npm install
$env:ANTHROPIC_API_KEY = "sk-ant-..."   # optional: leave unset to use the offline engine
npm run dev
```

Then open http://localhost:3000.

## Deploy free on Vercel

```powershell
npx vercel login
npx vercel deploy --prod
npx vercel env add ANTHROPIC_API_KEY production
npx vercel deploy --prod
```

You can also push this folder to GitHub, import the repo at vercel.com/new, and add `ANTHROPIC_API_KEY` under Settings → Environment Variables.

Optional: set `ANTHROPIC_MODEL` to use a different Claude model (default `claude-opus-5-5`).

## Data and assumptions

- Air data comes from Open-Meteo, which uses CAMS model forecasts, so it may differ from the nearest CPCB or EPA station.
- Cigarette equivalence uses the Berkeley Earth rule of thumb: 22 µg/m³ of PM2.5 over 24 h ≈ 1 cigarette.
- Exposure factors (indoor/outdoor ratio, filter and mask effectiveness, commute micro-environments) and emission factors are typical published values. All of them are listed in `js/engine.js` and on the page under "How these numbers are worked out".
- This is general guidance, not medical advice.
