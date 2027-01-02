// Programa do computador da loja: lê o estoque do Unitec e envia para o site. Só lê; nunca grava no Unitec.
package main

import (
	"bufio"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"golang.org/x/term"
)

const (
	siteURL = "https://wyfkfqeyrddxuzdftqsu.supabase.co"
	// Chave pública, a mesma que já está no site. Quem autoriza o envio é a chave de conexão da loja.
	siteKey = "sb_publishable_AqVI7kt1pAKP5rB71R8GXg_t7QhhRgo"
)

type Config struct {
	Fonte         string `json:"fonte"` // "banco" (MariaDB do UniCheff), "api" (servidor do Unitec) ou "arquivo" (CSV)
	URL           string `json:"url,omitempty"`
	Aparelho      string `json:"aparelho,omitempty"`
	Sessao        string `json:"sessao,omitempty"`
	Arquivo       string `json:"arquivo,omitempty"`
	BancoEndereco string `json:"banco_endereco,omitempty"`
	Banco         string `json:"banco,omitempty"`
	BancoUsuario  string `json:"banco_usuario,omitempty"`
	BancoSenha    string `json:"banco_senha,omitempty"`
	Chave         string `json:"chave"` // chave de conexão gerada no painel, aba Unitec
	Segundos      int    `json:"segundos"`
	Site          string `json:"site,omitempty"` // só para teste
	configDir     string
}

func dir() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(exe)
}

// dataDir é onde ficam a configuração, as chaves e o registro. No Windows é sempre a mesma pasta,
// não importa de onde o programa foi aberto.
func dataDir() string {
	if pd := os.Getenv("ProgramData"); runtime.GOOS == "windows" && pd != "" {
		d := filepath.Join(pd, "EstoqueUnitec")
		os.MkdirAll(d, 0o700)
		return d
	}
	return dir()
}

func load(path string) (*Config, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	c := &Config{}
	if err := json.Unmarshal(b, c); err != nil {
		return nil, fmt.Errorf("configuração com defeito: %w", err)
	}
	if c.Segundos < 15 {
		c.Segundos = 60
	}
	if c.Site == "" {
		c.Site = siteURL
	}
	c.configDir = filepath.Dir(path)
	return c, nil
}

