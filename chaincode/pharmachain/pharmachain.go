package main

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/hyperledger/fabric-contract-api-go/v2/contractapi"
)

const (
	StatusCreated     = "CREATED"
	StatusInTransit   = "IN_TRANSIT"
	StatusDelivered   = "DELIVERED"
	StatusQuarantined = "QUARANTINED"

	ManufacturerMSP = "Org1MSP"
	DistributorMSP  = "Org2MSP"
)

// TempReading represents a single cold-chain temperature measurement.
type TempReading struct {
	Timestamp     string  `json:"timestamp"`
	TempC         float64 `json:"tempC"`
	RecordedByMSP string  `json:"recordedByMSP"`
	Location      string  `json:"location"`
	InRange       bool    `json:"inRange"`
}

// PharmaBatch represents a traceable pharmaceutical lot on the ledger.
type PharmaBatch struct {
	BatchID         string        `json:"batchID"`
	ProductName     string        `json:"productName"`
	Manufacturer    string        `json:"manufacturer"`
	CurrentOwnerMSP string        `json:"currentOwnerMSP"`
	RecipientMSP    string        `json:"recipientMSP"`
	Quantity        int           `json:"quantity"`
	MinTempC        float64       `json:"minTempC"`
	MaxTempC        float64       `json:"maxTempC"`
	Status          string        `json:"status"`
	ExpiryDate      string        `json:"expiryDate"`
	TemperatureLogs []TempReading `json:"temperatureLogs"`
	CreatedAt       string        `json:"createdAt"`
	UpdatedAt       string        `json:"updatedAt"`
}

// HistoryRecord represents one historical ledger state for auditability.
type HistoryRecord struct {
	TxID      string       `json:"txId"`
	Timestamp string       `json:"timestamp"`
	IsDelete  bool         `json:"isDelete"`
	Record    *PharmaBatch `json:"record,omitempty"`
}

// PharmaContract implements the PharmaChain smart contract.
type PharmaContract struct {
	contractapi.Contract
}

func getTxTimestamp(ctx contractapi.TransactionContextInterface) (string, error) {
	ts, err := ctx.GetStub().GetTxTimestamp()
	if err != nil {
		return "", fmt.Errorf("failed to get transaction timestamp: %w", err)
	}
	return time.Unix(ts.Seconds, int64(ts.Nanos)).UTC().Format(time.RFC3339), nil
}

func (c *PharmaContract) putBatch(ctx contractapi.TransactionContextInterface, batch *PharmaBatch) error {
	data, err := json.Marshal(batch)
	if err != nil {
		return fmt.Errorf("failed to marshal batch %s: %w", batch.BatchID, err)
	}
	return ctx.GetStub().PutState(batch.BatchID, data)
}

// InitLedger seeds the ledger with initial sample pharmaceutical batches.
func (c *PharmaContract) InitLedger(ctx contractapi.TransactionContextInterface) error {
	now, err := getTxTimestamp(ctx)
	if err != nil {
		return err
	}

	batches := []PharmaBatch{
		{
			BatchID:         "LOT-2026-001",
			ProductName:     "Vaccin CryoVax-A",
			Manufacturer:    ManufacturerMSP,
			CurrentOwnerMSP: ManufacturerMSP,
			RecipientMSP:    DistributorMSP,
			Quantity:        5000,
			MinTempC:        2.0,
			MaxTempC:        8.0,
			Status:          StatusCreated,
			ExpiryDate:      "2027-06-30",
			TemperatureLogs: []TempReading{
				{Timestamp: now, TempC: 4.5, RecordedByMSP: ManufacturerMSP, Location: "Entrepôt PharmaLab", InRange: true},
			},
			CreatedAt: now,
			UpdatedAt: now,
		},
		{
			BatchID:         "LOT-2026-002",
			ProductName:     "Insuline Glargine 100UI",
			Manufacturer:    ManufacturerMSP,
			CurrentOwnerMSP: ManufacturerMSP,
			RecipientMSP:    DistributorMSP,
			Quantity:        2500,
			MinTempC:        2.0,
			MaxTempC:        8.0,
			Status:          StatusInTransit,
			ExpiryDate:      "2027-09-15",
			TemperatureLogs: []TempReading{
				{Timestamp: now, TempC: 5.1, RecordedByMSP: ManufacturerMSP, Location: "Quai expédition Org1", InRange: true},
			},
			CreatedAt: now,
			UpdatedAt: now,
		},
		{
			BatchID:         "LOT-2026-003",
			ProductName:     "Sérum Immunoglobuline",
			Manufacturer:    ManufacturerMSP,
			CurrentOwnerMSP: DistributorMSP,
			RecipientMSP:    DistributorMSP,
			Quantity:        1200,
			MinTempC:        -20.0,
			MaxTempC:        -15.0,
			Status:          StatusDelivered,
			ExpiryDate:      "2028-01-20",
			TemperatureLogs: []TempReading{
				{Timestamp: now, TempC: -17.5, RecordedByMSP: DistributorMSP, Location: "Chambre froide MedDistrib", InRange: true},
			},
			CreatedAt: now,
			UpdatedAt: now,
		},
	}

	for i := range batches {
		exists, err := c.BatchExists(ctx, batches[i].BatchID)
		if err != nil {
			return err
		}
		if exists {
			continue
		}
		if err := c.putBatch(ctx, &batches[i]); err != nil {
			return err
		}
	}
	return nil
}

