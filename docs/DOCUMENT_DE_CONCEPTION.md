# Document de Conception — PharmaChain

## 1. Problème traité et justification d'Hyperledger Fabric

La distribution de produits pharmaceutiques thermosensibles (vaccins, insulines, sérums) implique plusieurs acteurs indépendants : fabricants, transporteurs et distributeurs. Lorsqu'une rupture de la chaîne du froid survient, chaque acteur maintient ses propres journaux internes, ce qui complique l'attribution des responsabilités et expose le patient à des produits altérés.

**Pourquoi une blockchain permissionnée (Hyperledger Fabric) ?**
- **Identités vérifiées (MSP)** : chaque organisation (`Org1MSP`, `Org2MSP`) signe ses transactions avec des certificats X.509 délivrés par une autorité de certification.
- **Immutabilité et auditabilité** : chaque changement d'état et chaque relevé de température sont horodatés et conservés dans l'historique du registre (`GetHistoryForKey`).
- **Confidentialité et accès restreint** : contrairement à une blockchain publique, l'accès au canal `mychannel` est limité aux organisations autorisées.
- **Règles métiers partagées** : l'endorsement multi-organisations garantit que les deux parties valident les transitions critiques selon le même contrat intelligent.

## 2. Acteurs du système

| Organisation | Identifiant MSP | Rôle métier | Nœud Fabric |
| :--- | :--- | :--- | :--- |
| **PharmaLab** | `Org1MSP` | Fabricant : enregistre les lots, définit la plage thermique tolérée et initie l'expédition. | `peer0.org1.example.com:7051` |
| **MedDistrib** | `Org2MSP` | Distributeur : suit la température en transit, valide la réception et consulte la traçabilité. | `peer0.org2.example.com:9051` |
| **Service d'ordonnancement** | `OrdererMSP` | Ordonne les transactions approuvées et forme les blocs du canal `mychannel`. | `orderer.example.com:7050` |

## 3. Architecture distribuée

```mermaid
flowchart LR
    UI["Interface Web / CLI Python\n(client/server.py)"] -->|Identité Org1MSP| P1["peer0.org1.example.com\n(Port 7051)"]
    UI -->|Identité Org2MSP| P2["peer0.org2.example.com\n(Port 9051)"]
    P1 <-->|Endorsement & Gossip| P2
    P1 -->|Transactions approuvées| ORD["orderer.example.com\n(Port 7050)"]
    P2 -->|Transactions approuvées| ORD
    ORD -->|Blocs ordonnés| P1
    ORD -->|Blocs ordonnés| P2
```

## 4. Modèle de données (`PharmaBatch`)

Chaque lot est stocké sous forme d'objet JSON indexé par `batchID` dans le registre de `mychannel` :

- `batchID` (`string`) : identifiant unique du lot (ex. `LOT-2026-001`)
- `productName` (`string`) : désignation du produit pharmaceutique
- `manufacturer` (`string`) : MSP créateur (`Org1MSP`)
- `currentOwnerMSP` (`string`) : détenteur actuel (`Org1MSP` ou `Org2MSP`)
- `recipientMSP` (`string`) : destinataire désigné lors de l'expédition
- `quantity` (`int`) : nombre d'unités
- `minTempC` / `maxTempC` (`float64`) : plage de température autorisée (°C)
- `status` (`string`) : `CREATED` | `IN_TRANSIT` | `DELIVERED` | `QUARANTINED`
- `expiryDate` (`string`) : date d'expiration (ISO 8601)
- `temperatureLogs` (`[]TempReading`) : historique des relevés (`timestamp`, `tempC`, `recordedByMSP`, `location`, `inRange`)

## 5. Règles métiers et opérations du chaincode

| Fonction | Accès / Préconditions | Effet sur le registre |
| :--- | :--- | :--- |
| `InitLedger()` | Initialisation | Crée 3 lots de démonstration (`LOT-2026-001` à `003`). |
| `CreateBatch(...)` | Réservé à `Org1MSP`, `quantity > 0`, `minTempC < maxTempC`, ID unique | Crée un lot au statut `CREATED`. |
| `ShipBatch(id, targetMSP)` | Propriétaire actuel uniquement, statut `CREATED` | Passe le statut à `IN_TRANSIT` et fixe `recipientMSP`. |
| `RecordTemperature(id, tempC, loc)` | Lot non `QUARANTINED` | Ajoute un relevé. **Si `tempC` hors plage, passe automatiquement le lot en `QUARANTINED`.** |
| `ConfirmDelivery(id)` | Destinataire désigné (`Org2MSP`), statut `IN_TRANSIT` (bloqué si `QUARANTINED`) | Transfère `currentOwnerMSP` à `Org2MSP` et passe le statut à `DELIVERED`. |
| `QueryBatch(id)` / `GetAllBatches()` | Lecture depuis tout membre du canal | Retourne l'état courant du lot ou de tous les lots. |
| `GetBatchHistory(id)` | Lecture depuis tout membre du canal | Retourne l'historique complet des transactions (`TxID`, horodatage, état). |