func (c *Config) save(path string) error {
	s := *c
	if s.Site == siteURL {
		s.Site = ""
	}
	b, _ := json.MarshalIndent(s, "", "  ")
	tmp := path + ".tmp"
	os.Remove(tmp)
	if err := os.WriteFile(tmp, nil, 0o600); err != nil {
		return err
	}
	if err := trancar(tmp); err != nil { // antes de escrever: o arquivo guarda senha
		return err
	}
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (c *Config) source() (Source, error) {
	switch c.Fonte {
	case "api":
		return &apiSource{cfg: c}, nil
	case "banco":
		return &bancoSource{cfg: c}, nil
	case "arquivo":
		return fileSource(c.Arquivo), nil
	}
	return nil, fmt.Errorf("fonte desconhecida: %q", c.Fonte)
}

var in = bufio.NewReader(os.Stdin)

func ask(q string) string {
	fmt.Print(q + " ")
	s, err := in.ReadString('\n')
	if err != nil && s == "" {
		fmt.Println("\nCancelado.")
		os.Exit(1)
	}
	return strings.TrimSpace(s)
}

func askSecret(q string) string {
	if !term.IsTerminal(int(os.Stdin.Fd())) {
		return ask(q)
	}
	fmt.Print(q + " ")
	b, err := term.ReadPassword(int(os.Stdin.Fd()))
	fmt.Println()
	if err != nil {
		return ""
	}
	return string(b)
}

func newID() string {
	b := make([]byte, 16)
	rand.Read(b)
	b[6], b[8] = b[6]&0x0f|0x40, b[8]&0x3f|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

func main() {
	log.SetFlags(log.Ldate | log.Ltime)
	path := filepath.Join(dataDir(), "unitec-agente.json")
	cmd := ""
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	var err error
	switch cmd {
	case "":
		menu(path)
		return
	case "diagnostico":
		err = diagnostico(dir())
	case "configurar":
		err = configurar(path)
	case "testar":
		err = testar(path)
	case "instalar":
		err = instalar()
	case "rodar":
		err = rodar(path)
	default:
		err = fmt.Errorf("comando desconhecido: %s (use diagnostico, configurar, testar, instalar ou rodar)", cmd)
	}
	if err != nil {
		fmt.Println("ERRO:", err)
		os.Exit(1)
	}
}

func menu(path string) {
	for {
		fmt.Print("\nEstoque Unitec -> site João e Alice Kids\n" +
			"  1  Examinar este computador (não muda nada)\n  2  Configurar a conexão\n" +
			"  3  Testar a leitura (não envia nada)\n  4  Ligar junto com o Windows\n  5  Rodar agora nesta janela\n  0  Sair\n")
		var err error
		switch ask("Escolha:") {
		case "1":
			err = diagnostico(dir())
		case "2":
			err = configurar(path)
		case "3":
			err = testar(path)
		case "4":
			err = instalar()
		case "5":
			err = rodar(path)
		case "0":
			return
		}
		if err != nil {
			fmt.Println("ERRO:", err)
		}
	}
}

func configurar(path string) error {
	c := &Config{Segundos: 60, Site: siteURL, configDir: filepath.Dir(path)}
	if old, err := load(path); err == nil {
		c = old
	}
	switch ask("De onde ler? 1 = servidor do Unitec, 2 = relatório salvo em arquivo (CSV), 3 = banco do UniCheff:") {
	case "1":
		c.Fonte = "api"
		a := &apiSource{cfg: c}
		host := ask("Endereço do servidor (Enter = este computador):")
		if host == "" {
			host = "127.0.0.1"
		}
		if err := a.connect(host); err != nil {
			return err
		}
		fmt.Println("Servidor encontrado em", c.URL)
		if c.Aparelho == "" {
			c.Aparelho = newID()
		}
		if err := a.pair(func(code string) {
			fmt.Printf("No Unitec, abra Vendas Internas > Aparelhos e autorize \"Sincronia do site\" (código %s).\n", code)
			ask("Depois de autorizar, aperte Enter.")
		}); err != nil {
			return err
		}
		if err := a.login(func(title string, opts []option) (int, error) {
			fmt.Println(title)
			for i, o := range opts {
				fmt.Printf("  %d  %s\n", i+1, o.Name)
			}
			n, err := strconv.Atoi(ask("Número:"))
			if err != nil || n < 1 || n > len(opts) {
				return 0, fmt.Errorf("opção inválida")
			}
			return opts[n-1].ID, nil
		}, func() string { return askSecret("Senha desse usuário (não aparece e não fica gravada):") }); err != nil {
			return err
		}
	case "2":
		c.Fonte = "arquivo"
		c.Arquivo = strings.Trim(ask("Caminho completo do arquivo:"), `"`)
	case "3":
		if err := configurarBanco(c); err != nil {
			return err
		}
	default:
		return fmt.Errorf("opção inválida")
	}
	if k := ask("Chave de conexão (painel do site, aba Unitec; Enter = manter a atual):"); k != "" {
		c.Chave = k
	}
	if err := c.save(path); err != nil {
		return err
	}
	fmt.Println("Configuração salva.")
	if c.Fonte == "banco" {
		if _, err := (&bancoSource{cfg: c}).consulta(); err != nil {
			fmt.Println("Próximo passo:", err)
			return nil
		}
	}
	return testar(path)
}

func testar(path string) error {
	c, err := load(path)
	if err != nil {
		return fmt.Errorf("configure primeiro (%w)", err)
	}
	src, err := c.source()
	if err != nil {
		return err
	}
	items, err := src.Read()
	if err != nil {
		return err
	}
	fmt.Printf("Leitura certa: %d produtos. Confira alguns com a tela do Unitec:\n", len(items))
	for i, it := range items {
		if i == 10 {
			break
		}
		fmt.Printf("  %-10s saldo %-6g %s\n", it.Code, it.Qty, it.Name)
	}
	return nil
}

func rodar(path string) error {
	c, err := load(path)
	if err != nil {
		return fmt.Errorf("configure primeiro (%w)", err)
	}
	src, err := c.source()
	if err != nil {
		return err
	}
	if c.Chave == "" {
		return fmt.Errorf("falta a chave de conexão")
	}
	logPath := filepath.Join(c.configDir, "unitec-agente.log")
	if st, err := os.Stat(logPath); err == nil && st.Size() > 5<<20 {
		os.Rename(logPath, logPath+".antigo")
	}
	if f, err := os.OpenFile(logPath, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600); err == nil {
		defer f.Close()
		log.SetOutput(io.MultiWriter(f, os.Stdout))
	}
	log.Printf("Ligado. Lendo a cada %d segundos.", c.Segundos)
	s := &syncer{src: src, site: &site{base: c.Site, key: siteKey, token: c.Chave}, full: 30 * time.Minute}
	wait := time.Duration(c.Segundos) * time.Second
	for fails := 0; ; {
		msg, err := s.step(time.Now())
		if err != nil {
			fails++
			log.Println("FALHA:", err)
		} else {
			fails = 0
			if msg != "" {
				log.Println(msg)
			}
		}
		time.Sleep(wait * time.Duration(1<<min(fails, 4))) // sem internet: espera mais, até 16x
	}
}
