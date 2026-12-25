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

## ⏱️ NIFTY 50 PE Entry Window and Exit Rules

In **PE Backtest** and the **NIFTY 50** workflow in **Live Monitor**, configure one `Start` / `End` window in IST (default `09:15–09:30`). The Start is inclusive; End is an exclusive entry cutoff and a hard exit. For example, with `09:15–09:30`, new entries are allowed from `09:15` until just before `09:30`, and any open position is hard-exited at `09:30`. The separate F&O workflow has its own scan-start/scan-end controls described below.

Set the shared opening-drop threshold in **Configuration** (default `0.20%`; allowed range `0.01–5.00%`). The first spot candle must have a low at least that configured percentage below its open: `((Open - Low) / Open) × 100 ≥ threshold`. PE Backtest then selects the first valid PE candle within the window; Live Monitor only submits new automatic entries while the window is open.

NIFTY 50 PE positions exit at the first applicable condition: the profit target (`+10%` in Live Monitor), the selected `5–45` minute maximum hold measured from entry/fill, or the window-end hard exit. The backtest's `15m`, `30m`, and `45m` comparisons are also measured from the actual entry and capped by End. There is no stop-loss.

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
9. **Legacy Live Monitor (`Live Monitor` tab)**:
   - Remains available as a fallback while the redesigned scanners are introduced. It uses a backend Express proxy to fetch current-date Type B minute candles; NIFTY rank rows include the date and latest candle time, and old values are cleared if validation fails or the newest candle becomes older than 120 seconds.
   - The combined page retains separate NIFTY 50 and F&O workflows with independent monitoring controls. Use the dedicated **F&O Scanner** for the focused F&O workflow; it shares the same controller with this fallback, so switching views does not create another F&O polling loop.
   - **Live Trade Explainer** lists all 50 configured Nifty symbols with their rank, previous close/date, session-open source, latest and 09:15 OHLCV values, opening gap/drop calculations, freshness, and a per-symbol reason. Expand **Detailed NIFTY trade diagnostics** to review these decisions and their paper/live gate checks. The currently inspected stock is identified separately; PE contract/candle checks run for that stock only, not for all 50 simultaneously. Click any available diagnostic row to inspect another symbol. Equity-gate qualification alone does not mean an order was placed; paper/live entry windows, automation, contract, quote, and server safety checks still apply.
   - **Saved NIFTY 50 Live Scans** keeps each successful scan's rank list, all per-symbol diagnostics, and fetched candle arrays on the app server under `data/nifty50-live-scan-history`. Expand **Saved NIFTY scan history** to load an earlier scan and use **Export full scan JSON** to inspect or keep the raw response. Snapshots are read-only and never drive entries; up to 30 days or 1,000 scans are retained, and this archive is local to the app server rather than OCI.
   - **Historical Nifty 50 Opening-Gain Verification** is under its own collapsed review panel. Expand it, choose a market date, and load the 50 symbols in the app’s configured Nifty list. The table shows each available previous close/date, exact 09:15 candle open and opening-gap percentage, session daily close, full-day change, ranks for both percentages, verification status, and a CSV export. Missing candles remain unavailable; today’s full-day percentage is withheld until 15:30 IST. This uses MStock Type B historical candles and does not independently reconstruct historical Nifty membership or certify provider timestamps against the exchange.
   - Uses **MStock Type B API** only. Click the header’s **Connect MStock** button to log in using server `.env` values; set `MSTOCK_TOTP_SECRET` for automatic TOTP. Credentials, OTPs, and access tokens cannot be entered in the UI.
   - The NIFTY 50 workflow polls only current-date spot/PE candles that pass source-date and freshness checks. Configure its IST Start/End window; automatic entries use the shared opening-drop threshold from **Configuration** (default `0.20%`). The F&O workflow uses MStock's NSE All-stocks losers response at its selected start, filtered to active F&O stocks; the provider may omit eligible names, so this is not guaranteed to be the worst loser across the full F&O universe. Its paper end can be customized, while live entries and hard exits remain fixed at 15:30 IST. A persistent source note explains that MStock timestamps are provider supplied. Manual NIFTY paper entry and mark/exit updates require a fresh PE candle.
   - **Real orders are disabled by default**. New entries require both `MSTOCK_LIVE_TRADING_ENABLED=true` on the server and the separate strategy-specific Auto live orders opt-in, plus an authenticated Type B session. Before each buy, the server subscribes to MStock's WebSocket Snap Quote for the exact PE token and requires a current-IST-date exchange timestamp no more than 5 seconds old, valid two-sided depth, and a midpoint spread ≤`0.50%`; unavailable or invalid data fails closed. The timestamp is MStock supplied, not independently exchange-certified, and a market order can slip after the snapshot.
   - Existing positions are reconciled using fresh date-checked PE candles; NIFTY hold/window exits and F&O live 15:30 hard exit, target, and stop-loss remain managed by the server while it and the authenticated MStock session are active. F&O after-close paper exits use and label the last valid regular-session PE candle. If price candles are stale, target/stop checks are not made using the old mark. NIFTY has no stop-loss; F&O uses its configured PE-premium stop-loss.
   - **Closing or disconnecting:** Closing the browser shows a warning when unresolved positions exist. Server-side exits continue only while the server is running and the MStock session remains authenticated. Disconnecting from Live Monitor requires confirmation when live orders are unresolved; confirm that the position is closed or that you are taking over monitoring in MStock.
