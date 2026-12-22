package database

import "testing"

func TestComLimites(t *testing.T) {
	for in, want := range map[string]string{
		"":                             "",
		"tcp(h)/b":                     "tcp(h)/b?timeout=15s&readTimeout=10m&writeTimeout=2m",
		"tcp(h)/b?a=1":                 "tcp(h)/b?a=1&timeout=15s&readTimeout=10m&writeTimeout=2m",
		"tcp(h)/b?readTimeout=30m&a=1": "tcp(h)/b?readTimeout=30m&a=1&timeout=15s&writeTimeout=2m",
	} {
		if got := comLimites(in); got != want {
			t.Errorf("%q: %q, esperado %q", in, got, want)
		}
	}
}
