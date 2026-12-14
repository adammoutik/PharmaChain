# PharmaChain — Application Distribuée sur Hyperledger Fabric

Application de traçabilité pharmaceutique et de contrôle de la chaîne du froid entre un fabricant (**Org1 — PharmaLab**) et un distributeur (**Org2 — MedDistrib**), déployée sur Hyperledger Fabric (`test-network`).

## Structure du projet

```text
├── chaincode/pharmachain/      # Contrat intelligent Go (modèle PharmaBatch + règles métiers)
│   ├── go.mod
│   ├── main.go
│   └── pharmachain.go
├── client/                     # Application cliente Python (API REST + UI Web + CLI)
│   ├── static/                 # Interface Web multi-organisations (Org1 / Org2)
│   │   ├── index.html          # Point d'entrée de l'application (Tableau de bord, Lots, Alertes, Journal, Réseau)
│   │   └── assets/             # Styles (app.css), logique client (app.js, theme.js) et favicon
│   ├── demo_ledger.py          # Registre simulé en mémoire (mode --demo, règles identiques au chaincode)
│   ├── fabric_client.py        # Passerelle CLI peer (bascule dynamique Org1MSP / Org2MSP)
│   ├── server.py               # Serveur HTTP API & UI (port 8080, validation & en-têtes CSP)
│   ├── cli_demo.py             # Démonstration automatisée bout-en-bout
│   └── test_client.py          # Tests unitaires et d'intégration API
├── scripts/
│   └── fabric.sh               # Bootstrap fabric-samples, démarrage réseau, déploiement & démo
├── docs/
│   ├── DOCUMENT_DE_CONCEPTION.md  # Document d'architecture et spécification métier
│   └── PREUVES_ET_DEMO.md         # Scénarios de test, preuves et trame de démo (10 min)
└── README.md
```

## Prérequis et installation complète

Les outils suivants sont nécessaires pour exécuter le réseau Hyperledger Fabric et l'application cliente :

- **Docker** & **Docker Compose** (en cours d'exécution)
- **Git**, **cURL**, **jq** et **Bash**
- **Go 1.21+** (pour compiler et packager le chaincode)
- **Python 3.10+** (pour le serveur client et l'interface web, aucune dépendance `pip` externe requise)

### Option A — Windows (WSL2 + Docker Desktop)

1. **Installer WSL2 (Ubuntu)** dans PowerShell (Administrateur) puis redémarrer le PC si demandé :
   ```powershell
   wsl --install
   ```
2. **Installer Docker Desktop** depuis [docker.com/products/docker-desktop](https://www.docker.com/products/docker-desktop/), le lancer, puis activer l'intégration WSL2 dans **Settings → Resources → WSL Integration** pour votre distribution Ubuntu.
3. **Installer Git et Python 3.10+** sur Windows :
   ```powershell
   winget install Git.Git Python.Python.3.12
   ```
   Configurer Git pour éviter les problèmes de fins de ligne et de chemins longs :
   ```powershell
   git config --global core.autocrlf false
   git config --global core.longpaths true
   ```
4. **Installer cURL, jq et Go 1.21+ dans le terminal Ubuntu (WSL2)** :
   ```bash
   sudo apt-get update && sudo apt-get install -y git curl jq
   curl -LO https://go.dev/dl/go1.22.5.linux-amd64.tar.gz
   sudo rm -rf /usr/local/go && sudo tar -C /usr/local -xzf go1.22.5.linux-amd64.tar.gz
   rm go1.22.5.linux-amd64.tar.gz
   echo 'export PATH=$PATH:/usr/local/go/bin' >> ~/.bashrc
   source ~/.bashrc
   ```

### Option B — Linux (Ubuntu / Debian)

```bash
# 1. Outils de base et Python
sudo apt-get update && sudo apt-get install -y git curl jq python3 ca-certificates

# 2. Docker Engine & Docker Compose plugin
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
newgrp docker

# 3. Go 1.22+
curl -LO https://go.dev/dl/go1.22.5.linux-amd64.tar.gz
sudo rm -rf /usr/local/go && sudo tar -C /usr/local -xzf go1.22.5.linux-amd64.tar.gz
rm go1.22.5.linux-amd64.tar.gz
echo 'export PATH=$PATH:/usr/local/go/bin' >> ~/.bashrc
source ~/.bashrc
```

### Option C — macOS (Homebrew)

1. Installer [Docker Desktop for Mac](https://www.docker.com/products/docker-desktop/) et le démarrer.
2. Installer les autres prérequis via Homebrew :
   ```bash
   brew install git curl jq go python@3.12
   ```

### Vérification des prérequis

Avant de lancer le projet, vérifiez que toutes les commandes répondent correctement (et que Docker est bien démarré) :

```bash
docker --version
docker compose version
git --version
curl --version
jq --version
go version
python --version || python3 --version
```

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

Avec le réseau Hyperledger Fabric démarré :

```bash
python client/server.py
```

Pour prévisualiser ou présenter l'interface sans démarrer Docker/Fabric (registre simulé en mémoire avec les mêmes règles métier et un jeu de lots pré-rempli) :

```bash
python client/server.py --demo
```

Ouvrir ensuite [http://127.0.0.1:8080](http://127.0.0.1:8080) dans un navigateur. Le sélecteur d'identité en haut à droite permet de basculer entre **Org1 (PharmaLab)** et **Org2 (MedDistrib)** ; l'interface adapte les actions autorisées, affiche les courbes de température, les alertes de chaîne du froid, le journal des transactions et l'historique immuable par lot.

### 3. Exécuter les tests client et API

```bash
python -m unittest discover -s client -p "test_*.py" -v
```

### 4. Exécuter la démonstration inter-organisations en CLI

```bash
./scripts/fabric.sh demo
# ou via Python :
python client/cli_demo.py
```

### 5. Arrêter le réseau

```bash
./scripts/fabric.sh down
```
