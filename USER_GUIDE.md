# Nifty Top Gainer PE Strategy - User Guide

## Overview
The **Nifty Top Gainer PE Bot** is an algorithmic trading system that implements the momentum breakdown strategy:
> **Buy a Put Option (PE) on a selected Nifty 50 opening gainer when its first spot candle drops at least the configured threshold (default 0.20%) below its open, during one configurable IST entry window.**

Market-data panels label whether values are current-session MStock data, historical candles, or locally stored/imported records. These labels include dates/times where available but do not independently certify provider timestamps against the exchange; current-session values are cleared when their latest validated candle exceeds the 120-second freshness limit.

---

## 🎯 Top Gainer Opening Selection Logic

### Formula
At market open (09:15:00 AM IST), the bot ranks Nifty constituents with valid, date-matched previous-session close and current-session opening data using:

$$\text{Opening Gap \%} = \frac{\text{Open} - \text{PrevClose}}{\text{PrevClose}} \times 100$$

Only symbols with valid daily ranking inputs for the requested market date are ranked. Live Monitor ranks from MStock date-stamped previous-session daily closes and current-session minute candles; symbols missing either input are omitted. The timestamp is provider-supplied, not independently exchange-certified.
- *Zero-Mock Archive Notice*: The January 2024 option archive lacks underlying 09:15 candle OHLC, so those legacy rows cannot verify the configured opening-drop threshold (default 0.20%) and are withheld. Connect MStock for date-matched spot and PE candles.

### Ranking Coverage

Rank is calculated as `((Open - PrevClose) / PrevClose) × 100` from date-stamped inputs. Results can include fewer than 50 symbols when MStock candles are missing or fail validation; omitted symbols are not filled with cached, offline, or estimated prices.

---

## ⏱️ PE Entry Window and Exit Rules

In **PE Backtest** and **Live Monitor**, configure one `Start` / `End` window in IST (default `09:15–09:30`). The Start is inclusive; End is an exclusive entry cutoff and a hard exit. For example, with `09:15–09:30`, new entries are allowed from `09:15` until just before `09:30`, and any open position is hard-exited at `09:30`.

Set the shared opening-drop threshold in **Configuration** (default `0.20%`; allowed range `0.01–5.00%`). The first spot candle must have a low at least that configured percentage below its open: `((Open - Low) / Open) × 100 ≥ threshold`. PE Backtest then selects the first valid PE candle within the window; Live Monitor only submits new automatic entries while the window is open.

Open PE positions exit at the first applicable condition: the profit target (`+10%` in Live Monitor), the selected `5–45` minute maximum hold measured from entry/fill, or the window-end hard exit. The backtest's `15m`, `30m`, and `45m` comparisons are also measured from the actual entry and capped by End. There is no stop-loss.

---

## ⏱️ Replay Data Availability

Replay displays date-specific minute candles only when a selected trade contains them. The old hard-coded reference candles are disabled. The app does not currently store exchange tick streams or order-book depth; it never infers ticks, bid/ask, spreads, volumes, or aggressor labels from OHLC candles. Tick CSVs contain rows only if actual exchange ticks were recorded.

---

## 🛡️ Zero Mock Policy & CSV Data Verification

1. **Current-session scanner gate**: Breakout Scanner candidates require current-date MStock Type B minute candles, at least 21 valid bars, and a latest bar no more than 120 seconds old. Missing symbols are omitted; no offline fallback prices are displayed.
2. **Source timestamp limitation**: Each market-data panel identifies its source and date/time where available. MStock REST timestamps are provider supplied and cannot be independently certified here; labels are not absolute proof that a feed reflects the exchange at that exact instant. CSV source tags are user supplied and are not authenticated.
3. **Gate Verification**: PE Backtest requires a date-matched 09:15 underlying spot candle that meets the configured opening-drop threshold and the first valid PE candle inside the configured entry window. January 2024 archive rows missing the spot candle are withheld.
4. **Explicit Missing Data Handling**: Missing dates, candles, or exact exit bars are reported or omitted; the app does not repeat a prior price as a substitute.
5. **CSV Export Availability**:
   - **Download Trades CSV (PE + Stock)** *(Backtest Results)*: Includes Gainer Rank, actual opening-drop percentage, configured threshold, entry window, entry/exit times, underlying and PE prices, hold duration, benchmark exits, data provenance, and rationales; missing values are left blank rather than represented as zero.
   - **Download 1-Min Candle CSV (Stock & PE)** *(when the trade has source candles)*: Exports only recorded OHLC bars; the Replay tab does not fill missing candles with reference values.
   - **Download Ticks CSV (Stock & PE)** *(when recorded ticks exist)*: Exports raw stored exchange ticks only; no tick simulation is generated.
6. **Deep Trade Explainer Modal**: Clicking "Explain Trade 🔍" on a trade with verified source candles displays its source date and trade details:
   - *Why the stock was selected*: Explains the 09:15 AM opening gap calculation vs all 49 other stocks.
   - *Why the Put trade entered at that price*: Explains the 0.20% opening-drop gate and first valid PE candle within the selected entry window.
   - *Why the trade exited at that price*: Explains the profit target, entry-relative hold limit, or window-end hard exit.
   - *Timing Strategy Comparison*: Shows side-by-side 15m, 30m, and 45m holds from the actual entry, capped at the hard exit.
   - *Complete financial breakdown*: Displays lot quantity, deployed capital, gross P&L, commission, and net realized P&L.
