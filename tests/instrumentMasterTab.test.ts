import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import InstrumentMasterTab from '../src/components/InstrumentMasterTab';

test('Instrument Master offers broad NFO search and explains current-master limits', () => {
  const markup = renderToStaticMarkup(createElement(InstrumentMasterTab, { sessionToken: null }));

  assert.match(markup, /Instrument Master/);
  assert.match(markup, /NFO derivatives/);
  assert.match(markup, /APOLLO 9200/);
  assert.match(markup, /without the downloader’s expiry or spot-range filters/);
  assert.match(markup, /Connect MStock to search/);
  assert.match(markup, /not the archived `RAW_MSTOCK_SCRIP_MASTER` snapshots/);
});