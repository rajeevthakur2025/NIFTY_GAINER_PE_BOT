import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildOraclePoolOptions,
  loadOracleConfigFromEnv
} from '../src/db/oracleLakehouseDb.ts';

const baseConfig = {
  user: 'db-user',
  password: 'db-password',
  connectString: '(description=...)'
};

describe('Oracle TLS and mTLS configuration', () => {
  it('creates a walletless TLS pool when TLS is selected', () => {
    const config = loadOracleConfigFromEnv({
      ...baseConfig,
      connectionMode: 'tls',
      walletDir: 'Wallet_PROD1TRADEBOT',
      walletPassword: 'wallet-password'
    });

    const options = buildOraclePoolOptions(config);
    assert.equal(config.connectionMode, 'tls');
    assert.equal(options.connectString, baseConfig.connectString);
    assert.equal('walletLocation' in options, false);
    assert.equal('walletPassword' in options, false);
  });

  it('includes wallet options only for mTLS and resolves the wallet path', () => {
    const config = loadOracleConfigFromEnv({
      ...baseConfig,
      connectionMode: 'mtls',
      walletDir: 'Wallet_PROD1TRADEBOT',
      walletPassword: 'wallet-password'
    });

    const options = buildOraclePoolOptions(config);
    assert.equal(config.connectionMode, 'mtls');
    assert.equal(options.configDir, config.walletDir);
    assert.equal(options.walletLocation, config.walletDir);
    assert.equal(options.walletPassword, 'wallet-password');
  });

  it('rejects mTLS when wallet settings are missing', () => {
    assert.throws(
      () => loadOracleConfigFromEnv({
        ...baseConfig,
        connectionMode: 'mtls',
        walletDir: '',
        walletPassword: ''
      }),
      /mTLS requires ORACLE_WALLET_DIR and ORACLE_WALLET_PASSWORD/
    );
  });

  it('rejects unsupported connection modes', () => {
    assert.throws(
      () => loadOracleConfigFromEnv({
        ...baseConfig,
        connectionMode: 'invalid' as 'tls'
      }),
      /Oracle connection mode must be "tls" or "mtls"/
    );
  });
});