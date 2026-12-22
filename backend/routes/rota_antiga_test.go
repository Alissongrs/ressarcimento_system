package routes

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRotaAntigaRespondeOndeFoiParar(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.NoRoute(rotaInexistente)
	for caminho, quer := range map[string]int{"/api/processos/1/historico": 410, "/api/v1/nada": 404, "/api/v2/nada": 404, "/nada": 404} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", caminho, nil))
		if w.Code != quer {
			t.Errorf("%s → %d, quero %d", caminho, w.Code, quer)
		}
		if quer == 410 && !strings.Contains(w.Body.String(), "/api/v1/processos/1/historico") {
			t.Errorf("410 sem o endereço novo: %s", w.Body)
		}
	}
}