7. **Interactive Position Sizing Scenario**:
   - Uses account/risk settings, a manually entered PE premium, and a current-day MStock lot size when available. It does not fetch or certify the manual premium; lot-based calculations are unavailable without today's Scrip Master lot.
   - No preset VIX value is used because the app has no verified VIX feed. The output is a sizing scenario, not a quote, broker order, or recommendation.
8. **Historic Combination Matrix Tester (`Combination Matrix` tab)**:
   - Uses date-specific source candles only. The legacy January 2024 modeled curve is withheld when underlying or option candles cannot be verified; missing exit bars are omitted.
9. **Live Market Monitor (`Live Monitor` tab)**:
   - Uses a backend Express proxy to fetch current-date Type B minute candles; the screen labels its source, each rank row includes the date and latest candle time, and previous close includes its source date. Old rows are cleared if a refresh fails validation or the newest candle becomes older than 120 seconds.
   - **Live Trade Explainer** lists all 50 configured Nifty symbols with their rank, previous close/date, session-open source, latest and 09:15 OHLCV values, opening gap/drop calculations, freshness, and a per-symbol reason. Expand a symbol to review every validated spot minute bar returned for it. The currently inspected stock is identified separately; PE contract/candle checks run for that stock only, not for all 50 simultaneously. Click any available explainer row to inspect another symbol. Equity-gate qualification alone does not mean an order was placed; paper/live entry windows, automation, contract, quote, and server safety checks still apply.
   - **Historical Nifty 50 Opening-Gain Verification**: choose a market date and load the 50 symbols in the app’s configured Nifty list. The table shows each available previous close/date, exact 09:15 candle open and opening-gap percentage, session daily close, full-day change, ranks for both percentages, verification status, and a CSV export. Missing candles remain unavailable; today’s full-day percentage is withheld until 15:30 IST. This uses MStock Type B historical candles and does not independently reconstruct historical Nifty membership or certify provider timestamps against the exchange.
   - Uses **MStock Type B API** only. Click the header’s **Connect MStock** button to log in using server `.env` values; set `MSTOCK_TOTP_SECRET` for automatic TOTP. Credentials, OTPs, and access tokens cannot be entered in the UI.
   - Polls only current-date spot/PE candles that pass source-date and freshness checks. A persistent source note explains that MStock timestamps are provider supplied. Configure one IST Start/End window; automatic entries use the shared opening-drop threshold from **Configuration** (default `0.20%`). Manual paper entry and mark/exit updates require a fresh PE candle.
   - **Real orders are disabled by default**. New entries require both `MSTOCK_LIVE_TRADING_ENABLED=true` on the server and the separate Live Monitor auto-order opt-in, plus an authenticated Type B session. Before each buy, the server subscribes to MStock's WebSocket Snap Quote for the exact PE token and requires a current-IST-date exchange timestamp no more than 5 seconds old, valid two-sided depth, and a midpoint spread ≤`0.50%`; unavailable or invalid data fails closed. The timestamp is MStock supplied, not independently exchange-certified, and a market order can slip after the snapshot.
   - Existing positions are reconciled using fresh date-checked PE candles; time-based and window exits remain managed by the server while it and the authenticated MStock session are active. If price candles are stale, target checks are not made using the old mark. There is no stop-loss.
   - **Closing or disconnecting:** Closing the browser shows a warning when unresolved positions exist. Server-side exits continue only while the server is running and the MStock session remains authenticated. Disconnecting from Live Monitor requires confirmation when live orders are unresolved; confirm that the position is closed or that you are taking over monitoring in MStock.
9. **Application Action Logger (`.env` only)**:
   - Every server endpoint call, outbound MStock response, backtest, combination matrix run, paper/live trade event, and CSV export is logged in structured JSON lines (with API keys, passwords, TOTP secrets, and tokens automatically `[REDACTED]`).
   - Configure `APP_LOG_PATH` (e.g. `D:\MStockLogs\mstock-app.log` on Windows to save space on `C:` drive) and `APP_LOG_MAX_MB` (auto-rotation cap, default `10` MB) in the server-side `.env`; restart the server to apply changes.

## F&O Opening-Gap Loser → ATM PE (Live Monitor)

This is a separate strategy in **Live Monitor**; it does not change the NIFTY 50 opening-drop strategy above.

1. Connect an authenticated **MStock Type B** session. After the 09:15 IST opening candle has completed (from 09:16), click **Load ranking**. The scan builds the active NSE stock F&O universe and ranks stocks with valid, date-matched previous closes and 09:15 opens by opening gap: `((09:15 Open - PrevClose) / PrevClose) × 100`. Only negative gaps are ranked; rank `#1` is the most negative. This is an opening-gap ranking, not a continuously updated intraday loser ranking.
2. Check the scan status before proceeding. The scan must cover the complete universe; if any required market data is unavailable, automatic paper and live entries are blocked. A scan with no negative opening gaps has no candidate. The first universe scan can take several minutes because MStock requests are paced.
3. Set this strategy's separate **Maximum hold** (5–45 minutes; default 15) and **Hard exit** (default 15:30 IST), then click **Start monitoring**. The monitor watches only the current #1 loser. An entry signal requires the latest completed, post-09:15 one-minute stock candle to close strictly below the verified 09:15 opening price; a low or intrabar move below the open is not enough. Entries are allowed from 09:16 until the hard-exit time, which is also the entry cutoff.
4. When the signal and time window qualify, the strategy selects the stock's current nearest-expiry ATM PE. Automatic entry also requires fresh, current-date spot and PE candles and a valid contract/lot size. Missing, stale, or mismatched data fails closed rather than using an older price.
5. **Auto paper trades** is enabled by default and creates simulated trades only. **Auto live orders** is off by default. Live orders require both `MSTOCK_LIVE_TRADING_ENABLED=true` on the server and the explicit **Auto live orders** opt-in, plus an authenticated Type B session and supported server runtime. Before an order, the server rechecks the complete ranking and break, validates the current ATM PE, and requires a fresh timestamped MStock WebSocket quote with two-sided depth and a bid-ask spread no greater than `0.50%`. Live orders use real funds and can slip; do not enable them unless you intend to trade live.
6. Paper and live positions exit at the first applicable condition: PE premium reaches `+10%`, the configured hold duration elapses from entry/fill, or the configured hard-exit time arrives. There is no stop-loss. Live server-side exit management requires the app server to remain running and the MStock session to remain authenticated; market-data timestamps are provider supplied and are not independently certified against the exchange.

