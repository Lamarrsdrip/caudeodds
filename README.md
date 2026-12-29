# ClaudeOdds

Football and basketball picks with the real chance of each one, the lowest odds worth taking, and a record nobody can edit.

| Folder | What it is | Where it runs |
| --- | --- | --- |
| `engine/` | The brain: collects free data, learns, predicts, settles | Your VPS |
| `server/` | Accounts, trial, payments, AI chat, admin, public record (Fastify + MongoDB, same shape as XauCloud) | Hostinger |
| `web/` | The app and admin screens (React). Built into `server/public` | Hostinger |

No paid sports API is used. Results and prices come from football-data.co.uk, fixtures, live scores and NBA lines from ESPN's public feed.

## Put it live

1. **Database**: make a new MongoDB database. Do not reuse the XauCloud one.
2. **Hostinger**: point a Node.js site at this repo. Build `npm run build`, start `npm start`. Add the values from `server/.env.example`.
3. **Admin**: open `/admin`, sign in, set bank, wallets, Bachs and price under Settings.
4. **VPS**: in Admin > Engine make a key. Copy the `engine` folder to the VPS, run `install-worker.ps1` (Windows) or `install-worker.sh` (Linux), paste the site address and key.

After changing anything in `web/`, run `npm run web` and commit `server/public`, or the live site keeps the old screens.

## How the brain works

- Keeps a live rating of every team (strength, attack, defence, shots, form, rest) and updates it after each game.
- Predicts goals or points for both sides, turns that into a chance for every market, and blends in the bookmaker price when there is one.
- Publishes up to 15 daily picks, separate value picks, and a Safe and a Balanced slip. Published picks are locked; the server refuses late or changed ones.
- Learns again every week. A new brain is used only if it passes a test on recent games. A market that keeps landing less than promised is benched by itself.

## Search and AI

Public pages are plain HTML written by the server (`server/src/site`), so Google and AI readers see everything without running any script.

- Pages: home, predictions today and tomorrow, one per league, one per game, 4 goal markets, league stats, 9 guides, 2 free tools, record.
- For machines: `/sitemap.xml`, `/robots.txt`, `/llms.txt`, any page address plus `.md`, JSON under `/api/public/`, and a read-only MCP connector at `/mcp`.
- New games are sent to Bing and others by IndexNow every hour. Google finds them through the sitemap.
- Admin > Search and AI shows visits, which AI and search engines read the site, and holds the Google and Bing codes.
- Locked picks never appear in any of these. The owner can also hide the win, draw and lose chances under Settings > Free preview.

After launch: add the site to Google Search Console and Bing Webmaster Tools, paste both tags in the admin, and submit the sitemap.

## Test it

```
npm test                              # server, needs a local MongoDB
cd engine && python -m pytest         # engine, no internet needed
cd engine && python backtest.py       # full past-season test on the collected data
```

Results of the shipped test are in `engine/seed/backtest.json`. They are honest: picks land about as often as promised, but the same stake on every pick still loses a little to the bookmaker's cut.