10. **Application Action Logger (`.env` only)**:
   - Every server endpoint call, outbound MStock response, backtest, combination matrix run, paper/live trade event, and CSV export is logged in structured JSON lines (with API keys, passwords, TOTP secrets, and tokens automatically `[REDACTED]`).
   - F&O scan attempts are recorded in `logs\mstock-app.log` as `FNO_SCAN_STARTED`, stage and provider-response events, and `FNO_SCAN_COMPLETED` or `FNO_SCAN_FAILED` / `FNO_SCAN_REQUEST_FAILED`. Use the shared `scanId` to correlate entries; network failures include nested cause codes and the failed stage.
   - To investigate unexpected page refreshes or tab changes, correlate `APP_TAB_CHANGE_REQUESTED`, `APP_TAB_CHANGED`, `APP_TAB_NAVIGATION_CLICKED`, `APP_BEFORE_UNLOAD`, `APP_PAGE_HIDDEN`, and `APP_MOUNTED` by `pageInstanceId`. `APP_MOUNTED` includes the dev/production `buildMode` and whether Vite HMR is available, so compare those fields and nearby events across both run modes. The app restores the last valid tab saved in `mstock_last_active_tab` after reload and records `APP_TAB_RESTORED`; an invalid or inaccessible saved tab records `APP_TAB_RESTORE_FALLBACK` and uses Home as the selected tab. Reload shortcuts, uncaught browser errors, and Vite full reload/WebSocket events are logged as `APP_RELOAD_SHORTCUT_PRESSED`, `APP_UNCAUGHT_ERROR`, `APP_UNHANDLED_REJECTION`, and `APP_VITE_*`. A browser refresh initiated from browser chrome does not expose its exact source to page JavaScript; if no shortcut or Vite event precedes the unload, the logs can confirm the reload but may not identify who initiated it.
   - Configure `APP_LOG_PATH` (e.g. `D:\MStockLogs\mstock-app.log` on Windows to save space on `C:` drive) and `APP_LOG_MAX_MB` (auto-rotation cap, default `10` MB) in the server-side `.env`; restart the server to apply changes.

## F&O ranking proof of concept (`POC_F&O` tab)

The POC is a separate paper/live scanner from **F&O Scanner** and **Live Monitor**. Its candidates and trades never feed or alter either existing strategy. Real orders still require the app's global live-order gate, an authenticated Type B session, and explicit confirmation for each entry.

