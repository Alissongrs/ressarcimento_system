package database

import "strings"

// comLimites acrescenta ao DSN os tempos limite que faltarem. Sem readTimeout, uma conexão morta
// (sem resposta do RDS) prende a goroutine para sempre: protocolos_aneel ficou parado de 21/12 17:09
// em diante porque a rodada presa fazia todas as seguintes serem puladas (22/12/2026).
// readTimeout é por leitura de rede, então precisa ser maior que a consulta mais demorada.
func comLimites(dsn string) string {
	if dsn == "" {
		return ""
	}
	for _, p := range [][2]string{{"timeout", "15s"}, {"readTimeout", "10m"}, {"writeTimeout", "2m"}} {
		if strings.Contains(dsn, "?"+p[0]+"=") || strings.Contains(dsn, "&"+p[0]+"=") {
			continue
		}
		sep := "?"
		if strings.Contains(dsn, "?") {
			sep = "&"
		}
		dsn += sep + p[0] + "=" + p[1]
	}
	return dsn
}
