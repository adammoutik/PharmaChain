# PharmaChain — Application Distribuée sur Hyperledger Fabric

Application de traçabilité pharmaceutique et de contrôle de la chaîne du froid entre un fabricant (**Org1 — PharmaLab**) et un distributeur (**Org2 — MedDistrib**), déployée sur Hyperledger Fabric (`test-network`).

## Structure du projet

```text
├── chaincode/pharmachain/      # Contrat intelligent Go (modèle PharmaBatch + règles métiers)
│   ├── go.mod
│   ├── main.go
│   └── pharmachain.go
├── client/                     # Application cliente Python (API REST + UI Web + CLI)
│   ├── static/index.html       # Interface Web multi-organisations (Org1 / Org2)
│   ├── fabric_client.py        # Passerelle CLI peer (bascule dynamique Org1MSP / Org2MSP)
│   ├── server.py               # Serveur HTTP API & UI (port 8080)
│   ├── cli_demo.py             # Démonstration automatisée bout-en-bout
│   └── test_client.py          # Tests unitaires du client
├── scripts/
│   └── fabric.sh               # Bootstrap fabric-samples, démarrage réseau, déploiement & démo
├── docs/
│   ├── DOCUMENT_DE_CONCEPTION.md  # Document d'architecture et spécification métier
│   └── PREUVES_ET_DEMO.md         # Scénarios de test, preuves et trame de démo (10 min)
└── README.md
```

## Prérequis

- **Docker** & **Docker Compose** (en cours d'exécution)
- **Git**, **cURL**, **Bash** (WSL2 recommandé sur Windows)
- **Go 1.21+** (dans WSL2/Linux pour le packaging du chaincode)
- **Python 3.10+** (pour le serveur client et l'interface web, aucune dépendance externe requise)

## Démarrage rapide

```bash
git clone <URL_DU_DEPOT_GITHUB>
cd blockchainpj
```

### 1. Démarrer le réseau Fabric et déployer le chaincode

Depuis un terminal Bash (WSL2 sur Windows ou Linux/macOS) :

```bash
chmod +x scripts/fabric.sh
./scripts/fabric.sh up
```

Ce script :
1. Télécharge `fabric-samples` (si absent) avec les binaires et images Docker Fabric v2.5.
2. Démarre `peer0.org1.example.com` (`7051`), `peer0.org2.example.com` (`9051`) et `orderer.example.com` (`7050`).
3. Crée le canal `mychannel`.
4. Déploie le chaincode Go `pharmachain` et exécute `InitLedger`.

### 2. Lancer l'application cliente (API + Interface Web)

```bash
python client/server.py
```

Ouvrir ensuite [http://127.0.0.1:8080](http://127.0.0.1:8080) dans un navigateur. Le sélecteur en haut à droite permet de basculer entre **Org1 (PharmaLab)** et **Org2 (MedDistrib)**.

### 3. Exécuter la démonstration inter-organisations en CLI

```bash
./scripts/fabric.sh demo
# ou via Python :
python client/cli_demo.py
```

### 4. Arrêter le réseau

```bash
./scripts/fabric.sh down
```
