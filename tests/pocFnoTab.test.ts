import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import POCFnoTab from '../src/components/POCFnoTab';
import { createPocFnoPaperReplay, POC_FNO_PAPER_REPLAY_STORAGE_KEY } from '../src/utils/pocFnoPaperReplay.ts';

test('POC F&O offers both ranking sources and guarded scanner controls', () => {
  const markup = renderToStaticMarkup(createElement(POCFnoTab, { sessionToken: null }));

  assert.match(markup, /POC_F&amp;O/);
  assert.match(markup, /Paper opt-in \+ guarded live/);
  assert.match(markup, /Ranking source/);
  assert.match(markup, /MStock Provided/);
  assert.match(markup, /DB OHLC \+ MStock LTP/);
  assert.match(markup, /Scan window · IST/);
  assert.match(markup, /Scan start time IST/);
  assert.match(markup, /Scan end time IST/);
  assert.match(markup, /Start scan/);
  assert.match(markup, /Paper mode disabled · paper entries blocked/);
  assert.match(markup, /Enable paper trading/);
  assert.match(markup, /resets to off after a reload/);
  assert.match(markup, /Schedule before the selected start/);
  assert.match(markup, /₹3,000 loss, ₹4,000 profit/);
  assert.match(markup, /Off-market paper visibility test/);
  assert.match(markup, /Run paper visibility test/);
  assert.match(markup, /does not call MStock or OCI/);
  assert.match(markup, /aria-pressed="true"/);
  assert.match(markup, /aria-pressed="false"/);
  assert.match(markup, /Connect MStock in the app header/);
  assert.doesNotMatch(markup, /Read-only/);
  assert.doesNotMatch(markup, /After review/);
});

test('POC F&O renders restored fixture paper positions distinctly from live scanner positions', () => {
  const replay = createPocFnoPaperReplay(5678);
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => key === POC_FNO_PAPER_REPLAY_STORAGE_KEY ? JSON.stringify(replay) : null
      }
    }
  });

  try {
    const markup = renderToStaticMarkup(createElement(POCFnoTab, { sessionToken: null }));
    assert.match(markup, /TEST_ALPHA/);
    assert.match(markup, /Paper OPEN/);
    assert.match(markup, /TEST_BETA/);
    assert.match(markup, /Paper CLOSED/);
    assert.match(markup, /FIXTURE · PAPER ONLY/);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});