"""Fetch stock candles for Wick and write data/market.json.

Runs in GitHub Actions (see .github/workflows/pages.yml). Browsers can't call
Yahoo Finance directly (no CORS), so this snapshot is how the site gets stock
data with no API key. It's about 15 minutes behind the market.

If Yahoo fails, the previous snapshot (pass its path as argv[2]) is kept, so
the site never goes blank.
"""
import json
import math
import sys
import time
from datetime import datetime, timezone

import yfinance as yf

DAY_TRADE = [
    "TSLA", "NVDA", "AMD", "PLTR", "MSTR", "COIN", "HOOD", "SMCI", "SOFI", "MARA",
    "RIOT", "RIVN", "AAPL", "META", "AMZN", "NFLX", "AVGO", "MU", "INTC", "RDDT",
    "ARM", "IONQ", "RKLB", "HIMS", "APP", "SPY", "QQQ",
]
BIG = ["NVDA", "AAPL", "MSFT", "GOOGL", "AMZN", "META", "TSLA", "AVGO"]


def rows(df):
    out = []
    for ts, r in df.iterrows():
        vals = [r["Open"], r["High"], r["Low"], r["Close"], r["Volume"]]
        if any(v is None or (isinstance(v, float) and math.isnan(v)) for v in vals):
            continue
        o, h, l, c, v = (float(x) for x in vals)
        out.append([int(ts.timestamp()), round(o, 4), round(h, 4), round(l, 4), round(c, 4), int(v)])
    return out


def fetch(tickers, period, interval):
    data = {}
    df = yf.download(tickers, period=period, interval=interval, group_by="ticker",
                     auto_adjust=False, prepost=False, progress=False, threads=True)
    for t in tickers:
        try:
            sub = df[t] if len(tickers) > 1 else df
            r = rows(sub.dropna(how="all"))
            if len(r) > 20:
                data[t] = r
        except Exception as e:  # one bad ticker shouldn't sink the rest
            print(f"skip {t}: {e}", file=sys.stderr)
    return data


def main():
    out_path = sys.argv[1] if len(sys.argv) > 1 else "data/market.json"
    prev_path = sys.argv[2] if len(sys.argv) > 2 else None
    prev = {}
    if prev_path:
        try:
            with open(prev_path) as f:
                prev = json.load(f)
        except Exception:
            prev = {}

    intraday, daily = {}, {}
    for attempt in range(3):
        try:
            intraday = fetch(DAY_TRADE, "5d", "5m")
            daily = fetch(BIG, "2y", "1d")
            if len(intraday) >= 10 and len(daily) >= 4:
                break
        except Exception as e:
            print(f"attempt {attempt + 1} failed: {e}", file=sys.stderr)
        time.sleep(10)

    if len(intraday) < 10 or len(daily) < 4:
        if prev.get("intraday"):
            print("Yahoo failed, keeping the previous snapshot", file=sys.stderr)
            intraday = {**prev.get("intraday", {}), **intraday}
            daily = {**prev.get("daily", {}), **daily}
            updated = prev.get("updated")
        else:
            print("Yahoo failed and there is no previous snapshot", file=sys.stderr)
            sys.exit(1)
    else:
        updated = datetime.now(timezone.utc).isoformat(timespec="seconds")

    with open(out_path, "w") as f:
        json.dump({"updated": updated, "source": "Yahoo Finance", "intraday": intraday, "daily": daily},
                  f, separators=(",", ":"))
    print(f"wrote {out_path}: {len(intraday)} intraday, {len(daily)} daily")


if __name__ == "__main__":
    main()
