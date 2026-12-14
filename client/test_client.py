"""Unit and integration tests for PharmaChain client, DemoLedger, and HTTP API."""

from __future__ import annotations

import json
import threading
import unittest
import urllib.error
import urllib.request
from datetime import date, timedelta
from http.server import ThreadingHTTPServer
from pathlib import Path
from typing import Any

import server
from demo_ledger import ChaincodeError, DemoLedger
from fabric_client import FabricClient, _to_wsl_path


class TestFabricClient(unittest.TestCase):
    def setUp(self) -> None:
        self.client = FabricClient(fabric_dir=Path("/tmp/fabric-samples"))

    def test_org1_config(self) -> None:
        cfg = self.client._org_config("org1")
        self.assertEqual(cfg["msp_id"], "Org1MSP")
        self.assertEqual(cfg["peer_addr"], "localhost:7051")

    def test_org2_config(self) -> None:
        cfg = self.client._org_config("Org2MSP")
        self.assertEqual(cfg["msp_id"], "Org2MSP")
        self.assertEqual(cfg["peer_addr"], "localhost:9051")

    def test_invalid_org_raises(self) -> None:
        with self.assertRaises(ValueError):
            self.client._org_config("org3")

    def test_wsl_path_conversion(self) -> None:
        p = Path("C:/Users/adam/Desktop/blockchainpj")
        converted = _to_wsl_path(p)
        if p.as_posix().startswith("C:"):
            self.assertTrue(converted.startswith("/mnt/c/"))


class TestDemoLedger(unittest.TestCase):
    def setUp(self) -> None:
        self.ledger = DemoLedger(seed=True)
        self.future = (date.today() + timedelta(days=365)).isoformat()

    def test_seeded_batches_cover_all_statuses(self) -> None:
        batches = self.ledger.query("org1", "GetAllBatches")
        statuses = {b["status"] for b in batches}
        self.assertEqual(statuses, {"CREATED", "IN_TRANSIT", "DELIVERED", "QUARANTINED"})

    def test_lifecycle_happy_path(self) -> None:
        res = self.ledger.invoke(
            "org1", "CreateBatch", "LOT-TEST-001", "Vaccin Test", 500, 2.0, 8.0, self.future
        )
        self.assertEqual(res["status"], "committed")
        self.assertTrue(res["txId"])

        self.ledger.invoke("org1", "ShipBatch", "LOT-TEST-001", "Org2MSP")
        self.ledger.invoke("org2", "RecordTemperature", "LOT-TEST-001", 4.8, "Hub Lyon")
        self.ledger.invoke("org2", "ConfirmDelivery", "LOT-TEST-001")

        batch = self.ledger.query("org2", "QueryBatch", "LOT-TEST-001")
        self.assertEqual(batch["status"], "DELIVERED")
        self.assertEqual(batch["currentOwnerMSP"], "Org2MSP")
        self.assertEqual(len(batch["temperatureLogs"]), 1)

        history = self.ledger.query("org1", "GetBatchHistory", "LOT-TEST-001")
        self.assertEqual(len(history), 4)
        self.assertTrue(all(h["txId"] for h in history))

    def test_org2_cannot_create_batch(self) -> None:
        with self.assertRaises(ChaincodeError) as ctx:
            self.ledger.invoke(
                "org2", "CreateBatch", "LOT-NOPE-1", "Produit", 100, 2.0, 8.0, self.future
            )
        self.assertIn("unauthorized", str(ctx.exception).lower())

    def test_excursion_quarantines_and_blocks_delivery(self) -> None:
        self.ledger.invoke("org1", "CreateBatch", "LOT-Q-001", "Sérum", 200, 2.0, 8.0, self.future)
        self.ledger.invoke("org1", "ShipBatch", "LOT-Q-001", "Org2MSP")
        self.ledger.invoke("org1", "RecordTemperature", "LOT-Q-001", 11.4, "Camion #9")

        batch = self.ledger.query("org2", "QueryBatch", "LOT-Q-001")
        self.assertEqual(batch["status"], "QUARANTINED")
        self.assertFalse(batch["temperatureLogs"][-1]["inRange"])

        with self.assertRaises(ChaincodeError):
            self.ledger.invoke("org2", "ConfirmDelivery", "LOT-Q-001")
        with self.assertRaises(ChaincodeError):
            self.ledger.invoke("org2", "RecordTemperature", "LOT-Q-001", 5.0, "Hub")

    def test_only_designated_recipient_can_deliver(self) -> None:
        self.ledger.invoke("org1", "CreateBatch", "LOT-REC-1", "Sérum", 100, 2.0, 8.0, self.future)
        self.ledger.invoke("org1", "ShipBatch", "LOT-REC-1", "Org2MSP")
        with self.assertRaises(ChaincodeError) as ctx:
            self.ledger.invoke("org1", "ConfirmDelivery", "LOT-REC-1")
        self.assertIn("unauthorized", str(ctx.exception).lower())