### Historical backtest

Use **Historical backtest · actual ATM PE** in the F&O strategy panel, choose a past date range of up to 31 calendar days, and click **Run backtest**. It reuses the strategy's configured maximum hold and hard-exit time; the PE target is `+10%`.

- This is a true option-premium replay, not an underlying-stock proxy. It reads archived records from OCI raw tables and does not fetch or fill missing history during the backtest. The selected range requires date-stamped F&O ScripMaster snapshots in `RAW_MSTOCK_SCRIP_MASTER`; the previous weekday's daily close and exact 09:15 one-minute candle for the full stock F&O universe; and complete one-minute underlying candles through the signal plus selected PE candles from entry through exit in `RAW_MSTOCK_CANDLES`, with previous-close data in `RAW_MSTOCK_OHLC`.
- The app's Data Downloader supports 1-minute historical ranges for one selected instrument (up to 31 calendar days); it does not bulk-download the entire stock F&O universe. Historical snapshots and expired PE contract candles must already have been persisted to OCI for the relevant dates. Missing snapshots, candles, or any F&O stock's ranking inputs are shown as **UNTESTABLE** with a reason; the backtest never substitutes today's contract or an older close. It requires the exact preceding weekday close, so dates after market holidays may be untestable until a holiday-aware close source is available.
- A signal is the first completed stock one-minute close strictly below the 09:15 open; the simulated PE entry is the next minute's open. A target exit is recorded at the `+10%` threshold if a PE candle's high reaches it; otherwise exit uses the last available close at the configured hold or hard-exit deadline. These OHLC assumptions do not guarantee an executable fill.
- The report shows one-lot gross P&amp;L, PE return, win rate, and session diagnostics; CSV export is available when trades exist. Results exclude brokerage, taxes, bid-ask spread, slippage, liquidity, and market impact, so they are not live performance guarantees.

## Trade Verification (`Trade Verification` tab)

Use this read-only page to inspect the bot's **NSE NIFTY 50** opening-rank and equity opening-drop gates for a selected market date. This is a different universe from BSE market-wide top-gainer lists: a symbol shown as a BSE gainer is not automatically a candidate in the bot's NSE NIFTY 50 scan.

1. Connect the Type B MStock session from the app header, choose the market date, and use the rank buttons and opening-drop threshold to set the rules to audit. They start from the current configuration; historical strategy settings are not automatically reconstructed.
2. Select **Run read-only audit**. The server retrieves previous-close data and date-matched one-minute candles for the configured 50 NSE symbols, then shows the opening-gap rank, the 09:15 open-to-low drop, whether the selected rank/drop gates passed, and the reason a symbol did not qualify. Expand a symbol to review its returned one-minute OHLCV bars or export them as CSV.
3. Past dates use MStock Type B historical `ONE_MINUTE` candles (`/openapi/typeb/instruments/historical`) and `ONE_DAY` candles for prior closes. For today's session the server uses Type B intraday `ONE_MINUTE` (`/openapi/typeb/instruments/intraday`), historical one-minute backfill when needed, and the same batched MStock OHLC quote-open fallback as the live scanner if 09:15 is absent. The quote open can rank a symbol but cannot replace its 09:15 candle for the opening-drop test. Requests follow MStock pacing, so checking 50 stocks can take a few minutes.
4. **Equity gates passed** means only that the selected NIFTY rank and opening-drop condition are present in the returned equity candles. It does not confirm that an option/PE contract was available, the entry window remained open, the automation settings allowed a trade, live quote/depth checks passed, or an order was submitted. No order is placed and no data is written to OCI by this page. Missing or invalid bars remain unavailable rather than being estimated.
5. Completed audits are automatically saved as JSON snapshots under `data/trade-verification-snapshots` in the app folder. Choose one under **Saved audit snapshots** and click **Load saved snapshot** to review the saved rows and candles without another MStock request. The newest 20 are retained locally and are not written to OCI. They can be opened without MStock or internet access while the local app server is running; stopping the server or losing access to its machine prevents loading them.

## MStock Data Downloader (`Data Downloader` tab)

- Connect an authenticated **Type B** MStock session from the app header. Requests are read-only and go through the app server; the UI cannot submit arbitrary URLs, unverified instrument tokens, or broker orders.

### Choose a download mode

Select one of the four buttons under **Request setup** based on whether you want MStock data, the index value, or to import local exchange archives:

| Mode | Use it for | Result and date controls |
|---|---|---|
| **Single Instrument** | One selected NSE equity or NFO contract. | Download current-date intraday candles, historical candles for a date range, or a current LTP/OHLC quote snapshot. |
| **Index Constituents** | The constituent stocks of **NIFTY 50**, **BANKNIFTY**, or **SENSEX 30**. | Downloads each stock separately. Choose daily OHLC-only history (date range, up to 366 days), 1-minute historical OHLCV (up to 31 days), or today's 1-minute OHLCV. |
| **Index Instrument** | The **NIFTY 50** or **NIFTY BANK** index instrument itself. | Download historical or current-date candles, or get a current LTP/OHLC quote snapshot. A date range appears only for historical candles. |
| **Bhavcopy Import** | Local zipped NSE/BSE bhavcopy archives already on the app server. | Lists ZIP files under `data/NSE_BSE_BHAVCOPY`, validates selected files without writing, or persists selected rows to `RAW_NSE_BSE_BHAVCOPY`. This does not call MStock. |

