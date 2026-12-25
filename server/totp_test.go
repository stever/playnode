package main

import (
	"net/url"
	"strings"
	"testing"
	"time"
)

// The codes that RFC 6238 gives for the secret "12345678901234567890" (appendix B, SHA-1), as their last
// six digits.
func TestTotpAgainstTheRFC(t *testing.T) {
	secret := base32NoPadding.EncodeToString([]byte("12345678901234567890"))
	for at, want := range map[int64]string{
		59: "287082", 1111111109: "081804", 1111111111: "050471", 1234567890: "005924", 2000000000: "279037", 20000000000: "353130",
	} {
		if got := hotp(totpKey(secret), uint64(at/totpPeriod)); got != want {
			t.Errorf("at %d: %s, want %s", at, got, want)
		}
		step, ok := totpStep(want, secret, time.Unix(at, 0))
		if !ok || step != at/totpPeriod {
			t.Errorf("at %d: step %d, %v", at, step, ok)
		}
	}
}

func TestTotpWindow(t *testing.T) {
	secret := newTotpSecret()
	if len(secret) != 32 || totpKey(secret) == nil {
		t.Fatalf("secret %q", secret)
	}
	at := time.Unix(1700000000, 0)
	now := at.Unix() / totpPeriod
	code := func(step int64) string { return hotp(totpKey(secret), uint64(step)) }

	for d := int64(-3); d <= 3; d++ {
		step, ok := totpStep(code(now+d), secret, at)
		// A code of another step may happen to be the same six digits as one inside the window.
		same := code(now+d) == code(now-1) || code(now+d) == code(now) || code(now+d) == code(now+1)
		if within := d >= -totpWindow && d <= totpWindow; ok != (within || same) || (within && !same && step != now+d) {
			t.Errorf("a code %d steps off: %v, step %d", d, ok, step-now)
		}
	}
	// As typed: spaces are let be, anything else is not a code.
	spaced := code(now)[:3] + " " + code(now)[3:]
	if _, ok := totpStep(" "+spaced+" ", secret, at); !ok {
		t.Errorf("a code with spaces was not taken")
	}
	for _, bad := range []string{"", "12345", "1234567", "12345a", code(now) + "0", "١٢٣٤٥٦"} {
		if _, ok := totpStep(bad, secret, at); ok {
			t.Errorf("%q was taken", bad)
		}
	}
	if _, ok := totpStep(code(now), "not base32!", at); ok {
		t.Errorf("a secret that is not base32 was taken")
	}
}

func TestOtpauthURI(t *testing.T) {
	uri := otpauthURI("JBSWY3DPEHPK3PXP", "someone@example.org", "A site & more")
	parsed, err := url.Parse(uri)
	if err != nil || parsed.Scheme != "otpauth" || parsed.Host != "totp" {
		t.Fatalf("%s: %v", uri, err)
	}
	if parsed.Path != "/A site & more:someone@example.org" {
		t.Errorf("label %q", parsed.Path)
	}
	q := parsed.Query()
	if q.Get("secret") != "JBSWY3DPEHPK3PXP" || q.Get("issuer") != "A site & more" || q.Get("digits") != "6" || q.Get("period") != "30" || q.Get("algorithm") != "SHA1" {
		t.Errorf("query %v", q)
	}
	if strings.Contains(uri, "+") || strings.Contains(uri, " ") {
		t.Errorf("a space or a plus in %s", uri)
	}
}
