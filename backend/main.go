package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/ClickHouse/clickhouse-go/v2"
	"github.com/IBM/sarama"
	"github.com/labstack/echo/v4"
	"github.com/labstack/echo/v4/middleware"
	"github.com/redis/go-redis/v9"
)

// --- Types ---

type ClickEvent struct {
	ID        string    `json:"id"`      // The Fingerprint Hash
	AdID      string    `json:"ad_id"`   // Required from Frontend
	UserID    string    `json:"user_id"` // Required from Frontend
	Timestamp time.Time `json:"timestamp"`
}

// --- Global Clients ---

var (
	ctx         = context.Background()
	kafkaProd   sarama.SyncProducer
	redisClient *redis.Client
	chConn      clickhouse.Conn
)

func main() {
	var err error

	// 1. Redis Initialization
	redisClient = redis.NewClient(&redis.Options{Addr: "localhost:6379"})

	// 2. Kafka Initialization
	config := sarama.NewConfig()
	config.Producer.RequiredAcks = sarama.WaitForAll
	config.Producer.Return.Successes = true
	kafkaProd, err = sarama.NewSyncProducer([]string{"localhost:9092"}, config)
	if err != nil {
		log.Fatalf("Kafka Error: %v", err)
	}

	// 3. ClickHouse Initialization
	// 3. Initialize ClickHouse (OLAP Storage)
	chConn, err = clickhouse.Open(&clickhouse.Options{
		Addr: []string{"127.0.0.1:9000"},
		Auth: clickhouse.Auth{
			Database: "default",
			Username: "default", // Explicitly name the default user
			Password: "",        // Explicitly set empty password
		},
		// Adding some settings for better production reliability
		Settings: clickhouse.Settings{
			"max_execution_time": 60,
		},
		DialTimeout: 5 * time.Second,
	})
	if err != nil {
		log.Fatalf("ClickHouse Error: %v", err)
	}

	// 4. Start Background Consumer
	go startConsumer()

	// 5. Echo Server
	e := echo.New()
	e.Use(middleware.Logger())
	e.Use(middleware.CORS())

	e.POST("/click", handleIngest)
	e.GET("/stats", handleStats)

	log.Println("🚀 Backend Ingestor started on :8080")
	e.Logger.Fatal(e.Start(":8080"))
}

// --- Handlers ---

func handleIngest(c echo.Context) error {
	event := new(ClickEvent)
	if err := c.Bind(event); err != nil {
		return err
	}

	// FINGERPRINTING LOGIC
	// Create a hash of UserID + AdID + Current Hour
	currentHour := time.Now().Format("2006-01-02-15")
	rawString := fmt.Sprintf("%s:%s:%s", event.UserID, event.AdID, currentHour)

	hash := sha256.Sum256([]byte(rawString))
	event.ID = hex.EncodeToString(hash[:])
	event.Timestamp = time.Now()

	// Push to Kafka
	payload, _ := json.Marshal(event)
	_, _, err := kafkaProd.SendMessage(&sarama.ProducerMessage{
		Topic: "ad_clicks",
		Key:   sarama.StringEncoder(event.AdID),
		Value: sarama.ByteEncoder(payload),
	})

	if err != nil {
		return c.JSON(http.StatusInternalServerError, map[string]string{"error": "Kafka write failed"})
	}

	return c.JSON(http.StatusAccepted, map[string]string{
		"status":      "processed",
		"fingerprint": event.ID,
	})
}

func handleStats(c echo.Context) error {
	var count uint64 // Use uint64 specifically for ClickHouse count()

	// Querying specifically from the default database
	err := chConn.QueryRow(ctx, "SELECT count() FROM default.ad_clicks").Scan(&count)
	if err != nil {
		// This will print to your terminal where Go is running
		fmt.Printf("❌ ClickHouse Query Error: %v\n", err)
		return c.JSON(http.StatusInternalServerError, map[string]string{
			"error":   "Query failed",
			"details": err.Error(),
		})
	}

	return c.JSON(http.StatusOK, map[string]interface{}{
		"total_clicks": count,
	})
}

// --- Consumer / Processor ---

func startConsumer() {
	consumer, _ := sarama.NewConsumer([]string{"localhost:9092"}, nil)
	pc, _ := consumer.ConsumePartition("ad_clicks", 0, sarama.OffsetNewest)

	batchLimit := 500
	batch := make([]*ClickEvent, 0, batchLimit)
	ticker := time.NewTicker(2 * time.Second)
	var mu sync.Mutex

	flush := func() {
		mu.Lock()
		defer mu.Unlock()
		if len(batch) == 0 {
			return
		}

		b, err := chConn.PrepareBatch(ctx, "INSERT INTO ad_clicks")
		if err != nil {
			return
		}

		for _, e := range batch {
			b.Append(e.ID, e.AdID, e.UserID, e.Timestamp)
		}
		b.Send()
		batch = batch[:0]
	}

	for {
		select {
		case msg := <-pc.Messages():
			var event ClickEvent
			json.Unmarshal(msg.Value, &event)

			// ATOMIC DE-DUPLICATION
			// If the fingerprint exists in Redis, it's a double-click within the hour
			isNew, _ := redisClient.SetNX(ctx, "seen:"+event.ID, "1", 1*time.Hour).Result()
			if isNew {
				mu.Lock()
				batch = append(batch, &event)
				mu.Unlock()
				if len(batch) >= batchLimit {
					flush()
				}
			}
		case <-ticker.C:
			flush()
		}
	}
}
