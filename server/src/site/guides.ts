import { type League, nice, pct } from "./kit.js";

export interface Guide { slug: string; title: string; h1: string; description: string; updated: string; body: (l: League[]) => string; faq: [string, string][] }
const by = (l: League[], code: string) => l.find((x) => x.code === code)!.stat!;
const foot = (l: League[]) => l.filter((x) => x.sport === "football" && x.stat);
const avg = (l: League[], k: "o25" | "o15" | "btts" | "draw" | "home") => { const f = foot(l), n = f.reduce((a, x) => a + x.stat!.games, 0); return f.reduce((a, x) => a + x.stat![k] * x.stat!.games, 0) / n; };
const total = (l: League[]) => foot(l).reduce((a, x) => a + x.stat!.games, 0);
const U = "2026-12-29";

export const GUIDES: Guide[] = [
  { slug: "how-to-read-betting-odds", title: "How to read betting odds (and find the bookmaker's cut)", h1: "How to read betting odds", updated: U,
    description: "Turn any decimal odds into a real chance in one step, and see how much the bookmaker keeps on every bet.",
    body: () => `<p class="lead">Divide 100 by the odds. That is the chance the price needs to break even. Odds of 2.50 need 40%, because 100 ÷ 2.50 = 40.</p>
<p>Decimal odds tell you what comes back for each $1 you stake, with your stake included. A $10 bet at 1.80 returns $18: your $10 plus $8 profit.</p>
<div class="scroll card"><table><tr><th>Odds</th><th>Chance needed</th><th>$10 returns</th></tr>${[1.2, 1.5, 1.8, 2, 2.5, 4, 10].map((o) => `<tr><td>${o.toFixed(2)}</td><td>${(100 / o).toFixed(1)}%</td><td>$${(o * 10).toFixed(o * 10 % 1 ? 2 : 0)}</td></tr>`).join("")}</table></div>
<h2>Where the bookmaker's cut hides</h2><p>Add up the chances for every result of one game. Take home 2.10, draw 3.40, away 3.60. They need 47.6%, 29.4% and 27.8%, which makes 104.8%. A real game only has 100% to share, so the extra 4.8% is the bookmaker's cut.</p>
<p>The lower that total, the better the price for you. Our free <a href="/tools/odds-checker">odds checker</a> does the sum and shows the fair chance of each result.</p>
<h2>Why this matters</h2><p>If you think a team wins 50% of the time, odds of 1.80 are a bad bet even when you are right about the team, because 1.80 needs 55.6%. A good pick at a bad price still loses money over time.</p>`,
    faq: [["What does odds of 2.00 mean?", "The bet needs to win half the time to break even. A winning $10 stake returns $20 in total."], ["Do lower odds mean a safer bet?", "They mean a more likely result, not a better bet. A 1.10 price needs to land 91% of the time just to break even."]] },
  { slug: "what-is-a-value-bet", title: "What is a value bet? A simple explanation with numbers", h1: "What is a value bet?", updated: U,
    description: "A value bet pays more than the risk deserves. Learn the one-line test, with an honest look at how small the gain really is.",
    body: () => `<p class="lead">A value bet is one where the odds are higher than the real chance deserves. Multiply the chance by the odds: above 1.00 is value, below 1.00 is not.</p>
<p>Say a team really wins 50% of the time. Fair odds are 2.00. If a bookmaker offers 2.15, then 0.50 × 2.15 = 1.075, so each $100 staked is worth about $7.50 on average. At 1.90 the same team gives 0.95, a loss of $5 per $100.</p>
<h2>Value is not the same as likely</h2><p>A 90% favourite at 1.05 is likely to win and still a bad bet, because 1.05 needs 95.2%. A 30% outsider at 3.80 loses most of the time and is still a good price.</p>
<h2>How big is the gain, honestly?</h2><p>Small. When we tested our engine on past seasons, value picks at the best price on the market returned about 2.6% over 5,406 bets, give or take 1.9%. That is far better than betting everything, and nowhere near the 50% a month some pages promise.</p>
<h2>How to look for it</h2><ul><li>Start from a chance, not from a team you like.</li><li>Compare prices at more than one bookmaker. The best price is often the whole gain.</li><li>Keep the same stake. Value shows over hundreds of bets, not over a weekend.</li></ul>`,
    faq: [["Can value bets still lose?", "Yes, often. Value only means the price is right on average. Long losing runs are normal."], ["How do you find the real chance?", "From team strength, goals scored and allowed, form and rest across thousands of past games, checked against bookmaker prices. See how it works."]] },
  { slug: "why-accumulators-lose", title: "Why accumulators lose: the maths of a betting slip", h1: "Why accumulators lose", updated: "2027-01-01",
    description: "Five 80% picks land together only 33 times in 100. See the maths behind betting slips, with real test results.",
    body: () => `<p class="lead">A slip multiplies the risk of every leg, and it multiplies the bookmaker's cut too. Five picks that each land 80% of the time land together only 33% of the time.</p>
<div class="scroll card"><table><tr><th>Legs at 80% each</th><th>Chance all land</th></tr>${[1, 2, 3, 5, 8, 10].map((n) => `<tr><td>${n}</td><td>${pct(0.8 ** n)}</td></tr>`).join("")}</table></div>
<h2>The cut grows with every leg</h2><p>If the bookmaker keeps about 5% on one bet, a five-leg slip gives up about 22% on average, because the cut is taken again on each leg. That is why slips are the bookmaker's favourite product.</p>
<h2>What our own test showed</h2><p>We tested our slips on past seasons too. Our Safe slip with two games landed 72% of the time, at average odds of 1.33, and lost about 5% of stakes. With four games it landed 57% at 1.51 and lost about 15%. With six games it landed 45% at 1.78 and lost about 23%. Every game added pays a little more, but lands less often and gives the bookmaker another cut. Our Balanced slip has three to five picks and pays 2 to 3 odds. It landed 43% of the time and lost about 4%. We tested a slip around 10 odds as well. It lost almost half the money, so we do not offer one.</p>
<h2>If you still like slips</h2><ul><li>Keep them short: two or three legs.</li><li>Use legs with a fair price, not just likely ones.</li><li>Stake less than you would on a single.</li><li>Check the true chance first with the <a href="/tools/slip-calculator">slip calculator</a>.</li></ul>`,
    faq: [["Is a 2 odds slip safe?", "No. To break even at 2.00 odds it has to land half the time, and most do not reach that."], ["How many games should be in a slip?", "Fewer is better. Each extra leg cuts the chance and adds another bookmaker's cut."]] },
  { slug: "over-2-5-goals-meaning", title: "Over 2.5 goals meaning, and how often it really lands", h1: "What does over 2.5 goals mean?", updated: U,
    description: "Over 2.5 goals wins with three goals or more. See how often it lands in each league, counted from real results.",
    body: (l) => `<p class="lead">Over 2.5 goals wins when the game has three goals or more in total. Two goals or fewer loses. It does not matter who scores.</p>
<p>Across ${nice(total(l))} recent games in ${foot(l).length} leagues, over 2.5 landed ${pct(avg(l, "o25"))} of the time. That makes it close to a coin toss, but the league changes a lot.</p>
<div class="scroll card"><table><tr><th>League</th><th>Over 1.5</th><th>Over 2.5</th><th>Over 3.5</th></tr>${["D1", "N1", "E0", "F1", "SP1", "I1", "BRA", "ARG"].map((c) => l.find((x) => x.code === c)!).map((x) => `<tr><td><a href="/predictions/${x.slug}">${x.title}</a></td><td>${pct(x.stat!.o15)}</td><td>${pct(x.stat!.o25)}</td><td>${pct(x.stat!.o35)}</td></tr>`).join("")}</table></div>
<p>See <a href="/markets/over-2-5-goals">every league, sorted</a>.</p>
<h2>Why the half goal?</h2><p>Nobody scores half a goal, so 2.5 means there is no draw on the bet. It always wins or loses.</p>
<h2>What pushes a game over</h2><ul><li>Both sides score and allow a lot of goals lately.</li><li>One side is much stronger, which often means goals.</li><li>The league itself is open, like the Bundesliga.</li></ul><p>Extra time does not count with most bookmakers. Only the 90 minutes and stoppage time do.</p>`,
    faq: [["Does 2-1 win over 2.5?", "Yes. That is three goals in total."], ["Is 0-0 at half time a problem?", "It cuts the chance, but over 2.5 is judged on the full game, so it can still land."]] },
  { slug: "both-teams-to-score-meaning", title: "Both teams to score (BTTS or GG) explained with real numbers", h1: "What does both teams to score mean?", updated: U,
    description: "BTTS, also called GG, wins when each side scores at least once. See how often it lands and which leagues suit it.",
    body: (l) => { const f = [...foot(l)].filter((x) => x.rank <= 22).sort((a, b) => b.stat!.btts - a.stat!.btts); return `<p class="lead">Both teams to score, also called BTTS or GG, wins when each side scores at least one goal. 1-1 and 3-1 win. 1-0 and 4-0 lose.</p>
<p>Across ${nice(total(l))} recent games it landed ${pct(avg(l, "btts"))} of the time. The league with the most is ${f[0]!.title} at ${pct(f[0]!.stat!.btts)}. The one with the fewest is ${f.at(-1)!.title} at ${pct(f.at(-1)!.stat!.btts)}.</p>
<h2>BTTS is not the same as over 2.5</h2><p>1-1 wins BTTS and loses over 2.5. 3-0 does the opposite. A big favourite often helps over 2.5 and hurts BTTS, because the weaker side may not score at all.</p>
<h2>What to look at</h2><ul><li>Can the weaker attack score against this defence?</li><li>How many goals each side allows, not only how many it scores.</li><li>Whether the price is fair. At ${pct(avg(l, "btts"))}, average odds should be about ${(1 / avg(l, "btts")).toFixed(2)}.</li></ul><p>Compare <a href="/markets/both-teams-to-score">BTTS in every league</a>.</p>`; },
    faq: [["Do own goals count?", "Yes. An own goal counts for the team that gets the goal on the scoreboard."], ["What is GG and NG?", "GG means both teams to score. NG means at least one of them does not."]] },
  { slug: "double-chance-meaning", title: "Double chance meaning: 1X, X2 and 12 explained", h1: "What does double chance mean?", updated: U,
    description: "Double chance covers two of the three results. Learn 1X, X2 and 12, and when the low odds are not worth it.",
    body: (l) => { const s = by(l, "E0"); return `<p class="lead">Double chance covers two results in one bet. 1X is home win or draw, X2 is away win or draw, and 12 is either side to win.</p>
<p>In the last ${nice(s.games)} Premier League games, 1X landed ${pct(s.home + s.draw)} of the time, X2 ${pct(s.away + s.draw)} and 12 ${pct(s.home + s.away)}.</p>
<h2>The catch</h2><p>It lands more often because it pays less. If a home side wins 60% and draws 22%, 1X is 82% likely and fair odds are 1.22. Anything lower than that loses money slowly, even though most of the bets win.</p>
<h2>When it makes sense</h2><ul><li>A side is hard to beat but draws a lot.</li><li>The price is at or above the fair odds.</li></ul><p>Adding many double chance legs to one slip does not make the slip safe. See <a href="/guides/why-accumulators-lose">why accumulators lose</a>, or compare <a href="/markets/double-chance">double chance in every league</a>.</p>`; },
    faq: [["Is double chance safer than a straight win?", "It lands more often, but the odds are lower to match. Safer does not mean more profitable."], ["What does 1X mean?", "The home team wins or the game is a draw."]] },
  { slug: "are-sure-odds-real", title: "Are sure odds real? The truth about sure wins and fixed games", h1: "Are sure odds real?", updated: U,
    description: "No. There are no sure odds and no fixed games for sale. Here is how the trick works and what an honest record looks like.",
    body: () => `<p class="lead">No. No football or basketball result is sure, and nobody selling "fixed games" online has one. If they did, they would bet it, not sell it to you.</p>
<h2>How the trick works</h2><p>A page sends one half of its followers "home win" and the other half "away win". Half see a correct tip. Do that again with the winners and after three rounds a few people have seen three wins in a row. They pay. The losers were blocked, and the old posts were deleted.</p>
<h2>What strong picks really look like</h2><p>In our test on past seasons, 79% of daily picks landed. That is about as good as it gets for short odds, and one in five still lost. With the same stake on every pick it also lost about 5% overall, because the odds were low.</p>
<h2>Five questions to ask any tipster</h2><ul><li>Can I see every past pick, losses too?</li><li>Were they posted before kick-off, with a time?</li><li>What were the odds?</li><li>How many picks, not how many good weeks?</li><li>What happens to my money if I follow all of them?</li></ul><p>Ours are on the <a href="/record">record page</a>. If gambling is hurting you, read <a href="/safe">play safe</a> first.</p>`,
    faq: [["Are fixed matches sold on Telegram real?", "Treat them as a scam. Match fixing is a crime, and the people behind real cases do not advertise it."], ["What is a banker?", "A pick seen as very likely. Ours are 78% or more. They still lose about one time in five."]] },
  { slug: "nba-point-spread-explained", title: "NBA point spread and totals explained for beginners", h1: "How the NBA point spread works", updated: U,
    description: "What -5.5 means, how over/under points work, and how often NBA games are really close.",
    body: (l) => { const s = by(l, "NBA"); return `<p class="lead">The spread gives the weaker side a head start. If a team is -5.5, it must win by 6 or more. If it is +5.5, it can lose by up to 5 and the bet still wins.</p>
<p>Over ${nice(s.games)} recent NBA games, the average winning margin was ${s.margin} points, ${pct(s.close)} finished within 5, and the home side won ${pct(s.home)}.</p>
<h2>Totals</h2><p>Over 219.5 wins if both teams together score 220 or more. The average game had ${s.points} points, and overtime counts with most bookmakers.</p>
<h2>What moves an NBA line</h2><ul><li><b>Rest.</b> Teams that also played the night before are often weaker.</li><li><b>Who plays.</b> One star resting can move a line by several points, sometimes an hour before the game.</li><li><b>Pace.</b> Fast teams create more points for both sides.</li></ul><h2>Be realistic</h2><p>NBA lines are among the hardest prices in sport to beat. Our engine leans heavily on the market for basketball for that reason. See <a href="/predictions/nba">today's NBA games</a>.</p>`; },
    faq: [["What does -110 mean?", "It is the American way to write odds of 1.91."], ["Does overtime count for the spread?", "With most bookmakers, yes. Check the rules of yours."]] },
  { slug: "how-much-to-stake", title: "How much to stake on a bet: a simple rule that protects you", h1: "How much should you stake?", updated: U,
    description: "Set the money aside first, stake 1% to 2% of it each time, and never chase. A simple staking plan with an example.",
    body: () => `<p class="lead">Set aside money you can lose, then stake 1% to 2% of it on each bet. With $500, that is $5 to $10 a time.</p>
<h2>Why so little?</h2><p>Losing runs are normal. Picks that land 60% of the time will still lose five in a row now and then if you make a few hundred of them. At 1% a bet that run costs 5% of your money. At 20% a bet it takes two thirds.</p>
<h2>Do not chase</h2><p>Doubling the stake after a loss feels logical and ends badly. Starting from $10, seven losses in a row means the next bet is $1,280 to win back $10.</p>
<h2>A plan you can keep</h2><ul><li>Decide the monthly amount before the month starts.</li><li>Use the same stake every time.</li><li>Write down every bet, wins and losses.</li><li>When the month's money is gone, stop.</li></ul><p>In the app, My bets keeps the record and warns you at your limit. If betting stops being fun, read <a href="/safe">play safe</a>.</p>`,
    faq: [["Should I stake more on bankers?", "No. Very likely picks pay very little, so one loss wipes out several wins."], ["Can I live from betting?", "Almost nobody does. Treat it as paid entertainment, not income."]] },
];