class TestHttpApi(unittest.TestCase):
    def setUp(self) -> None:
        self._prev_backend = server.backend
        self._prev_mode = server.mode
        server.backend = DemoLedger(seed=True)
        server.mode = "demo"
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.PharmaHandler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.future = (date.today() + timedelta(days=365)).isoformat()

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)
        server.backend = self._prev_backend
        server.mode = self._prev_mode

    def _req(
        self,
        path: str,
        method: str = "GET",
        body: dict[str, Any] | None = None,
        org: str = "org1",
    ) -> tuple[int, dict[str, str], Any]:
        url = f"http://127.0.0.1:{self.port}{path}"
        headers = {"X-Fabric-Org": org}
        data = None
        if body is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(body).encode("utf-8")
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "")
                parsed = json.loads(raw.decode("utf-8")) if "application/json" in ctype else raw.decode("utf-8")
                return resp.status, dict(resp.headers), parsed
        except urllib.error.HTTPError as err:
            raw = err.read()
            parsed = json.loads(raw.decode("utf-8")) if raw else {}
            return err.code, dict(err.headers), parsed

    def test_health_and_static_headers(self) -> None:
        status, headers, data = self._req("/api/health")
        self.assertEqual(status, 200)
        self.assertTrue(data["ok"])
        self.assertEqual(data["mode"], "demo")
        self.assertEqual(headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(headers.get("X-Frame-Options"), "DENY")
        self.assertEqual(headers.get("Cache-Control"), "no-store")

        for asset in ("/", "/assets/app.css", "/assets/app.js", "/assets/theme.js", "/assets/favicon.svg"):
            st, hdrs, body = self._req(asset)
            self.assertEqual(st, 200, f"Failed to load {asset}")
            self.assertTrue(len(body) > 0)
            self.assertIn("default-src 'self'", hdrs.get("Content-Security-Policy", ""))

    def test_create_validation_and_conflict(self) -> None:
        status, _, data = self._req(
            "/api/batches/create",
            method="POST",
            body={
                "batchID": "x",
                "productName": "",
                "quantity": 0,
                "minTempC": 10,
                "maxTempC": 2,
                "expiryDate": "2020-01-01",
            },
        )
        self.assertEqual(status, 422)
        self.assertEqual(data["code"], "VALIDATION_FAILED")
        for key in ("batchID", "productName", "quantity", "maxTempC", "expiryDate"):
            self.assertIn(key, data["fields"])

        # Org2 forbidden
        status, _, data = self._req(
            "/api/batches/create",
            method="POST",
            org="org2",
            body={
                "batchID": "LOT-API-001",
                "productName": "Vaccin API",
                "quantity": 100,
                "minTempC": 2,
                "maxTempC": 8,
                "expiryDate": self.future,
            },
        )
        self.assertEqual(status, 403)
        self.assertEqual(data["code"], "FORBIDDEN")

        # Org1 create -> ship -> temp -> deliver
        status, _, res = self._req(
            "/api/batches/create",
            method="POST",
            org="org1",
            body={
                "batchID": "LOT-API-001",
                "productName": "Vaccin API",
                "quantity": 100,
                "minTempC": 2,
                "maxTempC": 8,
                "expiryDate": self.future,
            },
        )
        self.assertEqual(status, 201)
        self.assertEqual(res["batchID"], "LOT-API-001")

        # Duplicate -> 409
        status, _, dup = self._req(
            "/api/batches/create",
            method="POST",
            org="org1",
            body={
                "batchID": "LOT-API-001",
                "productName": "Vaccin API",
                "quantity": 100,
                "minTempC": 2,
                "maxTempC": 8,
                "expiryDate": self.future,
            },
        )
        self.assertEqual(status, 409)
        self.assertEqual(dup["code"], "ALREADY_EXISTS")

        status, _, _ = self._req(
            "/api/batches/ship",
            method="POST",
            org="org1",
            body={"batchID": "LOT-API-001", "targetMSP": "Org2MSP"},
        )
        self.assertEqual(status, 200)

        status, _, _ = self._req(
            "/api/batches/temperature",
            method="POST",
            org="org2",
            body={"batchID": "LOT-API-001", "tempC": 5.0, "location": "Hub Lyon"},
        )
        self.assertEqual(status, 200)

        status, _, _ = self._req(
            "/api/batches/deliver",
            method="POST",
            org="org2",
            body={"batchID": "LOT-API-001"},
        )
        self.assertEqual(status, 200)

        status, _, hist = self._req("/api/batches/LOT-API-001/history", org="org2")
        self.assertEqual(status, 200)
        self.assertEqual(len(hist["history"]), 4)


if __name__ == "__main__":
    unittest.main()
