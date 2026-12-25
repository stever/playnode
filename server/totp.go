package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"fmt"
	"net/url"
	"strings"
	"time"
)

// Codes from an authenticator app: TOTP as RFC 6238 gives it, in the form every such app reads (HMAC-SHA1,
// six digits, a new code every thirty seconds). The secret is what the app and the site both hold, written
// in base32 as the apps expect it. Written here on the standard library alone: it is short, and the RFC
// gives the answers to test it by (see totp_test.go).

const (
	totpDigits = 6
	totpPeriod = 30 // Seconds a code is the current one.
	totpWindow = 1  // Codes this many steps either side of now are taken too: clocks differ.
)

var base32NoPadding = base32.StdEncoding.WithPadding(base32.NoPadding)

// newTotpSecret is a new secret of 160 bits, the length the RFC asks for.
func newTotpSecret() string {
	bytes := make([]byte, 20)
	rand.Read(bytes)
	return base32NoPadding.EncodeToString(bytes)
}

// hotp is the code for one count (RFC 4226).
func hotp(key []byte, counter uint64) string {
	var message [8]byte
	binary.BigEndian.PutUint64(message[:], counter)
	mac := hmac.New(sha1.New, key)
	mac.Write(message[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	number := (uint32(sum[offset])&0x7f)<<24 | uint32(sum[offset+1])<<16 | uint32(sum[offset+2])<<8 | uint32(sum[offset+3])
	return fmt.Sprintf("%0*d", totpDigits, number%1000000)
}

// totpKey is a secret's bytes, or nil if it is not base32.
func totpKey(secret string) []byte {
	clean := strings.ToUpper(strings.NewReplacer(" ", "", "=", "", "-", "").Replace(secret))
	key, err := base32NoPadding.DecodeString(clean)
	if err != nil || len(key) == 0 {
		return nil
	}
	return key
}

// digitsOf is a code as it was typed with its spaces taken out, or "" if what is left is not six digits.
func digitsOf(code string) string {
	code = strings.Join(strings.Fields(code), "")
	if len(code) != totpDigits {
		return ""
	}
	for _, c := range code {
		if c < '0' || c > '9' {
			return ""
		}
	}
	return code
}

// totpStep answers which step of time a code is the code of, at a moment, and whether it is one at all.
// Whoever takes the code writes the step down and takes no code of that step or an earlier one again
// (RFC 6238, section 5.2): a code that was seen being typed cannot be used a second time.
func totpStep(code, secret string, at time.Time) (int64, bool) {
	code = digitsOf(code)
	key := totpKey(secret)
	if code == "" || key == nil {
		return 0, false
	}
	now := at.Unix() / totpPeriod
	found, step := 0, int64(0)
	// Every step is tried whether or not one has matched, so that how long it takes says nothing.
	for d := int64(-totpWindow); d <= totpWindow; d++ {
		if now+d < 0 {
			continue
		}
		if subtle.ConstantTimeCompare([]byte(hotp(key, uint64(now+d))), []byte(code)) == 1 {
			found, step = 1, now+d
		}
	}
	return step, found == 1
}

// otpauthURI is what an authenticator app is given, as a QR code or a link, to start making codes.
func otpauthURI(secret, account, issuer string) string {
	label := url.PathEscape(issuer) + ":" + url.PathEscape(account)
	values := url.Values{}
	values.Set("secret", secret)
	values.Set("issuer", issuer)
	values.Set("algorithm", "SHA1")
	values.Set("digits", fmt.Sprint(totpDigits))
	values.Set("period", fmt.Sprint(totpPeriod))
	// Apps differ over "+" for a space; "%20" is read by all of them.
	return "otpauth://totp/" + label + "?" + strings.ReplaceAll(values.Encode(), "+", "%20")
}
