# PharmaChain — Simple & Clear Project Guide

This guide explains how **PharmaChain** works in plain language, so you can understand every part of the project and explain it confidently to anyone.

---

## 1. The Big Picture (in 30 Seconds)

**The problem:**  
Medicines like vaccines and insulin must stay cold (for example, between **2°C and 8°C**) from the factory to the hospital or pharmacy. Normally, the factory keeps its own records and the delivery/distributor company keeps its own records. If a batch spoils because it got too warm, each company can blame the other or edit its own logs.

**Our solution (PharmaChain):**  
Both companies share **one tamper-proof digital ledger** (a Hyperledger Fabric blockchain). Every step—creating a batch, shipping it, recording temperatures, and confirming delivery—is signed by the company that did it and saved permanently. Neither company can secretly erase or alter the history.

If a temperature reading goes outside the safe range, the smart contract **automatically locks the batch as `QUARANTINED`** so it cannot be delivered.

---

## 2. Why Hyperledger Fabric (and Not a Normal Database or Bitcoin)?

- **Normal database:** One company owns the database and has admin rights, so the other company has to blindly trust them.
- **Public blockchain (Bitcoin/Ethereum):** Anyone in the world can join and read the data, which is bad for private business/medical supply chains.
- **Hyperledger Fabric (permissioned blockchain):**
  - **Private club:** Only invited organizations (`Org1MSP` and `Org2MSP`) can join the `mychannel` network.
  - **Digital IDs (MSP / certificates):** Every action is cryptographically signed, so we always know *which* company performed it.
  - **Shared rules (Chaincode):** Both companies run the exact same smart contract rules—no one can bypass them.
  - **Full audit trail:** Fabric keeps the complete history of every change (`GetBatchHistory`), not just the latest value.

---

## 3. Who Are the Actors?

| Organization | Fabric ID | Role in Real Life | Network Node |
| :--- | :--- | :--- | :--- |
| **PharmaLab** | `Org1MSP` | **Manufacturer** — Creates medicine batches, sets safe temperature limits, and ships them. | `peer0.org1.example.com` (port `7051`) |
| **MedDistrib** | `Org2MSP` | **Distributor** — Checks batches, logs transit temperatures, and confirms delivery. | `peer0.org2.example.com` (port `9051`) |
| **Orderer** | `OrdererMSP` | **Referee / Notary** — Puts approved transactions in order and packs them into blocks. | `orderer.example.com` (port `7050`) |

Both peers sit on the same private channel called **`mychannel`** and keep an identical copy of the ledger.

---

## 4. How the Project Folders Fit Together

Think of the project in **4 simple layers**:

```text
[ Browser UI (index.html) ]
           │  HTTP requests (GET / POST)
           ▼
[ Python Web Server (client/server.py) ]
           │  Calls Python wrapper
           ▼
[ Fabric Gateway (client/fabric_client.py) ]
           │  Runs `peer` CLI as Org1 or Org2 (via WSL2 on Windows)
           ▼
[ Hyperledger Fabric Network (fabric-samples/test-network) ]
           │  Executes smart contract
           ▼
[ Go Chaincode (chaincode/pharmachain/pharmachain.go) ]
```

Here is what each folder does:

- **`chaincode/pharmachain/`** — The **brain / rules** written in Go (`pharmachain.go`, `main.go`). It defines what a medicine batch looks like and enforces all business rules on the blockchain.
- **`client/`** — The **user-facing app** written in Python + HTML:
  - `static/index.html`: The web dashboard where you can switch between **Org1 (PharmaLab)** and **Org2 (MedDistrib)** in the top-right corner.
  - `server.py`: A lightweight web server (`http://127.0.0.1:8080`) that serves the webpage and exposes `/api/...` endpoints.
  - `fabric_client.py`: Translates Python calls into Hyperledger Fabric `peer chaincode query` and `peer chaincode invoke` commands.
  - `cli_demo.py`: A terminal script that runs a full Org1 → Org2 scenario automatically.
  - `test_client.py`: Unit tests for `FabricClient`.
- **`scripts/fabric.sh`** — The **one-click automation script**. It downloads `fabric-samples` (if missing), starts the Docker containers, creates `mychannel`, deploys the `pharmachain` chaincode, and seeds sample data (`InitLedger`).
- **`docs/`** — Documentation, architecture, test scenarios, and recorded demo logs (`demo_output.log`).

---

## 5. What Data Is Stored on the Blockchain?

Each medicine batch (`PharmaBatch`) is stored as a JSON record identified by its `batchID` (for example, `LOT-2026-001`):

- **Identity:** `batchID`, `productName`, `quantity`, `expiryDate`
- **Ownership:**
  - `manufacturer`: Who made it (`Org1MSP`)
  - `currentOwnerMSP`: Who currently owns it (`Org1MSP` or `Org2MSP`)
  - `recipientMSP`: Who it is being shipped to (`Org2MSP`)
