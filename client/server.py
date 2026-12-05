"""HTTP API & Web UI server for PharmaChain."""

from __future__ import annotations

import json
import os
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from fabric_client import FabricClient

STATIC_DIR = Path(__file__).resolve().parent / "static"
client = FabricClient()


class PharmaHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, directory=str(STATIC_DIR), **kwargs)

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0"))
        if length == 0:
            return {}
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw)

    def _active_org(self, body: dict[str, Any] | None = None) -> str:
        if body and body.get("org"):
            return str(body["org"])
        return self.headers.get("X-Fabric-Org", "org1")

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            if path == "/api/health":
                self._send_json(
                    200,
                    {
                        "ok": True,
                        "networkConfigured": client.is_network_configured(),
                        "channel": client.channel,
                        "chaincode": client.chaincode,
                    },
                )
                return

            if path == "/api/batches":
                org = self._active_org()
                batches = client.query(org, "GetAllBatches")
                self._send_json(200, {"org": org, "batches": batches or []})
                return

            if path.startswith("/api/batches/") and path.endswith("/history"):
                batch_id = path.split("/")[3]
                org = self._active_org()
                history = client.query(org, "GetBatchHistory", batch_id)
                self._send_json(200, {"org": org, "batchID": batch_id, "history": history or []})
                return

            if path.startswith("/api/batches/"):
                batch_id = path.split("/")[3]
                org = self._active_org()
                batch = client.query(org, "QueryBatch", batch_id)
                self._send_json(200, {"org": org, "batch": batch})
                return
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})
            return

        if path == "/":
            self.path = "/index.html"
        super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json()
            org = self._active_org(body)

            if path == "/api/batches/create":
                res = client.invoke(
                    org,
                    "CreateBatch",
                    body["batchID"],
                    body["productName"],
                    body["quantity"],
                    body["minTempC"],
                    body["maxTempC"],
                    body["expiryDate"],
                )
                self._send_json(201, res)
                return

            if path == "/api/batches/ship":
                res = client.invoke(org, "ShipBatch", body["batchID"], body.get("targetMSP", "Org2MSP"))
                self._send_json(200, res)
                return

            if path == "/api/batches/temperature":
                res = client.invoke(
                    org,
                    "RecordTemperature",
                    body["batchID"],
                    body["tempC"],
                    body.get("location", "Capteur IoT"),
                )
                self._send_json(200, res)
                return

            if path == "/api/batches/deliver":
                res = client.invoke(org, "ConfirmDelivery", body["batchID"])
                self._send_json(200, res)
                return

            self._send_json(404, {"error": f"Unknown endpoint {path}"})
        except KeyError as exc:
            self._send_json(400, {"error": f"Missing required field: {exc}"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def main() -> None:
    port = int(os.environ.get("PORT", "8080"))
    server = ThreadingHTTPServer(("127.0.0.1", port), PharmaHandler)
    print(f"PharmaChain client UI & API listening on http://127.0.0.1:{port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
