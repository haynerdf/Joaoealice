package main

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
)

// bancoSource lê direto do MariaDB/MySQL do UniCheff (Unitech Sistemas), sempre em transação só de leitura.
// A consulta fica em consulta.sql, na pasta da configuração, e devolve as colunas
// codigo, descricao, preco e estoque, nesta ordem.
type bancoSource struct{ cfg *Config }

const consultaArq = "consulta.sql"

func (b *bancoSource) dsn() string {
	m := mysql.NewConfig()
	m.Net, m.Addr, m.DBName = "tcp", b.cfg.BancoEndereco, b.cfg.Banco
	m.User, m.Passwd = b.cfg.BancoUsuario, b.cfg.BancoSenha
	m.Timeout, m.ReadTimeout = 5*time.Second, 30*time.Second
	// O servidor desiste sozinho de consulta demorada, para não pesar no caixa.
	m.Params = map[string]string{"max_statement_time": "15"}
	return m.FormatDSN()
}

// ler abre uma transação só de leitura, chama fn e fecha tudo. É o único caminho até o banco.
func (b *bancoSource) ler(fn func(context.Context, *sql.Tx) error) error {
	db, err := sql.Open("mysql", b.dsn())
	if err != nil {
		return err
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return fmt.Errorf("não entrou no banco: %w", err)
	}
	defer tx.Rollback()
	return fn(ctx, tx)
}

var (
	soLe     = regexp.MustCompile(`(?i)^(SELECT|USAGE|SHOW VIEW|SHOW DATABASES)$`)
	proibido = regexp.MustCompile(`(?i)\b(INTO|UPDATE|DELETE|INSERT|REPLACE|DROP|ALTER|CREATE|CALL|LOCK|SLEEP|GET_LOCK)\b|;`)
	coment   = regexp.MustCompile(`(?m)--.*$`)
	interesa = regexp.MustCompile(`(?i)prod|estoq|grade|saldo|tamanho|barra|referencia`)
)

// podeGravar diz se a permissão (linha de SHOW GRANTS) vai além da leitura.
func podeGravar(grant string) bool {
	// Todo MariaDB novo dá a qualquer usuário o banco vazio "test"; não é o da loja.
	if strings.HasSuffix(grant, " TO PUBLIC") && (strings.Contains(grant, " ON `test`.") || strings.Contains(grant, " ON `test\\_%`.")) {
		return false
	}
	s := strings.TrimPrefix(grant, "GRANT ")
	s, _, ok := strings.Cut(s, " ON ")
	if !ok {
		return true // papel (role) ou formato desconhecido: na dúvida, avisa
	}
	if strings.Contains(grant, "WITH GRANT OPTION") {
		return true
	}
	for _, p := range strings.Split(s, ",") {
		if !soLe.MatchString(strings.TrimSpace(p)) {
			return true
		}
	}
	return false
}

func (b *bancoSource) soLeitura() (bool, error) {
	ok := true
	err := b.ler(func(ctx context.Context, tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, "SHOW GRANTS")
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var g string
			if err := rows.Scan(&g); err != nil {
				return err
			}
			ok = ok && !podeGravar(g)
		}
		return rows.Err()
	})
	return ok, err
}