- **Cold-chain rules:** `minTempC` and `maxTempC` (e.g. `2.0` to `8.0` °C)
- **Current state:** `status` (`CREATED`, `IN_TRANSIT`, `DELIVERED`, or `QUARANTINED`)
- **Temperature log:** `temperatureLogs` — a list of readings, each with `timestamp`, `tempC`, `recordedByMSP`, `location`, and `inRange` (`true`/`false`)
- **Timestamps:** `createdAt` and `updatedAt`

---

## 6. How a Batch Moves Through Its Lifecycle

```text
  [CREATED] ──(ShipBatch)──▶ [IN_TRANSIT] ──(ConfirmDelivery)──▶ [DELIVERED]
                                  │
                     (RecordTemperature out of range)
                                  ▼
                            [QUARANTINED]  (Delivery is blocked!)
```

### Smart Contract Functions (`pharmachain.go`)

1. **`InitLedger()`**  
   Adds 3 starter batches (`LOT-2026-001`, `LOT-2026-002`, `LOT-2026-003`) so the dashboard isn't empty on first launch.

2. **`CreateBatch(batchID, productName, quantity, minTempC, maxTempC, expiryDate)`**  
   - *Who can call it:* **Only `Org1MSP` (PharmaLab)**. If `Org2MSP` tries, the chaincode rejects it.
   - *Checks:* `quantity > 0`, `minTempC < maxTempC`, and `batchID` does not already exist.
   - *Result:* Creates the batch with status `CREATED`.

3. **`ShipBatch(batchID, targetMSP)`**  
   - *Who can call it:* Only the current owner (`Org1MSP`), and only if status is `CREATED`.
   - *Result:* Changes status to `IN_TRANSIT` and sets `recipientMSP` (e.g. `Org2MSP`).

4. **`RecordTemperature(batchID, tempC, location)`**  
   - *Who can call it:* Either organization, as long as the batch is not already `QUARANTINED`.
   - *Automatic rule:* Checks if `minTempC <= tempC <= maxTempC`.
     - If **yes** (`inRange: true`): logs the temperature and keeps the current status.
     - If **no** (`inRange: false`): logs the temperature **and automatically sets status to `QUARANTINED`**.

5. **`ConfirmDelivery(batchID)`**  
   - *Who can call it:* Only the designated `recipientMSP` (`Org2MSP`), and only if status is `IN_TRANSIT`.
   - *Safety rule:* If the batch is `QUARANTINED`, delivery is **blocked** with an error.
   - *Result:* Transfers `currentOwnerMSP` to `Org2MSP` and sets status to `DELIVERED`.

6. **Read-Only Queries (no ledger change)**  
   - `QueryBatch(batchID)` — Get one batch.
   - `GetAllBatches()` — List all batches.
   - `GetBatchesByStatus(status)` — Filter batches by status.
   - `GetBatchHistory(batchID)` — Return every past version of the batch with its `txId` and timestamp.

---

## 7. How Org1 / Org2 Switching Works in the App

When you pick **Org1 (PharmaLab)** or **Org2 (MedDistrib)** in the Web UI:
1. The browser sends an `X-Fabric-Org: org1` (or `org2`) header (or `"org"` in the JSON body) to `client/server.py`.
2. `fabric_client.py` loads that organization's TLS certificate, MSP admin identity, and peer address (`localhost:7051` for Org1, `localhost:9051` for Org2).
3. It runs the `peer` command under that organization's identity.

That is why switching to Org2 in the UI lets you:
- **See** the batch Org1 just created (because both peers share `mychannel`).
- **Fail** if you try to `CreateBatch` as Org2 (proving MSP access control works).
- **Succeed** when confirming delivery as Org2 (transferring ownership from `Org1MSP` to `Org2MSP`).

---

## 8. Quick Cheat Sheet for Explaining the Project

If someone asks *"What is your project?"*, you can explain it in 4 sentences:

1. **Subject & Domain:** *"Our project is **PharmaChain**, a pharmaceutical cold-chain traceability app built on Hyperledger Fabric."*
2. **The Network:** *"We run a permissioned Fabric network with two organizations—**PharmaLab (`Org1MSP`)** as the manufacturer and **MedDistrib (`Org2MSP`)** as the distributor—plus an **Orderer**, all sharing one private channel (`mychannel`)."*
3. **The Smart Contract:** *"We wrote a custom Go chaincode (`pharmachain`) that manages medicine batches (`PharmaBatch`), enforces who can create or receive a batch, and automatically puts a batch into `QUARANTINED` status if a temperature reading breaks its safe range—blocking delivery."*
4. **The Client App:** *"We built a Python REST server and Web UI where you can switch between Org1 and Org2 live, execute transactions on the blockchain, and inspect the immutable transaction history (`GetBatchHistory`)."*
