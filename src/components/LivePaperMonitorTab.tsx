import { useState, useEffect, useRef } from 'react';
import {
  Activity,
  Shield,
  Play,
  Pause,
  RefreshCw,
  Download,
  AlertCircle,
  CheckCircle2,
  Key,
  Clock,
  TrendingDown,
  Lock
} from 'lucide-react';
import { formatExitTimeFromWaitMinutes } from '../data/candleData';
import { logAppAction } from '../utils/appLogger';

interface LiveRankedStock {
  rank: number;
  symbol: string;
  instrumentToken: string;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  ltp: number;
  gapPct: number;
  intradayChangePct: number;
}

interface LiveCandleBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface LivePeContract {
  symbol: string;
  token: string;
  strike: number;
  expiry: string;
  lotSize: number;
  ltp: number | null;
}

interface PaperTradeRecord {
  id: string;
  date: string;
  rank: number;
  underlyingSymbol: string;
  peSymbol: string;
  lotSize: number;
  entryTime: string;
  entryPrice: number;
  currentPrice: number;
  exitTime: string | null;
  exitPrice: number | null;
  waitMinutes: number;
  status: 'OPEN_PAPER' | 'CLOSED_PAPER';
  reason: string;
  pnl: number;
}

interface LivePaperMonitorTabProps {
  sessionToken: string | null;
  onSessionTokenChange: (token: string | null, maskedClient?: string) => void;
  waitMinutes: number;
  selectedRanks: number[];
  stockLotSizes: Record<string, number>;
}

