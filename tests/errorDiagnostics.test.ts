import assert from 'node:assert/strict';
import test from 'node:test';
import { getErrorDiagnostics } from '../src/utils/errorDiagnostics.ts';

test('network error diagnostics retain nested fetch cause and connection details', () => {
  const cause = Object.assign(new Error('getaddrinfo ENOTFOUND api.mstock.trade'), {
    code: 'ENOTFOUND',
    syscall: 'getaddrinfo',
    hostname: 'api.mstock.trade'
  });
  const error = Object.assign(new TypeError('fetch failed'), { cause });

  assert.deepEqual(getErrorDiagnostics(error), {
    errorName: 'TypeError',
    errorMessage: 'fetch failed',
    errorCauses: [{
      name: 'Error',
      message: 'getaddrinfo ENOTFOUND api.mstock.trade',
      code: 'ENOTFOUND',
      syscall: 'getaddrinfo',
      hostname: 'api.mstock.trade'
    }]
  });
});

test('error diagnostics redact authorization-like values and cap long messages', () => {
  const diagnostics = getErrorDiagnostics(new Error('request failed authorization=secret-value Bearer private-value'));

  assert.equal(diagnostics.errorMessage, 'request failed authorization=[REDACTED] Bearer [REDACTED]');
  assert.equal(getErrorDiagnostics(new Error('x'.repeat(900))).errorMessage.length, 815);
});