### Mode 1: MStock Provided

Open **POC_F&O**, connect an authenticated MStock Type B session, and select **Load F&O movers** to inspect the data, or choose this source before scheduling a scan. The app reads the current Security Master, derives the active NSE stock F&O universe, requests both NSE All-stocks gainers and losers from MStock, and displays only returned symbols matched to that F&O universe. The POC divides MStock's percentage field by 10 for display (for example, provider value `33` becomes `3.3%`); the existing **Market Movers** page and F&O strategy normalization are unchanged.

MStock does not guarantee that its All-stocks response includes every eligible F&O stock. These tables show the best gainers/losers among the returned F&O matches, not a complete-universe ranking. Counts distinguish all provider rows, active-F&O matches, and records actually ranked for that direction; symbols with unusable provider percentages are listed separately. The page shows source date, Security Master universe size, result tables, and an expandable list of active F&O symbols.

### Mode 2: DB OHLC + MStock LTP

Select **DB OHLC + MStock LTP** and click **Calculate F&O movers** to inspect the data, or choose this source before scheduling a scan. This mode requires an authenticated MStock Type B session and configured/reachable OCI database access. It reads NSE cash `EQ` closes from `RAW_NSE_BSE_BHAVCOPY` for the expected previous weekday, fetches current NSE equity LTPs from MStock in token batches, then calculates `(LTP − close) ÷ close × 100` locally for the active F&O universe.

Only the exact expected close date is accepted; a missing or ambiguous close is reported per stock and is never replaced with an older date. Missing/invalid LTPs are reported the same way, and those stocks are excluded from both rankings. The result shows market date, close date, data-received time, available-input counts, and each unavailable symbol/reason. The expected previous date skips weekends but does not use an NSE holiday calendar, so a session after a holiday may be reported unavailable if the weekday close is not the previous exchange session. MStock’s response time is shown; its LTP has no independently certified exchange timestamp.

### Run the POC scanner

1. Select either ranking source. Choose the **09:15–09:30** or **09:15–09:45** preset, or enter a custom start and end. Custom start is 09:15–15:29 IST; end must be later than start and no later than 15:30 IST. Configure this before the start minute and click **Start scan**; the selected source is requested at that exact minute, and a missed start is blocked rather than silently ranking later.
2. The scanner snapshots up to five most-negative eligible stocks from the selected mode and keeps that list fixed for the session. Mode 1 can only rank F&O symbols present in MStock's returned losers list; its coverage caveat applies. Mode 2 requires exact previous-session Bhavcopy closes and current MStock LTPs; unavailable inputs are excluded and reported.
3. For each selected stock, the scanner displays its exact 09:15 one-minute candle open and current NSE LTP. A signal appears only when a fresh same-session LTP is strictly below that open; it does not wait for the one-minute candle to close. The scanner resolves the current nearest-expiry ATM PE and requires a current option quote before offering an entry.
4. Paper trading starts **disabled**. Click **Enable paper trading** to allow paper-entry reviews for this page session; after that, any of the five stocks can signal independently. The **Review paper** action remains hidden until paper mode is enabled, and each position still requires its own confirmation. Paper mode resets to disabled after a page reload. Turning it off blocks new paper entries while existing paper positions continue to be monitored. Each position is one lot and has its own ₹3,000 loss exit, ₹4,000 profit exit, or selected-end exit. These rupee thresholds are based on option premium change multiplied by lot quantity, before brokerage/taxes, and polling or market movement can cause a realized exit beyond the threshold.
5. Use **Stop new entries** to block further confirmations for the scan; already-open positions remain monitored. The selected end also stops entries and is the hard exit for both paper and live positions, capped at 15:30 IST. Paper positions are saved in this browser and monitored while the app is running; live orders additionally require `MSTOCK_LIVE_TRADING_ENABLED=true`, the authenticated Type B session, the server's timestamped WebSocket quote/depth/spread checks, and server-side order reconciliation. If the server restarts, its in-memory POC ranking snapshot is lost and no further entries can use it; check the broker order book before restarting or retrying any unresolved live order.

