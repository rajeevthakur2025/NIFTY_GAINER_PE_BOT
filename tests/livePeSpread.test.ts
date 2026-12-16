import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getLivePeSpread, isLivePeSpreadWithinLimit, LIVE_PE_MAX_SPREAD_PCT } from '../src/utils/livePeSpread.ts';

describe('Live PE order-book spread gate', () => {
  it('accepts a spread exactly at the 0.5% midpoint threshold', () => {
    const spread = getLivePeSpread({
      depth: {
        buy: [{ price: 199.5, quantity: 800 }],
        sell: [{ price: 200.5, quantity: 900 }]
      }
    });

    assert.equal(LIVE_PE_MAX_SPREAD_PCT, 0.5);
    assert.equal(spread?.spreadPct, 0.5);
    assert.equal(isLivePeSpreadWithinLimit(spread), true);
  });

  it('accepts a narrower spread and rejects a wider spread', () => {
    const narrow = getLivePeSpread({ depth: { buy: [{ price: 100 }], sell: [{ price: 100.4 }] } });
    const wide = getLivePeSpread({ depth: { buy: [{ price: 100 }], sell: [{ price: 101 }] } });

    assert.equal(isLivePeSpreadWithinLimit(narrow), true);
    assert.equal(isLivePeSpreadWithinLimit(wide), false);
  });

  it('fails closed when depth or valid two-sided prices are unavailable', () => {
    assert.equal(getLivePeSpread({ ltp: 100 }), null);
    assert.equal(getLivePeSpread({ depth: { buy: [], sell: [{ price: 101 }] } }), null);
    assert.equal(getLivePeSpread({ depth: { buy: [{ price: 0 }], sell: [{ price: 101 }] } }), null);
    assert.equal(getLivePeSpread({ depth: { buy: [{ price: 102 }], sell: [{ price: 101 }] } }), null);
    assert.equal(isLivePeSpreadWithinLimit(null), false);
  });
});