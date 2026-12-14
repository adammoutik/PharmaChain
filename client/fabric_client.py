"""Hyperledger Fabric CLI gateway wrapper for PharmaChain.

Executes chaincode queries and transactions against peer0.org1 or peer0.org2
using the Fabric `peer` binary (natively on POSIX or via WSL on Windows).
"""

from __future__ import annotations

import json
import os
import platform
import re
import shlex
import subprocess
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_FABRIC_DIR = ROOT_DIR / "fabric-samples"
_TXID_RE = re.compile(r"txid \[([0-9a-fA-F]+)\] committed with status \((\w+)\)")


def _to_wsl_path(path: Path) -> str:
    posix = path.resolve().as_posix()
    if len(posix) >= 2 and posix[1] == ":":
        drive = posix[0].lower()
        return f"/mnt/{drive}{posix[2:]}"
    return posix


class FabricClient:
    """Thin client that invokes/queries PharmaChain under Org1 or Org2 identity."""

    def __init__(
        self,
        fabric_dir: Path | str | None = None,
        channel: str = "mychannel",
        chaincode: str = "pharmachain",
    ) -> None:
        self.fabric_dir = Path(fabric_dir or os.environ.get("FABRIC_SAMPLES_DIR", DEFAULT_FABRIC_DIR))
        self.test_net = self.fabric_dir / "test-network"
        self.channel = os.environ.get("FABRIC_CHANNEL", channel)
        self.chaincode = os.environ.get("FABRIC_CHAINCODE", chaincode)
        self.is_windows = platform.system() == "Windows"

    def is_network_configured(self) -> bool:
        return (self.test_net / "organizations" / "peerOrganizations").exists()

    def _org_config(self, org: str) -> dict[str, str]:
        key = org.strip().lower()
        if key in ("org1", "org1msp"):
            return {
                "msp_id": "Org1MSP",
                "peer_addr": "localhost:7051",
                "tls_cert": "organizations/peerOrganizations/org1.example.com/peers/peer0.org1.example.com/tls/ca.crt",
                "msp_dir": "organizations/peerOrganizations/org1.example.com/users/Admin@org1.example.com/msp",
            }
        if key in ("org2", "org2msp"):
            return {
                "msp_id": "Org2MSP",
                "peer_addr": "localhost:9051",
                "tls_cert": "organizations/peerOrganizations/org2.example.com/peers/peer0.org2.example.com/tls/ca.crt",
                "msp_dir": "organizations/peerOrganizations/org2.example.com/users/Admin@org2.example.com/msp",
            }
        raise ValueError(f"Unknown organization '{org}'. Expected 'org1' or 'org2'.")

    def _path_for_peer(self, path: Path) -> str:
        return _to_wsl_path(path) if self.is_windows else str(path.resolve())

    def _build_env_exports(self, org: str) -> dict[str, str]:
        cfg = self._org_config(org)
        return {
            "PATH_PREFIX": self._path_for_peer(self.fabric_dir / "bin"),
            "FABRIC_CFG_PATH": self._path_for_peer(self.fabric_dir / "config"),
            "CORE_PEER_TLS_ENABLED": "true",
            "CORE_PEER_LOCALMSPID": cfg["msp_id"],
            "CORE_PEER_TLS_ROOTCERT_FILE": self._path_for_peer(self.test_net / cfg["tls_cert"]),
            "CORE_PEER_MSPCONFIGPATH": self._path_for_peer(self.test_net / cfg["msp_dir"]),
            "CORE_PEER_ADDRESS": cfg["peer_addr"],
        }

    def _run_peer(self, org: str, args: list[str]) -> str:
        return self._run_peer_full(org, args)[0]

    def _run_peer_full(self, org: str, args: list[str]) -> tuple[str, str]:
        if not self.is_network_configured():
            raise RuntimeError(
                f"Fabric test-network crypto material not found at {self.test_net}. "
                "Run './scripts/fabric.sh up' first."
            )

        env_map = self._build_env_exports(org)
        if self.is_windows:
            exports = " ".join(
                f'{k}={shlex.quote(v)}'
                for k, v in env_map.items()
                if k != "PATH_PREFIX"
            )
            cmd_str = (
                f'export PATH={shlex.quote(env_map["PATH_PREFIX"])}:$PATH {exports} && '
                + "peer "
                + " ".join(shlex.quote(a) for a in args)
            )
            proc = subprocess.run(
                ["wsl", "-e", "bash", "-c", cmd_str],
                capture_output=True,
                text=True,
                timeout=60,
            )
        else:
            env = os.environ.copy()
            env["PATH"] = f"{env_map['PATH_PREFIX']}:{env.get('PATH', '')}"
            for k, v in env_map.items():
                if k != "PATH_PREFIX":
                    env[k] = v
            proc = subprocess.run(
                ["peer", *args],
                capture_output=True,
                text=True,
                env=env,
                timeout=60,
            )

        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout).strip()
            raise RuntimeError(f"Fabric peer command failed ({org}): {detail}")
        return proc.stdout.strip(), (proc.stderr or "").strip()

    def query(self, org: str, function: str, *fn_args: Any) -> Any:
        payload = json.dumps({"Args": [function, *[str(a) for a in fn_args]]})
        out = self._run_peer(
            org,
            ["chaincode", "query", "-C", self.channel, "-n", self.chaincode, "-c", payload],
        )
        if not out:
            return None
        try:
            return json.loads(out)
        except json.JSONDecodeError:
            return out

    def invoke(self, org: str, function: str, *fn_args: Any) -> dict[str, Any]:
        payload = json.dumps({"function": function, "Args": [str(a) for a in fn_args]})
        orderer_ca = self._path_for_peer(
            self.test_net
            / "organizations/ordererOrganizations/example.com/orderers/orderer.example.com/msp/tlscacerts/tlsca.example.com-cert.pem"
        )
        org1_ca = self._path_for_peer(
            self.test_net
            / "organizations/peerOrganizations/org1.example.com/peers/peer0.org1.example.com/tls/ca.crt"
        )
        org2_ca = self._path_for_peer(
            self.test_net
            / "organizations/peerOrganizations/org2.example.com/peers/peer0.org2.example.com/tls/ca.crt"
        )
        out, err = self._run_peer_full(
            org,
            [
                "chaincode",
                "invoke",
                "-o",
                "localhost:7050",
                "--ordererTLSHostnameOverride",
                "orderer.example.com",
                "--tls",
                "--cafile",
                orderer_ca,
                "-C",
                self.channel,
                "-n",
                self.chaincode,
                "--peerAddresses",
                "localhost:7051",
                "--tlsRootCertFiles",
                org1_ca,
                "--peerAddresses",
                "localhost:9051",
                "--tlsRootCertFiles",
                org2_ca,
                "--waitForEvent",
                "-c",
                payload,
            ],
        )
        combined = f"{out}\n{err}"
        match = _TXID_RE.search(combined)
        return {
            "status": "committed",
            "validation": match.group(2) if match else "VALID",
            "org": self._org_config(org)["msp_id"],
            "function": function,
            "txId": match.group(1) if match else None,
            "output": out,
        }
