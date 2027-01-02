package main

import (
	"encoding/csv"
	"fmt"
	"os"
	"strconv"
	"strings"
	"unicode/utf8"
)

// fileSource lê um relatório de estoque exportado do Unitec em CSV. Plano B se não houver servidor.
type fileSource string

var plain = strings.NewReplacer("á", "a", "à", "a", "ã", "a", "â", "a", "é", "e", "ê", "e", "í", "i", "ó", "o", "ô", "o", "õ", "o", "ú", "u", "ç", "c", ".", "", " ", "", "_", "", "-", "")

func norm(s string) string { return plain.Replace(strings.ToLower(strings.TrimSpace(s))) }

func column(head []string, names ...string) int {
	for _, n := range names {
		for i, h := range head {
			if norm(h) == n {
				return i
			}
		}
	}
	return -1
}

// number entende "1.234,50", "12,5", "12.5" e "R$ 9,90".
func number(s string) (float64, error) {
	s = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(s), "R$"))
	if strings.Contains(s, ",") {
		s = strings.ReplaceAll(strings.ReplaceAll(s, ".", ""), ",", ".")
	}
	return strconv.ParseFloat(s, 64)
}

func (f fileSource) Read() ([]Item, error) {
	raw, err := os.ReadFile(string(f))
	if err != nil {
		return nil, err
	}
	txt := strings.TrimPrefix(string(raw), "\ufeff")
	if !utf8.ValidString(txt) { // arquivo antigo do Windows (Latin-1)
		r := make([]rune, len(raw))
		for i, b := range raw {
			r[i] = rune(b)
		}
		txt = string(r)
	}
	first, _, _ := strings.Cut(txt, "\n")
	rd := csv.NewReader(strings.NewReader(txt))
	rd.FieldsPerRecord, rd.LazyQuotes = -1, true
	for _, c := range ";\t," {
		if strings.ContainsRune(first, c) {
			rd.Comma = c
			break
		}
	}
	rows, err := rd.ReadAll()
	if err != nil || len(rows) == 0 {
		return nil, fmt.Errorf("arquivo vazio ou ilegível: %v", err)
	}
	h := rows[0]
	cod := column(h, "codigo", "cod", "codinterno", "codigointerno", "codproduto")
	qty := column(h, "disponivel", "estoquedisponivel", "estoque", "estoqueatual", "saldo", "quantidade", "qtd", "qtde")
	name := column(h, "descricao", "produto", "nome")
	price := column(h, "precovenda", "precodevenda", "preco", "venda")
	if cod < 0 || qty < 0 {
		return nil, fmt.Errorf("não achei as colunas Código e Estoque na primeira linha: %q", h)
	}
	var out []Item
	for i, r := range rows[1:] {
		if cod >= len(r) || strings.TrimSpace(r[cod]) == "" {
			continue
		}
		if qty >= len(r) {
			return nil, fmt.Errorf("linha %d incompleta; o arquivo pode estar sendo gravado", i+2)
		}
		q, err := number(r[qty])
		if err != nil {
			return nil, fmt.Errorf("linha %d: estoque %q não é número", i+2, r[qty])
		}
		it := Item{Code: strings.TrimSpace(r[cod]), Qty: q}
		if name >= 0 && name < len(r) {
			it.Name = strings.TrimSpace(r[name])
		}
		if price >= 0 && price < len(r) {
			it.Price, _ = number(r[price])
		}
		out = append(out, it)
	}
	return out, nil
}
