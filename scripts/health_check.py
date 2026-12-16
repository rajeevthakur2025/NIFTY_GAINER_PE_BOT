#!/usr/bin/env python3
"""
MStock Connection Health Check
Verifies API connectivity and data availability using env credentials.
"""
import os
import sys
import asyncio
import json
from pathlib import Path
from datetime import datetime, timedelta

# Load .env
def load_env():
    env_path = Path(__file__).parent.parent / '.env'
    if env_path.exists():
        for line in env_path.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith('#') and '=' in line:
                k, v = line.split('=', 1)
                os.environ.setdefault(k.strip(), v.strip())

load_env()

try:
    import httpx
except ImportError:
    print("[X] httpx not installed. Run: pip install httpx")
    sys.exit(1)


class MStockHealthCheck:
    BASE_URL = "https://api.mstock.trade"

    def __init__(self):
        self.api_key = os.getenv('MSTOCK_API_KEY')
        self.user_id = os.getenv('MSTOCK_USER_ID')
        self.password = os.getenv('MSTOCK_PASSWORD')
        self.totp_secret = os.getenv('MSTOCK_TOTP_SECRET')
        self.access_token = None
        self.client = None

    async def __aenter__(self):
        self.client = httpx.AsyncClient(timeout=30.0)
        return self

    async def __aexit__(self, *args):
        if self.client:
            await self.client.aclose()

    def _headers(self, auth=True):
        h = {'Content-Type': 'application/json', 'Accept': 'application/json'}
        if auth and self.access_token:
            h['Authorization'] = f'Bearer {self.access_token}'
        if self.api_key:
            h['X-MStock-API-Key'] = self.api_key
        return h

    async def login(self):
        """Authenticate with MStock API."""
        if not all([self.user_id, self.password]):
            return False, "Missing MSTOCK_USER_ID or MSTOCK_PASSWORD"

        # Step 1: Get login OTP / session
        url = f"{self.BASE_URL}/openapi/auth/login"
        payload = {
            "userId": self.user_id,
            "password": self.password
        }
        if self.totp_secret:
            import pyotp
            payload["totp"] = pyotp.TOTP(self.totp_secret).now()

        try:
            resp = await self.client.post(url, json=payload, headers=self._headers(auth=False))
            if resp.status_code == 200:
                data = resp.json()
                self.access_token = data.get('data', {}).get('accessToken')
                return bool(self.access_token), "Login successful" if self.access_token else "No token in response"
            else:
                return False, f"Login failed: {resp.status_code} - {resp.text}"
        except Exception as e:
            return False, f"Login error: {e}"

    def _validate_data(self, data, path):
        """Check if data exists at path and is not null/empty."""
        keys = path.split('.')
        current = data
        for k in keys:
            if isinstance(current, dict):
                current = current.get(k)
            else:
                return False, f"Path {path}: not a dict at {k}"
            if current is None:
                return False, f"Path {path}: null at {k}"
        if isinstance(current, list) and len(current) == 0:
            return False, f"Path {path}: empty list"
        if isinstance(current, dict) and len(current) == 0:
            return False, f"Path {path}: empty dict"
        return True, f"Path {path}: OK ({type(current).__name__})"

    async def check_quote(self, symbol="NIFTY"):
        """Fetch a snapshot quote - validate data not null."""
        if not self.access_token:
            return False, "Not authenticated"

        url = f"{self.BASE_URL}/openapi/market/quote"
        params = {"symbol": symbol, "exchange": "NSE"}

        try:
            resp = await self.client.get(url, params=params, headers=self._headers())
            if resp.status_code != 200:
                return False, f"HTTP {resp.status_code}: {resp.text}"

            data = resp.json()
            # Check status field
            if not data.get('status', True):  # default true if not present
                return False, f"API status false: {data.get('message', 'unknown')}"

            # Validate data exists and not null
            ok, msg = self._validate_data(data, 'data.lastPrice')
            if not ok:
                return False, f"Quote data invalid: {msg}"

            quote = data.get('data', {})
            return True, f"Quote: {quote.get('lastPrice')}, Vol: {quote.get('volume')}"
        except Exception as e:
            return False, f"Quote error: {e}"

    async def _get_symbol_token(self, symbol="NIFTY"):
        """Fetch symbol token for a given symbol."""
        url = f"{self.BASE_URL}/openapi/market/instruments"
        params = {"exchange": "NSE", "segment": "EQ"}
        try:
            resp = await self.client.get(url, params=params, headers=self._headers())
            if resp.status_code == 200:
                data = resp.json()
                instruments = data.get('data', [])
                if isinstance(instruments, dict):
                    instruments = instruments.get('instruments', [])
                for inst in instruments:
                    if inst.get('symbol', '').upper() == symbol.upper():
                        return inst.get('token') or inst.get('symbolToken')
        except Exception:
            pass
        return None

    async def check_historical(self, symbol="NIFTY"):
        """Fetch intraday candles - validate candles array not null/empty."""
        if not self.access_token:
            return False, "Not authenticated"

        # Get symbol token
        token = await self._get_symbol_token(symbol)
        if not token:
            return False, f"Could not find token for {symbol}"

        # Use the correct MStock intraday endpoint
        url = f"{self.BASE_URL}/openapi/typeb/instruments/intraday"
        params = {
            "exchange": "1",  # NSE
            "symboltoken": str(token),
            "interval": "ONE_MINUTE"
        }

        try:
            resp = await self.client.get(url, params=params, headers=self._headers())
            if resp.status_code != 200:
                return False, f"HTTP {resp.status_code}: {resp.text}"

            data = resp.json()
            if not data.get('status', True):
                return False, f"API status false: {data.get('message', 'unknown')}"

            # Check candles not null
            ok, msg = self._validate_data(data, 'data.candles')
            if not ok:
                return False, f"Historical data invalid: {msg}"

            candles = data.get('data', {}).get('candles', [])
            return len(candles) > 0, f"Got {len(candles)} candles (token={token})"
        except Exception as e:
            return False, f"Historical error: {e}"

    async def check_instruments(self):
        """Fetch instrument master - validate array not null/empty."""
        if not self.access_token:
            return False, "Not authenticated"

        url = f"{self.BASE_URL}/openapi/market/instruments"
        params = {"exchange": "NSE", "segment": "EQ"}

        try:
            resp = await self.client.get(url, params=params, headers=self._headers())
            if resp.status_code != 200:
                return False, f"HTTP {resp.status_code}: {resp.text}"

            data = resp.json()
            if not data.get('status', True):
                return False, f"API status false: {data.get('message', 'unknown')}"

            ok, msg = self._validate_data(data, 'data')
            if not ok:
                return False, f"Instruments data invalid: {msg}"

            instruments = data.get('data', [])
            if isinstance(instruments, dict):
                instruments = instruments.get('instruments', [])
            return len(instruments) > 0, f"Got {len(instruments)} instruments"
        except Exception as e:
            return False, f"Instruments error: {e}"

    async def run_all(self):
        """Run all health checks."""
        results = {
            "timestamp": datetime.now().isoformat(),
            "checks": {}
        }

        # 1. Login
        ok, msg = await self.login()
        results["checks"]["login"] = {"ok": ok, "message": msg}
        print(f"{'[OK]' if ok else '[X]'} Login: {msg}")

        if not ok:
            results["overall"] = False
            return results

        # 2. Live quote
        ok, msg = await self.check_quote("NIFTY")
        results["checks"]["live_quote"] = {"ok": ok, "message": msg}
        print(f"{'[OK]' if ok else '[X]'} Live Quote: {msg}")

        # 3. Historical data
        ok, msg = await self.check_historical("NIFTY")
        results["checks"]["historical"] = {"ok": ok, "message": msg}
        print(f"{'[OK]' if ok else '[X]'} Historical: {msg}")

        # 4. Instruments
        ok, msg = await self.check_instruments()
        results["checks"]["instruments"] = {"ok": ok, "message": msg}
        print(f"{'[OK]' if ok else '[X]'} Instruments: {msg}")

        # Overall
        all_ok = all(c["ok"] for c in results["checks"].values())
        results["overall"] = all_ok
        print(f"\n{'[OK] ALL CHECKS PASSED' if all_ok else '[X] SOME CHECKS FAILED'}")

        return results


async def main():
    print("MStock Health Check")
    print("=" * 40)

    async with MStockHealthCheck() as checker:
        results = await checker.run_all()

    # Exit code for CI/CD
    sys.exit(0 if results.get("overall") else 1)


if __name__ == '__main__':
    asyncio.run(main())