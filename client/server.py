"""HTTP API & Web UI server for PharmaChain.

Usage:
    python client/server.py              # talks to the Fabric test-network (peer CLI)
    python client/server.py --demo       # in-memory ledger, no Fabric network needed

Environment overrides: PHARMACHAIN_MODE (fabric|demo), HOST, PORT.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from datetime import date
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

from demo_ledger import ChaincodeError, DemoLedger
from fabric_client import FabricClient

APP_VERSION = "1.1.0"
STATIC_DIR = Path(__file__).resolve().parent / "static"
MAX_BODY_BYTES = 64 * 1024
KNOWN_MSPS = ("Org1MSP", "Org2MSP")
ORGS = {
    "org1": {"key": "org1", "mspId": "Org1MSP", "name": "PharmaLab", "role": "Fabricant", "peer": "peer0.org1.example.com:7051"},
    "org2": {"key": "org2", "mspId": "Org2MSP", "name": "MedDistrib", "role": "Distributeur", "peer": "peer0.org2.example.com:9051"},
}
BATCH_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{2,63}$")
PEER_MESSAGE_RE = re.compile(r'message:\s*"((?:[^"\\]|\\.)*)"')

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; connect-src 'self'; font-src 'self' data:; "
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
)

backend: Any = None
mode = "fabric"


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, fields: dict[str, str] | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.fields = fields or {}


# ---------------------------------------------------------------------------- errors
def classify_error(exc: Exception) -> ApiError:
    """Turns chaincode / peer CLI failures into stable HTTP errors."""
    if isinstance(exc, ApiError):
        return exc
    if isinstance(exc, subprocess.TimeoutExpired):
        return ApiError(504, "PEER_TIMEOUT", "Le pair Fabric n'a pas répondu à temps (60 s).")
    if isinstance(exc, FileNotFoundError):
        return ApiError(503, "NETWORK_UNAVAILABLE", f"Binaire introuvable : {exc}")

    raw = str(exc)
    match = PEER_MESSAGE_RE.search(raw)
    detail = match.group(1).replace('\\"', '"') if match else raw
    lower = detail.lower()

    if isinstance(exc, ValueError) and "unknown organization" in lower:
        return ApiError(400, "UNKNOWN_ORG", detail)
    if any(s in lower for s in ("crypto material not found", "connection refused", "failed to create new connection",
                                "context deadline exceeded", "error getting endorser client", "no such host")):
        return ApiError(503, "NETWORK_UNAVAILABLE", detail)
    if "unauthorized" in lower:
        return ApiError(403, "FORBIDDEN", detail)
    if "does not exist" in lower:
        return ApiError(404, "NOT_FOUND", detail)
    if "already exists" in lower:
        return ApiError(409, "ALREADY_EXISTS", detail)
    if any(s in lower for s in ("cannot be shipped", "must be in_transit", "quarantined")):
        return ApiError(409, "INVALID_STATE", detail)
    if isinstance(exc, ChaincodeError) or match:
        return ApiError(400, "CHAINCODE_REJECTED", detail)
    return ApiError(500, "INTERNAL", detail)


# ---------------------------------------------------------------------------- validation
def _req_str(body: dict[str, Any], key: str, errors: dict[str, str], *, min_len: int = 1, max_len: int = 120) -> str:
    value = str(body.get(key, "") or "").strip()
    if len(value) < min_len:
        errors[key] = "Champ obligatoire." if not value else f"{min_len} caractères minimum."
    elif len(value) > max_len:
        errors[key] = f"{max_len} caractères maximum."
    return value


def _req_float(body: dict[str, Any], key: str, errors: dict[str, str], lo: float, hi: float) -> float:
    try:
        value = float(body.get(key))
    except (TypeError, ValueError):
        errors[key] = "Nombre attendu."
        return 0.0
    if value != value or not lo <= value <= hi:
        errors[key] = f"Valeur attendue entre {lo:g} et {hi:g}."
    return value


def _batch_id(body: dict[str, Any], errors: dict[str, str]) -> str:
    value = str(body.get("batchID", "") or "").strip()
    if not value:
        errors["batchID"] = "Champ obligatoire."
    elif not BATCH_ID_RE.match(value):
        errors["batchID"] = "3 à 64 caractères : lettres, chiffres, « . », « _ » ou « - »."
    return value


def _raise_if(errors: dict[str, str]) -> None:
    if errors:
        raise ApiError(422, "VALIDATION_FAILED", "Certains champs sont invalides.", errors)


def validate_create(body: dict[str, Any]) -> tuple[Any, ...]:
    errors: dict[str, str] = {}
    batch_id = _batch_id(body, errors)
    product = _req_str(body, "productName", errors, min_len=2)
    try:
        qty_f = float(body.get("quantity"))
        qty = int(qty_f)
        if qty != qty_f or not 1 <= qty <= 10_000_000:
            raise ValueError
    except (TypeError, ValueError):
        errors["quantity"] = "Entier entre 1 et 10 000 000."
        qty = 0
    tmin = _req_float(body, "minTempC", errors, -90, 50)
    tmax = _req_float(body, "maxTempC", errors, -90, 50)
    if "minTempC" not in errors and "maxTempC" not in errors and tmin >= tmax:
        errors["maxTempC"] = "Doit être strictement supérieure à la température minimale."
    expiry = str(body.get("expiryDate", "") or "").strip()
    try:
        if date.fromisoformat(expiry) <= date.today():
            errors["expiryDate"] = "La date d'expiration doit être dans le futur."
    except ValueError:
        errors["expiryDate"] = "Date attendue au format AAAA-MM-JJ."
    _raise_if(errors)
    return batch_id, product, qty, tmin, tmax, expiry


def validate_ship(body: dict[str, Any]) -> tuple[Any, ...]:
    errors: dict[str, str] = {}
    batch_id = _batch_id(body, errors)
    target = str(body.get("targetMSP", "") or "").strip()
    if target not in KNOWN_MSPS:
        errors["targetMSP"] = f"Organisation inconnue (attendu : {', '.join(KNOWN_MSPS)})."
    _raise_if(errors)
    return batch_id, target


def validate_temperature(body: dict[str, Any]) -> tuple[Any, ...]:
    errors: dict[str, str] = {}
    batch_id = _batch_id(body, errors)
    temp = _req_float(body, "tempC", errors, -100, 100)
    location = _req_str(body, "location", errors, min_len=2)
    _raise_if(errors)
    return batch_id, round(temp, 2), location


def validate_deliver(body: dict[str, Any]) -> tuple[Any, ...]:
    errors: dict[str, str] = {}
    batch_id = _batch_id(body, errors)
    _raise_if(errors)
    return (batch_id,)


INVOKE_ROUTES = {
    "/api/batches/create": ("CreateBatch", validate_create, 201),
    "/api/batches/ship": ("ShipBatch", validate_ship, 200),
    "/api/batches/temperature": ("RecordTemperature", validate_temperature, 200),
    "/api/batches/deliver": ("ConfirmDelivery", validate_deliver, 200),
}


# ---------------------------------------------------------------------------- handler
class PharmaHandler(SimpleHTTPRequestHandler):
    server_version = "PharmaChain"
    sys_version = ""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        if self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Content-Security-Policy", CSP)
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt: str, *args: Any) -> None:
        sys.stderr.write(f"[{self.log_date_time_string()}] {self.command} {self.path} -> {fmt % args}\n")

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_error(self, err: ApiError) -> None:
        payload: dict[str, Any] = {"error": err.message, "code": err.code}
        if err.fields:
            payload["fields"] = err.fields
        self._send_json(err.status, payload)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length > MAX_BODY_BYTES:
            raise ApiError(413, "PAYLOAD_TOO_LARGE", "Requête trop volumineuse.")
        if length == 0:
            return {}
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ApiError(400, "INVALID_JSON", "Corps JSON invalide.") from None
        if not isinstance(data, dict):
            raise ApiError(400, "INVALID_JSON", "Un objet JSON est attendu.")
        return data

    def _active_org(self, body: dict[str, Any] | None = None) -> str:
        org = str((body or {}).get("org") or self.headers.get("X-Fabric-Org", "org1")).strip().lower()
        if org in ("org1msp", "org2msp"):
            org = org[:4]
        if org not in ORGS:
            raise ApiError(400, "UNKNOWN_ORG", f"Organisation inconnue : {org}")
        return org

    # ------------------------------------------------------------------ GET
    def do_GET(self) -> None:
        path = urlparse(self.path).path
        if not path.startswith("/api/"):
            if path == "/":
                self.path = "/index.html"
            super().do_GET()
            return
        try:
            self._send_json(200, self._route_get(path))
        except Exception as exc:  # noqa: BLE001 - every failure becomes a JSON error
            self._send_error(classify_error(exc))

    def _route_get(self, path: str) -> dict[str, Any]:
        if path == "/api/health":
            return {
                "ok": True,
                "version": APP_VERSION,
                "mode": mode,
                "networkConfigured": backend.is_network_configured(),
                "channel": backend.channel,
                "chaincode": backend.chaincode,
                "orgs": list(ORGS.values()),
            }
        parts = [unquote(p) for p in path.strip("/").split("/")]
        org = self._active_org()
        if parts == ["api", "batches"]:
            return {"org": org, "batches": backend.query(org, "GetAllBatches") or []}
        if len(parts) == 4 and parts[:2] == ["api", "batches"] and parts[3] == "history":
            history = backend.query(org, "GetBatchHistory", parts[2]) or []
            return {"org": org, "batchID": parts[2], "history": history}
        if len(parts) == 3 and parts[:2] == ["api", "batches"]:
            return {"org": org, "batch": backend.query(org, "QueryBatch", parts[2])}
        raise ApiError(404, "NOT_FOUND", f"Endpoint inconnu : {path}")

    # ------------------------------------------------------------------ POST
    def do_POST(self) -> None:
        path = urlparse(self.path).path
        try:
            route = INVOKE_ROUTES.get(path)
            if route is None:
                raise ApiError(404, "NOT_FOUND", f"Endpoint inconnu : {path}")
            function, validator, status = route
            body = self._read_json()
            org = self._active_org(body)
            args = validator(body)
            result = backend.invoke(org, function, *args)
            result["batchID"] = args[0]
            self._send_json(status, result)
        except Exception as exc:  # noqa: BLE001
            self._send_error(classify_error(exc))


# ---------------------------------------------------------------------------- entrypoint
def main() -> None:
    global backend, mode

    parser = argparse.ArgumentParser(description="PharmaChain web UI & REST API")
    parser.add_argument("--demo", action="store_true", help="use the in-memory simulated ledger")
    parser.add_argument("--host", default=os.environ.get("HOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8080")))
    args = parser.parse_args()

    mode = "demo" if args.demo or os.environ.get("PHARMACHAIN_MODE", "").lower() == "demo" else "fabric"
    backend = DemoLedger() if mode == "demo" else FabricClient()

    if mode == "fabric" and not backend.is_network_configured():
        print("! Fabric test-network not found. Run './scripts/fabric.sh up' or start with --demo.")

    server = ThreadingHTTPServer((args.host, args.port), PharmaHandler)
    label = "DEMO (simulated ledger)" if mode == "demo" else f"Fabric ({backend.channel}/{backend.chaincode})"
    print(f"PharmaChain {APP_VERSION} - mode {label}")
    print(f"UI & API listening on http://{args.host}:{args.port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down.")
        server.server_close()


if __name__ == "__main__":
    main()
