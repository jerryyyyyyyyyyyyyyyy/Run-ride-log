# Run & ride log

A personal training log for running and cycling, built from Garmin watch data and hosted on Vercel.

**Live site:** https://run-ride-log.vercel.app

## What it shows

- **Overview** – cumulative distance run and ridden, with every outing on a timeline.
- **Coach** – a review of current form, a Taipei Half Marathon (20 Dec 2026) race plan, pacing table, heart-rate zones and the taper week.
- **Personal records** – best 1 km / 5 km / 10 km / half, longest and fastest runs and rides, climbing.
- **Weekly volume** – distance, time or climbing per week or month.
- **Progress over time** – one small chart per measure, each with a rolling-average trend line and the change since the start of the range:
  - Running: pace, distance per heartbeat, heart rate, cadence, step length, distance per run.
  - Cycling: speed, distance per heartbeat, heart rate, climbing per hour, distance per ride, power.
- **Activity** – lap splits with heart rate for any session.
- **Running form**, **Recovery** (sleep, HRV, resting HR) and a searchable list of **all activities**.
- **Add history** – drop a Garmin data export (.zip / .json / .csv) to add older activities; it is read in the browser only.

## How the Garmin sync works

The page is a single static `index.html`. Two Vercel serverless functions fetch live data with the
[Garmin Connect Personal API](https://developer.garmin.com/):

| File | Route | What it does |
|---|---|---|
| `api/_garmin.js` | – | Exchanges the API key for a 24-hour token and makes authenticated requests. |
| `api/garmin.js` | `/api/garmin` | Every run and ride, plus the last 12 weeks of sleep, HRV and resting heart rate. Cached for 5 minutes. |
| `api/laps.js` | `/api/laps?id=…` | Downloads one activity's FIT file and returns its laps. |

Without a key the page falls back to the saved copy of the data built into `index.html`.

## Set-up

1. Create a Personal API key in Garmin Connect.
2. In Vercel: **Project → Settings → Environment Variables**, add `GARMIN_API_KEY` (Production, marked *Sensitive*).
3. Redeploy.

The key lives only in Vercel's environment. Never commit it to this repository.

## Deploy

```bash
npx vercel --prod
```

No build step: Vercel serves `index.html` as a static file and the `api/` folder as Node.js functions (settings in `vercel.json`).
