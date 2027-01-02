package main

import (
	"encoding/json"
	"encoding/xml"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Unitec de mentira, com as mesmas rotas do servidor local.
type fakeUnitec struct {
	qty      map[string]float64
	approved bool
	writes   int
	down     bool
}

func (f *fakeUnitec) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	p := strings.TrimPrefix(r.URL.Path, "/api/v1/vendas-internas/")
	send := func(v any) { json.NewEncoder(w).Encode(v) }
	if f.down {
		http.Error(w, "x", 500)
		return
	}
	if p != "ping" && r.Header.Get("X-VI-Device") == "" {
		http.Error(w, "{}", 403)
		return
	}
	switch p {
	case "ping":
		send(map[string]any{"ok": true})
	case "devices/register":
		send(map[string]any{"approved": f.approved, "pairing_code": "1234"})
	case "devices/status":
		send(map[string]any{"approved": f.approved, "status": "pendente"})
	case "info":
		send(map[string]any{"empresas": []any{map[string]any{"id": 1, "nome": "Loja"}}})
	case "users":
		send(map[string]any{"users": []any{map[string]any{"id": 7, "name": "Caixa"}}})
	case "auth/login":
		send(map[string]any{"token": "sessao"})
	case "sync/pull":
		if r.Header.Get("Authorization") != "Bearer sessao" {
			http.Error(w, "{}", 401)
			return
		}
		ps := []any{}
		for c, q := range f.qty {
			ps = append(ps, map[string]any{"codigo": c, "descricao": "P" + c, "preco_venda": 9.9, "estoque": q + 1, "estoque_disponivel": q})
		}
		send(map[string]any{"products": ps})
	default:
		f.writes++
		http.Error(w, "{}", 404)
	}
}

type fakeSite struct {
	stock map[string]float64
	full  int
	beats int
	down  bool
}

func (f *fakeSite) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if f.down {
		http.Error(w, "x", 503)
		return
	}
	var b struct {
		Token string  `json:"p_token"`
		Items *[]Item `json:"p_items"`
	}
	json.NewDecoder(r.Body).Decode(&b)
	if b.Token != "chave" {
		http.Error(w, `{"message":"Chave de conexão inválida"}`, 403)
		return
	}
	if b.Items == nil {
		f.beats++
	} else {
		f.full++
		for _, i := range *b.Items {
			f.stock[i.Code] = i.Qty
		}
	}
	w.Write([]byte(`{"mode":"ativo","changed":1,"blocked":""}`))
}

func TestVendaChegaNoSite(t *testing.T) {
	u := &fakeUnitec{qty: map[string]float64{"681": 5, "10": 2}}
	us := httptest.NewServer(u)
	defer us.Close()
	st := &fakeSite{stock: map[string]float64{}}
	ss := httptest.NewServer(st)
	defer ss.Close()
	c := &Config{Aparelho: newID()}
	a := &apiSource{cfg: c}
	if err := a.connect(us.URL); err != nil {
		t.Fatal(err)
	}
	if err := a.pair(func(code string) {
		if code != "1234" {
			t.Fatal(code)
		}
		u.approved = true
	}); err != nil {
		t.Fatal(err)
	}
	if err := a.login(func(_ string, o []option) (int, error) { return o[0].ID, nil }, func() string { return "s" }); err != nil {
		t.Fatal(err)
	}
	s := &syncer{src: a, site: &site{base: ss.URL, token: "chave"}, full: time.Hour}
	now := time.Now()
	step := func(wantErr bool) {
		t.Helper()
		if _, err := s.step(now); (err != nil) != wantErr {
			t.Fatal(err)
		}
	}
	step(false)
	if st.stock["681"] != 5 {
		t.Fatal(st.stock)
	}
	step(false) // nada mudou: só avisa que está ligado
	if st.full != 1 || st.beats != 1 {
		t.Fatal(st.full, st.beats)
	}
	u.qty["681"] = 4 // vendeu no caixa
	step(false)
	if st.stock["681"] != 4 {
		t.Fatal(st.stock)
	}
	st.down = true // sem internet: vende mais duas
	u.qty["681"] = 2
	step(true)
	step(true)
	st.down = false
	step(false)
	if st.stock["681"] != 2 {
		t.Fatal("perdeu venda feita sem internet", st.stock)
	}
	u.down = true // Unitec desligado: nada é enviado
	step(true)
	u.down = false
	u.qty = nil
	step(true) // lista vazia não zera o site
	if st.stock["681"] != 2 {
		t.Fatal(st.stock)
	}
	if u.writes != 0 {
		t.Fatal("o programa não pode gravar no Unitec")
	}
}

func TestReenviaTudoDeTemposEmTempos(t *testing.T) {
	st := &fakeSite{stock: map[string]float64{}}
	ss := httptest.NewServer(st)
	defer ss.Close()
	f := filepath.Join(t.TempDir(), "e.csv")
	os.WriteFile(f, []byte("Codigo;Estoque\n1;2\n"), 0o600)
	s := &syncer{src: fileSource(f), site: &site{base: ss.URL, token: "chave"}, full: time.Minute}
	now := time.Now()
	s.step(now)
	s.step(now.Add(2 * time.Minute))
	if st.full != 2 {
		t.Fatal(st.full)
	}
	s.site.token = "errada"
	if _, err := s.step(now); err == nil || !strings.Contains(err.Error(), "Chave") {
		t.Fatal(err)
	}
}

func TestArquivo(t *testing.T) {
	f := filepath.Join(t.TempDir(), "e.csv")
	os.WriteFile(f, []byte("C\xf3digo;Descri\xe7\xe3o;Pre\xe7o Venda;Estoque\r\n0681;MEIA BICHINHO;R$ 1.009,90;1.012,00\r\n;;;\r\n10;CAL\xc7A;5,5;-1\r\n"), 0o600)
	it, err := fileSource(f).Read()
	if err != nil || len(it) != 2 || it[0] != (Item{"0681", "MEIA BICHINHO", 1009.9, 1012}) || it[1].Name != "CALÇA" || it[1].Qty != -1 {
		t.Fatal(it, err)
	}
	for _, bad := range []string{"Nome;Valor\na;1\n", "Codigo;Estoque\n1;abc\n", ""} {
		os.WriteFile(f, []byte(bad), 0o600)
		if _, err := fileSource(f).Read(); err == nil {
			t.Fatalf("devia recusar %q", bad)
		}
	}
}

func TestTarefaXML(t *testing.T) {
	x := strings.Replace(taskXML(`C:\A & B\u.exe`), `encoding="UTF-16"`, "", 1)
	var v struct {
		Actions struct{ Exec struct{ Command string } }
	}
	if err := xml.Unmarshal([]byte(x), &v); err != nil || v.Actions.Exec.Command != `C:\A & B\u.exe` {
		t.Fatal(err, v)
	}
}
