package main

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPodeGravar(t *testing.T) {
	for g, want := range map[string]bool{
		"GRANT USAGE ON *.* TO `l`@`localhost` IDENTIFIED BY PASSWORD '*X'": false,
		"GRANT SELECT, SHOW VIEW ON `bd_banco`.* TO `l`@`localhost`":        false,
		"GRANT SELECT, INSERT ON `bd_banco`.* TO `l`@`localhost`":           true,
		"GRANT ALL PRIVILEGES ON *.* TO `root`@`localhost`":                 true,
		"GRANT SELECT ON *.* TO `l`@`%` WITH GRANT OPTION":                  true,
		"GRANT SELECT, INSERT ON `test`.* TO PUBLIC":                        false,
		"GRANT SELECT, INSERT ON `test\\_%`.* TO PUBLIC":                    false,
		"GRANT SELECT, INSERT ON `bd_banco`.* TO PUBLIC":                    true,
		"GRANT `gerente` TO `l`@`%`":                                        true,
	} {
		if podeGravar(g) != want {
			t.Errorf("%s: esperava %v", g, want)
		}
	}
}

func TestConsultaSoSelect(t *testing.T) {
	d := t.TempDir()
	b := &bancoSource{cfg: &Config{configDir: d}}
	for q, ok := range map[string]bool{
		"-- saldo\nSELECT a, b FROM t;":    true,
		"UPDATE t SET a=1":                 false,
		"SELECT 1; DROP TABLE t":           false,
		"SELECT * INTO OUTFILE 'x' FROM t": false,
		"SELECT * FROM t FOR UPDATE":       false,
	} {
		os.WriteFile(filepath.Join(d, consultaArq), []byte(q), 0o600)
		if _, err := b.consulta(); (err == nil) != ok {
			t.Errorf("%q: %v", q, err)
		}
	}
}

// Roda contra um MariaDB descartável: UNITEC_TEST_DB=127.0.0.1:3306, usuário root sem senha.
func TestBanco(t *testing.T) {
	addr := os.Getenv("UNITEC_TEST_DB")
	if addr == "" {
		t.Skip("sem UNITEC_TEST_DB")
	}
	root, err := sql.Open("mysql", "root@tcp("+addr+")/")
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	for _, q := range []string{
		"DROP DATABASE IF EXISTS teste_unicheff", "CREATE DATABASE teste_unicheff CHARACTER SET latin1",
		"CREATE TABLE teste_unicheff.produto (cod INT PRIMARY KEY, descricao VARCHAR(80), venda DECIMAL(10,2), estoque DECIMAL(10,3)) ENGINE=MyISAM",
		"CREATE TABLE teste_unicheff.cliente (id INT, cpf VARCHAR(20))",
		"INSERT INTO teste_unicheff.produto VALUES (681,'Calça menina',59.90,3),(682,'Body',29.90,0),(690,'Sem saldo',1,NULL)",
		"CREATE OR REPLACE USER leitor@'%' IDENTIFIED BY 'a b:@/?#é'", "GRANT SELECT ON teste_unicheff.* TO leitor@'%'",
	} {
		if _, err := root.Exec(q); err != nil {
			t.Fatal(q, err)
		}
	}
	defer root.Exec("DROP DATABASE teste_unicheff")
	defer root.Exec("DROP USER leitor@'%'")
	d := t.TempDir()
	c := &Config{Fonte: "banco", BancoEndereco: addr, Banco: "teste_unicheff", BancoUsuario: "leitor", BancoSenha: "a b:@/?#é", configDir: d}
	b := &bancoSource{cfg: c}
	if ok, err := b.soLeitura(); err != nil || !ok {
		t.Fatal("leitor deveria ser só leitura", ok, err)
	}
	f := filepath.Join(d, "mapa.txt")
	if n, err := b.mapa(f); err != nil || n != 1 {
		t.Fatal(n, err)
	}
	m, _ := os.ReadFile(f)
	if s := string(m); !strings.Contains(s, "estoque decimal(10,3)") || strings.Contains(s, "Calça") || strings.Contains(s, "cpf") {
		t.Fatal("mapa errado:", s)
	}
	write := func(q string) { os.WriteFile(filepath.Join(d, consultaArq), []byte(q), 0o600) }
	write("SELECT cod, descricao, venda, estoque FROM produto ORDER BY cod")
	it, err := b.Read()
	if err != nil || len(it) != 2 || it[0] != (Item{"681", "Calça menina", 59.9, 3}) {
		t.Fatal(it, err)
	}
	write("SELECT cod, descricao, venda, estoque FROM produto UNION ALL SELECT 681, 'x', 1, 1")
	if _, err := b.Read(); err == nil {
		t.Fatal("código repetido deveria falhar")
	}
	// Mesmo com usuário poderoso, o programa não consegue gravar.
	c.BancoUsuario, c.BancoSenha = "root", ""
	if ok, _ := b.soLeitura(); ok {
		t.Fatal("root não é só leitura")
	}
	if err := b.ler(func(ctx context.Context, tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "UPDATE produto SET estoque=0")
		return err
	}); err == nil {
		t.Fatal("a transação deveria recusar gravação")
	}
	c.BancoSenha = "errada"
	if _, err := b.Read(); err == nil {
		t.Fatal("senha errada deveria falhar")
	}
}