After a browser reload, the app returns to the last valid tab. A saved POC snapshot and paper positions are restored from browser storage; an interrupted ranking request is shown as unavailable instead of being presented as a fresh scan. If the app server restarted or the server-side scan snapshot expired, the page identifies that the stored scan ID is no longer available and asks you to schedule a new scan. Live entry confirmation is never resumed automatically.

### Off-market paper visibility test

On a market holiday or after hours, click **Run paper visibility test** on `POC_F&O`. It replays a bundled dummy JSON fixture dated `2026-12-24` and shows five fixture candidates, including simulated **Paper OPEN** and **Paper CLOSED** rows. The result is saved separately in this browser under `poc-fno-paper-visibility-replay-v1` and remains visible after a page refresh; use **Clear test results** to remove only this fixture replay.

This verifies the page's paper-like status rendering and browser persistence only. Fixture symbols, prices, signals, and P&L are synthetic; this is not a real historical backtest and it does not create a position in the regular POC paper-trade list, call MStock or OCI, or permit broker orders. Keep the replay label separate from real paper trades when reviewing screenshots or logs.

The POC scanner remains independent: neither source changes the existing F&O Scanner, NIFTY 50 strategy, or Market Movers candidate/trade paths.

### Paper-entry diagnostics and safe reproduction

To reproduce a paper entry without sending broker orders, connect MStock during market hours, confirm the page says **Live gate disabled · paper only**, choose a ranking source and valid scan window, and start a scan. When a candidate shows **Review paper**, open the review and confirm the paper entry; do not select **Review live**. Check the candidate row for **Paper OPEN**, then **Paper CLOSED** after an exit. The local browser state uses the existing `poc-fno-scanner-state-v1` storage key; the paper positions remain client-side.

For diagnosis, open `logs\mstock-app.log` on the app server and correlate these events by `scanId` and `symbol`: `POC_FNO_PAPER_ENTRY_REVIEW_OPENED` / `...REVIEW_CANCELLED`, `...CONFIRMATION_STARTED`, `...FRESHNESS_REJECTED` or `...ENTRY_BLOCKED`, `...ENTRY_CREATED`, `...TRADE_PERSISTED` or `...STATE_PERSIST_FAILED`, `...TRADE_HYDRATED`, `...POSITION_EXITED`, and `POC_FNO_CANDIDATE_ROW_STATUS_RENDERED`. Each event includes a market date and event timestamp; safe decision details can include quote age and a fixed eligibility reason code. These diagnostics never include session credentials, option tokens, or provider payloads. Logging is non-blocking: a failed log request does not stop paper trading, but the corresponding event may be absent.

## F&O Scan-Start Loser → ATM PE (F&O Scanner)

This is a separate strategy in **F&O Scanner**; it does not change the NIFTY 50 opening-drop strategy above. During the staged redesign, the same F&O workflow remains available inside the legacy **Live Monitor** fallback.

