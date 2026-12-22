package handlers

import (
	"database/sql"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestDonoDoPedido(t *testing.T) {
	for _, c := range []struct {
		dono sql.NullInt64
		uid  int64
		ok   bool
	}{
		{sql.NullInt64{Int64: 7, Valid: true}, 7, true},
		{sql.NullInt64{Int64: 7, Valid: true}, 8, false},
		{sql.NullInt64{}, 0, false},
		{sql.NullInt64{Int64: 0, Valid: true}, 0, false},
	} {
		if got := donoDoPedido(c.dono, c.uid); got != c.ok {
			t.Errorf("dono %+v uid %d: %v", c.dono, c.uid, got)
		}
	}
}

func TestSoAprovador(t *testing.T) {
	t.Setenv("SOLIC_APROVADORES_IDS", "1")
	gin.SetMode(gin.TestMode)
	for uid, want := range map[int64]int{1: http.StatusOK, 2: http.StatusForbidden} {
		r := gin.New()
		r.DELETE("/x/:id", func(c *gin.Context) { c.Set("userID", uid) }, SoAprovador, func(c *gin.Context) { c.Status(http.StatusOK) })
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(http.MethodDelete, "/x/9", nil))
		if w.Code != want {
			t.Errorf("usuário %d: %d, esperado %d", uid, w.Code, want)
		}
	}
}
