import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Key, Lock } from 'lucide-react';

interface MStockConnectPanelProps {
  sessionToken: string | null;
  onSessionTokenChange: (token: string | null, maskedClient?: string) => void;
}

export default function MStockConnectPanel({
  sessionToken,
  onSessionTokenChange
}: MStockConnectPanelProps) {
  const [envStatus, setEnvStatus] = useState<{
    envConfigured: boolean;
    hasEnvTotp: boolean;
    envClientCodeMasked: string;
  } | null>(null);

  const [authMode, setAuthMode] = useState<'credentials' | 'token'>('credentials');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [clientCodeInput, setClientCodeInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [totpInput, setTotpInput] = useState('');
  const [directAccessToken, setDirectAccessToken] = useState('');

  const [pendingSessionToken, setPendingSessionToken] = useState<string | null>(null);
  const [otpPromptMessage, setOtpPromptMessage] = useState<string | null>(null);
  const [otpInput, setOtpInput] = useState('');
  const [otpMode, setOtpMode] = useState<'otp' | 'totp'>('otp');

  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [maskedClient, setMaskedClient] = useState('');

  const checkServerStatus = async () => {
    try {
      const headers: Record<string, string> = {};
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const resp = await fetch('/api/mstock/status', { headers });
      const data = await resp.json();
      if (data?.ok) {
        setEnvStatus({
          envConfigured: Boolean(data.envConfigured),
          hasEnvTotp: Boolean(data.hasEnvTotp),
          envClientCodeMasked: data.envClientCodeMasked || ''
        });
        if (data.sessionClientCodeMasked) setMaskedClient(data.sessionClientCodeMasked);
      }
    } catch {
      // Server status check failed silently
    }
  };

  useEffect(() => {
    checkServerStatus();
  }, [sessionToken]);

  const handleLogin = async (useEnvOnly = false) => {
    setAuthLoading(true);
    setAuthError(null);
    setOtpPromptMessage(null);
    try {
      const resp = await fetch('/api/mstock/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          useEnvOnly
            ? { apiType: 'typeb' }
            : {
                apiKey: apiKeyInput.trim() || undefined,
                clientCode: clientCodeInput.trim() || undefined,
                password: passwordInput.trim() || undefined,
                totpCode: /^\d{6}$/.test(totpInput.trim()) ? totpInput.trim() : undefined,
                totpSecret: !/^\d{6}$/.test(totpInput.trim()) && totpInput.trim() ? totpInput.trim() : undefined,
                apiType: 'typeb'
              }
        )
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok) {
        setAuthError(json.error || 'MStock login failed.');
        return;
      }

      if (json.authenticated && json.sessionToken) {
        onSessionTokenChange(json.sessionToken, json.clientCodeMasked);
        setMaskedClient(json.clientCodeMasked || '');
        setPendingSessionToken(null);
      } else if (json.requiresOtp && json.sessionToken) {
        setPendingSessionToken(json.sessionToken);
        setOtpPromptMessage(json.message || 'Enter your 6-digit OTP or TOTP code to finish connecting.');
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Unable to connect to local MStock proxy.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!pendingSessionToken || !otpInput.trim()) return;
    setAuthLoading(true);
    setAuthError(null);
    try {
      const resp = await fetch('/api/mstock/verify-otp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pendingSessionToken}`
        },
        body: JSON.stringify({ otpCode: otpInput.trim(), mode: otpMode })
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok || !json.authenticated) {
        setAuthError(json.error || 'OTP/TOTP verification failed.');
        return;
      }
      onSessionTokenChange(json.sessionToken, json.clientCodeMasked);
      setMaskedClient(json.clientCodeMasked || '');
      setPendingSessionToken(null);
      setOtpPromptMessage(null);
      setOtpInput('');
    } catch (err: any) {
      setAuthError(err?.message || 'Verification failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleDirectTokenConnect = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const resp = await fetch('/api/mstock/session-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: apiKeyInput.trim() || undefined,
          accessToken: directAccessToken.trim().replace(/^Bearer\s+/i, ''),
          clientCode: clientCodeInput.trim() || undefined,
          apiType: 'typeb'
        })
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok || !json.sessionToken) {
        setAuthError(json.error || 'Failed to activate direct access token.');
        return;
      }
      onSessionTokenChange(json.sessionToken, json.clientCodeMasked);
      setMaskedClient(json.clientCodeMasked || '');
      setDirectAccessToken('');
    } catch (err: any) {
      setAuthError(err?.message || 'Failed to save session token.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleDisconnect = async () => {
    setAuthError(null);
    const hasUnresolvedAppPosition = localStorage.getItem('mstock_unresolved_positions') === 'true';
    if (hasUnresolvedAppPosition && !window.confirm('The app reports an unresolved paper/live position. Disconnecting can stop live exit management and pauses paper monitoring. Confirm it is closed or that you are taking over monitoring before disconnecting.')) return;
    if (sessionToken) {
      try {
        let response = await fetch('/api/mstock/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmPositionHandoff: hasUnresolvedAppPosition })
        });
        if (response.status === 409) {
          const warning = await response.json();
          if (!window.confirm(warning.error || 'An unresolved live position exists. Confirm you have taken over monitoring before disconnecting.')) return;
          response = await fetch('/api/mstock/logout', {
            method: 'POST',
            headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirmPositionHandoff: true })
          });
        }
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          setAuthError(result.error || 'Could not disconnect the MStock session.');
          return;
        }
      } catch (error: any) {
        setAuthError(error?.message || 'Could not disconnect the MStock session.');
        return;
      }
    }
    onSessionTokenChange(null);
  };

  if (sessionToken) {
    return (
      <div className="bg-emerald-500/10 border border-emerald-500/30 p-5 rounded-2xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <div className="text-sm font-bold text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            MStock Session Active ({maskedClient || 'Connected'})
          </div>
          <p className="text-xs text-emerald-200/80 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" />
            Shared across the app. Live orders are only available through the separately gated Live Monitor strategy when server and Type B session requirements are met.
          </p>
          {authError && <p role="alert" className="text-xs text-rose-300">{authError}</p>}
        </div>
        <button
          onClick={handleDisconnect}
          className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-rose-500/20 hover:text-rose-300 text-slate-200 text-xs font-semibold border border-slate-700 transition whitespace-nowrap"
        >
          Disconnect Session
        </button>
      </div>
    );
  }

  return (
    <div className="bg-slate-900/80 p-6 rounded-3xl border border-slate-800 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Key className="w-4 h-4 text-cyan-400" />
            Connect MStock Session
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Connect once for market data across tabs. Live orders, if enabled, are limited to the separately gated Live Monitor strategy route.
          </p>
        </div>

        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs font-semibold text-cyan-200">
          MStock Type B API
        </div>
      </div>

      {envStatus?.envConfigured && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 p-4 rounded-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
          <div className="text-emerald-200 space-y-0.5">
            <div className="font-bold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Server .env MStock Credentials Detected ({envStatus.envClientCodeMasked})
            </div>
            <p className="text-emerald-300/80">
              {envStatus.hasEnvTotp
                ? 'TOTP secret found in server .env — connect automatically without exposing keys to browser storage.'
                : 'Click Connect to authenticate via server proxy (enter OTP if prompted).'}
            </p>
          </div>
          <button
            onClick={() => handleLogin(true)}
            disabled={authLoading}
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold whitespace-nowrap disabled:opacity-50"
          >
            {authLoading ? 'Connecting...' : 'Connect Using .env'}
          </button>
        </div>
      )}

      <div role="group" aria-label="MStock authentication method" className="flex flex-wrap items-center gap-2 text-xs">
        <button
          onClick={() => setAuthMode('credentials')}
          aria-pressed={authMode === 'credentials'}
          className={`px-3 py-1.5 rounded-xl border font-medium transition ${
            authMode === 'credentials'
              ? 'bg-slate-800 border-cyan-500/50 text-white'
              : 'bg-slate-950 border-slate-800 text-slate-400'
          }`}
        >
          Credentials + OTP/TOTP
        </button>
        <button
          onClick={() => setAuthMode('token')}
          aria-pressed={authMode === 'token'}
          className={`px-3 py-1.5 rounded-xl border font-medium transition ${
            authMode === 'token'
              ? 'bg-slate-800 border-cyan-500/50 text-white'
              : 'bg-slate-950 border-slate-800 text-slate-400'
          }`}
        >
          Existing access token
        </button>
      </div>

      {authMode === 'credentials' && !pendingSessionToken && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="text-slate-400 block mb-1">API Key (leave blank if in .env)</label>
              <input
                type="password"
                value={apiKeyInput}
                onChange={e => setApiKeyInput(e.target.value)}
                placeholder={envStatus?.envConfigured ? 'Using .env value' : 'Enter MStock API Key'}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Client Code / User ID</label>
              <input
                type="text"
                value={clientCodeInput}
                onChange={e => setClientCodeInput(e.target.value)}
                placeholder={envStatus?.envClientCodeMasked || 'Enter Client Code'}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Password / PIN</label>
              <input
                type="password"
                value={passwordInput}
                onChange={e => setPasswordInput(e.target.value)}
                placeholder={envStatus?.envConfigured ? 'Using .env value' : 'Enter Password'}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">6-Digit TOTP Code or TOTP Secret</label>
              <input
                type="password"
                value={totpInput}
                onChange={e => setTotpInput(e.target.value)}
                placeholder="Optional if using SMS OTP or .env TOTP"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-200 font-mono"
              />
            </div>
          </div>
          <button
            onClick={() => handleLogin(false)}
            disabled={authLoading}
            className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold rounded-xl text-xs transition disabled:opacity-50"
          >
            {authLoading ? 'Connecting...' : 'Connect MStock session'}
          </button>
        </div>
      )}

      {authMode === 'token' && (
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-slate-400 block mb-1">API Key (optional if in .env)</label>
              <input
                type="password"
                value={apiKeyInput}
                onChange={e => setApiKeyInput(e.target.value)}
                placeholder={envStatus?.envConfigured ? 'Using .env value' : 'MStock API Key'}
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-200 font-mono"
              />
            </div>
            <div>
              <label className="text-slate-400 block mb-1">Daily MStock Access / JWT Token</label>
              <input
                type="password"
                value={directAccessToken}
                onChange={e => setDirectAccessToken(e.target.value)}
                placeholder="Paste daily access_token"
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-slate-200 font-mono"
              />
            </div>
          </div>
          <button
            onClick={handleDirectTokenConnect}
            disabled={authLoading || !directAccessToken.trim()}
            className="px-5 py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-xl text-xs transition disabled:opacity-50"
          >
            Connect with access token
          </button>
        </div>
      )}

      {pendingSessionToken && (
        <div className="bg-slate-950 p-4 rounded-xl border border-cyan-500/40 space-y-3 text-xs">
          <p className="text-cyan-200 font-medium">{otpPromptMessage}</p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={otpMode}
              onChange={e => setOtpMode(e.target.value === 'totp' ? 'totp' : 'otp')}
              className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-slate-200"
            >
              <option value="otp">SMS / Email OTP</option>
              <option value="totp">Authenticator TOTP</option>
            </select>
            <input
              type="text"
              value={otpInput}
              onChange={e => setOtpInput(e.target.value)}
              placeholder="Enter 6-digit code"
              className="bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white font-mono w-44"
            />
            <button
              onClick={handleVerifyOtp}
              disabled={authLoading || !otpInput.trim()}
              className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold disabled:opacity-50"
            >
              Verify &amp; Start
            </button>
            <button
              onClick={() => {
                setPendingSessionToken(null);
                setOtpPromptMessage(null);
              }}
              className="px-3 py-2 rounded-lg bg-slate-800 text-slate-300"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {authError && (
        <div className="bg-rose-500/10 border border-rose-500/30 p-3.5 rounded-xl text-xs text-rose-300 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 text-rose-400 mt-0.5 flex-shrink-0" />
          <span>{authError}</span>
        </div>
      )}
    </div>
  );
}
