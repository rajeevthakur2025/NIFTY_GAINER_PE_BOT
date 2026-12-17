import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const serverSource = fs.readFileSync(path.resolve('server.ts'), 'utf8');
const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
const liveMonitorSource = fs.readFileSync(path.resolve('src/components/LivePaperMonitorTab.tsx'), 'utf8');

describe('MStock environment-only authentication contract', () => {
  it('uses only server environment values for login and requires non-interactive TOTP completion', () => {
    const loginStart = serverSource.indexOf("app.post('/api/mstock/login'");
    const loginEnd = serverSource.indexOf("app.post('/api/mstock/logout'", loginStart);
    assert.ok(loginStart >= 0 && loginEnd > loginStart, 'MStock login route should exist');
    const loginRoute = serverSource.slice(loginStart, loginEnd);

    assert.match(loginRoute, /const \{ apiKey, clientCode, password, totpSecret, apiType \} = env;/);
    assert.doesNotMatch(loginRoute, /req\.body/);
    assert.match(loginRoute, /apiType === 'typeb' && !totpSecret/);
    assert.match(loginRoute, /MSTOCK_TOTP_SECRET/);
    assert.doesNotMatch(serverSource, /app\.post\('\/api\/mstock\/(?:verify-otp|session-token)'/);
  });

  it('keeps the header connection button without exposing a popup or credential form', () => {
    assert.match(appSource, /onClick=\{connectMStockFromEnv\}/);
    assert.doesNotMatch(appSource, /MStockConnectPanel|isMStockConnectOpen|mstock-connect-dialog/);
    assert.doesNotMatch(liveMonitorSource, /apiKeyInput|passwordInput|totpInput|directAccessToken|verify-otp|session-token/);
    assert.match(liveMonitorSource, /Use the MStock button in the header/);
  });
});