# vic-emergency-mcp

An unofficial MCP server for current [VicEmergency](https://www.emergency.vic.gov.au/respond/) warnings and incidents in Victoria, Australia. It is read-only, needs no login, and runs on Cloudflare Workers.

> **This is not an alerting service.** It only answers when asked, and it can be wrong, late or unavailable. If life is at risk, call **000**. For official warnings use [emergency.vic.gov.au](https://www.emergency.vic.gov.au/respond/), the VicEmergency app or the VicEmergency Hotline on **1800 226 226**.
>
> This project is not affiliated with or endorsed by VicEmergency or Emergency Management Victoria.

## Connect

The server is at:

```
https://vic-emergency.loch.land/mcp
```

- **Claude:** in Settings, open Connectors, choose "Add custom connector" and paste the address. There is no login.
- **Claude Code:** `claude mcp add --transport http vic-emergency https://vic-emergency.loch.land/mcp`

Then ask something like "Any warnings near Ballarat?" or "Is there a fire ban in Bendigo tomorrow?"

## Tools

| Tool | What it does |
| --- | --- |
| `vic_emergency_search` | Warnings (including Bureau of Meteorology ones) and incidents near a point (`latitude`, `longitude`, `radius_km`) or statewide. Warnings come most serious first, with the distance to the edge of the warning area and whether the point is inside it. Incidents list total fire bans and active fires first. |
| `vic_emergency_event_get` | One warning or incident in full, with the official wording. |
| `vic_emergency_district_conditions` | Fire danger ratings, total fire bans, heat health alerts and thunderstorm asthma risk by fire district, for today and the next few days. Give a point to get its district. |
| `vic_emergency_burnt_areas` | Outlines of recently burnt land near a point or statewide. |

There is no place-name lookup: the AI client supplies the coordinates.

## Safety rules

These are deliberate. Keep them when changing the code.

- **A failure is never "no warnings".** If the feed can't be read, the tool returns an error that says current warnings are unknown.
- **Old data is labelled.** A failed refresh falls back to the last good copy for up to 30 minutes, marked `stale`. After that it's an error.
- **Nothing is dropped quietly.** Unreadable entries are counted in `notes`. Warnings with no readable location are always listed.
- **An unknown fire ban status is `null`**, never "no ban". Near a district boundary, every possible district is listed.
- **An empty result is not an all clear**, and the reply says so.
- **Every reply** has the time the data was retrieved, a link to the official site and the hotline number.
- **Official wording is passed on**, converted from HTML to text but not rewritten.

## Data and privacy

One shared copy of the feed serves everyone, so VicEmergency gets at most one request a minute for warnings, and fewer for other files, however many people use the server. Searches are not stored, and coordinates are never logged.

The feed is the one behind the VicEmergency website. Its format is undocumented and may change. Warnings include the email address of the officer who issued them; the server leaves it out. The code licence (MIT) does not cover the data: check that you are allowed to use it before you run a public server.

## Data credit

Source: **State of Victoria, Australia**, through VicEmergency. See Emergency Management Victoria's [notice about using its emergency data](https://www.emv.vic.gov.au/responsibilities/victorias-warning-system/emergency-data).

Some of it comes from other agencies, including the Country Fire Authority and the Bureau of Meteorology. Each event names the agency it came from. Every result credits the source, links to the notice and shows when the data was last received.

## Develop

```bash
npm ci
npm test
npm run typecheck
npm run dev        # http://localhost:8787/mcp
npm run deploy     # to your own Cloudflare account
```

Set `FEED_BASE_URL` in `wrangler.jsonc` to change where the files are read from. The rate limiter's `namespace_id` must be unique in your Cloudflare account.

```
src/index.ts, worker.ts   Worker entry, /mcp, rate limit
src/tools/, src/server/   tool definitions and instructions to the AI
src/feed/FeedCache.ts     the shared Durable Object
src/feed/cached.ts        fetching, caching, failure rules
src/feed/store.ts         which files are read, and how often
src/feed/normalize.ts     reading warnings and incidents
src/feed/query.ts         search, detail, notes
src/feed/conditions.ts    ratings, fire bans, heat, asthma
src/feed/burnt.ts         burnt areas
src/feed/geo.ts           distance and containment
```