**Index Constituents** is the mode to use for historical OHLC for individual stocks in an index—for example, daily OHLC per NIFTY 50 constituent. **Index Instrument** does not loop through stocks; it requests the index itself. Persisted single/index quotes go to `RAW_MSTOCK_QUOTES`, daily constituent OHLC goes to `RAW_MSTOCK_OHLC`, and candle series go to `RAW_MSTOCK_CANDLES`.

### Instrument search and selection

In **Single Instrument**, choose **NSE** for an equity or **NFO** for a derivative contract, enter at least two characters of a symbol, and select **Search instrument master**. Select the matching result before sending a market-data request. The selected instrument provides the exchange, token, symbol, and other metadata used by the request; the server checks it against the current MStock ScripMaster again when the data request is made.

An instrument-search response has this shape (values are illustrative):

```json
{
  "ok": true,
  "source": "MSTOCK_TYPEB_SCRIPMASTER",
  "instrumentMasterDate": "2026-12-17",
  "instrumentMasterFetchedAt": "2026-12-17T09:00:00.000Z",
  "resultsCount": 1,
  "instruments": [
    {
      "token": "2885",
      "symbol": "RELIANCE",
      "name": "RELIANCE-EQ",
      "expiry": "",
      "strike": 0,
      "lotSize": 1,
      "instrumentType": "EQ",
      "exchange": "NSE"
    }
  ]
}
```

### Index Instrument

Choose **Index Instrument** for a one-action request for **NIFTY 50** or **NIFTY BANK** itself. Under **Index data request**, select **Historical candles** or **Intraday candles** for an OHLC time series, or **Market quote · LTP / OHLC** for a quote snapshot. Candle requests let you choose the interval; historical candles also need a date range and allow up to 31 calendar days for minute intervals or 366 days for daily candles, using 09:15–15:30 IST bounds. For a quote, choose **LTP** or **OHLC**; it is a snapshot, not a historical quote or candle series. Select **Historical candles · date range** to make the From/To date fields appear.

The app resolves the cash-index token from the authenticated current NSE MStock ScripMaster and revalidates it before requesting data; it never substitutes an index future or a basket of constituent stocks. If that cash-index entry is unavailable in the provider's current master, the app reports that instead of using a guessed token. Candle results persist to `RAW_MSTOCK_CANDLES`; quote snapshots persist to `RAW_MSTOCK_QUOTES`.

This index workflow is different from **Index Constituents**, which loops through constituent equities and downloads their OHLC data individually. Daily constituent OHLC persists to `RAW_MSTOCK_OHLC`; index-instrument candles use `RAW_MSTOCK_CANDLES`. Results can be inspected and exported, then persisted using the OCI action for that result type.

### Single Instrument

Choose one value under **MStock data endpoint**:

| Option | What it downloads | Other choices / limits |
|---|---|---|
| **Intraday candles · current date** | Candle rows for the current market date for the selected NSE/NFO instrument. | Choose **1 minute** or **5 minutes**. It is not a historical-date selector. |
| **Historical candles · date range** | Candle rows for the selected instrument over the requested dates. | Choose **1 minute**, **5 minutes**, or **1 day**; minute requests allow up to 31 calendar days, daily requests up to 366. The requested session bounds are 09:15–15:30 IST. |
| **Market quote · LTP / OHLC** | A quote snapshot for the selected instrument, not a time series. | **LTP** requests the lighter last-traded-price quote; **OHLC** requests quote fields including available OHLC values. |

For candles, the timestamp and OHLCV values come from MStock's `data.candles` rows, normally shaped as `[timestamp, open, high, low, close, volume, open_interest]` (open interest can be absent). The app displays the first six values as timestamp, open, high, low, close, and volume. The following is an illustrative **app response** for a successful historical candle request; the original MStock payload is nested under `response`:

```json
{
  "ok": true,
  "operation": "historical",
  "source": "MSTOCK_TYPEB_REST",
  "requestedAt": "2026-12-17T11:22:32.098Z",
  "instrument": {
    "token": "2885",
    "symbol": "RELIANCE",
    "name": "RELIANCE-EQ",
    "exchange": "NSE"
  },
  "request": {
    "method": "POST",
    "path": "/openapi/typeb/instruments/historical",
    "parameters": {
      "exchange": "NSE",
      "symboltoken": "2885",
      "interval": "ONE_MINUTE",
      "fromdate": "2026-12-16 09:15",
      "todate": "2026-12-16 15:30"
    }
  },
  "providerHttpStatus": 200,
  "previousCloseLookup": {
    "source": "MStock Type B historical daily candles",
    "providerHttpStatus": 200,
    "byCandleDate": {
      "2026-12-16": { "date": "2026-12-15", "close": 1260.5 }
    }
  },
  "response": {
    "data": {
      "candles": [
        ["2026-12-16 09:15", 1261.2, 1261.4, 1260.1, 1260.2, 37570, 0],
        ["2026-12-16 09:16", 1260.2, 1261.0, 1260.0, 1260.8, 18240, 0]
      ]
    }
  }
}
```

