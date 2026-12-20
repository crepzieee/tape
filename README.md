# Tape

**Read the tape. Trade the move.** A research agent for day traders.

Tape scans the hottest coins and stocks for clean day-trade setups, reads Nvidia, Apple, Microsoft and Google every day, and reads any chart screenshot you drop on it. It never touches your money.

![Tape's home screen: a scrolling price tape, and a live Bitcoin chart with the entry, stop and targets drawn on it](docs/screenshot.png)

### [Live → crepzieee.github.io/tape](https://crepzieee.github.io/tape/)

No account, no install. Coins and stocks work with no key at all.

## What it does

- **Day trade radar.** The most traded coins on Binance (live, 5 minute candles) and 27 of the most day-traded stocks, ranked by how *tradeable* they are right now, not by how much they already went up. The top three get a ticket with their score and the last six hours of candles.
- **A real plan for every ticker.** Long, short or wait. An entry zone, a stop, two targets at 1.5R and 3R, drawn on the chart. Plain-English reasons and warnings. A position sizer that tells you how much to buy for the risk you pick, and refuses to pretend leverage is fine.
- **An honest backtest.** Every setup shows how the same signal did on the same chart recently: how many times it fired, wins, losses, average R. Stops are checked before targets, and trades still open at the end don't count.
- **Big tech, read daily.** NVDA, AAPL, MSFT, GOOGL, AMZN, META, TSLA and AVGO: trend, 50 and 200 day averages, RSI, the 52 week range, support and resistance.
- **Practice desk.** Paper trade on a real chart with $10,000 of fake money. Pick a coin, hit Buy or Sell, and your entry, stop and target show up on the chart. Live mode uses 1 minute candles that update every few seconds. Replay mode plays a past stretch forward with the future hidden (1x, 4x or 15x), so you can practice stocks on a weekend. Tape coaches every order before you place it and grades every closed trade in a journal. Stored in your browser only.
- **Read a chart.** Drop, paste or pick a screenshot from any app. Claude reads the axis, the trend and any real pattern, then makes a call with a calibrated confidence, a plan, and what would prove it wrong.
- **Ask Tape.** A chat agent with live tools: it scans the radar, pulls full setups, reads the giants and searches the news before it answers.

![A setup: Ethereum on 5 minute candles with VWAP and moving averages, the entry zone, stop and targets drawn on the chart, and the reasons beside it](docs/setup.png)

## How the score works

Each ticker gets a 0 to 100 score from its 5 minute candles:

| Part | Weight | What earns it |
| --- | --- | --- |
| Clean trend | 30% | Price on one side of VWAP with the 9 EMA leading the 21, and a high efficiency ratio (price moving in a line, not chopping). Docked for crossing VWAP over and over. |
| Volume | 25% | Relative volume. For stocks it compares today with the same time of day in earlier sessions, so the opening rush doesn't fool it. |
| Room to move | 25% | Today's range. Too tight and there's nothing to trade, too wild and it fades the score. |
| Liquidity | 20% | Dollar volume, so slippage doesn't eat the edge. |

A long that's already stretched (RSI over 75) loses 15%. Chasing is how you buy the top.

## Your money and your keys

- Tape has no broker connection and no way to place a trade.
- Keys are optional. An Anthropic key turns on Read a chart and Ask Tape. A free Twelve Data key gives live stock candles. They're saved in your browser's local storage only, and sent only to that company, only when you press a button that uses them. Set a spend limit on your Anthropic key.
- Calls to Claude use `claude-opus-5-5` straight from your browser with the official SDK.

## Data

- **Coins:** Binance public market data (`data-api.binance.vision`, then `api.binance.com`), with Coinbase Exchange as a backup. Live.
- **Stocks:** browsers can't call Yahoo Finance directly, so a GitHub Action fetches candles every 15 minutes during US market hours and ships them with the site as `data/market.json`. About 15 minutes behind. If Yahoo fails, the last good snapshot is kept.

The name comes from "reading the tape": watching price and volume as they print to decide what to do next.

The home screen shot is the live site. The setup screenshot uses generated sample data, so its prices aren't real.

## Run it locally

It's plain HTML, CSS and ES modules with no build step.

```bash
python -m http.server 8000   # then open http://localhost:8000
node --test tests/*.test.mjs  # indicator and setup tests
```

Stock data needs `data/market.json`. Make one with `pip install yfinance && python scripts/fetch_market.py`.

## Layout

```
index.html          the page
css/tape.css        all styles
js/ta.js            indicators: EMA, SMA, RSI, ATR, VWAP, efficiency ratio
js/setup.js         scoring, plans, reasons and the backtest
js/data.js          coin and stock data sources
js/chart.js         canvas candlestick chart with the plan drawn on it
js/claude.js        chart reading and the Ask Tape agent
js/paper.js         the practice desk: live and replay paper trading, coach, journal
js/main.js          the UI
scripts/fetch_market.py   the stock snapshot (runs in GitHub Actions)
```

## Disclaimer

Research, not financial advice. Tape can't see the future. Most day traders lose money; size small and always use a stop.

## License

MIT