1. Open **F&O Scanner** and connect an authenticated **MStock Type B** session from the app header. Choose **09:15–09:30**, **09:15–09:45**, or **Custom**. In custom mode, choose a start from 09:15–15:29 IST and a later paper end (up to 23:59 IST), then click **Schedule for [start time]** before that minute. The ranking is captured at the selected start; missing that minute blocks the scan instead of substituting a later ranking.
2. At scan start, the app requests MStock's NSE **All stocks → Losers** list (`SecurityIdCode=0`) and matches returned records to NSE equity instruments that have active F&O PE contracts in the current ScripMaster. It ranks the matches by the provider's `per_change` value; a previous-close lookup is not part of this live ranking. The most negative returned match is fixed as #1 for that session, and the app does not continuously re-rank. If a scheduled start minute is missed, no later provider snapshot is substituted; choose a future scan start.
3. **Coverage limitation:** MStock does not guarantee that its All-stocks losers response includes every eligible F&O stock. The screen shows provider-result and F&O-match counts; the selected #1 is the worst loser among returned matches and may not be the true worst loser across the full F&O universe. A valid response can therefore be partial by provider coverage; missing active-F&O equity tokens or invalid percentage data for a matched eligible symbol blocks entries. A valid response with no returned F&O loser has no candidate. The provider value is not independently exchange-certified.
4. The monitor watches only the captured #1 loser. An entry signal requires a completed one-minute stock candle at or after scan start to close strictly below the verified 09:15 opening price; a low or intrabar move below the open is not enough. The selected paper end blocks new paper entries and is the paper hard exit. Fresh market data is only available during the regular session, so entries cannot occur after 15:30.
5. When the signal and scan window qualify, the strategy selects the stock's current nearest-expiry ATM PE. Automatic entry also requires fresh, current-date spot and PE candles and a valid contract/lot size. Missing, stale, or mismatched data fails closed rather than using an older price.
6. **Paper entries** are simulated only and **Live orders** remain off until separately armed. Preset-window entries follow the selected automatic paper/live modes. In **Custom**, every paper trade and real order requires its own confirmation after the signal; the app displays the selected stock, PE premium, target, stop-loss, and relevant exit times before you confirm. Live orders still require both `MSTOCK_LIVE_TRADING_ENABLED=true` on the server and the explicit **Live orders** opt-in, plus an authenticated Type B session and supported server runtime. Before an order, the server rechecks the provider-based snapshot and opening-break signal, validates the current ATM PE, and requires a fresh timestamped MStock WebSocket quote with two-sided depth and a bid-ask spread no greater than `0.50%`. Live orders use real funds and can slip; do not enable them unless you intend to trade live.
7. Paper positions exit at the first applicable condition: PE premium reaches `+15%`, falls to the configured stop-loss (default `20%` below entry premium), or the selected paper end arrives. If that end is after 15:30, the paper position closes using the last valid PE candle from the regular session, and the trade history labels that candle's time; this is not an after-hours price. Live entries stop at 15:30 IST, and live positions always have a 15:30 IST hard exit regardless of the selected paper end. The stop-loss is configurable between 1% and 99%; it is monitored from fresh PE candles and is not a guaranteed exchange stop order, so gaps, stale data, liquidity, or slippage can result in a worse exit. There is no separate maximum-hold timer in this F&O strategy. Live server-side exit management requires the app server to remain running and the MStock session to remain authenticated; market-data timestamps are provider supplied and are not independently certified against the exchange.
8. The scanner keeps the latest scan-start snapshot, position/trade history, and stock-direction historical test available in labeled secondary sections. Its primary view shows connection and data freshness, the fixed top loser, current workflow step, blockers, and the next action.

### Historical stock-direction test

Expand **Historical stock-direction test** in the F&O Scanner or legacy Live Monitor, choose a past date range of up to 31 calendar days, and click **Run backtest**. It uses the configured F&O start and regular-session end (capped at 15:30 IST); it does not change live monitoring or paper end settings.

- The test reads archived date-specific F&O ScripMaster snapshots, exact previous-weekday NSE equity closes from `RAW_NSE_BSE_BHAVCOPY` (`NSE_EQ` / `EQ`) or the same exact date in `RAW_MSTOCK_OHLC`, 09:15 opening candles, the completed candle immediately before scan start for every stock in the F&O universe, and NSE one-minute candles for the selected top loser. It does **not** require NFO PE option candles.
- For each session, it ranks the full F&O universe by the completed one-minute close immediately before the configured scan start versus the exact previous close, then fixes the top loser. It looks for the first completed one-minute close strictly below that stock's 09:15 open during the configured scan window. If found, it compares that signal candle's close with the stock close 15 minutes later; a lower close is counted as downside follow-through. The outcome window may extend beyond scan end, which only limits eligible signals.
- Missing snapshots, incomplete universe ranking inputs, stale/missing exact closes, or gaps in the scan/outcome candles are reported as **UNTESTABLE**; older closes are never substituted. The rule uses the previous weekday rather than an NSE holiday calendar, so dates after holidays may be untestable. Exportable results show stock direction only; they do not prove PE premium movement, the 15% option target, stop-loss execution, executable fills, or profitability. The live strategy still buys ATM PE and uses its configured target, stop-loss, scan-end exit, and safeguards.