Intraday candle responses use the same outer fields, with `operation: "intraday"` and the intraday request path/parameters. Successful candle requests may also include `previousCloseLookup`, which reports the earlier daily candle used to enrich the display and CSV; it does not change MStock's original candle response. Missing candles are not generated or filled in by the app.

Example intraday response excerpt (the returned timestamps and candle count depend on MStock):

```json
{
  "ok": true,
  "operation": "intraday",
  "source": "MSTOCK_TYPEB_REST",
  "request": {
    "method": "POST",
    "path": "/openapi/typeb/instruments/intraday",
    "parameters": { "exchange": "1", "symboltoken": "2885", "interval": "ONE_MINUTE" }
  },
  "providerHttpStatus": 200,
  "response": {
    "data": {
      "candles": [["2026-12-17 09:15", 2500.0, 2505.0, 2498.0, 2503.0, 12345]]
    }
  }
}
```

For a quote, the MStock payload is under `response.data.fetched`. The selected quote mode is also visible in `request.parameters`. Example OHLC quote (illustrative):

```json
{
  "ok": true,
  "operation": "quote",
  "source": "MSTOCK_TYPEB_REST",
  "providerHttpStatus": 200,
  "request": {
    "method": "POST",
    "path": "/openapi/typeb/instruments/quote",
    "parameters": { "mode": "OHLC", "exchangeTokens": { "NSE": ["2885"] } }
  },
  "response": {
    "data": {
      "fetched": [
        {
          "last_price": 2503.0,
          "ohlc": { "open": 2500.0, "high": 2505.0, "low": 2498.0, "close": 2495.0 },
          "volume": 12345,
          "last_trade_time": "2026-12-17T09:15:00+05:30"
        }
      ]
    }
  }
}
```

With **LTP**, the same response envelope is used, but the request has `"mode": "LTP"` and the fetched item typically contains the last price rather than the OHLC group. Provider fields and timestamps can vary. A failed request instead has `ok: false`, an `error`, and (when returned by MStock) its `providerResponse`; check the MStock HTTP status and message shown in the result.

