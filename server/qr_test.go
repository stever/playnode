package main

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// testdata/qr.json holds codes for five texts as another encoder made them (the qrcode-svg package for
// Node, at level M): from the smallest size to one of eighteen, so that every part of the making is gone
// through. Ours must be the same module for module. Which of the eight patterns is laid over the data is
// a choice the standard leaves some room in, so ours is made with each and one of them must be it.
func TestQRAgainstAnotherEncoder(t *testing.T) {
	data, err := os.ReadFile("testdata/qr.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Content string   `json:"content"`
		Size    int      `json:"size"`
		Rows    []string `json:"rows"`
	}
	if err := json.Unmarshal(data, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) < 5 {
		t.Fatalf("%d cases", len(cases))
	}
	for _, c := range cases {
		want := strings.Join(c.Rows, "\n")
		matched := -1
		for mask := 0; mask < 8; mask++ {
			q, err := newQR(c.Content, mask)
			if err != nil {
				t.Fatalf("%d bytes: %v", len(c.Content), err)
			}
			if q.size != c.Size {
				t.Fatalf("%d bytes: size %d, want %d", len(c.Content), q.size, c.Size)
			}
			if strings.Join(q.rows(), "\n") == want {
				matched = mask
			}
		}
		if matched < 0 {
			t.Errorf("%d bytes: no pattern gives the other encoder's code", len(c.Content))
			continue
		}
		chosen, _ := newQR(c.Content, -1)
		t.Logf("%d bytes, size %d: the same as the other encoder's with pattern %d; ours chooses the same: %v",
			len(c.Content), c.Size, matched, strings.Join(chosen.rows(), "\n") == want)
	}
}

func TestQRLimits(t *testing.T) {
	if _, err := newQR(strings.Repeat("x", 666), -1); err != nil {
		t.Errorf("666 bytes: %v", err)
	}
	if _, err := newQR(strings.Repeat("x", 667), -1); err != errQRTooLong {
		t.Errorf("667 bytes: %v", err)
	}
	q, _ := newQR("Playnode", -1)
	svg := q.svg()
	if !strings.HasPrefix(svg, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"`) || strings.ContainsAny(svg, "'\n") {
		t.Errorf("svg: %.80s", svg)
	}
}
