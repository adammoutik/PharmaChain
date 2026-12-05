"""End-to-end CLI demonstration across Org1 (PharmaLab) and Org2 (MedDistrib)."""

from __future__ import annotations

import json
from fabric_client import FabricClient


def main() -> None:
    client = FabricClient()
    batch_id = "LOT-CLI-2026"

    print("1. [Org1MSP] Création du lot pharmaceutique...")
    print(client.invoke("org1", "CreateBatch", batch_id, "Anticorps Mono-X", 1500, 2.0, 8.0, "2027-11-30"))

    print("\n2. [Org1MSP] Expédition vers Org2MSP...")
    print(client.invoke("org1", "ShipBatch", batch_id, "Org2MSP"))

    print("\n3. [Org2MSP] Consultation du lot depuis peer0.org2...")
    batch = client.query("org2", "QueryBatch", batch_id)
    print(json.dumps(batch, indent=2, ensure_ascii=False))

    print("\n4. [Org2MSP] Enregistrement d'un relevé conforme (5.2°C)...")
    print(client.invoke("org2", "RecordTemperature", batch_id, 5.2, "Hub MedDistrib Lyon"))

    print("\n5. [Org2MSP] Confirmation de livraison (transfert de propriété)...")
    print(client.invoke("org2", "ConfirmDelivery", batch_id))

    print("\n6. [Org2MSP] Historique complet du registre (GetBatchHistory)...")
    history = client.query("org2", "GetBatchHistory", batch_id)
    print(json.dumps(history, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
