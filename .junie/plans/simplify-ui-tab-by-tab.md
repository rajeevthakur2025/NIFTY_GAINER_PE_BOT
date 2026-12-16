---
sessionId: session-261215-003031-yqy3
---

# Requirements

### Overview & Goals
Systematically navigate every main UI tab, inspect each user-facing function and state, then simplify the interface incrementally, one screen at a time.

### Scope
- **In scope:** PE Backtest, Breakout Scanner, Stock Short (PE Proxy), Combination Matrix, 45-Min Tick & Replay, Data Verification, Live Monitor, Market Candle DB, Configuration, and Strategy Guide; shared navigation and screen-level controls.
- **Out of scope:** Changes to trading strategy, broker/API behavior, persisted data contracts, or removing user-facing functionality without explicit approval.
- **Approved follow-up:** Add one configurable IST entry window to PE Backtest and Live Monitor. The first-opening-candle opening-drop gate defaults to 0.20% and is configurable from Configuration, with the same threshold applied to PE Backtest, Live Monitor, and server-side live-entry validation. The window end blocks new entries and is a hard exit; the +10% target and wait-after-entry exit may close earlier. Continue managing pending exits after the page closes only while the server and authenticated MStock session remain active, and warn before closing/disconnecting with unresolved positions. Preserve the one-lot limit, spread gate, and other live-order safeguards.
- **Approved follow-up:** Add a date-selectable Live Monitor verification view for all 50 Nifty constituents, showing source-verified previous close, 09:15 open and opening-gap percentage, session close and full-day percentage change. Make missing/unverifiable symbols explicit; never substitute synthetic values.

### Functional Requirements
- Inventory each screen’s controls and workflows, including inputs, selectors, filters, toggles, action buttons, tables, dialogs, and loading/empty/error/success states.
- Identify confusing, redundant, hard-to-find, or overly dense UI; make focused simplifications while keeping existing capabilities and outcomes intact.
- Review and improve one screen at a time, confirming each screen before moving to the next.
- Keep Live Monitor real-order controls and safeguards explicit; walkthroughs must not submit real broker orders.

### Non-Functional Requirements
- Preserve the existing dark visual language and responsive behavior unless a specific usability issue justifies a change.
- Maintain clear warnings and confirmations around financial or destructive actions; favor accessible labels, keyboard operation, and readable status feedback.

# Technical Design

### Current Implementation
`src/App.tsx` owns the sidebar state and conditionally renders PE Backtest, Tick & Replay, Data Verification, Configuration, and Strategy Guide content. Other navigation destinations are dedicated components: `src/components/BreakoutScannerTab.tsx`, `StockShortBacktestTab.tsx`, `HistoricMatrixTab.tsx`, `LivePaperMonitorTab.tsx`, and `MarketDatabaseTab.tsx`; Configuration embeds `MStockConnectPanel.tsx`. UI styling is mostly Tailwind utility classes, with minimal global styles in `src/index.css`.

### Key Decisions
- Use a discover → prioritize → simplify → verify loop for every tab, rather than a cross-app redesign that changes many workflows at once.
- Preserve current business behavior and existing controls; simplify presentation, grouping, labels, progressive disclosure, and layout before considering removal or behavior changes.
- Keep live-order testing fail-safe: inspect the UI and non-trading paths with live execution disabled, and never invoke broker order submission during review.
- Treat the explicitly approved PE entry-window enhancement as a separate follow-up after the screen-by-screen UI review; apply the ≥0.20% opening-drop condition to PE Backtest and Live Monitor, use the first eligible entry within each window, hard-exit at the configured end time, and warn before leaving with unresolved live positions.

### Proposed Changes
First build a screen/control inventory and a short issue list for each tab. Then apply prioritized, low-risk UI changes in the existing screen components, rechecking that each control still performs its existing action and that the screen remains understandable at desktop and narrow viewport widths.

### Validation Approach
There is no dedicated UI test script in `package.json`; available automated checks are `npm run lint` and `npm run build`. Use a browser walkthrough for navigation and safe interactions, and run those checks after each implementation slice. Test live-trading screens with order execution disabled; verify live-order gates by inspecting disabled/warning states rather than submitting orders.

# Delivery Steps

### ✓ Step 1: Inventory all tabs and UI functions
A complete screen-by-screen inventory identifies each interactive control, its purpose, and its visible states.

- Trace the 10 destinations in the sidebar in `src/App.tsx` to their embedded sections or dedicated components.
- For every tab, record its inputs, buttons, filters, toggles, tables, dialogs, navigation links, and loading/empty/error/success states.
- Walk through safe, non-destructive interactions and note confusing labels, duplicate controls, dense layouts, and hidden dependencies.
- Rank proposed simplifications by user impact and risk; keep real broker order submission out of the walkthrough.

### ✓ Step 2: Simplify shared navigation and PE Backtest
The application shell and PE Backtest workflow are easier to scan and use without changing backtest behavior.

- Review sidebar grouping, active-tab feedback, content width, spacing, and small-screen navigation in `src/App.tsx`.
- Simplify PE Backtest control grouping and the path from configuration inputs to running and interpreting results.
- Keep existing data-source notices, stock-universe choices, and strategy outputs available; clarify advanced options instead of removing them.
- Recheck navigation and the PE Backtest flow in the browser, then run `npm run lint` and `npm run build`.

### ✓ Step 3: Simplify Breakout Scanner
The Breakout Scanner presents scanning, candidate review, backtesting, and paper-trade status with a clearer primary workflow.

