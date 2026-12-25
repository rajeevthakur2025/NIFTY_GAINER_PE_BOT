import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import MarketMoversTab from '../src/components/MarketMoversTab';

test('Market Movers shows connection guidance, index controls, and a distinct F&O path', () => {
  const markup = renderToStaticMarkup(createElement(MarketMoversTab, {
    sessionToken: null,
    onOpenFnoScanner: () => undefined
  }));

  assert.match(markup, /Top Gainers \/ Losers/);
  assert.match(markup, /NSE/);
  assert.match(markup, /BSE/);
  assert.match(markup, /NIFTY 50/);
  assert.match(markup, /NIFTY LARGEMIDCAP 250/);
  assert.match(markup, /Connect an authenticated MStock Type B session/);
  assert.match(markup, /F&amp;O stock scan is separate/);
  assert.match(markup, /Open F&amp;O Scanner/);
  assert.match(markup, /This provider index list does not replace that scan/);
});