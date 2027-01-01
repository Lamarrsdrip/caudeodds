# ClaudeOdds

Football and basketball picks with the real chance of each one, the lowest odds worth taking, and a record nobody can edit.

| Folder | What it is | Where it runs |
| --- | --- | --- |
| `engine/` | The brain: collects free data, learns, predicts, settles | Your VPS |
| `server/` | Accounts, trial, payments, AI chat, admin, public record (Fastify + MongoDB, same shape as XauCloud) | Hostinger |
| `web/` | The app and admin screens (React). Built into `server/public` | Hostinger |

No paid sports API is used. Results and football prices come from football-data.co.uk. Fixtures, live scores and badges come from [SportScore](https://sportscore.com/developers/terms/), which is free, needs no key and allows about 10,000 requests a day, on one condition: every page that shows them carries a visible "SportScore" link (`Source` in the site and the phone app, the footer on public pages). Do not remove it. ESPN was used before; it refuses servers, so nothing reads from it now.

## Put it live

Follow [LAUNCH.md](LAUNCH.md): database on your VPS, website on Hostinger, engine on the same VPS, then your prices, bank account and wallets in the admin.

After changing anything in `web/`, run `npm run web` and commit `server/public`, or the live site keeps the old screens.

## How the brain works

- Keeps a live rating of every team (strength, attack, defence, shots, form, rest) and updates it after each game.
- Predicts goals or points for both sides, turns that into a chance for every market, and blends in the bookmaker price when there is one.
- A day of games runs from 05:00 to 05:00 UTC, so a late NBA night belongs to the evening it started in (`DAY_START` in `picks.py`, `dayOf` in `db.ts`, `lib.jsx` and `api.ts`). Its picks are chosen once, from all of its games, at 17:00 UTC the day before. Slips use games from 11:00 UTC on.
- Publishes up to 15 daily picks, separate value picks, a Safe slip in three sizes and a Balanced slip. Published picks are locked; the server refuses late or changed ones.
- Learns again every week. A new brain is used only if it passes a test on recent games. A market that keeps landing less than promised is benched by itself.

## Search and AI

Public pages are plain HTML written by the server (`server/src/site`), so Google and AI readers see everything without running any script.

- Pages: home, predictions today and tomorrow, one per league, one per game, 4 goal markets, league stats, 9 guides, 2 free tools, record.
- For machines: `/sitemap.xml`, `/robots.txt`, `/llms.txt`, any page address plus `.md`, JSON under `/api/public/`, and a read-only MCP connector at `/mcp`.
- New games are sent to Bing and others by IndexNow every hour. Google finds them through the sitemap.
- Admin > Search and AI shows visits, which AI and search engines read the site, and holds the Google and Bing codes.
- Locked picks never appear in any of these. The owner can also hide the win, draw and lose chances under Settings > Free preview.

After launch: add the site to Google Search Console and Bing Webmaster Tools, paste both tags in the admin, and submit the sitemap.

## Emails, X and Telegram
All of it is in **Admin > X, Telegram, email**.

- **Email** (set the address and app password in Settings first). Always sent: welcome, payment steps, new sign-in, password change. Can be switched off: daily picks, weekly results, access ending. Newsletters carry a stop link. The daily cap keeps 40 places free for account mail.
- **Telegram:** make a bot with @BotFather, paste the token, add the bot to your channel as an admin, type the channel name.
- **X:** make an app at developer.x.com with Read and Write access and OAuth 2.0 (web app), copy the callback address shown on the page into it, paste the Client ID and Secret, press Connect X. X may charge for posts.
- Two posts a day at most: the free pick, then the day's results, wins and losses alike. Paid picks are never posted before they settle. A post that may already be up is never sent twice.

## Payments
ClaudeOdds takes its own payments and you confirm each one, the way XauCloud does manual payments. No payment company, no fees, no keys.

1. The buyer picks a plan and a way to pay. They get an order: exact amount, where to send it, 30 minutes on a timer. The same details go to their email.
2. They send the money and tell us: the name on the account they paid from (bank), or the transaction hash (crypto). A hash works for one order only.
3. You get an email. Open **Admin > Payments**, look at your bank app or press **Check on Tronscan / Etherscan**, then **Approve** or **Reject**.
4. The days are added once, and the buyer gets an email. Their page changes by itself.

To set it up: **Admin > Settings**, add your bank account, your wallet addresses and both prices. A wallet address with a mistake in it is refused. When bank or wallet details change, the owner gets an email.

Somebody who paid after the timer can still report it for a day, and you can approve any order that is not rejected (**Payments > Not sent yet**). Always check the amount and the time of a transaction before you approve it: a hash alone only proves that somebody paid.

A card option can be added later as one more entry in `waysFor` in `server/src/payments.ts`.

## Currency and payment choices
The server works out where a visitor is from their network address, with a file on the server and no outside service (`server/src/region.ts`). The currency follows from that, and the currency decides the ways to pay:

- NGN: bank transfer and crypto
- USD, everyone else: crypto

The server enforces this too, not only the page. Nothing on the site explains or mentions it. Set both prices in **Admin > Settings**. Public pages, AI answers and search results are always in USD, days are counted in UTC, and every time is shown in the visitor's own time zone. People track their own stakes in the money of their country.

## Betting links
Only SportyBet and Stake. A user picks one once, then every pick and slip has one Bet button. In **Admin > Picks and slips** you can add a SportyBet code or a Stake share link to a slip, and the button opens that slip ready to stake. Without one it copies the pick and opens the bookmaker. Users place the bet on the bookmaker's own side. The site never asks for a bookmaker password.

## Phone app
`mobile/` is a native iPhone and Android app (Expo, same setup as XauCloud's).

    cd mobile && npm install
    npx eas-cli init                                      # once, with your Expo account
    npx eas-cli build -p android --profile android-apk    # a file people can install from your site
    npx eas-cli build -p ios --profile production         # for the App Store

The address of the site is in `app.json` under `extra.site`. The store builds do not sell plans, because Apple and Google have their own payment rules. The `android-apk` build opens the website to pay. Alerts need the push keys that `eas-cli` sets up.

## Picks and SportyBet
- The Picks page shows the day's **Safe** slip first, leg by leg, with **Balanced** right under it. Safe has three sizes inside one card: the two strongest picks of the day, and the same two with the likeliest others added to make four and six games. Balanced is three to five picks that together pay 2 to 3 odds. Both use only the kinds of pick and the competitions the engine was tested on (`build_slips` in `picks.py`, with the test numbers next to the rules). **Matches** has every other pick, and people can build their own slip there (kept on their phone).
- `server/src/place.ts` writes every pick in SportyBet's own words: the market and the button to tap.
- SportyBet has no official API, and its terms do not allow robots or commercial use of its data, so nothing here reads from it. The owner makes the booking code by hand: **Admin > Picks and slips** lists each bet with a **Find** button that opens SportyBet with that match already searched (`search` in `place.ts` picks the clearer team name). SportyBet keeps every tap in one slip. Press **Book Bet** there, then **Paste** and **Save** here. To bet it too, the owner logs in on SportyBet itself; ClaudeOdds never asks for or stores that password. From then on the Bet button opens the whole slip ready. Without a code, people get the same short list to tap.
- Never add a way for people to give us their bookmaker password.

## The 10,197-pick test
Only bets people can really place are counted: for basketball that means the winner, and lines close to the bookmaker's own. `/test` lists every pick of the test on past seasons, won and lost, from `server/data/test-picks.csv.gz`. To make it again after changing the engine: `python engine/backtest.py`, then copy the new `test-picks.csv.gz` from the data folder it writes to into `server/data`.

## Test it

```
npm test                              # server, needs a local MongoDB
cd engine && python -m pytest         # engine, no internet needed
cd engine && python backtest.py       # full past-season test on the collected data
```

Results of the shipped test are in `engine/seed/backtest.json`. They are honest: picks land about as often as promised, but the same stake on every pick still loses a little to the bookmaker's cut.