## Top Gainers / Losers (`Market Movers` tab)

Open **Market Movers**, connect an authenticated MStock Type B session, choose NSE or BSE, choose one of the index groups listed by the provider, select **Gainers** or **Losers**, and click **Load movers**. Use **Refresh** to request the selected list again. The screen shows the provider's ranking order, symbol/company, LTP, absolute and percentage change, volume, and the time the app received the response.

- The server calls the documented read-only `POST /openapi/typea/losergainer` endpoint with the exchange, `SecurityIdCode`, segment, and `TypeFlag` (`G` or `L`). It supports the documented NSE index codes 0–63 and BSE codes 0–56. The index code `0` is the provider's **All stocks** group.
- Values come directly from the provider response and are informational on this page. The displayed time is when the app server received the response, not an exchange timestamp; quote values are provider-supplied and not independently exchange-certified. The endpoint's `All stocks` results are not assumed to be a complete F&O-universe ranking.
- The **F&O Scanner** separately requests the NSE `All stocks` losers list at its configured scan start, matches the response to active F&O instruments, and ranks by provider percentage change. This can speed up the live selection but may omit an eligible F&O stock and miss the true full-universe loser; the screen states this limitation. It does not change NIFTY candidate selection or entry signals.
- Provider/authentication errors are shown in the page; the private API key remains server-side and is not placed in a URL or rendered in the page.

## Trade Verification (`Trade Verification` tab)

Use this read-only page to inspect the bot's **NSE NIFTY 50** opening-rank and equity opening-drop gates for a selected market date. This is a different universe from BSE market-wide top-gainer lists: a symbol shown as a BSE gainer is not automatically a candidate in the bot's NSE NIFTY 50 scan.

1. Connect the Type B MStock session from the app header, choose the market date, and use the rank buttons and opening-drop threshold to set the rules to audit. They start from the current configuration; historical strategy settings are not automatically reconstructed.
2. Select **Run read-only audit**. The server retrieves previous-close data and date-matched one-minute candles for the configured 50 NSE symbols, then shows the opening-gap rank, the 09:15 open-to-low drop, whether the selected rank/drop gates passed, and the reason a symbol did not qualify. Expand a symbol to review its returned one-minute OHLCV bars or export them as CSV.
3. Past dates use MStock Type B historical `ONE_MINUTE` candles (`/openapi/typeb/instruments/historical`) and `ONE_DAY` candles for prior closes. For today's session the server uses Type B intraday `ONE_MINUTE` (`/openapi/typeb/instruments/intraday`), historical one-minute backfill when needed, and the same batched MStock OHLC quote-open fallback as the live scanner if 09:15 is absent. The quote open can rank a symbol but cannot replace its 09:15 candle for the opening-drop test. Requests follow MStock pacing, so checking 50 stocks can take a few minutes.
4. **Equity gates passed** means only that the selected NIFTY rank and opening-drop condition are present in the returned equity candles. It does not confirm that an option/PE contract was available, the entry window remained open, the automation settings allowed a trade, live quote/depth checks passed, or an order was submitted. No order is placed and no data is written to OCI by this page. Missing or invalid bars remain unavailable rather than being estimated.
5. Completed audits are automatically saved as JSON snapshots under `data/trade-verification-snapshots` in the app folder. Choose one under **Saved audit snapshots** and click **Load saved snapshot** to review the saved rows and candles without another MStock request. The newest 20 are retained locally and are not written to OCI. They can be opened without MStock or internet access while the local app server is running; stopping the server or losing access to its machine prevents loading them.

