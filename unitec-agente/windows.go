package main

import (
	"encoding/binary"
	"encoding/xml"
	"fmt"
	"io/fs"
	"net"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"strings"
	"time"
	"unicode/utf16"
)

var dbExt = map[string]string{".fdb": "Firebird", ".gdb": "Firebird/Interbase", ".mdf": "SQL Server", ".mdb": "Access", ".accdb": "Access", ".sqlite": "SQLite", ".db": "SQLite ou Paradox", ".dbf": "dBase"}

// diagnostico descobre como o Unitec desta loja guarda os dados. Só olha nomes de arquivos e portas; não abre nada.
func diagnostico(out string) error {
	var sb strings.Builder
	p := func(f string, a ...any) { s := fmt.Sprintf(f, a...); fmt.Println(s); sb.WriteString(s + "\r\n") }
	p("Exame do computador em %s (%s)", time.Now().Format("02/01/2006 15:04"), runtime.GOOS)
	p("\r\nServidor do Unitec (o que o aplicativo do celular usa):")
	for _, port := range []string{"8765", "8000"} {
		p("  porta %s: %v", port, map[bool]string{true: "RESPONDEU, dá para ligar direto", false: "sem resposta"}[ping("http://127.0.0.1:"+port)])
	}
	p("\r\nBancos de dados ligados:")
	for _, d := range [][2]string{{"3050", "Firebird"}, {"1433", "SQL Server"}, {"3306", "MySQL/MariaDB"}, {"5432", "PostgreSQL"}} {
		if c, err := net.DialTimeout("tcp", "127.0.0.1:"+d[0], time.Second); err == nil {
			c.Close()
			p("  %s (porta %s)", d[1], d[0])
		}
	}
	p("\r\nPastas com o nome Unitec:")
	for _, root := range roots() {
		ents, _ := os.ReadDir(root)
		for _, e := range ents {
			if !e.IsDir() || !strings.Contains(strings.ToLower(e.Name()), "unitec") && !strings.Contains(strings.ToLower(e.Name()), "unicheff") || filepath.Join(root, e.Name()) == filepath.Clean(out) {
				continue
			}
			base, n := filepath.Join(root, e.Name()), 0
			p("  %s", base)
			filepath.WalkDir(base, func(path string, d fs.DirEntry, err error) error {
				if err != nil {
					return nil
				}
				if d.IsDir() && strings.Count(strings.TrimPrefix(path, base), string(filepath.Separator)) > 4 {
					return filepath.SkipDir
				}
				ext := strings.ToLower(filepath.Ext(path))
				kind := dbExt[ext]
				if d.IsDir() || n >= 60 || (kind == "" && ext != ".exe" && ext != ".ini") {
					return nil
				}
				n++
				if i, err := d.Info(); err == nil {
					p("    %s  %d KB  %s", path, i.Size()/1024, kind)
				}
				return nil
			})
		}
	}
	f := filepath.Join(out, "diagnostico.txt")
	if err := os.WriteFile(f, []byte(sb.String()), 0o600); err != nil {
		return err
	}
	fmt.Println("\nSalvo em", f)
	return nil
}

func roots() []string {
	r := []string{`C:\`, `D:\`}
	for _, v := range []string{"ProgramFiles", "ProgramFiles(x86)", "ProgramData", "LOCALAPPDATA", "APPDATA"} {
		if d := os.Getenv(v); d != "" {
			r = append(r, d)
		}
	}
	return r
}

func taskXML(exe string) string {
	var e strings.Builder
	xml.EscapeText(&e, []byte(exe))
	return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers><BootTrigger><Enabled>true</Enabled><Delay>PT1M</Delay></BootTrigger></Triggers>
  <Principals><Principal id="A"><UserId>S-1-5-19</UserId><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
  </Settings>
  <Actions Context="A"><Exec><Command>` + e.String() + `</Command><Arguments>rodar</Arguments></Exec></Actions>
</Task>`
}

const taskName = "Estoque Unitec para o site"

// instalar cria a tarefa do Windows, com a conta LOCAL SERVICE, que tem poucos poderes.
func instalar() error {
	if runtime.GOOS != "windows" {
		return fmt.Errorf("só funciona no Windows")
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if _, err := load(filepath.Join(dataDir(), "unitec-agente.json")); err != nil {
		return fmt.Errorf("configure primeiro (%w)", err)
	}
	home := dataDir()
	target := filepath.Join(home, "unitec-agente.exe")
	exec.Command("schtasks", "/End", "/TN", taskName).Run() // se já estava ligado, solta o arquivo para trocar
	if !strings.EqualFold(exe, target) {
		b, err := os.ReadFile(exe)
		if err != nil {
			return err
		}
		for i := 0; ; i++ {
			if err = os.WriteFile(target, b, 0o700); err == nil {
				break
			}
			if i == 10 {
				return fmt.Errorf("abra o programa como administrador (%w)", err)
			}
			time.Sleep(500 * time.Millisecond)
		}
	}
	// Só administradores, o Windows e a conta da tarefa leem esta pasta: ela guarda as chaves.
	if b, err := exec.Command("icacls", home, "/inheritance:r", "/grant:r", "*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F", "*S-1-5-19:(OI)(CI)M").CombinedOutput(); err != nil {
		return fmt.Errorf("abra o programa como administrador: %s", strings.TrimSpace(string(b)))
	}
	buf := []byte{0xff, 0xfe}
	for _, u := range utf16.Encode([]rune(taskXML(target))) {
		buf = binary.LittleEndian.AppendUint16(buf, u)
	}
	f := filepath.Join(home, "tarefa.xml")
	if err := os.WriteFile(f, buf, 0o600); err != nil {
		return err
	}
	defer os.Remove(f)
	for _, a := range [][]string{{"/Create", "/TN", taskName, "/XML", f, "/F"}, {"/Run", "/TN", taskName}} {
		if b, err := exec.Command("schtasks", a...).CombinedOutput(); err != nil {
			return fmt.Errorf("abra o programa como administrador: %s", strings.TrimSpace(string(b)))
		}
	}
	fmt.Println("Pronto. Vai ligar sozinho com o computador. Para desligar: schtasks /Delete /TN \"" + taskName + "\"")
	return nil
}

// trancar deixa o arquivo legível só para quem configurou, administradores, o Windows e a conta da tarefa.
func trancar(f string) error {
	if runtime.GOOS != "windows" {
		return nil // já nasce 0600
	}
	u, err := user.Current()
	if err != nil {
		return err
	}
	b, err := exec.Command("icacls", f, "/inheritance:r", "/grant:r", "*"+u.Uid+":F", "*S-1-5-32-544:F", "*S-1-5-18:F", "*S-1-5-19:R").CombinedOutput()
	if err != nil {
		return fmt.Errorf("não consegui proteger o arquivo de configuração: %s", strings.TrimSpace(string(b)))
	}
	return nil
}