export default function LivePaperMonitorTab({
  sessionToken,
  onSessionTokenChange,
  waitMinutes,
  selectedRanks,
  stockLotSizes
}: LivePaperMonitorTabProps) {
  const [envStatus, setEnvStatus] = useState<{
    envConfigured: boolean;
    hasEnvTotp: boolean;
    envClientCodeMasked: string;
    envApiType: 'typea' | 'typeb';
  } | null>(null);

  // Connection form state (in React memory only, never saved to localStorage)
  const [authMode, setAuthMode] = useState<'credentials' | 'token'>('credentials');
  const [apiType, setApiType] = useState<'typea' | 'typeb'>('typeb');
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

  // Live Market Scanner & Candles State
  const [isPolling, setIsPolling] = useState(false);
  const [pollLoading, setPollLoading] = useState(false);
  const [autoPaperTrade, setAutoPaperTrade] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [rankedStocks, setRankedStocks] = useState<LiveRankedStock[]>([]);
  const [inspectedSymbol, setInspectedSymbol] = useState<string>('');
  const [spotCandles, setSpotCandles] = useState<LiveCandleBar[]>([]);
  const [peContract, setPeContract] = useState<LivePeContract | null>(null);
  const [peCandles, setPeCandles] = useState<LiveCandleBar[]>([]);
  const [breakdownStatus, setBreakdownStatus] = useState<string>('Waiting for live 09:15–09:16 candle check');

  // Simulated Paper Trade Blotter (Zero real broker orders)
  const [paperTrades, setPaperTrades] = useState<PaperTradeRecord[]>(() => {
    const saved = localStorage.getItem('mstock_live_paper_trades');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return [];
      }
    }
    return [];
  });

  useEffect(() => {
    localStorage.setItem('mstock_live_paper_trades', JSON.stringify(paperTrades));
  }, [paperTrades]);

  const pollTimerRef = useRef<number | null>(null);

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
          envClientCodeMasked: data.envClientCodeMasked || '',
          envApiType: data.envApiType === 'typeb' ? 'typeb' : 'typea'
        });
        if (data.envApiType) setApiType(data.envApiType);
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
            ? { apiType }
            : {
                apiKey: apiKeyInput.trim() || undefined,
                clientCode: clientCodeInput.trim() || undefined,
                password: passwordInput.trim() || undefined,
                totpCode: /^\d{6}$/.test(totpInput.trim()) ? totpInput.trim() : undefined,
                totpSecret: !/^\d{6}$/.test(totpInput.trim()) && totpInput.trim() ? totpInput.trim() : undefined,
                apiType
              }
        )
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok) {
        setAuthError(json.error || 'MStock login failed.');
        setAuthLoading(false);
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
        setAuthLoading(false);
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
          apiType
        })
      });
      const json = await resp.json();
      if (!resp.ok || !json.ok || !json.sessionToken) {
        setAuthError(json.error || 'Failed to activate direct access token.');
        setAuthLoading(false);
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
    setIsPolling(false);
    if (sessionToken) {
      await fetch('/api/mstock/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${sessionToken}` }
      }).catch(() => {});
    }
    onSessionTokenChange(null);
    setRankedStocks([]);
    setSpotCandles([]);
    setPeCandles([]);
    setPeContract(null);
  };

  const fetchLiveMarketSnapshot = async (overrideSymbol?: string) => {
    if (!sessionToken) return;
    setPollLoading(true);
    setFeedError(null);
    try {
      const scanResp = await fetch('/api/mstock/nifty50-scan', {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      const scanJson = await scanResp.json();
      if (!scanResp.ok || !scanJson.ok) {
        const msg = scanJson.error || `MStock scan returned HTTP ${scanResp.status}.`;
        if (scanResp.status === 401) {
          setIsPolling(false);
          setAuthError(msg);
          onSessionTokenChange(null);
        } else {
          setFeedError(msg);
        }
        setPollLoading(false);
        return;
      }

      const ranked: LiveRankedStock[] = scanJson.ranked || [];
      setRankedStocks(ranked);
      setLastUpdated(new Date().toLocaleTimeString());

      const targetRank = selectedRanks[0] || 1;
      const defaultPick = ranked.find(s => s.rank === targetRank) || ranked[0];
      const activeSym = overrideSymbol || inspectedSymbol || defaultPick?.symbol || '';

      if (activeSym) {
        setInspectedSymbol(activeSym);
        const stockObj = ranked.find(s => s.symbol === activeSym);
        const candleParams = new URLSearchParams({
          symbol: activeSym,
          spotPrice: String(stockObj?.ltp || stockObj?.open || 0),
          spotToken: stockObj?.instrumentToken || ''
        });
        const cResp = await fetch(`/api/mstock/live-candles?${candleParams.toString()}`, {
          headers: { Authorization: `Bearer ${sessionToken}` }
        });
        const cJson = await cResp.json();
        if (!cResp.ok || !cJson.ok) {
          const msg = cJson.error || 'Could not fetch 1-minute candles for selected symbol.';
          if (cResp.status === 401) {
            setIsPolling(false);
            setAuthError(msg);
            onSessionTokenChange(null);
          } else {
            setFeedError(msg);
          }
          setPollLoading(false);
          return;
        }

        const fetchedSpotCandles: LiveCandleBar[] = cJson.spotCandles || [];
        const fetchedPeCandles: LiveCandleBar[] = cJson.peCandles || [];
        const fetchedPe: LivePeContract | null = cJson.peContract || null;

        setSpotCandles(fetchedSpotCandles);
        setPeCandles(fetchedPeCandles);
        setPeContract(fetchedPe);

        // Evaluate Breakdown Rule on today's first 1-minute candle (Low < Open)
        const firstCandle = fetchedSpotCandles[0];
        const livePePrice =
          fetchedPeCandles.length > 0
            ? fetchedPeCandles[fetchedPeCandles.length - 1].close
            : fetchedPe?.ltp ?? null;

        if (!firstCandle) {
          setBreakdownStatus('No 1-minute candles returned yet for today (market may be pre-open or closed).');
        } else {
          const isBreakdown = firstCandle.low < firstCandle.open;
          setBreakdownStatus(
            isBreakdown
              ? `Breakdown Triggered on ${activeSym}: 1st candle Low ₹${firstCandle.low.toFixed(2)} < Open ₹${firstCandle.open.toFixed(2)}`
              : `No Breakdown Yet on ${activeSym}: 1st candle Low ₹${firstCandle.low.toFixed(2)} >= Open ₹${firstCandle.open.toFixed(2)}`
          );
          logAppAction('LIVE_MONITOR', 'SNAPSHOT_EVALUATED', {
            symbol: activeSym,
            rank: stockObj?.rank,
            spotOpen: firstCandle.open,
            spotLow: firstCandle.low,
            isBreakdown,
            spotCandlesCount: fetchedSpotCandles.length,
            peSymbol: fetchedPe?.symbol || null,
            peLtp: livePePrice
          });

          // Update any open paper trades live mark-to-market & check configured waitMinutes exit (IST)
          const istDateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
          const istHHMM = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
          }).format(new Date());
          const todayStr = istDateStr;
          const configuredExitHHMM = formatExitTimeFromWaitMinutes(waitMinutes).slice(0, 5);

          setPaperTrades(prev => {
            let updated = prev.map(pt => {
              if (pt.status !== 'OPEN_PAPER') return pt;
              if (pt.underlyingSymbol === activeSym && livePePrice !== null) {
                const newPnl = Math.round(((livePePrice - pt.entryPrice) * pt.lotSize - 40) * 100) / 100;
                const isManual = pt.id.startsWith('PAPER_MAN_');
                let shouldClose = false;
                if (isManual) {
                  const tsMs = Number(pt.id.replace('PAPER_MAN_', '')) || 0;
                  shouldClose = tsMs > 0 && Date.now() - tsMs >= pt.waitMinutes * 60 * 1000;
                } else {
                  shouldClose = istHHMM >= configuredExitHHMM;
                }
                if (shouldClose) {
                  logAppAction('PAPER_TRADE', 'AUTO_PAPER_EXIT', {
                    tradeId: pt.id,
                    symbol: activeSym,
                    peSymbol: pt.peSymbol,
                    entryPrice: pt.entryPrice,
                    exitPrice: livePePrice,
                    waitMinutes,
                    netPnl: newPnl
                  });
                  return {
                    ...pt,
                    currentPrice: livePePrice,
                    exitPrice: livePePrice,
                    exitTime: new Date().toLocaleTimeString(),
                    status: 'CLOSED_PAPER' as const,
                    pnl: newPnl,
                    reason: `Configured ${waitMinutes}m Wait Rule reached (${configuredExitHHMM} IST). Paper exit @ ₹${livePePrice.toFixed(2)}.`
                  };
                }
                return { ...pt, currentPrice: livePePrice, pnl: newPnl };
              }
              return pt;
            });

            // Auto-open paper trade on live breakdown if enabled and not already taken today for this symbol
            if (
              autoPaperTrade &&
              isBreakdown &&
              fetchedPe &&
              livePePrice !== null &&
              stockObj &&
              selectedRanks.includes(stockObj.rank)
            ) {
              const alreadyExists = updated.some(
                pt => pt.date === todayStr && pt.underlyingSymbol === activeSym
              );
              if (!alreadyExists) {
                const lotSize = fetchedPe.lotSize || stockLotSizes[activeSym] || 1;
                logAppAction('PAPER_TRADE', 'AUTO_PAPER_ENTRY', {
                  symbol: activeSym,
                  rank: stockObj.rank,
                  peSymbol: fetchedPe.symbol,
                  lotSize,
                  entryPrice: livePePrice,
                  waitMinutes
                });
                updated = [
                  {
                    id: `PAPER_${todayStr}_${activeSym}`,
                    date: todayStr,
                    rank: stockObj.rank,
                    underlyingSymbol: activeSym,
                    peSymbol: fetchedPe.symbol,
                    lotSize,
                    entryTime: new Date().toLocaleTimeString(),
                    entryPrice: livePePrice,
                    currentPrice: livePePrice,
                    exitTime: null,
                    exitPrice: null,
                    waitMinutes,
                    status: 'OPEN_PAPER',
                    reason: `Auto Paper Entry: ${activeSym} (Rank #${stockObj.rank}, +${stockObj.gapPct}% gap) broke below Open ₹${firstCandle.open.toFixed(2)}.`,
                    pnl: -40
                  },
                  ...updated
                ];
              }
            }
            return updated;
          });
        }
      }
    } catch (err: any) {
      setFeedError(err?.message || 'Live feed request failed.');
    } finally {
      setPollLoading(false);
    }
  };

  useEffect(() => {
    if (isPolling && sessionToken) {
      fetchLiveMarketSnapshot();
      pollTimerRef.current = window.setInterval(() => {
        fetchLiveMarketSnapshot();
      }, 5000);
    } else if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [isPolling, sessionToken, inspectedSymbol, waitMinutes, autoPaperTrade]);

  const handleManualPaperEnter = () => {
    if (!inspectedSymbol || !peContract) return;
    const livePrice =
      peCandles.length > 0 ? peCandles[peCandles.length - 1].close : peContract.ltp;
    if (livePrice === null || livePrice <= 0) {
      setFeedError('Cannot enter manual paper trade: live PE option quote is unavailable.');
      return;
    }
    const stockObj = rankedStocks.find(s => s.symbol === inspectedSymbol);
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const lotSize = peContract.lotSize || stockLotSizes[inspectedSymbol] || 1;
    logAppAction('PAPER_TRADE', 'MANUAL_PAPER_ENTRY', {
      symbol: inspectedSymbol,
      rank: stockObj?.rank || 1,
      peSymbol: peContract.symbol,
      lotSize,
      entryPrice: livePrice,
      waitMinutes
    });
    setPaperTrades(prev => [
      {
        id: `PAPER_MAN_${Date.now()}`,
        date: todayStr,
        rank: stockObj?.rank || 1,
        underlyingSymbol: inspectedSymbol,
        peSymbol: peContract.symbol,
        lotSize,
        entryTime: new Date().toLocaleTimeString(),
        entryPrice: livePrice,
        currentPrice: livePrice,
        exitTime: null,
        exitPrice: null,
        waitMinutes,
        status: 'OPEN_PAPER',
        reason: `Manual Paper Entry at live MStock PE quote ₹${livePrice.toFixed(2)} (No real broker order).`,
        pnl: -40
      },
      ...prev
    ]);
  };

  const handleClosePaperTrade = (id: string) => {
    const target = paperTrades.find(pt => pt.id === id && pt.status === 'OPEN_PAPER');
    if (target) {
      logAppAction('PAPER_TRADE', 'MANUAL_PAPER_EXIT', {
        tradeId: target.id,
        symbol: target.underlyingSymbol,
        peSymbol: target.peSymbol,
        entryPrice: target.entryPrice,
        exitPrice: target.currentPrice,
        netPnl: target.pnl
      });
    }
    setPaperTrades(prev =>
      prev.map(pt =>
        pt.id === id && pt.status === 'OPEN_PAPER'
          ? {
              ...pt,
              status: 'CLOSED_PAPER',
              exitTime: new Date().toLocaleTimeString(),
              exitPrice: pt.currentPrice,
              reason: `Manual Paper Exit @ live PE quote ₹${pt.currentPrice.toFixed(2)}`
            }
          : pt
      )
    );
  };

  const exportPaperTradesCsv = () => {
    const headers = [
      'Paper_Trade_ID',
      'Date',
      'Gainer_Rank',
      'Underlying_Stock',
      'Traded_PE_Contract',
      'Lot_Size',
      'Entry_Time',
      'PE_Entry_Price',
      'Current_Or_Exit_Price',
      'Wait_Minutes',
      'Status',
      'Paper_Net_PnL',
      'Notes'
    ].join(',');
    const rows = paperTrades.map(pt =>
      [
        pt.id,
        pt.date,
        `#${pt.rank}`,
        pt.underlyingSymbol,
        pt.peSymbol,
        pt.lotSize,
        pt.entryTime,
        pt.entryPrice.toFixed(2),
        (pt.exitPrice ?? pt.currentPrice).toFixed(2),
        pt.waitMinutes,
        pt.status,
        pt.pnl.toFixed(2),
        `"${pt.reason.replace(/"/g, '""')}"`
      ].join(',')
    );
    const csvContent = 'data:text/csv;charset=utf-8,' + encodeURIComponent(headers + '\n' + rows.join('\n'));
    const link = document.createElement('a');
    link.setAttribute('href', csvContent);
    link.setAttribute('download', `mstock_live_paper_trades.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    logAppAction('EXPORT', 'PAPER_TRADES_CSV_DOWNLOADED', { rowCount: paperTrades.length });
  };

  return (
    <div className="space-y-6">
      {/* Header & Read-Only Guarantee Banner */}
      <div className="bg-slate-900/80 p-6 rounded-2xl border border-slate-800 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Activity className="w-5 h-5 text-emerald-400" />
            Live Market Paper Trading Monitor
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Streams real Nifty 50 opening gaps and 1-minute Stock &amp; ATM PE candles from MStock with simulated paper execution only.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="font-mono text-emerald-300 flex items-center gap-1.5">
            <Lock className="w-3.5 h-3.5" />
            Live Trading Blocked · Read-Only Paper Mode
          </span>
          {sessionToken && (
            <button
              onClick={handleDisconnect}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 hover:text-rose-300 text-slate-300 font-medium transition"
            >
              Disconnect ({maskedClient || 'Active'})
            </button>
          )}
        </div>
      </div>

      {/* Authentication / Session Connect Panel (shown when not yet authenticated) */}
      {!sessionToken && (
        <div className="bg-slate-900/80 p-6 rounded-2xl border border-slate-800 space-y-5 max-w-3xl">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Key className="w-4 h-4 text-cyan-400" />
                Connect Live MStock Read-Only Session
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Credentials stay on the server proxy and never call any order placement endpoint.
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-950 rounded-xl border border-slate-800 text-xs">
              <button
                onClick={() => setApiType('typeb')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                  apiType === 'typeb' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                Type B API (Default)
              </button>
              <button
                onClick={() => setApiType('typea')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition ${
                  apiType === 'typea' ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                Type A API
              </button>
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

          {/* Mode Toggle: Credentials Login vs Daily Access Token */}
          <div className="flex items-center gap-2 text-xs">
            <button
              onClick={() => setAuthMode('credentials')}
              className={`px-3 py-1.5 rounded-xl border font-medium transition ${
                authMode === 'credentials'
                  ? 'bg-slate-800 border-cyan-500/50 text-white'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              Login with API Key + Password / TOTP
            </button>
            <button
              onClick={() => setAuthMode('token')}
              className={`px-3 py-1.5 rounded-xl border font-medium transition ${
                authMode === 'token'
                  ? 'bg-slate-800 border-cyan-500/50 text-white'
                  : 'bg-slate-950 border-slate-800 text-slate-400'
              }`}
            >
              Paste Existing Daily Access Token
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
                {authLoading ? 'Authenticating with MStock...' : 'Authenticate Live Session'}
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
                Activate Live Read-Only Token
              </button>
            </div>
          )}

          {/* Step 2 OTP / TOTP Prompt */}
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
      )}

      {/* Active Live Session Dashboard */}
      {sessionToken && (
        <div className="space-y-6">
          {/* Live Control Bar */}
          <div className="bg-slate-900/80 p-5 rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => setIsPolling(!isPolling)}
                className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition ${
                  isPolling
                    ? 'bg-rose-500 hover:bg-rose-400 text-white'
                    : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                }`}
              >
                {isPolling ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
                {isPolling ? 'Pause Live 5s Poll' : 'Start Live Candle Poll'}
              </button>

              <button
                onClick={() => fetchLiveMarketSnapshot()}
                disabled={pollLoading}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${pollLoading ? 'animate-spin' : ''}`} />
                Fetch Live Snapshot Now
              </button>

              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={autoPaperTrade}
                  onChange={e => setAutoPaperTrade(e.target.checked)}
                  className="accent-emerald-500 rounded"
                />
                Auto Paper-Trade on 1st Candle Breakdown
              </label>
            </div>

            <div className="text-xs font-mono text-slate-400 flex flex-wrap items-center gap-3">
              <span>
                API: <strong className="text-cyan-300">{apiType === 'typeb' ? 'Type B' : 'Type A'}</strong>
              </span>
              <span>·</span>
              <span>
                Target Ranks: <strong className="text-cyan-300">{selectedRanks.map(r => `#${r}`).join(', ')}</strong>
              </span>
              <span>·</span>
              <span>
                Wait Exit: <strong className="text-emerald-400">{waitMinutes}m ({formatExitTimeFromWaitMinutes(waitMinutes).slice(0, 5)})</strong>
              </span>
              {lastUpdated && (
                <>
                  <span>·</span>
                  <span>Last Poll: <strong className="text-white">{lastUpdated}</strong></span>
                </>
              )}
            </div>
          </div>

          {feedError && (
            <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-xl text-xs text-amber-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-amber-400 mt-0.5 flex-shrink-0" />
              <div>
                <strong>MStock Live Feed Status:</strong> {feedError}
              </div>
            </div>
          )}

          {/* Breakdown Engine Signal Status */}
          <div className="bg-slate-900/80 p-4 rounded-xl border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-200">
              <TrendingDown className="w-4 h-4 text-cyan-400" />
              <span>{breakdownStatus}</span>
            </div>
            {peContract && (
              <div className="flex items-center gap-3 font-mono">
                <span className="text-cyan-300 font-bold">
                  ATM PE: {peContract.symbol} (LTP: {peContract.ltp !== null ? `₹${peContract.ltp.toFixed(2)}` : 'N/A'})
                </span>
                <button
                  onClick={handleManualPaperEnter}
                  className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-sans font-semibold transition"
                >
                  Simulate Paper Entry Now
                </button>
              </div>
            )}
          </div>

          {/* Grid: Nifty 50 Opening Gap Ranker + Live 1-Min Candle Tables */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Live Nifty 50 Top Gainers */}
            <div className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white">Live Nifty 50 Opening Gap Scanner</h3>
                  <p className="text-xs text-slate-400">Ranked by ((Open - PrevClose) / PrevClose) × 100</p>
                </div>
                <span className="text-xs font-mono text-slate-400">{rankedStocks.length} stocks</span>
              </div>
              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800 sticky top-0">
                      <th className="p-2.5">Rank</th>
                      <th className="p-2.5">Symbol</th>
                      <th className="p-2.5 text-right">PrevClose</th>
                      <th className="p-2.5 text-right">Open</th>
                      <th className="p-2.5 text-right">LTP</th>
                      <th className="p-2.5 text-right">Gap %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {rankedStocks.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="p-6 text-center font-sans text-slate-500">
                          Click <strong>Start Live Candle Poll</strong> or <strong>Fetch Live Snapshot Now</strong> to query MStock Nifty 50 quotes.
                        </td>
                      </tr>
                    ) : (
                      rankedStocks.slice(0, 15).map(s => {
                        const isTargetRank = selectedRanks.includes(s.rank);
                        const isInspected = s.symbol === inspectedSymbol;
                        return (
                          <tr
                            key={s.symbol}
                            onClick={() => fetchLiveMarketSnapshot(s.symbol)}
                            className={`cursor-pointer transition ${
                              isInspected
                                ? 'bg-cyan-500/15'
                                : isTargetRank
                                ? 'bg-emerald-500/5 hover:bg-slate-800/60'
                                : 'hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="p-2.5 font-bold text-cyan-300">#{s.rank}</td>
                            <td className="p-2.5 font-sans font-semibold text-white">{s.symbol}</td>
                            <td className="p-2.5 text-right text-slate-400">₹{s.prevClose.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-slate-200">₹{s.open.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-white font-bold">₹{s.ltp.toFixed(2)}</td>
                            <td className={`p-2.5 text-right font-bold ${s.gapPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {s.gapPct >= 0 ? '+' : ''}{s.gapPct.toFixed(2)}%
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Live 1-Minute Candles (Spot + ATM PE) */}
            <div className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-800 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-white">
                    Live 1-Minute Candles {inspectedSymbol ? `(${inspectedSymbol})` : ''}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {peContract ? `Paired with ${peContract.symbol} (Lot ${peContract.lotSize})` : 'Select a stock on the left to load live 1-min candles'}
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-400">{spotCandles.length} bars</span>
              </div>
              <div className="overflow-x-auto max-h-80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800 sticky top-0">
                      <th className="p-2.5">Candle Time</th>
                      <th className="p-2.5 text-right">Spot Open</th>
                      <th className="p-2.5 text-right">Spot Low</th>
                      <th className="p-2.5 text-right">Spot Close</th>
                      <th className="p-2.5 text-right">PE Close</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                    {spotCandles.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center font-sans text-slate-500">
                          No live 1-minute bars received yet.
                        </td>
                      </tr>
                    ) : (
                      spotCandles.slice(-20).reverse().map((bar, idx) => {
                        const matchedPe = peCandles.find(p => p.time === bar.time);
                        return (
                          <tr key={idx} className="hover:bg-slate-800/40">
                            <td className="p-2.5 text-slate-300">{bar.time.replace('T', ' ').slice(0, 19)}</td>
                            <td className="p-2.5 text-right text-slate-200">₹{bar.open.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-rose-300">₹{bar.low.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-white font-bold">₹{bar.close.toFixed(2)}</td>
                            <td className="p-2.5 text-right text-cyan-300 font-bold">
                              {matchedPe ? `₹${matchedPe.close.toFixed(2)}` : '—'}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Paper Trade Blotter */}
          <div className="bg-slate-900/80 rounded-2xl border border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-emerald-400" />
                  Simulated Paper Trade Log ({paperTrades.length})
                </h3>
                <p className="text-xs text-slate-400">
                  Simulated fills evaluated purely on live MStock quotes — live broker trading is blocked (HTTP 403 enforced).
                </p>
              </div>
              <div className="flex items-center gap-2">
                {paperTrades.length > 0 && (
                  <>
                    <button
                      onClick={() => setPaperTrades([])}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs transition"
                    >
                      Clear Log
                    </button>
                    <button
                      onClick={exportPaperTradesCsv}
                      className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 transition"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download Paper CSV
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
                    <th className="p-3">Date / Time</th>
                    <th className="p-3">Rank</th>
                    <th className="p-3">Stock &amp; Paper PE</th>
                    <th className="p-3 text-right">Entry ₹</th>
                    <th className="p-3 text-right">LTP / Exit ₹</th>
                    <th className="p-3 text-center">Status</th>
                    <th className="p-3 text-right">Paper Net P&amp;L</th>
                    <th className="p-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {paperTrades.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center font-sans text-slate-500">
                        No paper trades logged yet. Start live polling during NSE market hours (`09:15–10:00 AM IST`) to trigger simulated entries automatically.
                      </td>
                    </tr>
                  ) : (
                    paperTrades.map(pt => (
                      <tr key={pt.id} className="hover:bg-slate-800/40">
                        <td className="p-3 text-slate-300">
                          <div>{pt.date}</div>
                          <div className="text-[10px] text-slate-500">{pt.entryTime}</div>
                        </td>
                        <td className="p-3 text-cyan-300 font-bold">#{pt.rank}</td>
                        <td className="p-3 font-sans">
                          <div className="font-semibold text-white">{pt.peSymbol}</div>
                          <div className="text-[11px] text-slate-400">{pt.underlyingSymbol} · Lot {pt.lotSize}</div>
                        </td>
                        <td className="p-3 text-right text-slate-200">₹{pt.entryPrice.toFixed(2)}</td>
                        <td className="p-3 text-right text-white font-bold">
                          ₹{(pt.exitPrice ?? pt.currentPrice).toFixed(2)}
                        </td>
                        <td className="p-3 text-center font-sans">
                          <span className={pt.status === 'OPEN_PAPER' ? 'text-amber-300 font-semibold' : 'text-slate-400'}>
                            {pt.status === 'OPEN_PAPER' ? `Open (${pt.waitMinutes}m Rule)` : 'Closed (Paper)'}
                          </span>
                        </td>
                        <td className={`p-3 text-right font-bold ${pt.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pt.pnl >= 0 ? '+' : ''}₹{pt.pnl.toFixed(2)}
                        </td>
                        <td className="p-3 text-center font-sans">
                          {pt.status === 'OPEN_PAPER' ? (
                            <button
                              onClick={() => handleClosePaperTrade(pt.id)}
                              className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-[11px] font-semibold"
                            >
                              Square Off (Paper)
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-500 flex items-center justify-center gap-1">
                              <Clock className="w-3 h-3" /> {pt.exitTime}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