// BatchExists returns true when a batch with the given ID exists in world state.
func (c *PharmaContract) BatchExists(ctx contractapi.TransactionContextInterface, batchID string) (bool, error) {
	data, err := ctx.GetStub().GetState(batchID)
	if err != nil {
		return false, fmt.Errorf("failed to read from world state: %w", err)
	}
	return data != nil, nil
}

// CreateBatch registers a new pharmaceutical batch. Only Org1MSP (manufacturer) is authorized.
func (c *PharmaContract) CreateBatch(
	ctx contractapi.TransactionContextInterface,
	batchID string,
	productName string,
	quantity int,
	minTempC float64,
	maxTempC float64,
	expiryDate string,
) error {
	clientMSP, err := ctx.GetClientIdentity().GetMSPID()
	if err != nil {
		return fmt.Errorf("failed to get client MSP ID: %w", err)
	}
	if clientMSP != ManufacturerMSP {
		return fmt.Errorf("unauthorized: only %s can create batches (caller: %s)", ManufacturerMSP, clientMSP)
	}

	if batchID == "" || productName == "" || expiryDate == "" {
		return fmt.Errorf("batchID, productName, and expiryDate are required")
	}
	if quantity <= 0 {
		return fmt.Errorf("quantity must be positive, got %d", quantity)
	}
	if minTempC >= maxTempC {
		return fmt.Errorf("minTempC (%.2f) must be strictly less than maxTempC (%.2f)", minTempC, maxTempC)
	}

	exists, err := c.BatchExists(ctx, batchID)
	if err != nil {
		return err
	}
	if exists {
		return fmt.Errorf("batch %s already exists", batchID)
	}

	now, err := getTxTimestamp(ctx)
	if err != nil {
		return err
	}

	batch := PharmaBatch{
		BatchID:         batchID,
		ProductName:     productName,
		Manufacturer:    clientMSP,
		CurrentOwnerMSP: clientMSP,
		RecipientMSP:    "",
		Quantity:        quantity,
		MinTempC:        minTempC,
		MaxTempC:        maxTempC,
		Status:          StatusCreated,
		ExpiryDate:      expiryDate,
		TemperatureLogs: []TempReading{},
		CreatedAt:       now,
		UpdatedAt:       now,
	}

	return c.putBatch(ctx, &batch)
}

// ShipBatch marks a CREATED batch as IN_TRANSIT toward targetMSP.
func (c *PharmaContract) ShipBatch(
	ctx contractapi.TransactionContextInterface,
	batchID string,
	targetMSP string,
) error {
	batch, err := c.QueryBatch(ctx, batchID)
	if err != nil {
		return err
	}

	clientMSP, err := ctx.GetClientIdentity().GetMSPID()
	if err != nil {
		return fmt.Errorf("failed to get client MSP ID: %w", err)
	}
	if batch.CurrentOwnerMSP != clientMSP {
		return fmt.Errorf("unauthorized: only current owner %s can ship batch %s (caller: %s)", batch.CurrentOwnerMSP, batchID, clientMSP)
	}
	if batch.Status != StatusCreated {
		return fmt.Errorf("batch %s cannot be shipped from status %s", batchID, batch.Status)
	}
	if targetMSP == "" {
		return fmt.Errorf("targetMSP is required")
	}

	now, err := getTxTimestamp(ctx)
	if err != nil {
		return err
	}

	batch.Status = StatusInTransit
	batch.RecipientMSP = targetMSP
	batch.UpdatedAt = now
	return c.putBatch(ctx, batch)
}

// RecordTemperature appends a cold-chain reading and automatically quarantines the batch on excursion.
func (c *PharmaContract) RecordTemperature(
	ctx contractapi.TransactionContextInterface,
	batchID string,
	tempC float64,
	location string,
) error {
	batch, err := c.QueryBatch(ctx, batchID)
	if err != nil {
		return err
	}
	if batch.Status == StatusQuarantined {
		return fmt.Errorf("batch %s is already QUARANTINED", batchID)
	}

	clientMSP, err := ctx.GetClientIdentity().GetMSPID()
	if err != nil {
		return fmt.Errorf("failed to get client MSP ID: %w", err)
	}

	now, err := getTxTimestamp(ctx)
	if err != nil {
		return err
	}

	inRange := tempC >= batch.MinTempC && tempC <= batch.MaxTempC
	reading := TempReading{
		Timestamp:     now,
		TempC:         tempC,
		RecordedByMSP: clientMSP,
		Location:      location,
		InRange:       inRange,
	}

	batch.TemperatureLogs = append(batch.TemperatureLogs, reading)
	if !inRange {
		batch.Status = StatusQuarantined
	}
	batch.UpdatedAt = now
	return c.putBatch(ctx, batch)
}