// mapa grava só nomes de tabelas e colunas ligadas a produto e estoque. Nenhum dado da loja.
func (b *bancoSource) mapa(out string) (int, error) {
	type tab struct {
		name string
		rows int64
		cols []string
	}
	var tabs []*tab
	err := b.ler(func(ctx context.Context, tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, `SELECT t.TABLE_NAME, IFNULL(t.TABLE_ROWS,0), IFNULL(t.ENGINE,'visão'), c.COLUMN_NAME, c.COLUMN_TYPE, c.COLUMN_KEY
			FROM information_schema.TABLES t JOIN information_schema.COLUMNS c USING (TABLE_SCHEMA, TABLE_NAME)
			WHERE t.TABLE_SCHEMA = ? ORDER BY t.TABLE_NAME, c.ORDINAL_POSITION`, b.cfg.Banco)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var t, eng, c, typ, key string
			var n int64
			if err := rows.Scan(&t, &n, &eng, &c, &typ, &key); err != nil {
				return err
			}
			if len(tabs) == 0 || tabs[len(tabs)-1].name != t {
				tabs = append(tabs, &tab{name: t, rows: n, cols: []string{"(" + eng + ")"}})
			}
			last := tabs[len(tabs)-1]
			last.cols = append(last.cols, strings.TrimSpace(c+" "+typ+" "+key))
		}
		return rows.Err()
	})
	if err != nil {
		return 0, err
	}
	var sb strings.Builder
	n := 0
	for _, t := range tabs {
		if !interesa.MatchString(t.name + " " + strings.Join(t.cols, " ")) {
			continue
		}
		n++
		fmt.Fprintf(&sb, "%s  ~%d linhas\r\n", t.name, t.rows)
		for _, c := range t.cols {
			fmt.Fprintf(&sb, "    %s\r\n", c)
		}
	}
	if n == 0 {
		return 0, fmt.Errorf("este usuário não enxerga nenhuma tabela de produto em %s", b.cfg.Banco)
	}
	return n, os.WriteFile(out, []byte(sb.String()), 0o600)
}

func (b *bancoSource) consulta() (string, error) {
	raw, err := os.ReadFile(filepath.Join(b.cfg.configDir, consultaArq))
	if err != nil {
		return "", fmt.Errorf("falta a consulta de estoque (%s)", consultaArq)
	}
	q := strings.TrimSpace(coment.ReplaceAllString(strings.TrimPrefix(string(raw), "\ufeff"), ""))
	q = strings.TrimSpace(strings.TrimSuffix(q, ";"))
	if !strings.HasPrefix(strings.ToUpper(q), "SELECT") || proibido.MatchString(q) {
		return "", fmt.Errorf("%s só pode ter um SELECT simples", consultaArq)
	}
	return q, nil
}

func (b *bancoSource) Read() ([]Item, error) {
	q, err := b.consulta()
	if err != nil {
		return nil, err
	}
	var out []Item
	err = b.ler(func(ctx context.Context, tx *sql.Tx) error {
		out = nil
		rows, err := tx.QueryContext(ctx, q)
		if err != nil {
			return err
		}
		defer rows.Close()
		seen := map[string]bool{}
		for rows.Next() {
			var code, name sql.NullString
			var price, qty sql.NullFloat64
			if err := rows.Scan(&code, &name, &price, &qty); err != nil {
				return fmt.Errorf("a consulta deve devolver codigo, descricao, preco e estoque: %w", err)
			}
			c := strings.TrimSpace(code.String)
			if c == "" || !qty.Valid {
				continue
			}
			if seen[c] {
				return fmt.Errorf("o código %s veio repetido; a consulta precisa somar ou separar", c)
			}
			seen[c] = true
			out = append(out, Item{c, strings.TrimSpace(name.String), price.Float64, qty.Float64})
		}
		return rows.Err()
	})
	return out, err
}

func configurarBanco(c *Config) error {
	c.Fonte = "banco"
	def := func(q, atual, d string) string {
		if atual != "" {
			d = atual
		}
		if s := ask(fmt.Sprintf("%s (Enter = %s):", q, d)); s != "" {
			return s
		}
		return d
	}
	c.BancoEndereco = def("Endereço do banco", c.BancoEndereco, "127.0.0.1:3306")
	c.Banco = def("Nome do banco", c.Banco, "bd_banco")
	c.BancoUsuario = ask("Usuário do banco:")
	c.BancoSenha = askSecret("Senha do banco (não aparece enquanto digita):")
	b := &bancoSource{cfg: c}
	ok, err := b.soLeitura()
	if err != nil {
		return err
	}
	if !ok {
		fmt.Println("ATENÇÃO: este usuário também pode ALTERAR o banco. O programa só lê, mas o certo é pedir à Unitech um usuário só de leitura.")
		if ask("Para continuar mesmo assim, digite SIM:") != "SIM" {
			return fmt.Errorf("cancelado; nada foi gravado")
		}
	}
	f := filepath.Join(c.configDir, "mapa-do-banco.txt")
	n, err := b.mapa(f)
	if err != nil {
		return err
	}
	fmt.Printf("Entrou no banco. Nomes de %d tabelas salvos em %s (sem dados da loja).\n", n, f)
	return nil
}
