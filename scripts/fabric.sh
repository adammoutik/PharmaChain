#!/usr/bin/env bash
set -euo pipefail

# Bootstrap & manage Hyperledger Fabric test-network with the PharmaChain chaincode.
# Usage:
#   ./scripts/fabric.sh setup       # Download fabric-samples if missing
#   ./scripts/fabric.sh up          # Start network, create channel, deploy pharmachain
#   ./scripts/fabric.sh down        # Stop and clean up the network
#   ./scripts/fabric.sh demo        # Run cross-org CLI demonstration (Org1 -> Org2)

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FABRIC_DIR="${ROOT_DIR}/fabric-samples"
TEST_NET="${FABRIC_DIR}/test-network"
CHAINCODE_DIR="${ROOT_DIR}/chaincode/pharmachain"
CHANNEL_NAME="${CHANNEL_NAME:-mychannel}"
CC_NAME="pharmachain"

ensure_fabric_samples() {
  if [ ! -d "${TEST_NET}" ]; then
    echo "[PharmaChain] fabric-samples not found. Downloading Fabric v2.5 samples & binaries..."
    cd "${ROOT_DIR}"
    curl -sSL https://bit.ly/2ysbOFE | bash -s -- 2.5.10 1.5.13
  else
    echo "[PharmaChain] fabric-samples found at ${FABRIC_DIR}"
  fi
}

set_org1_env() {
  export PATH="${FABRIC_DIR}/bin:${PATH}"
  export FABRIC_CFG_PATH="${FABRIC_DIR}/config/"
  export CORE_PEER_TLS_ENABLED=true
  export CORE_PEER_LOCALMSPID="Org1MSP"
  export CORE_PEER_TLS_ROOTCERT_FILE="${TEST_NET}/organizations/peerOrganizations/org1.example.com/peers/peer0.org1.example.com/tls/ca.crt"
  export CORE_PEER_MSPCONFIGPATH="${TEST_NET}/organizations/peerOrganizations/org1.example.com/users/Admin@org1.example.com/msp"
  export CORE_PEER_ADDRESS="localhost:7051"
}

set_org2_env() {
  export PATH="${FABRIC_DIR}/bin:${PATH}"
  export FABRIC_CFG_PATH="${FABRIC_DIR}/config/"
  export CORE_PEER_TLS_ENABLED=true
  export CORE_PEER_LOCALMSPID="Org2MSP"
  export CORE_PEER_TLS_ROOTCERT_FILE="${TEST_NET}/organizations/peerOrganizations/org2.example.com/peers/peer0.org2.example.com/tls/ca.crt"
  export CORE_PEER_MSPCONFIGPATH="${TEST_NET}/organizations/peerOrganizations/org2.example.com/users/Admin@org2.example.com/msp"
  export CORE_PEER_ADDRESS="localhost:9051"
}

invoke_cc() {
  local payload="$1"
  peer chaincode invoke \
    -o localhost:7050 \
    --ordererTLSHostnameOverride orderer.example.com \
    --tls \
    --cafile "${TEST_NET}/organizations/ordererOrganizations/example.com/orderers/orderer.example.com/msp/tlscacerts/tlsca.example.com-cert.pem" \
    -C "${CHANNEL_NAME}" \
    -n "${CC_NAME}" \
    --peerAddresses localhost:7051 \
    --tlsRootCertFiles "${TEST_NET}/organizations/peerOrganizations/org1.example.com/peers/peer0.org1.example.com/tls/ca.crt" \
    --peerAddresses localhost:9051 \
    --tlsRootCertFiles "${TEST_NET}/organizations/peerOrganizations/org2.example.com/peers/peer0.org2.example.com/tls/ca.crt" \
    --waitForEvent \
    -c "${payload}"
}

cmd="${1:-help}"
case "${cmd}" in
  setup)
    ensure_fabric_samples
    ;;
  up)
    ensure_fabric_samples
    cd "${TEST_NET}"
    ./network.sh down
    ./network.sh up createChannel -c "${CHANNEL_NAME}"
    ./network.sh deployCC -ccn "${CC_NAME}" -ccp "${CHAINCODE_DIR}" -ccl go -c "${CHANNEL_NAME}"
    set_org1_env
    echo "[PharmaChain] Initializing ledger..."
    invoke_cc '{"function":"InitLedger","Args":[]}'
    echo "[PharmaChain] Network is UP and chaincode '${CC_NAME}' is ready on channel '${CHANNEL_NAME}'."
    ;;
  down)
    if [ -d "${TEST_NET}" ]; then
      cd "${TEST_NET}"
      ./network.sh down
    fi
    ;;
  demo)
    echo "=== 1. Contexte Org1 (PharmaLab - Org1MSP) : Creation et expedition du lot LOT-DEMO-100 ==="
    set_org1_env
    invoke_cc '{"function":"CreateBatch","Args":["LOT-DEMO-100","Vaccin ThermoGuard","3000","2.0","8.0","2027-12-31"]}'
    invoke_cc '{"function":"ShipBatch","Args":["LOT-DEMO-100","Org2MSP"]}'

    echo "=== 2. Contexte Org2 (MedDistrib - Org2MSP) : Consultation, releve temperature et livraison ==="
    set_org2_env
    peer chaincode query -C "${CHANNEL_NAME}" -n "${CC_NAME}" -c '{"Args":["QueryBatch","LOT-DEMO-100"]}'
    invoke_cc '{"function":"RecordTemperature","Args":["LOT-DEMO-100","4.2","Camion frigorifique A12"]}'
    invoke_cc '{"function":"ConfirmDelivery","Args":["LOT-DEMO-100"]}'
    peer chaincode query -C "${CHANNEL_NAME}" -n "${CC_NAME}" -c '{"Args":["QueryBatch","LOT-DEMO-100"]}'
    peer chaincode query -C "${CHANNEL_NAME}" -n "${CC_NAME}" -c '{"Args":["GetBatchHistory","LOT-DEMO-100"]}'
    ;;
  *)
    echo "Usage: $0 {setup|up|down|demo}"
    exit 1
    ;;
esac