// ConfirmDelivery transfers ownership to the recipient MSP when the batch is IN_TRANSIT and not quarantined.
func (c *PharmaContract) ConfirmDelivery(
	ctx contractapi.TransactionContextInterface,
	batchID string,
) error {
	batch, err := c.QueryBatch(ctx, batchID)
	if err != nil {
		return err
	}

	clientMSP, err := ctx.GetClientIdentity().GetMSPID()
	if err != nil {
		return fmt.Errorf("failed to get client MSP ID: %w", err)
	}

	if batch.Status == StatusQuarantined {
		return fmt.Errorf("cannot confirm delivery: batch %s is QUARANTINED due to cold-chain breach", batchID)
	}
	if batch.Status != StatusInTransit {
		return fmt.Errorf("batch %s must be IN_TRANSIT to confirm delivery (current: %s)", batchID, batch.Status)
	}
	if batch.RecipientMSP != "" && batch.RecipientMSP != clientMSP {
		return fmt.Errorf("unauthorized: only designated recipient %s can confirm delivery (caller: %s)", batch.RecipientMSP, clientMSP)
	}

	now, err := getTxTimestamp(ctx)
	if err != nil {
		return err
	}

	batch.CurrentOwnerMSP = clientMSP
	batch.Status = StatusDelivered
	batch.UpdatedAt = now
	return c.putBatch(ctx, batch)
}

// QueryBatch returns the current state of a pharmaceutical batch.
func (c *PharmaContract) QueryBatch(ctx contractapi.TransactionContextInterface, batchID string) (*PharmaBatch, error) {
	data, err := ctx.GetStub().GetState(batchID)
	if err != nil {
		return nil, fmt.Errorf("failed to read batch %s: %w", batchID, err)
	}
	if data == nil {
		return nil, fmt.Errorf("batch %s does not exist", batchID)
	}

	var batch PharmaBatch
	if err := json.Unmarshal(data, &batch); err != nil {
		return nil, fmt.Errorf("failed to unmarshal batch %s: %w", batchID, err)
	}
	return &batch, nil
}

// GetAllBatches returns all pharmaceutical batches stored in world state.
func (c *PharmaContract) GetAllBatches(ctx contractapi.TransactionContextInterface) ([]*PharmaBatch, error) {
	resultsIterator, err := ctx.GetStub().GetStateByRange("", "")
	if err != nil {
		return nil, fmt.Errorf("failed to query state range: %w", err)
	}
	defer resultsIterator.Close()

	batches := []*PharmaBatch{}
	for resultsIterator.HasNext() {
		queryResponse, err := resultsIterator.Next()
		if err != nil {
			return nil, err
		}
		var batch PharmaBatch
		if err := json.Unmarshal(queryResponse.Value, &batch); err != nil {
			return nil, err
		}
		batches = append(batches, &batch)
	}
	return batches, nil
}

// GetBatchesByStatus filters batches by their lifecycle status.
func (c *PharmaContract) GetBatchesByStatus(ctx contractapi.TransactionContextInterface, status string) ([]*PharmaBatch, error) {
	all, err := c.GetAllBatches(ctx)
	if err != nil {
		return nil, err
	}
	filtered := []*PharmaBatch{}
	for _, b := range all {
		if b.Status == status {
			filtered = append(filtered, b)
		}
	}
	return filtered, nil
}

// GetBatchHistory returns the complete immutable transaction history for a batch.
func (c *PharmaContract) GetBatchHistory(ctx contractapi.TransactionContextInterface, batchID string) ([]HistoryRecord, error) {
	historyIter, err := ctx.GetStub().GetHistoryForKey(batchID)
	if err != nil {
		return nil, fmt.Errorf("failed to get history for %s: %w", batchID, err)
	}
	defer historyIter.Close()

	history := []HistoryRecord{}
	for historyIter.HasNext() {
		mod, err := historyIter.Next()
		if err != nil {
			return nil, err
		}
		rec := HistoryRecord{
			TxID:      mod.TxId,
			Timestamp: time.Unix(mod.Timestamp.Seconds, int64(mod.Timestamp.Nanos)).UTC().Format(time.RFC3339),
			IsDelete:  mod.IsDelete,
		}
		if !mod.IsDelete && len(mod.Value) > 0 {
			var batch PharmaBatch
			if err := json.Unmarshal(mod.Value, &batch); err != nil {
				return nil, err
			}
			rec.Record = &batch
		}
		history = append(history, rec)
	}
	return history, nil
}
