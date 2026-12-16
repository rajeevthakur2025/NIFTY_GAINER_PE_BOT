import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getMStockTypeBExchangeCode } from '../src/utils/mstockExchange.ts';

describe('MStock Type B REST exchange codes', () => {
  it('maps supported exchange names to the provider codes', () => {
    assert.equal(getMStockTypeBExchangeCode('NSE'), '1');
    assert.equal(getMStockTypeBExchangeCode('NFO'), '2');
    assert.equal(getMStockTypeBExchangeCode('CDS'), '3');
    assert.equal(getMStockTypeBExchangeCode('BSE'), '4');
    assert.equal(getMStockTypeBExchangeCode('BFO'), '5');
  });

  it('normalizes exchange-name case and whitespace', () => {
    assert.equal(getMStockTypeBExchangeCode(' nse '), '1');
  });

  it('rejects unknown exchanges instead of sending invalid request parameters', () => {
    assert.throws(() => getMStockTypeBExchangeCode('UNKNOWN'), /Unsupported MStock Type B exchange/);
  });
});