"""In-memory ledger that mirrors the PharmaChain chaincode rules.

Used only when the server is started with ``--demo`` (or ``PHARMACHAIN_MODE=demo``)
so the web interface can be presented without a running Hyperledger Fabric
network. Every business rule here is a 1:1 port of ``chaincode/pharmachain``:
the same statuses, the same authorization checks and the same error messages.
Nothing is persisted; restarting the server resets the ledger.
"""

from __future__ import annotations

import copy
import hashlib
import os
import threading
from datetime import datetime, timedelta, timezone
from typing import Any, Callable

STATUS_CREATED = "CREATED"
STATUS_IN_TRANSIT = "IN_TRANSIT"
STATUS_DELIVERED = "DELIVERED"
STATUS_QUARANTINED = "QUARANTINED"

MANUFACTURER_MSP = "Org1MSP"
DISTRIBUTOR_MSP = "Org2MSP"


class ChaincodeError(Exception):
    """Raised when a simulated transaction is rejected by contract logic."""


def _msp_for(org: str) -> str:
    key = org.strip().lower()
    if key in ("org1", "org1msp"):
        return MANUFACTURER_MSP
    if key in ("org2", "org2msp"):
        return DISTRIBUTOR_MSP
    raise ValueError(f"Unknown organization '{org}'. Expected 'org1' or 'org2'.")


def _fmt(ts: datetime) -> str:
    return ts.astimezone(timezone.utc).replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


