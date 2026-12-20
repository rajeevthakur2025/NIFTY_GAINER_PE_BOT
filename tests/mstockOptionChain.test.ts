import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMStockOptionChainMasterRequest,
  buildMStockOptionChainRequest,
  parseMStockOptionChainExpiries,
  selectMStockOptionChainRows,
  type MStockOptionChainInstrument
} from '../src/utils/mstockOptionChain.ts';

const now = Date.parse('2026-12-01T05:00:00.000Z');
const expiry = Math.floor(Date.parse('2026-12-31T10:00:00.000Z') / 1000);

describe('MStock option chain contracts', () => {
  it('builds a fixed read-only chain endpoint from validated numeric inputs', () => {
    assert.deepEqual(buildMStockOptionChainMasterRequest(), {
      method: 'GET',
      path: '/openapi/typeb/getoptionchainmaster/2'
    });
    assert.deepEqual(buildMStockOptionChainRequest(expiry, '26000'), {
      method: 'GET',
      path: `/openapi/typeb/GetOptionChain/2/${expiry}/26000`
    });
    assert.throws(() => buildMStockOptionChainRequest(expiry, '26000/../orders'), /valid underlying token/);
    assert.throws(() => buildMStockOptionChainRequest(-1, '26000'), /valid option expiry/);
  });

  it('resolves future expiries only for the selected underlying token from the option master', () => {
    const master = {
      status: true,
      data: {
        dctExp: { '2': Math.floor(now / 1000) - 86_400, '8': expiry, '9': expiry + 86_400 },
        OPTIDX: ['NIFTY,26000,8,2,9', 'BANKNIFTY,26009,2'],
        OFSTK: ['ACC,22,8', 'RELIANCE,2885,9']
      }
    };

    assert.deepEqual(parseMStockOptionChainExpiries(master, '26000', now), [
      { epoch: expiry, date: '2026-12-31' },
      { epoch: expiry + 86_400, date: '2027-01-01' }
    ]);
    assert.deepEqual(parseMStockOptionChainExpiries(master, '22', now), [
      { epoch: expiry, date: '2026-12-31' }
    ]);
    assert.deepEqual(parseMStockOptionChainExpiries(master, '999', now), []);
    assert.deepEqual(parseMStockOptionChainExpiries({ data: { dctExp: {}, OPTIDX: [['NIFTY', '26000', '8']] } }, '26000', now), []);
    assert.deepEqual(parseMStockOptionChainExpiries(master, 'not-a-token', now), []);
    assert.deepEqual(parseMStockOptionChainExpiries(null, '26000', now), []);
  });

  it('normalizes provider chain legs, joins quote fields, and selects the nearest strikes around spot', () => {
    const instruments: MStockOptionChainInstrument[] = [
      { token: '1001', symbol: 'NIFTY26DEC26000CE', name: 'NIFTY', expiry: '31Dec2026', strike: 2600000, lotSize: 75, instrumentType: 'OPTIDX', exchange: 'NFO' },
      { token: '1002', symbol: 'NIFTY26DEC26000PE', name: 'NIFTY', expiry: '31Dec2026', strike: 2600000, lotSize: 75, instrumentType: 'OPTIDX', exchange: 'NFO' },
      { token: '1003', symbol: 'NIFTY26DEC25900CE', name: 'NIFTY', expiry: '31Dec2026', strike: 2590000, lotSize: 75, instrumentType: 'OPTIDX', exchange: 'NFO' },
      { token: '1004', symbol: 'NIFTY26DEC26100PE', name: 'NIFTY', expiry: '31Dec2026', strike: 2610000, lotSize: 75, instrumentType: 'OPTIDX', exchange: 'NFO' },
      { token: '9001', symbol: 'RELIANCE26DEC26000CE', name: 'RELIANCE', expiry: '31Dec2026', strike: 2600000, lotSize: 250, instrumentType: 'OPTSTK', exchange: 'NFO' }
    ];
    const response = {
      contractModel: { sym: 'NIFTY', exid: 2, ultk: 26000, exp: expiry },
      call: ['1003,2590000,0', '1001,2600000,0', 'bad,2600000,0'],
      put: ['1002,2600000,0', '1004,2610000,0']
    };
    const quotes = [
      { symboltoken: '1001', ltp: 120.5, oi: 125000, volume: 24000 },
      { symboltoken: '1002', last_price: 112.25, open_interest: 98000, volume: 21000 }
    ];

    const rows = selectMStockOptionChainRows(response, 26000, 'NIFTY', instruments, quotes, '2026-12-31', 3);

    assert.deepEqual(rows.map(row => row.strike), [25900, 26000, 26100]);
    assert.equal(rows[1].call?.symbol, 'NIFTY26DEC26000CE');
    assert.equal(rows[1].call?.ltp, 120.5);
    assert.equal(rows[1].call?.openInterest, 125000);
    assert.equal(rows[1].put?.ltp, 112.25);
    assert.equal(rows[1].put?.openInterest, 98000);
    assert.equal(rows[0].call?.lotSize, 75);
    assert.equal(rows[0].put, null);
  });

  it('filters malformed, wrong-exchange, and different-expiry contracts', () => {
    const instruments: MStockOptionChainInstrument[] = [
      { token: '1001', symbol: 'NIFTY26DEC26000CE', name: 'NIFTY', expiry: '31Dec2026', strike: 2600000, lotSize: 75, instrumentType: 'OPTIDX', exchange: 'NFO' },
      { token: '1002', symbol: 'NIFTY30JAN26000PE', name: 'NIFTY', expiry: '30Jan2027', strike: 2600000, lotSize: 75, instrumentType: 'OPTIDX', exchange: 'NFO' },
      { token: '1003', symbol: 'OTHER26DEC26000CE', name: 'OTHER', expiry: '31Dec2026', strike: 2600000, lotSize: 75, instrumentType: 'OPTIDX', exchange: 'NFO' },
      { token: '1004', symbol: 'NIFTY26DEC26000PE', name: 'NIFTY', expiry: '31Dec2026', strike: 2600000, lotSize: 75, instrumentType: 'OPTIDX', exchange: 'BFO' }
    ];

    const rows = selectMStockOptionChainRows({
      call: ['1001,2600000,0', '1003,2600000,0', 'bad,2600000,0'],
      put: ['1002,2600000,0', '1004,2600000,0']
    }, 26000, 'NIFTY', instruments, [], '2026-12-31', 21);

    assert.equal(rows.length, 1);
    assert.equal(rows[0].call?.token, '1001');
    assert.equal(rows[0].put, null);
    assert.deepEqual(selectMStockOptionChainRows({ call: 'invalid' }, 26000, 'NIFTY', [], [], '2026-12-31'), []);
    assert.deepEqual(selectMStockOptionChainRows({ call: [] }, 0, 'NIFTY', [], [], '2026-12-31'), []);
  });
});