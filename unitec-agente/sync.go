package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"time"
)

// Item é o saldo atual de um código do Unitec. Vai sempre o saldo, nunca "menos 1":
// assim repetir um envio, ou ficar sem internet, não baixa em dobro nem perde venda.
type Item struct {
	Code  string  `json:"code"`
	Name  string  `json:"name"`
	Price float64 `json:"price"`
	Qty   float64 `json:"qty"`
}

// Source devolve a lista completa de produtos.
type Source interface{ Read() ([]Item, error) }

type result struct {
	Mode    string `json:"mode"`
	Changed int    `json:"changed"`
	Blocked string `json:"blocked"`
}

type site struct{ base, key, token string }

var client = &http.Client{Timeout: 40 * time.Second}

// push envia a lista; items nil só avisa que o computador está ligado.
func (s *site) push(items []Item) (*result, error) {
	body := map[string]any{"p_token": s.token}
	if items != nil {
		body["p_items"] = items
	}
	b, _ := json.Marshal(body)
	req, err := http.NewRequest("POST", s.base+"/rest/v1/rpc/unitec_push", bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("apikey", s.key)
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("site sem resposta: %w", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 300 {
		var e struct{ Message string }
		json.Unmarshal(raw, &e)
		return nil, fmt.Errorf("o site recusou (%d): %s", resp.StatusCode, e.Message)
	}
	r := &result{}
	return r, json.Unmarshal(raw, r)
}

type syncer struct {
	src      Source
	site     *site
	full     time.Duration // reenvia tudo de tempos em tempos, mesmo sem mudança
	last     [32]byte
	lastFull time.Time
}

func (s *syncer) step(now time.Time) (string, error) {
	items, err := s.src.Read()
	if err != nil {
		return "", fmt.Errorf("leitura do Unitec: %w", err)
	}
	if len(items) == 0 {
		return "", fmt.Errorf("o Unitec devolveu uma lista vazia; nada foi enviado")
	}
	sort.SliceStable(items, func(i, j int) bool { return items[i].Code < items[j].Code })
	b, _ := json.Marshal(items)
	h := sha256.Sum256(b)
	same := h == s.last && now.Sub(s.lastFull) < s.full
	if same {
		items = nil
	}
	r, err := s.site.push(items)
	if err != nil {
		return "", err
	}
	if !same {
		s.last, s.lastFull = h, now
	}
	if r.Blocked != "" {
		return "TRAVA DE SEGURANÇA: " + r.Blocked, nil
	}
	if same && r.Changed == 0 {
		return "", nil
	}
	return fmt.Sprintf("Enviado. Modo %s, %d produto(s) atualizados no site.", r.Mode, r.Changed), nil
}
