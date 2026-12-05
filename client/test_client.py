"""Unit tests for the PharmaChain FabricClient wrapper."""

import unittest
from pathlib import Path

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
        # On Windows paths like C:\Users\... convert to /mnt/c/Users/...
        p = Path("C:/Users/adam/Desktop/blockchainpj")
        converted = _to_wsl_path(p)
        if p.as_posix().startswith("C:"):
            self.assertTrue(converted.startswith("/mnt/c/"))


if __name__ == "__main__":
    unittest.main()