## MStock Data Downloader (`Data Downloader` tab)

- Connect an authenticated **Type B** MStock session from the app header. Requests are read-only and go through the app server; the UI cannot submit arbitrary URLs, unverified instrument tokens, or broker orders.

### Instrument Master page

Open **Instrument Master** in the navigation, choose **NFO derivatives** or **NSE equities**, and search terms such as `APOLLO 9200` or `APOLLO*JAN*9200`. Terms are matched across current-master symbols, names, expiry, strike, token, and instrument type. This page searches all matching current MStock Type B ScripMaster records and does not apply the Data Downloader's nearest-expiry or spot-relative strike filters; results are paginated 50 at a time and include the provider token and contract metadata. Use **Refresh master** to request a fresh current master before searching.

This is the current provider master, not the archived `RAW_MSTOCK_SCRIP_MASTER` history. An expired contract that exists only in an older OCI snapshot will not appear here, and a visible contract still must pass the Data Downloader's validation before a market-data request.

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

In **Single Instrument**, choose **NSE** for an equity or **NFO** for a derivative contract, enter at least two characters of a symbol, and select **Search instrument master**. Results are shown 25 at a time; use **Previous** and **Next** to page through matches. For NFO stock options, search by one underlying symbol (for example, `TCS`) to see contracts for its nearest active expiry whose strikes are within 50% below to 50% above the current NSE spot price. You can narrow that list to an exact strike with either `TCS 2500`, `TCS*DEC*2500`, or `TCS*2500*DEC`; wildcard separators allow stock, expiry, and strike terms in either order. The exact-strike search still uses the nearest active expiry and spot-based range, and optional expiry text must match the returned contract. For example, a spot price of ₹100 produces an inclusive ₹50–₹150 strike range; the displayed spot, expiry, and bounds show the filter used. A broad search matching multiple stock underlyings must be narrowed to one symbol so the app does not apply the wrong spot price. If the current spot cannot be verified, the search reports an error instead of showing an unfiltered range. Select the matching result before sending a market-data request. The selected instrument provides the exchange, token, symbol, and other metadata used by the request; the server checks it against the current MStock ScripMaster again when the data request is made.

An instrument-search response has this shape (values are illustrative):

