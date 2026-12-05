# Preuves de Fonctionnement et Trame de Démonstration

## 1. Scénarios de test documentés

### Scénario A — Cycle nominal inter-organisations (Org1 → Org2)
1. **Création (`Org1MSP`)** : `CreateBatch("LOT-DEMO-100", "Vaccin ThermoGuard", 3000, 2.0, 8.0, "2027-12-31")`
   - *Résultat attendu* : transaction validée (`status:200`), lot créé avec `status = "CREATED"` et `currentOwnerMSP = "Org1MSP"`.
2. **Expédition (`Org1MSP`)** : `ShipBatch("LOT-DEMO-100", "Org2MSP")`
   - *Résultat attendu* : `status = "IN_TRANSIT"`, `recipientMSP = "Org2MSP"`.
3. **Consultation depuis la seconde organisation (`Org2MSP`)** : `QueryBatch("LOT-DEMO-100")`
   - *Résultat attendu* : `peer0.org2.example.com` retourne l'état exact enregistré par Org1.
4. **Relevé conforme (`Org2MSP`)** : `RecordTemperature("LOT-DEMO-100", 4.2, "Camion frigorifique A12")`
   - *Résultat attendu* : relevé ajouté avec `inRange: true`, statut conservé à `IN_TRANSIT`.
5. **Confirmation de réception (`Org2MSP`)** : `ConfirmDelivery("LOT-DEMO-100")`
   - *Résultat attendu* : `currentOwnerMSP = "Org2MSP"`, `status = "DELIVERED"`.

### Scénario B — Rupture de chaîne du froid et mise en quarantaine automatique
1. Depuis `Org1MSP`, créer et expédier `LOT-BREACH-01` (plage `2.0°C .. 8.0°C`).
2. Depuis `Org2MSP`, enregistrer `RecordTemperature("LOT-BREACH-01", 14.5, "Entrepôt transit")`.
   - *Résultat attendu* : `inRange: false` et transition automatique du statut vers `QUARANTINED`.
3. Tenter `ConfirmDelivery("LOT-BREACH-01")` depuis `Org2MSP`.
   - *Résultat attendu* : rejet par le chaincode (`cannot confirm delivery: batch LOT-BREACH-01 is QUARANTINED due to cold-chain breach`).

### Scénario C — Contrôle d'accès MSP
- Tenter `CreateBatch` depuis `Org2MSP` : rejet attendu (`unauthorized: only Org1MSP can create batches`).

## 2. Collecte des preuves (à exécuter sur votre machine avec Docker actif)

```bash
# 1. Démarrer le réseau et déployer le chaincode
./scripts/fabric.sh up

# 2. Exécuter la démonstration inter-organisations et sauvegarder la sortie
./scripts/fabric.sh demo | tee docs/demo_output.log

# 3. Lancer l'interface Web et capturer l'écran (Org1 puis Org2)
python client/server.py
```

## 3. Trame de présentation orale (10 minutes)

1. **Contexte et problématique (2 min)** : limites de la traçabilité centralisée dans la chaîne du froid pharmaceutique ; apport d'Hyperledger Fabric (identités MSP, registre partagé, canal privé).
2. **Architecture et modèle de données (2 min)** : présentation des 2 organisations (`Org1MSP` PharmaLab, `Org2MSP` MedDistrib), de l'orderer, du canal `mychannel` et de la structure `PharmaBatch`.
3. **Logique métier du chaincode Go (2 min)** : règles d'autorisation MSP, mise en quarantaine automatique sur excursion thermique, traçabilité via `GetHistoryForKey`.
4. **Démonstration en direct (3 min)** :
   - Création et expédition d'un lot sous l'identité **Org1**.
   - Bascule vers l'identité **Org2** dans l'interface Web, consultation du lot, relevé de température et confirmation de livraison (ou démonstration d'une mise en quarantaine).
   - Affichage de l'historique immuable (`TxID`).
5. **Bilan et perspectives (1 min)** : ajout d'une 3e organisation (régulateur/douanes) ou intégration de capteurs IoT MQTT.
