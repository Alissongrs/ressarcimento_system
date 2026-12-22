package handlers

import (
	"bytes"
	"strings"
	"testing"
)

func TestExportacaoComLinkDaFatura(t *testing.T) {
	const url = "https://drive.google.com/file/d/abc/view"
	h := []string{"Unidade", "Fatura (PDF)", "c", "d", "e", "f", "g", "h", "Observação"}
	l := [][]string{{"123", url, "", "", "", "", "", "", strings.Repeat("ação longa ", 20)}, {"123", "PDF ainda não publicado"}}
	f := gerarExcel("t", h, l)
	if v, _ := f.GetCellValue("Relatório", "B4"); v != rotuloLink {
		t.Errorf("célula = %q", v)
	}
	if ok, alvo, _ := f.GetCellHyperLink("Relatório", "B4"); !ok || alvo != url {
		t.Errorf("sem link: %v %q", ok, alvo)
	}
	if ok, _, _ := f.GetCellHyperLink("Relatório", "B5"); ok {
		t.Error("texto comum não é link")
	}
	if w := gerarHTMLWord("t", h, l, ""); !strings.Contains(w, `<a href="`+url+`">`) {
		t.Error("Word sem link")
	}
	if !bytes.Contains(gerarPDF("t", h, l, ""), []byte(url)) {
		t.Error("PDF sem link")
	}
}
