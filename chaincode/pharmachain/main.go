package main

import (
	"log"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

func main() {
	chaincode, err := contractapi.NewChaincode(&PharmaContract{})
	if err != nil {
		log.Panicf("Error creating PharmaChain chaincode: %v", err)
	}

	if err := chaincode.Start(); err != nil {
		log.Panicf("Error starting PharmaChain chaincode: %v", err)
	}
}
