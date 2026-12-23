.PHONY: help api web test test-go test-web test-android android fixtures keys up down

help: ## Show targets
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-13s %s\n", $$1, $$2}'

api: ## Run the API with the embedded file store (no Postgres or Redis needed)
	cd backend && ACCRETION_DATA_FILE=data/accretion.json go run ./cmd/api

web: ## Run the PWA dev server on :5173 (proxies /api to :8080)
	cd web && npm run dev

test: test-go test-web ## Run every test of the backend and the web app

test-go: ## Format check, vet and test the backend
	cd backend && test -z "$$(gofmt -l .)" && go vet ./... && go test ./...

test-web: ## Typecheck and test the web app
	cd web && npm run typecheck && npm test

test-android: ## Test the watch rules and both Android apps (needs the Android SDK)
	cd android && ./gradlew :core:test testDebugUnitTest

android: ## Build both Android apps, signed with the key in android/signing.properties
	@test -f android/signing.properties || (echo "android/signing.properties is missing, see README" && exit 1)
	cd android && ./gradlew :phone:assembleRelease :wear:assembleRelease
	@ls -1 android/*/build/outputs/apk/release/*.apk

fixtures: ## Regenerate the shared fixtures: the rules from Go, then the watch from the web app
	cd backend && go test ./internal/domain ./internal/coach -p 1 -run TestGoldenFixtures -update
	cd web && UPDATE_FIXTURES=1 npx vitest run src/watch/fixtures.test.ts src/watch/icons.test.ts

keys: ## Write .env with fresh secrets (refuses to overwrite)
	@test ! -f .env || (echo ".env already exists" && exit 1)
	cd backend && go run ./cmd/keygen > ../.env && echo "ACCRETION_ENV=development" >> ../.env
	@echo "wrote .env"

up: ## Start the full stack with Docker Compose on http://localhost:8000
	docker compose up --build

down: ## Stop the stack
	docker compose down
