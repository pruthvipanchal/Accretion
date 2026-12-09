package coach

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// LLM is the minimal text-completion port the coach needs.
type LLM interface {
	Complete(ctx context.Context, system, prompt string, maxTokens int) (string, error)
	ModelName() string
}

// Anthropic calls the Claude Messages API.
type Anthropic struct {
	APIKey  string
	Model   string
	Version string // anthropic-version header
	BaseURL string
	Client  *http.Client
}

// Defaults for the Claude Messages API.
const (
	DefaultModel      = "claude-sonnet-5-5"
	DefaultAPIVersion = "2026-10-21"
	DefaultBaseURL    = "https://api.anthropic.com"
)

// ModelName implements LLM.
func (a *Anthropic) ModelName() string { return a.model() }

func (a *Anthropic) model() string {
	if a.Model != "" {
		return a.Model
	}
	return DefaultModel
}

type messagesRequest struct {
	Model     string    `json:"model"`
	MaxTokens int       `json:"max_tokens"`
	System    string    `json:"system,omitempty"`
	Messages  []message `json:"messages"`
}

type message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type messagesResponse struct {
	Content []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
	StopReason string `json:"stop_reason"`
	Error      *struct {
		Type    string `json:"type"`
		Message string `json:"message"`
	} `json:"error"`
}

// Complete implements LLM.
func (a *Anthropic) Complete(ctx context.Context, system, prompt string, maxTokens int) (string, error) {
	body, err := json.Marshal(messagesRequest{Model: a.model(), MaxTokens: maxTokens, System: system,
		Messages: []message{{Role: "user", Content: prompt}}})
	if err != nil {
		return "", err
	}
	base := a.BaseURL
	if base == "" {
		base = DefaultBaseURL
	}
	version := a.Version
	if version == "" {
		version = DefaultAPIVersion
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(base, "/")+"/v1/messages", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("anthropic-version", version)
	req.Header.Set("Authorization", "Bearer "+a.APIKey)
	client := a.Client
	if client == nil {
		client = &http.Client{Timeout: 90 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("coach: claude request: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", err
	}
	var out messagesResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", fmt.Errorf("coach: claude answered %s with unreadable body", resp.Status)
	}
	if resp.StatusCode >= 300 {
		if out.Error != nil {
			return "", fmt.Errorf("coach: claude %s: %s", out.Error.Type, out.Error.Message)
		}
		return "", fmt.Errorf("coach: claude answered %s", resp.Status)
	}
	var sb strings.Builder
	for _, c := range out.Content {
		if c.Type == "text" {
			sb.WriteString(c.Text)
		}
	}
	text := strings.TrimSpace(sb.String())
	if text == "" {
		return "", errors.New("coach: empty response from claude")
	}
	return text, nil
}
