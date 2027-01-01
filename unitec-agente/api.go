package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// apiSource lê pelo servidor local do Unitec, do mesmo jeito que o aplicativo "Vendas Internas" do celular.
// Usa só consultas: não chama sync/push, que é por onde o aplicativo cria orçamentos.
type apiSource struct{ cfg *Config }

type option struct {
	ID   int
	Name string
}

func (a *apiSource) call(method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, a.cfg.URL+"/api/v1/vendas-internas/"+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Content-Type", "application/json")
	if a.cfg.Aparelho != "" {
		req.Header.Set("X-VI-Device", a.cfg.Aparelho)
	}
	if a.cfg.Sessao != "" {
		req.Header.Set("Authorization", "Bearer "+a.cfg.Sessao)
	}
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode == 401 || resp.StatusCode == 403 {
		return fmt.Errorf("o Unitec pediu novo acesso (%d): rode \"configurar\" de novo", resp.StatusCode)
	}
	if resp.StatusCode != 200 && resp.StatusCode != 201 {
		var e struct{ Message string }
		json.Unmarshal(raw, &e)
		return fmt.Errorf("o Unitec respondeu erro %d %s", resp.StatusCode, e.Message)
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("resposta inesperada do Unitec: %w", err)
	}
	return nil
}

func ping(base string) bool {
	c := &http.Client{Timeout: 3 * time.Second}
	resp, err := c.Get(base + "/api/v1/vendas-internas/ping")
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	var m map[string]any
	return resp.StatusCode == 200 && json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&m) == nil && (m["ok"] == true || m["server_time"] != nil)
}

func (a *apiSource) connect(host string) error {
	host = strings.TrimSuffix(strings.TrimPrefix(host, "http://"), "/")
	try := []string{host + ":8765", host + ":8000"}
	if strings.Contains(host, ":") {
		try = []string{host}
	}
	for _, h := range try {
		if ping("http://" + h) {
			a.cfg.URL = "http://" + h
			return nil
		}
	}
	return fmt.Errorf("o servidor do Unitec não respondeu em %s", strings.Join(try, " nem em "))
}

func (a *apiSource) pair(wait func(code string)) error {
	a.cfg.Sessao = ""
	var r struct {
		Approved bool   `json:"approved"`
		Code     string `json:"pairing_code"`
		Status   string `json:"status"`
	}
	if err := a.call("POST", "devices/register", map[string]string{"device_uuid": a.cfg.Aparelho, "device_name": "Sincronia do site", "platform": "windows", "app_version": "1.0.0"}, &r); err != nil {
		return err
	}
	for i := 0; !r.Approved; i++ {
		if i == 5 {
			return fmt.Errorf("aparelho ainda não autorizado no Unitec (situação: %s)", r.Status)
		}
		wait(r.Code)
		if err := a.call("GET", "devices/status?device_uuid="+a.cfg.Aparelho, nil, &r); err != nil {
			return err
		}
	}
	return nil
}

func (a *apiSource) login(pick func(string, []option) (int, error), senha func() string) error {
	var info struct {
		Empresas []struct {
			ID   int    `json:"id"`
			Nome string `json:"nome"`
		} `json:"empresas"`
	}
	if err := a.call("GET", "info", nil, &info); err != nil {
		return err
	}
	var opts []option
	for _, e := range info.Empresas {
		opts = append(opts, option{e.ID, e.Nome})
	}
	emp, err := pick("Qual empresa (loja)?", opts)
	if err != nil {
		return err
	}
	var us struct {
		Users []struct {
			ID   int    `json:"id"`
			Name string `json:"name"`
		} `json:"users"`
	}
	if err := a.call("GET", fmt.Sprintf("users?empresa_id=%d", emp), nil, &us); err != nil {
		return err
	}
	opts = nil
	for _, u := range us.Users {
		opts = append(opts, option{u.ID, u.Name})
	}
	user, err := pick("Qual usuário?", opts)
	if err != nil {
		return err
	}
	var r struct {
		Token string `json:"token"`
	}
	if err := a.call("POST", "auth/login", map[string]any{"empresa_id": emp, "user_id": user, "senha": senha(), "device_uuid": a.cfg.Aparelho, "device_name": "Sincronia do site", "platform": "windows", "app_version": "1.0.0"}, &r); err != nil {
		return err
	}
	if r.Token == "" {
		return fmt.Errorf("o Unitec não liberou o acesso")
	}
	a.cfg.Sessao = r.Token
	return nil
}

func (a *apiSource) Read() ([]Item, error) {
	var d struct {
		Products []struct {
			Codigo     any      `json:"codigo"`
			Descricao  string   `json:"descricao"`
			Preco      float64  `json:"preco_venda"`
			Estoque    *float64 `json:"estoque"`
			Disponivel *float64 `json:"estoque_disponivel"`
		} `json:"products"`
	}
	if err := a.call("GET", "sync/pull", nil, &d); err != nil {
		return nil, err
	}
	var out []Item
	for _, p := range d.Products {
		q := p.Disponivel // já desconta o que está reservado em orçamento
		if q == nil {
			q = p.Estoque
		}
		code := ""
		switch v := p.Codigo.(type) {
		case string:
			code = strings.TrimSpace(v)
		case float64:
			code = fmt.Sprintf("%.0f", v)
		}
		if code == "" || q == nil {
			continue
		}
		out = append(out, Item{code, p.Descricao, p.Preco, *q})
	}
	return out, nil
}