class DemoLedger:
    """Thread-safe world state + key history, exposing the FabricClient interface."""

    def __init__(self, seed: bool = True) -> None:
        self._lock = threading.Lock()
        self._state: dict[str, dict[str, Any]] = {}
        self._history: dict[str, list[dict[str, Any]]] = {}
        self._clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc)
        self.channel = "mychannel"
        self.chaincode = "pharmachain"
        if seed:
            self._seed()

    # ------------------------------------------------------------------ public API
    def is_network_configured(self) -> bool:
        return True

    def query(self, org: str, function: str, *args: Any) -> Any:
        _msp_for(org)  # validates the identity, queries are open to both orgs
        handlers = {
            "QueryBatch": self._query_batch,
            "GetAllBatches": self._get_all,
            "GetBatchesByStatus": self._get_by_status,
            "GetBatchHistory": self._get_history,
            "BatchExists": lambda bid: bid in self._state,
        }
        if function not in handlers:
            raise ChaincodeError(f"function {function} not found in contract")
        with self._lock:
            return copy.deepcopy(handlers[function](*[str(a) for a in args]))

    def invoke(self, org: str, function: str, *args: Any) -> dict[str, Any]:
        msp = _msp_for(org)
        handlers: dict[str, Callable[..., None]] = {
            "CreateBatch": self._create_batch,
            "ShipBatch": self._ship_batch,
            "RecordTemperature": self._record_temperature,
            "ConfirmDelivery": self._confirm_delivery,
        }
        if function not in handlers:
            raise ChaincodeError(f"function {function} not found in contract")
        with self._lock:
            tx_id = self._new_tx_id(function, args)
            handlers[function](msp, tx_id, *args)
        return {
            "status": "committed",
            "validation": "VALID",
            "org": msp,
            "function": function,
            "txId": tx_id,
            "output": f"txid [{tx_id}] committed with status (VALID)",
        }

    # ------------------------------------------------------------------ helpers
    def _new_tx_id(self, function: str, args: tuple[Any, ...]) -> str:
        material = f"{function}|{args}|{os.urandom(16).hex()}".encode()
        return hashlib.sha256(material).hexdigest()

    def _now(self) -> str:
        return _fmt(self._clock())

    def _put(self, batch: dict[str, Any], tx_id: str) -> None:
        self._state[batch["batchID"]] = copy.deepcopy(batch)
        self._history.setdefault(batch["batchID"], []).append(
            {
                "txId": tx_id,
                "timestamp": batch["updatedAt"],
                "isDelete": False,
                "record": copy.deepcopy(batch),
            }
        )

    def _query_batch(self, batch_id: str) -> dict[str, Any]:
        batch = self._state.get(batch_id)
        if batch is None:
            raise ChaincodeError(f"batch {batch_id} does not exist")
        return batch

    def _get_all(self) -> list[dict[str, Any]]:
        return [self._state[k] for k in sorted(self._state)]

    def _get_by_status(self, status: str) -> list[dict[str, Any]]:
        return [b for b in self._get_all() if b["status"] == status]

    def _get_history(self, batch_id: str) -> list[dict[str, Any]]:
        return self._history.get(batch_id, [])

    # ------------------------------------------------------------------ contract logic
    def _create_batch(
        self,
        msp: str,
        tx_id: str,
        batch_id: Any,
        product_name: Any,
        quantity: Any,
        min_temp: Any,
        max_temp: Any,
        expiry: Any,
    ) -> None:
        if msp != MANUFACTURER_MSP:
            raise ChaincodeError(
                f"unauthorized: only {MANUFACTURER_MSP} can create batches (caller: {msp})"
            )
        batch_id, product_name, expiry = str(batch_id), str(product_name), str(expiry)
        qty = int(quantity)
        tmin, tmax = float(min_temp), float(max_temp)
        if not batch_id or not product_name or not expiry:
            raise ChaincodeError("batchID, productName, and expiryDate are required")
        if qty <= 0:
            raise ChaincodeError(f"quantity must be positive, got {qty}")
        if tmin >= tmax:
            raise ChaincodeError(
                f"minTempC ({tmin:.2f}) must be strictly less than maxTempC ({tmax:.2f})"
            )
        if batch_id in self._state:
            raise ChaincodeError(f"batch {batch_id} already exists")
        now = self._now()
        self._put(
            {
                "batchID": batch_id,
                "productName": product_name,
                "manufacturer": msp,
                "currentOwnerMSP": msp,
                "recipientMSP": "",
                "quantity": qty,
                "minTempC": tmin,
                "maxTempC": tmax,
                "status": STATUS_CREATED,
                "expiryDate": expiry,
                "temperatureLogs": [],
                "createdAt": now,
                "updatedAt": now,
            },
            tx_id,
        )

    def _ship_batch(self, msp: str, tx_id: str, batch_id: Any, target_msp: Any) -> None:
        batch_id, target_msp = str(batch_id), str(target_msp)
        batch = copy.deepcopy(self._query_batch(batch_id))
        if batch["currentOwnerMSP"] != msp:
            raise ChaincodeError(
                f"unauthorized: only current owner {batch['currentOwnerMSP']} can ship batch "
                f"{batch_id} (caller: {msp})"
            )
        if batch["status"] != STATUS_CREATED:
            raise ChaincodeError(f"batch {batch_id} cannot be shipped from status {batch['status']}")
        if not target_msp:
            raise ChaincodeError("targetMSP is required")
        batch["status"] = STATUS_IN_TRANSIT
        batch["recipientMSP"] = target_msp
        batch["updatedAt"] = self._now()
        self._put(batch, tx_id)

    def _record_temperature(
        self, msp: str, tx_id: str, batch_id: Any, temp_c: Any, location: Any
    ) -> None:
        batch_id = str(batch_id)
        temp = float(temp_c)
        batch = copy.deepcopy(self._query_batch(batch_id))
        if batch["status"] == STATUS_QUARANTINED:
            raise ChaincodeError(f"batch {batch_id} is already QUARANTINED")
        now = self._now()
        in_range = batch["minTempC"] <= temp <= batch["maxTempC"]
        batch["temperatureLogs"].append(
            {
                "timestamp": now,
                "tempC": temp,
                "recordedByMSP": msp,
                "location": str(location),
                "inRange": in_range,
            }
        )
        if not in_range:
            batch["status"] = STATUS_QUARANTINED
        batch["updatedAt"] = now
        self._put(batch, tx_id)

    def _confirm_delivery(self, msp: str, tx_id: str, batch_id: Any) -> None:
        batch_id = str(batch_id)
        batch = copy.deepcopy(self._query_batch(batch_id))
        if batch["status"] == STATUS_QUARANTINED:
            raise ChaincodeError(
                f"cannot confirm delivery: batch {batch_id} is QUARANTINED due to cold-chain breach"
            )
        if batch["status"] != STATUS_IN_TRANSIT:
            raise ChaincodeError(
                f"batch {batch_id} must be IN_TRANSIT to confirm delivery (current: {batch['status']})"
            )
        if batch["recipientMSP"] and batch["recipientMSP"] != msp:
            raise ChaincodeError(
                f"unauthorized: only designated recipient {batch['recipientMSP']} can confirm "
                f"delivery (caller: {msp})"
            )
        batch["currentOwnerMSP"] = msp
        batch["status"] = STATUS_DELIVERED
        batch["updatedAt"] = self._now()
        self._put(batch, tx_id)

    # ------------------------------------------------------------------ seed data
    def _seed(self) -> None:
        """Replays InitLedger plus a short scenario so charts and history have content."""
        start = datetime.now(timezone.utc).replace(microsecond=0) - timedelta(days=3)
        cursor = {"t": start}

        def at(hours: float) -> None:
            cursor["t"] = start + timedelta(hours=hours)

        self._clock = lambda: cursor["t"]

        at(0)
        now = self._now()
        init = [
            ("LOT-2026-001", "Vaccin CryoVax-A", MANUFACTURER_MSP, DISTRIBUTOR_MSP, 5000, 2.0, 8.0,
             STATUS_CREATED, "2027-06-30", 4.5, MANUFACTURER_MSP, "Entrepôt PharmaLab"),
            ("LOT-2026-002", "Insuline Glargine 100UI", MANUFACTURER_MSP, DISTRIBUTOR_MSP, 2500, 2.0,
             8.0, STATUS_IN_TRANSIT, "2027-09-15", 5.1, MANUFACTURER_MSP, "Quai expédition Org1"),
            ("LOT-2026-003", "Sérum Immunoglobuline", DISTRIBUTOR_MSP, DISTRIBUTOR_MSP, 1200, -20.0,
             -15.0, STATUS_DELIVERED, "2028-01-20", -17.5, DISTRIBUTOR_MSP,
             "Chambre froide MedDistrib"),
        ]
        init_tx = self._new_tx_id("InitLedger", ())
        for (bid, name, owner, recipient, qty, tmin, tmax, status, expiry, temp, rec_by,
             loc) in init:
            self._put(
                {
                    "batchID": bid,
                    "productName": name,
                    "manufacturer": MANUFACTURER_MSP,
                    "currentOwnerMSP": owner,
                    "recipientMSP": recipient,
                    "quantity": qty,
                    "minTempC": tmin,
                    "maxTempC": tmax,
                    "status": status,
                    "expiryDate": expiry,
                    "temperatureLogs": [
                        {"timestamp": now, "tempC": temp, "recordedByMSP": rec_by,
                         "location": loc, "inRange": True}
                    ],
                    "createdAt": now,
                    "updatedAt": now,
                },
                init_tx,
            )

        steps: list[tuple[float, str, str, tuple[Any, ...]]] = [
            (6, "org1", "RecordTemperature", ("LOT-2026-002", 5.6, "Camion réfrigéré #4 — A7")),
            (14, "org1", "RecordTemperature", ("LOT-2026-002", 6.3, "Camion réfrigéré #4 — A6")),
            (22, "org2", "RecordTemperature", ("LOT-2026-002", 4.9, "Hub MedDistrib Lyon")),
            (26, "org1", "CreateBatch", ("LOT-2026-004", "Adalimumab 40 mg", 800, 2.0, 8.0,
                                         "2027-04-30")),
            (27, "org1", "RecordTemperature", ("LOT-2026-004", 4.2, "Entrepôt PharmaLab")),
            (30, "org1", "ShipBatch", ("LOT-2026-004", DISTRIBUTOR_MSP)),
            (36, "org1", "RecordTemperature", ("LOT-2026-004", 5.8, "Camion réfrigéré #2 — A43")),
            (44, "org2", "RecordTemperature", ("LOT-2026-004", 9.7, "Plateforme MedDistrib Mâcon")),
            (50, "org1", "CreateBatch", ("LOT-2026-005", "Vaccin RSV-Pro", 3200, 2.0, 8.0,
                                         "2027-10-31")),
            (51, "org1", "RecordTemperature", ("LOT-2026-005", 3.9, "Entrepôt PharmaLab")),
            (52, "org1", "ShipBatch", ("LOT-2026-005", DISTRIBUTOR_MSP)),
            (58, "org1", "RecordTemperature", ("LOT-2026-005", 4.6, "Camion réfrigéré #7 — A6")),
            (63, "org2", "RecordTemperature", ("LOT-2026-005", 5.2, "Hub MedDistrib Lyon")),
            (64, "org2", "ConfirmDelivery", ("LOT-2026-005",)),
        ]
        for hours, org, fn, args in steps:
            at(hours)
            self.invoke(org, fn, *args)

        self._clock = lambda: datetime.now(timezone.utc)