```json
{
  "ok": true,
  "source": "MSTOCK_TYPEB_SCRIPMASTER",
  "instrumentMasterDate": "2026-12-17",
  "instrumentMasterFetchedAt": "2026-12-17T09:00:00.000Z",
  "resultsCount": 1,
  "totalResults": 1,
  "page": 1,
  "pageSize": 25,
  "totalPages": 1,
  "optionFilter": null,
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

For **NFO → Historical candles**, you can select up to 25 contracts, including across search-result pages, then download them in one action. Requests run sequentially to respect MStock rate limits; progress and success/failure are shown per contract, and one failed contract does not prevent the remaining selections from being attempted. Export the combined successful candles as CSV or all per-contract responses as JSON, or persist successful contracts to `RAW_MSTOCK_CANDLES` (auto-persist is also available).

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

Open **Database Statistics** from the app navigation to inspect the latest contents of the six OCI raw tables. Each table shows its row count, number of distinct dates represented, available date range, and whether the table is ready, empty, missing, or has a schema mismatch. Date coverage uses the candle/OHLC trade date, ScripMaster snapshot date, quote timestamp, Bhavcopy trade date, or ingestion-run trade date, depending on the table. Dates in the app’s database views are displayed as `DD-MON-YY` (for example, `01-DEC-26`); canonical OCI values and query behavior are unchanged.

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

The local archive importer stores exchange end-of-day records in `RAW_NSE_BSE_BHAVCOPY`, separate from `RAW_MSTOCK_CANDLES` and `RAW_MSTOCK_OHLC`. It extracts selected daily CSV members from ZIPs in `data/NSE_BSE_BHAVCOPY` to `data/NSE_BSE_BHAVCOPY/.bhavcopy-extracted` before validation/loading, then maps `NSE` to `NSE_EQ`, `NSEFO` to `NSE_FO`, and `BSE` to `BSE_EQ`.

In **Data Downloader → Bhavcopy Import**, click **Refresh files** to scan ZIPs in the server's `data/NSE_BSE_BHAVCOPY` folder. Each archive is shown with its recognized dated CSV members, labeled with trade date and dataset (`NSE`, `NSEFO`, or `BSE`); select individual members, use **Select all members**, or **Clear**. A job accepts up to 1,000 selected members.

Click **Validate selected** for a read-only run, or click **Persist selected to OCI** and confirm to apply. Saturday/Sunday-dated members can be validated, but OCI loading is blocked unless you separately confirm the weekend warning; only confirm when the files represent an official special trading session. This safeguard also applies when loading validated staged files or retrying failed members. The result panel polls the server-side job and shows extraction, validation/preflight, OCI loading (apply mode only), completed, blocked, or failed progress. It reports parsed/verified row counts, skipped placeholders, and concise errors. Validation-only jobs never show an OCI-loading stage or write rows. Apply jobs validate **all** selected members before starting any OCI writes; if any selected member fails preflight, no member in that run is written. After preflight succeeds, an OCI error can still leave earlier batches or members committed, so check the per-member outcomes before replaying. The **Retry incomplete members** button retries only members that did not complete; deterministic source keys make replay safe for already committed batches.

If validation fails, the extracted CSV remains in `.bhavcopy-extracted`; the UI shows its path. Correct the reported value in that staged CSV and click **Retry incomplete members**. For example, an invalid BSE `NO_TRADES` value such as `0))}*` is source data that must be corrected—the importer will not silently coerce or skip it. Retry reuses the staged CSV, so the ZIP remains untouched. A successful validation-only run also keeps the extracted CSVs and offers **Load validated extracted files to OCI**; successfully loaded staged files are removed. Bhavcopy listing, validation, and import do not require an MStock session; these endpoints accept requests only from the same machine as the server. Configure OCI credentials in server `.env`, install Python with `oracledb`, and create compatible `RAW_NSE_BSE_BHAVCOPY` and `RAW_INGESTION_RUNS` tables first.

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

The importer reads Oracle settings from `.env`; Python's `oracledb` package must be installed. Before `--apply` writes, it validates every selected member and refuses the whole run if any member is malformed. Weekend-dated members require the additional `--confirm-weekend-members` flag on direct CLI applies; use it only for official special-session data. It commits batches (default 1,000 rows), uses a deterministic source-record key so replays update rather than duplicate, and records an audit result per CSV member in `RAW_INGESTION_RUNS`. The new table preserves NSE cash/BSE turnover values with unit `INR`, NSEFO `VAL_INLAKH` with unit `INR_LAKH`, and retains both NSEFO expiry columns, BSE-specific attributes, and source archive/member names. Blank BSE placeholder records with zero OHLC are skipped and counted in member audit details. A failed schema check stops before writes. The retired `nifty_gainer_pe.bhavcopy` schema is no longer created or used; this change does not drop an existing deployed legacy table.

The current April archive has a known source-data issue: `20260425_BSE.csv` and `20260426_BSE.csv` each contain a malformed record at row 52 in `NO_TRADES`. The dry run reports the row, and `--apply` refuses the selected batch before any OCI writes until the extracted CSV is corrected and retried. The ZIP files are never modified by the importer.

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
   - Successful live scans are archived on the app server under `data/breakout-live-scan-history`. Use **Saved Live Scan History** to load an earlier read-only snapshot after refreshing the page, then **Download candles JSON** to export the scan results and validated one-minute OHLCV bars available at that time. The archive retains up to 30 days and 2,000 scans; old prices are historical only and cannot be used for paper entries.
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