Example LTP provider payload (nested under the app response's `response` field):

```json
{
  "data": {
    "fetched": [
      { "last_price": 2503.0 }
    ]
  }
}
```

### Index Constituents

Choose **Index Constituents** to loop through and download NSE equity data for the constituents of **NIFTY 50** (50 stocks), **BANKNIFTY** (12 stocks), or **SENSEX 30** (30 stocks). This downloads each listed constituent equity individually; it does **not** download the index instrument's own OHLC series. Daily historical OHLC is selected by default, so the From/To date fields appear immediately. If you are on **Index Instrument**, use **Configure daily constituent OHLC** to switch to the matching constituent list. Under **Constituent data request**, select:

- **Historical · Date range (daily OHLC only, up to 366 days)** for one row per constituent per trading day. The result and CSV contain date, Open, High, Low, and Close—no minute-by-minute bars or volume. For example, to download daily OHLC for Dec 1–16, choose this option and set From to `2026-12-01` and To to `2026-12-16`.
- **Historical · Date range (1-minute OHLCV, up to 31 days)** for intraday time-series bars; each date uses 09:15–15:30 IST bounds.
- **Intraday · Today full session (1-minute OHLCV)** to retrieve today's minute data.

Daily OHLC result rows are returned as `[date, open, high, low, close]`; minute rows remain `[timestamp, open, high, low, close, volume]`. A daily response example (the date text is supplied by MStock):

```json
{
  "indexKey": "NIFTY50",
  "operation": "historical",
  "interval": "ONE_DAY",
  "fromDate": "2026-12-01",
  "toDate": "2026-12-16",
  "source": "MSTOCK_TYPEB_HISTORICAL_ONE_DAY",
  "stocks": [
    {
      "symbol": "RELIANCE",
      "status": "ok",
      "candleCount": 12,
      "candles": [
        ["<MStock date>", 1261.2, 1270.0, 1255.0, 1268.5]
      ]
    }
  ]
}
```

For minute downloads, the result summarizes requested/succeeded/failed symbol counts and total candles. Each `stocks` entry includes its symbol, token, status, error (if any), candle count, first/last timestamps, and candle rows. A missing token, empty response, or request failure is shown for that symbol; an overall `ok: true` means at least one constituent succeeded, not that every constituent has complete session data. This abbreviated example shows one successful entry; the full response includes an entry for every basket symbol:

```json
{
  "ok": true,
  "indexKey": "NIFTY50",
  "indexLabel": "NIFTY 50",
  "operation": "historical",
  "interval": "ONE_MINUTE",
  "fromDate": "2026-12-16",
  "toDate": "2026-12-16",
  "source": "MSTOCK_TYPEB_HISTORICAL_ONE_MINUTE",
  "requestedAt": "2026-12-17T11:22:32.098Z",
  "instrumentMasterDate": "2026-12-17",
  "symbolsRequested": 50,
  "symbolsSucceeded": 50,
  "symbolsFailed": 0,
  "totalCandles": 16900,
  "stocks": [
    {
      "symbol": "RELIANCE",
      "scripSymbol": "RELIANCE",
      "name": "RELIANCE-EQ",
      "token": "2885",
      "exchange": "NSE",
      "status": "ok",
      "error": null,
      "candleCount": 338,
      "firstTimestamp": "2026-12-16 09:15",
      "lastTimestamp": "2026-12-16 15:29",
      "candles": [
        ["2026-12-16 09:15", 1261.2, 1261.4, 1260.1, 1260.2, 37570],
        ["2026-12-16 09:16", 1260.2, 1261.0, 1260.0, 1260.8, 18240]
      ]
    }
  ]
}
```

The displayed total counts are illustrative; the shown `stocks` array is shortened for readability. Bulk intraday responses have the same shape, with `operation: "intraday"`, today's dates, and source `MSTOCK_TYPEB_FULL_SESSION_INTRADAY`. The requested session begins at 09:15 IST, but the first returned candle can be later and candle gaps can occur if MStock does not supply those bars; the app does not synthesize missing data. Minute rows have the timestamp/OHLCV layout shown above, while daily rows omit volume.

### Inspect, export, and persist results

- The result panel shows the app operation status, MStock HTTP status, response-received time, upstream endpoint and safe request parameters. **Raw MStock response** shows the provider payload (not the outer app envelope). The displayed timestamp is provider supplied and is not independently exchange-certified; a response-received time does not prove a quote is fresh.
- For a successful single-instrument result, **CSV** exports candle rows with previous-close date/value columns, or quote fields as returned. **JSON** exports the complete app result, including request metadata and the provider response. For a bulk result, **Export All CSV** includes daily date/OHLC fields only in daily mode, or timestamp/OHLCV in minute mode; **JSON** exports the bulk result. Select a stock in the bulk table to inspect its rows and export that constituent where available.
- **Auto-persist downloads to OCI Raw Tables** is an optional, initially unchecked toggle. When checked, each subsequent successful download is persisted automatically; checking it does not save an existing result, and the toggle is not a saved preference. Alternatively, use **Persist to OCI Raw Tables** on a completed result. Persistence requires OCI configuration in the server `.env`.

### Auto-persist: response-to-table mapping

The same mapping applies to automatic and manual persistence:

| Downloader result | OCI table | Data saved |
|---|---|---|
| Single-instrument intraday or historical candles | `RAW_MSTOCK_CANDLES` | Extracted candle rows: timestamp, OHLC, volume, and open interest, with instrument/token, timeframe, trade date, lot size, source, batch, and ingestion metadata. The candle table stores normalized rows, not the whole response JSON. Matching exchange/token/timeframe/timestamp keys are updated rather than duplicated. |
| Single-instrument or index market quote (LTP or OHLC) | `RAW_MSTOCK_QUOTES` | One quote row using the first item in MStock's `data.fetched` list: LTP and any available OHLC, volume, and quote timestamp, plus instrument metadata. The complete MStock response is also retained in `raw_payload_json`. |
| Bulk index constituent 1-minute candles (intraday or historical) | `RAW_MSTOCK_CANDLES` | OHLCV rows for constituents with a successful status and non-empty candle data, stored with timeframe `1M`. Failed or empty constituents are skipped. |
| Bulk index constituent daily OHLC history | `RAW_MSTOCK_OHLC` | Date and Open/High/Low/Close values, with instrument/token, lot size, source, batch, and ingestion metadata. This table has no candle timeframe, volume, or open-interest columns. Failed or empty constituents are skipped. |

Each completed persistence operation also writes an audit record to `RAW_INGESTION_RUNS` with the target table, source, operation type, status, counts, timing, and batch/details; this table tracks ingestion and is not the market-data payload. The previous-close lookup is display/export enrichment, not a separate record persisted by this Downloader action.

`RAW_MSTOCK_OHLC` is created along with the other tables by **Create Raw Tables in OCI**. If you create tables manually, use the updated `scripts/oci_raw_tables.sql` or download the current Raw Tables DDL from **Market Database** before persisting daily constituent OHLC.

## Database Statistics

Open **Database Statistics** from the app navigation to inspect the latest contents of the six OCI raw tables. Each table shows its row count, number of distinct dates represented, available date range, and whether the table is ready, empty, missing, or has a schema mismatch. Date coverage uses the candle/OHLC trade date, ScripMaster snapshot date, quote timestamp, Bhavcopy trade date, or ingestion-run trade date, depending on the table.

Use **Sync Stats** to query OCI again and refresh the displayed statistics. This only refreshes the summary; it does not download, import, or modify market data. Date counts indicate dates present in a table and do not guarantee complete coverage for every symbol or session.

## Option Chain (`Option Chain` tab)

Open **Option Chain** from the app navigation, search the current NSE MStock instrument master for a stock or index (for example `RELIANCE`, `NIFTY`, or `BANKNIFTY`), select the exact NSE cash instrument, choose one of the returned upcoming expiries, and click **Fetch option chain**. This requires an authenticated MStock Type B session.

The page shows calls and puts around the underlying's current LTP, with strike, option LTP, open interest, and volume where MStock supplies those quote fields. The app validates the selected underlying and expiry against MStock's current masters and shows up to 21 available strikes nearest spot; the result can contain fewer rows if the provider or current ScripMaster has fewer matching contracts. This is a live snapshot, not historical option-chain data. It does not place orders, persist data to OCI, or provide implied volatility/Greeks.

The read-only server calls MStock Type B `GET /openapi/typeb/getoptionchainmaster/2` for expiry metadata and `GET /openapi/typeb/GetOptionChain/2/{expiryEpoch}/{underlyingToken}` for the contract strikes, then requests quotes for the displayed NFO contracts. The app's local routes are authenticated; an expired/missing MStock expiry, unavailable spot quote, provider rate limit, or missing contract quotes is shown as an error or quote warning. Example response (illustrative):

```json
{
  "ok": true,
  "source": "MSTOCK_TYPEB_OPTION_CHAIN",
  "underlying": { "token": "26000", "symbol": "NIFTY 50", "name": "NIFTY 50", "exchange": "NSE" },
  "expiry": { "epoch": 1798711200, "date": "2026-12-31" },
  "spotPrice": 26000.5,
  "strikeWindow": 21,
  "rows": [
    {
      "strike": 26000,
      "call": { "token": "12345", "symbol": "NIFTY26DEC26000CE", "lotSize": 75, "ltp": 120.5, "openInterest": 125000, "volume": 24000 },
      "put": { "token": "12346", "symbol": "NIFTY26DEC26000PE", "lotSize": 75, "ltp": 112.25, "openInterest": 98000, "volume": 21000 }
    }
  ]
}
```

The example shortens the `rows` array for readability; the actual response includes each displayed strike.

## NSE/BSE Bhavcopy ZIP Import

The local archive importer stores exchange end-of-day records in `RAW_NSE_BSE_BHAVCOPY`, separate from `RAW_MSTOCK_CANDLES` and `RAW_MSTOCK_OHLC`. It reads daily CSV members from ZIPs in `data/NSE_BSE_BHAVCOPY` without extracting them and maps `NSE` to `NSE_EQ`, `NSEFO` to `NSE_FO`, and `BSE` to `BSE_EQ`.

In **Data Downloader → Bhavcopy Import**, click **Refresh files** to scan ZIPs in the server's `data/NSE_BSE_BHAVCOPY` folder. Each archive is shown with its recognized dated CSV members, labeled with trade date and dataset (`NSE`, `NSEFO`, or `BSE`); select individual members, use **Select all members**, or **Clear**. A job accepts up to 1,000 selected members.

Click **Validate selected** for a read-only run, or click **Persist selected to OCI** and confirm to apply. The result panel polls the server-side job and shows each selected member as queued, validating/reading from ZIP, preflight-passed, loading to OCI (apply mode only), completed, blocked, or failed. It reports parsed/verified row counts, skipped placeholders, and concise errors. Validation-only jobs never show an OCI-loading stage or write rows. Apply jobs validate **all** selected members before starting any OCI writes; if any selected member fails preflight, no member in that run is written. After preflight succeeds, an OCI error can still leave earlier batches or members committed, so check the per-member outcomes before replaying. A `DPY-4011` connection loss is retried once for the current idempotent batch after its dead pooled connection is discarded; if it persists, replay only the failed CSV member after connectivity is restored. Deterministic source keys make that replay update existing records rather than insert duplicates.

CSV data is streamed directly from each ZIP member; the app does not extract members to disk. Bhavcopy listing, validation, and import do not require an MStock session; these endpoints accept requests only from the same machine as the server. Configure OCI credentials in server `.env`, install Python with `oracledb`, and create compatible `RAW_NSE_BSE_BHAVCOPY` and `RAW_INGESTION_RUNS` tables first.

Jobs and progress are kept in server memory, not persisted across restarts. The browser keeps the active job ID for the current browser session and can resume polling after a temporary disconnect while that server process is still running. Completed job records are retained for up to one hour, with a 100-job registry limit; a server restart clears all job state, and an expired or evicted job ID can no longer be polled.

1. In **Market Database**, create the current raw tables. Before an import, the script verifies required columns and Oracle types for `RAW_NSE_BSE_BHAVCOPY` and `RAW_INGESTION_RUNS`; existing-table presence alone is not treated as schema compatibility.
2. Run the default dry-run to validate and count all CSV members. To select a time range, supply ISO dates:

   ```powershell
   python scripts/import_nse_bse_bhavcopy.py
   python scripts/import_nse_bse_bhavcopy.py --from-date 2026-04-01 --to-date 2026-04-30
   ```

3. Only after reviewing the dry-run and completing a controlled OCI test, add `--apply` to persist. For example, this imports only April 1 members for all three datasets:

   ```powershell
   python scripts/import_nse_bse_bhavcopy.py --from-date 2026-04-01 --to-date 2026-04-01 --apply
   ```

The importer reads Oracle settings from `.env`; Python's `oracledb` package must be installed. Before `--apply` writes, it validates every selected member and refuses the whole run if any member is malformed. It commits batches (default 1,000 rows), uses a deterministic source-record key so replays update rather than duplicate, and records an audit result per CSV member in `RAW_INGESTION_RUNS`. The new table preserves NSE cash/BSE turnover values with unit `INR`, NSEFO `VAL_INLAKH` with unit `INR_LAKH`, and retains both NSEFO expiry columns, BSE-specific attributes, and source archive/member names. Blank BSE placeholder records with zero OHLC are skipped and counted in member audit details. A failed schema check stops before writes. The retired `nifty_gainer_pe.bhavcopy` schema is no longer created or used; this change does not drop an existing deployed legacy table.

The current April archive has a known source-data issue: `20260425_BSE.csv` and `20260426_BSE.csv` each contain a malformed CSS-like record at row 52 (`NO_TRADES` contains `0))*`). The dry run reports the rows, and `--apply` refuses the selected batch before any OCI writes until the archive is corrected. The ZIP files are never modified by the importer.

To inspect imported data and the live Oracle columns:

```sql
SELECT trade_date, exchange_code, source_dataset, symbol, security_code,
       open_price, high_price, low_price, close_price, volume,
       traded_value, turnover_unit
FROM RAW_NSE_BSE_BHAVCOPY
WHERE trade_date BETWEEN DATE '2026-01-01' AND DATE '2026-01-31'
ORDER BY trade_date, exchange_code, source_dataset, symbol, security_code;

SELECT column_name, data_type, nullable
FROM user_tab_columns
WHERE table_name = 'RAW_NSE_BSE_BHAVCOPY'
ORDER BY column_id;
```

---

## ⚡ Using the NSE Intraday Breakout Scanner (`Breakout Scanner` Tab)

1. **Live Scanner & Top 20 Focus**:
   - Open **Breakout Scanner** and click **Scan Market** (or wait for the 1-minute auto-scan). Candidates require current-date MStock Type B candles, at least 21 valid bars, and a latest bar no more than 120 seconds old.
   - Use the **Top 20** toggle and category filters to inspect prices and scores. Each candidate shows its market date and last candle time; symbols without validated candles are omitted.
   - Relative strength and order-book depth are unavailable and excluded from live scoring until verified benchmark/depth feeds are implemented.
   - Click a row to expand the score breakdown. The manual paper action uses the server-side candidate price, not a browser-supplied or default price.
2. **Historical Backtest**:
   - Temporarily unavailable (`503`); it remains disabled until its synthetic-candle implementation is replaced by date-verified historical MStock candles.
3. **Read-Only Paper Trading Blotter**:
   - Manual/automatic paper entries require a fresh server-side candidate. Paper marks show their last candle date/time; stale mark prices and P&L are hidden.
   - Use **Square Off** to close an active trade or double-click **Reset Blotter** to clear paper trades. Real broker orders remain permanently blocked (`HTTP 403`).

---

## 📊 Two Backtesting Modes: Unexpired PE Contracts vs. Expired Contracts (Stock 1-Min Proxy)

Because MStock's historical API only serves **1-minute option candles for active (unexpired) NFO contracts**, the dashboard provides two distinct backtesting workflows. The configurable PE entry window and shared opening-drop threshold (default `0.20%`) apply to **PE Backtest** and Live Monitor; **Stock Short (PE Proxy)** retains its own entry settings.

### Step 0: Connect MStock Once (Shared Across All Tabs)
1. Configure `MSTOCK_API_KEY`, `MSTOCK_CLIENT_CODE`, `MSTOCK_PASSWORD`, and `MSTOCK_TOTP_SECRET` in the server `.env` file.
2. Click **Connect MStock** in the top header. The button signs in using those environment values and does not open a dialog; no credentials, OTPs, or access tokens can be entered in the UI.
3. Once connected, the header shows the active MStock session and all tabs share it.

---

### Test Case 1: Unexpired PE Contracts (`PE Backtest` Tab)
Use this when testing **recent / current-expiry dates** where the ATM Put (`PE`) contract is still active in MStock `OpenAPIScripMaster`.

**Example**:
- **Start Date / End Date**: `2026-12-10` to `2026-12-14` (active expiry cycle)
- **Initial Capital**: `500000`
- **Entry Window**: `09:15–09:30 IST` (End is the hard exit)
- **Maximum Hold After Entry**: `15m`
- **PE Profit Target**: `+10%`
- **Gainer Ranks**: `#1 Top`

**What Happens When You Click Each Button**:
- **`Run Backtest`**:
  - Sends the date range, capital, rank selection, one entry window, hold duration, and profit target to the backend.
  - Fetches Nifty 50 daily + 1-minute equity candles for each trading day, ranks stocks by opening gap `((Open - PrevClose) / PrevClose) * 100`, requires the 09:15 spot candle to meet the configured opening-drop threshold, resolves the active ATM `PE` contract, and selects the first valid PE candle inside the window.
  - Exits at the profit target, maximum hold after entry, or window-end hard exit—whichever happens first. *(If an archived date lacks underlying 09:15 OHLC, the app cannot verify the gate and excludes those legacy rows; expired option contracts may also be unavailable from MStock.)*
- **`Explain Trade 🔍`** *(on any row)*: Shows the gainer rank, opening-drop percentage, selected entry window, entry/exit times and prices, timing comparisons measured from entry, and net P&L after charges.
- **`Download Trades CSV (PE + Stock)`**: Downloads underlying opening-drop data, window boundaries, PE entry/exit timestamps, hold duration, and results.
- **`45-Min Replay`**: Opens Replay. It shows date-specific minute candles only when available; this app does not currently store exchange ticks or order-book depth.

---

### Test Case 2: Expired Contracts — Stock Price 1-Min Candle Proxy (`Stock Short (PE Proxy)` Tab)
Use this for **older / expired contract dates** (e.g., last month or last year) where NFO `PE` option candles are no longer available from MStock, so you validate the exact same opening-gainer breakdown signal on **underlying equity 1-minute candles** (shorting the stock as a proxy for buying `PE`).

**Example**:
- **Universe**: `Nifty 50` (or `Nifty 500`)
- **Start Date / End Date**: `2026-11-01` to `2026-11-30` (expired contracts)
- **Gainer Ranks**: `#1`, `#2`
- **Entry Mode**: `Breakdown (< Open)`
- **Wait Duration**: `15m` (Exit at `09:30 AM IST`)

**What Happens When You Click Each Button**:
- **`Run Historical Equity Short Backtest`**:
  - Calls `POST /api/mstock/stock-short-backtest` using your active MStock session.
  - Fetches daily + 1-minute NSE equity candles for the selected universe & date range and **automatically saves them to local SQLite (`data/market_history.db`)** so repeat runs are near-instant.
  - Ranks only from date-stamped daily candles, cross-checks the daily open against the 09:15 minute candle, and uses exact source candles for entry, exit, and checkpoints. If any required bar is missing, that result is omitted instead of carrying forward a prior price.
- When disconnected, use the header’s **Connect MStock** button to authenticate with the server `.env` values.

---

## 🚀 Running the Web Application

```bash
# 1. Install dependencies
npm install

# 2. Configure .env (MStock credentials and optional application logger settings)
cp .env.example .env

# 3. Start the dev server (Express + Vite on port 3000)
npm run dev

# 4. Build for production
npm run build
```
The dashboard is accessible on port `3000`.