- Review `src/components/BreakoutScannerTab.tsx` control-by-control, including scan actions, category summaries, candidate filtering/details, backtest settings/results, and paper-trade blotter actions.
- Reduce visual competition by distinguishing primary actions from secondary filters/settings and making status and next steps easier to find.
- Preserve scanner criteria, backtest behavior, paper-trade functions, and all existing safety boundaries.
- Verify safe scan/filter/detail flows and empty/error/loading states; run lint and build checks.

### ✓ Step 4: Simplify Stock Short and Combination Matrix
The Stock Short and Combination Matrix screens each have a simpler, more legible analysis workflow while retaining their existing controls and results.

- Review `src/components/StockShortBacktestTab.tsx` inputs, run actions, result summaries, and trade detail views; simplify the configuration-to-results hierarchy.
- Separately review `src/components/HistoricMatrixTab.tsx` matrix setup, progress/status feedback, and result exploration; make the main action and interpretation path clearer.
- Keep both strategies’ parameters, calculations, exports, and result detail intact.
- Walk each screen independently in the browser and verify responsive layout and no-data/error states; run lint and build checks.

### ✓ Step 5: Simplify Replay, Verification, and Market Database
Replay, Data Verification, and Market Candle DB screens make their purpose and next action clear without altering data or analysis behavior.

- Review the Tick & Replay and Data Verification sections embedded in `src/App.tsx`, including replay controls, downloads, status messages, and explanatory content.
- Review `src/components/MarketDatabaseTab.tsx` search/query controls, date or symbol filters, database actions, tables, and status feedback.
- Simplify section hierarchy, instructional copy, and control grouping one screen at a time; preserve data operations and downloads.
- Check safe read-only interactions, empty/error/progress states, and narrow layouts; run lint and build checks.

### ✓ Step 6: Simplify Live Monitor
The Live Monitor clearly separates observation, paper trading, and opt-in real-order controls while preserving all trading safeguards.

- Review `src/components/LivePaperMonitorTab.tsx` polling controls, rank selection, paper entry actions, live-order opt-in, spread/entry status, and order blotter.
- Improve scan-to-signal-to-position status hierarchy and make high-risk actions, disabled states, and warnings unmistakable.
- Preserve the existing trigger, spread threshold, quantity, exits, broker reconciliation, and server-side gates; do not send real orders.
- Verify with live execution disabled, including unavailable-session, skipped-entry, active-position, and error states where safely reproducible; run lint and build checks.

### ✓ Step 7: Simplify Configuration and Strategy Guide
Configuration and Strategy Guide make setup, connection status, logging settings, and help information easier to find and understand.

- Review the Configuration section in `src/App.tsx` and its `src/components/MStockConnectPanel.tsx` flows for authentication, connection status, and logger settings.
- Review the Strategy Guide section in `src/App.tsx` for content hierarchy, navigation, and readability; reduce repetition without changing technical instructions.
- Preserve credential handling, authentication flows, logger settings, and existing help content; do not expose secrets during testing.
- Finish with a full sidebar walkthrough, confirm each inventory item is accounted for, check responsive behavior, and run `npm run lint` plus `npm run build`.

### ✓ Step 8: Add configurable PE entry timing
PE Backtest and Live Monitor run one configurable IST entry window at a time, apply the approved 0.20% signal, and enforce the window-end hard exit.

- Add start/end time controls in IST to PE Backtest and Live Monitor only, with defaults that preserve each screen’s current timing behavior.
- In PE Backtest, require the first spot candle’s low to be at least 0.20% below its open, then use the first valid PE price within the selected window; do not create a trade if the gate or window fails.
- In Live Monitor, block new entries outside the configured window; exit at the +10% target, entry-relative wait limit, or window end, whichever comes first, and continue reconciling pending exits after the end.
- Warn before closing the page or disconnecting with unresolved live positions; explain that server-side management requires the server and authenticated MStock session to remain active.
- Validate time inputs and boundary cases, add focused tests for entry windows and exit timing, update user-facing timing documentation, and run lint/build checks; never submit a real broker order.

### ✓ Step 9: Configure the PE opening-drop threshold
The Configuration screen lets the user set the shared opening-drop threshold, defaulting to `0.20%`, used consistently by PE Backtest and Live Monitor.

- Add a validated, persistent threshold control in Configuration with a clear percentage unit and default.
- Pass the selected value to PE Backtest and Live Monitor entry checks and to server-side live-entry validation; reject invalid values.
- Update threshold labels/help text and add tests for setting validation and threshold boundary behavior.
- Run focused tests, lint, and build; do not submit any broker orders.

### ✓ Step 10: Add historical opening-gain verification
The Live Monitor can show a date-specific audit of all 50 Nifty constituents, including the 09:15 opening-gap calculation and that session’s close-to-previous-close change, using verified market data only.

- Add a date selector and read-only table with symbol, previous close and source date, 09:15 open, opening-gap percentage, session close, full-day percentage change, and per-symbol verification status.
- Retrieve date-matched historical and intraday MStock candles; require valid prior-session close, the expected 09:15 opening candle, and a valid regular-session close before computing percentages.
- Include every Nifty 50 constituent in the result, explicitly mark missing or invalid data, and never present cached, stale, or synthetic values as verified.
- Add focused tests for percentage calculations, dates/candle validation, and partial-coverage states; run lint/build checks without placing orders.