"""
mStock Type B WebSocket Client
==============================

Provides real-time market data streaming via WebSocket.

FLOW FOR NON-TECHNICAL USERS:
-----------------------------
1. You have a valid JWT access token from login (see auth/service.py)
2. Build WebSocket URL with your API key and JWT token as query parameters
   URL: wss://ws.mstock.trade?API_KEY=xxx&ACCESS_TOKEN=yyy
3. Connect to WebSocket
4. Send LOGIN frame: "LOGIN:your_jwt_token_here"
5. Send subscription request for the instruments you want
6. Receive binary market data packets (LTP, OHLC, depth, etc.)
7. Parse binary packets into readable price data

The mStock WebSocket protocol:
- Uses query-string authentication (API_KEY + ACCESS_TOKEN in URL)
- Requires LOGIN text frame immediately after connection
- Subscription uses JSON with action=1, mode, exchangeType, tokens
- Market data comes as binary packets (not JSON)
- Binary format: varies by mode (LTP, quote, depth)
"""

import json
from typing import Any, Optional, List, Dict

from ..config import MStockConfig
from ..exceptions import WebSocketError
from ..utils import build_subscription_payload, build_ws_url


class MStockWebSocket:
    """
    Small reusable client for the documented mStock market-data socket.

    This class handles:
    - Building the authenticated WebSocket URL
    - Connecting and sending the LOGIN frame
    - Subscribing/unsubscribing to instrument tokens
    - Receiving messages (text or binary)
    - Clean disconnection

    USAGE:
        with MStockWebSocket(config, jwt_token) as ws:
            ws.subscribe("99926000")  # NIFTY token
            message = ws.recv()
            print(message)

    For production use, run recv() in a loop and handle reconnection logic.
    """

    def __init__(
        self,
        config: MStockConfig,       # Configuration with API key and WebSocket base URL
        access_token: str,          # JWT access token from authentication
        timeout: int = 15,          # Connection timeout in seconds
    ):
        """
        Initialize WebSocket client.

        Args:
            config: MStockConfig containing api_key and ws_base_url
            access_token: JWT token from AuthProvider.login() or ensure_authenticated()
            timeout: Socket timeout in seconds
        """
        self.config = config
        self.access_token = access_token
        self.timeout = timeout
        self._socket: Optional[Any] = None  # Will hold the WebSocket connection

    def connect(self) -> None:
        """
        Open and authenticate the WebSocket connection.

        Steps:
        1. Build URL: wss://ws.mstock.trade?API_KEY=xxx&ACCESS_TOKEN=yyy
        2. Create WebSocket connection
        3. Send LOGIN frame: "LOGIN:jwt_token_here"
        4. Wait for server acknowledgment (optional)

        Raises:
            WebSocketError: If connection or login fails
        """
        try:
            from websocket import create_connection

            # Build authenticated URL with API key and JWT as query parameters
            # This is the mStock Type B documented way (not headers)
            url = build_ws_url(self.config.api_key, self.access_token, self.config.ws_base_url)

            self.logger.info(f"Connecting to WebSocket: {self.config.ws_base_url}")
            self._socket = create_connection(url, timeout=self.timeout)

            # Send LOGIN frame - required immediately after connection
            # Format: "LOGIN:" followed by the JWT access token
            login_frame = f"LOGIN:{self.access_token}"
            self._socket.send(login_frame)
            self.logger.info("Sent LOGIN frame")

            # Optionally wait for login confirmation
            # Some implementations read a text response here

        except ImportError:
            raise WebSocketError(
                "websocket-client package not installed. Run: pip install websocket-client"
            )
        except Exception as exc:
            self._socket = None
            raise WebSocketError(f"WebSocket connection failed: {exc}", reason=str(exc)) from exc

    def subscribe(
        self,
        token: str,
        exchange_type: int = 1,
        mode: int = 1,
        correlation_id: str = "",
    ) -> None:
        """
        Subscribe to real-time data for one instrument.

        Args:
            token: Instrument token from instrument master (e.g., "99926000" for NIFTY)
            exchange_type: Exchange code (1=NSE, 2=NFO, 3=CDS, 4=BSE, 5=BFO)
            mode: Data mode (1=LTP, 2=Quote, 3=Depth)
            correlation_id: Optional ID to match responses to requests

        SUBSCRIPTION FORMAT (mStock Type B):
        {
            "correlationID": "",
            "action": 1,              # 1=subscribe, 0=unsubscribe
            "params": {
                "mode": 1,            # 1=LTP, 2=Quote, 3=Depth
                "tokenList": [
                    {
                        "exchangeType": 1,  # 1=NSE, 2=NFO, etc.
                        "tokens": ["99926000"]
                    }
                ]
            }
        }

        Raises:
            WebSocketError: If not connected or subscription fails
        """
        if self._socket is None:
            raise WebSocketError("WebSocket is not connected. Call connect() first.")

        # Build subscription payload using utility function
        payload = build_subscription_payload(
            action=1,              # 1 = subscribe
            mode=mode,             # 1=LTP, 2=Quote, 3=Depth
            exchange_type=exchange_type,
            token=token,
            correlation_id=correlation_id,
        )

        try:
            self._socket.send(json.dumps(payload))
            self.logger.debug(f"Subscribed to token {token} (exchange={exchange_type}, mode={mode})")
        except Exception as exc:
            raise WebSocketError(f"Subscription failed: {exc}", reason=str(exc)) from exc

    def subscribe_multiple(
        self,
        tokens: List[str],
        exchange_type: int = 1,
        mode: int = 1,
        correlation_id: str = "",
    ) -> None:
        """
        Subscribe to multiple instruments in one request.

        More efficient than calling subscribe() multiple times.

        Args:
            tokens: List of instrument tokens (e.g., ["99926000", "99926009"])
            exchange_type: Exchange code (1=NSE, 2=NFO, 3=CDS, 4=BSE, 5=BFO)
            mode: Data mode (1=LTP, 2=Quote, 3=Depth)
            correlation_id: Optional ID to match responses
        """
        if self._socket is None:
            raise WebSocketError("WebSocket is not connected. Call connect() first.")

        payload = {
            "correlationID": correlation_id,
            "action": 1,
            "params": {
                "mode": mode,
                "tokenList": [
                    {
                        "exchangeType": exchange_type,
                        "tokens": tokens,
                    }
                ],
            },
        }

        try:
            self._socket.send(json.dumps(payload))
            self.logger.debug(f"Subscribed to {len(tokens)} tokens (exchange={exchange_type}, mode={mode})")
        except Exception as exc:
            raise WebSocketError(f"Multi-subscription failed: {exc}", reason=str(exc)) from exc

    def unsubscribe(
        self,
        token: str,
        exchange_type: int = 1,
        correlation_id: str = "",
    ) -> None:
        """
        Unsubscribe from an instrument.

        Args:
            token: Instrument token to unsubscribe
            exchange_type: Exchange code
            correlation_id: Optional ID
        """
        if self._socket is None:
            raise WebSocketError("WebSocket is not connected")

        payload = build_subscription_payload(
            action=0,              # 0 = unsubscribe
            mode=1,
            exchange_type=exchange_type,
            token=token,
            correlation_id=correlation_id,
        )

        try:
            self._socket.send(json.dumps(payload))
            self.logger.debug(f"Unsubscribed from token {token}")
        except Exception as exc:
            raise WebSocketError(f"Unsubscribe failed: {exc}", reason=str(exc)) from exc

    def recv(self, timeout: Optional[float] = None) -> Any:
        """
        Receive the next message from the WebSocket.

        Returns:
            - str: Text messages (login ack, subscription ack, errors)
            - bytes: Binary market data packets (LTP, quote, depth)
            - None: If connection closed

        BINARY PACKET FORMATS:
        The binary data is NOT JSON. It's a compact binary format:
        - LTP packet: ~20-30 bytes, contains token + last price + timestamp
        - Quote packet: ~50-100 bytes, contains OHLC + volume + LTP
        - Depth packet: Variable, contains bid/ask levels

        Use utils.parse_binary_packet() to decode (see utils.py).

        Args:
            timeout: Optional receive timeout in seconds. If None, uses default.

        Raises:
            WebSocketError: If not connected or receive fails
        """
        if self._socket is None:
            raise WebSocketError("WebSocket is not connected. Call connect() first.")

        try:
            if timeout is not None:
                self._socket.settimeout(timeout)
            message = self._socket.recv()

            if isinstance(message, bytes):
                self.logger.debug(f"Received binary packet: {len(message)} bytes")
            else:
                self.logger.debug(f"Received text: {message[:100]}")

            return message

        except Exception as exc:
            raise WebSocketError(f"WebSocket receive failed: {exc}", reason=str(exc)) from exc

    def recv_loop(
        self,
        callback,
        timeout: Optional[float] = None,
        stop_event: Optional[Any] = None,
    ) -> None:
        """
        Convenience method: continuously receive and process messages.

        Args:
            callback: Function to call for each message. Signature: callback(message)
                     message can be str (text) or bytes (binary market data)
            timeout: Receive timeout
            stop_event: Optional threading.Event to signal stop

        Example:
            def handle_message(msg):
                if isinstance(msg, bytes):
                    quote = parse_binary_packet(msg)
                    print(f"Price update: {quote}")

            ws.recv_loop(handle_message)
        """
        if self._socket is None:
            raise WebSocketError("WebSocket is not connected")

        self.logger.info("Starting receive loop...")
        try:
            while True:
                if stop_event and stop_event.is_set():
                    break

                message = self.recv(timeout=timeout)
                if message is None:
                    break

                try:
                    callback(message)
                except Exception as exc:
                    self.logger.error(f"Callback error: {exc}")

        except Exception as exc:
            self.logger.error(f"Receive loop ended: {exc}")
        finally:
            self.logger.info("Receive loop stopped")

    def close(self) -> None:
        """
        Close the WebSocket connection if open.

        Safe to call multiple times.
        """
        if self._socket is not None:
            try:
                self._socket.close()
                self.logger.info("WebSocket closed")
            except Exception as exc:
                self.logger.warning(f"Error closing WebSocket: {exc}")
            finally:
                self._socket = None

    def __enter__(self) -> "MStockWebSocket":
        """Context manager entry: connects automatically."""
        self.connect()
        return self

    def __exit__(self, exc_type, exc_value, traceback) -> None:
        """Context manager exit: closes connection."""
        self.close()

    @property
    def is_connected(self) -> bool:
        """Check if WebSocket is currently connected."""
        return self._socket is not None and self._socket.connected


def create_websocket(config: MStockConfig, access_token: str, timeout: int = 15) -> MStockWebSocket:
    """
    Factory function to create a WebSocket client.

    Args:
        config: MStockConfig with api_key and ws_base_url
        access_token: JWT access token
        timeout: Connection timeout

    Returns:
        MStockWebSocket instance (not yet connected)
    """
    return MStockWebSocket(config, access_token, timeout)