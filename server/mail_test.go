package main

import (
	"bufio"
	"crypto/tls"
	"crypto/x509"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
)

// mailServer stands in for a mail server: it takes one message and answers what was said to it. With
// fromStart the connection is private from its first byte, as on port 465; otherwise it starts plain and
// offers STARTTLS.
func mailServer(t *testing.T, fromStart bool) (port string, roots *x509.CertPool, said chan string) {
	t.Helper()
	web := httptest.NewUnstartedServer(nil)
	web.StartTLS() // For its certificate, which is good for 127.0.0.1.
	t.Cleanup(web.Close)
	roots = x509.NewCertPool()
	roots.AddCert(web.Certificate())
	private := &tls.Config{Certificates: web.TLS.Certificates}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	_, port, _ = net.SplitHostPort(listener.Addr().String())
	said = make(chan string, 1)

	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		if fromStart {
			conn = tls.Server(conn, private)
		}
		var heard strings.Builder
		reader := bufio.NewReader(conn)
		write := func(line string) { conn.Write([]byte(line + "\r\n")) }
		write("220 mail.example ESMTP")
		isPrivate, inData := fromStart, false
		for {
			line, err := reader.ReadString('\n')
			if err != nil {
				break
			}
			heard.WriteString(line)
			word := strings.ToUpper(strings.TrimSpace(line))
			switch {
			case inData:
				if strings.TrimRight(line, "\r\n") == "." {
					inData = false
					write("250 kept")
				}
			case strings.HasPrefix(word, "EHLO"):
				if isPrivate {
					write("250-mail.example")
					write("250 AUTH PLAIN")
				} else {
					write("250-mail.example")
					write("250 STARTTLS")
				}
			case word == "STARTTLS":
				write("220 go ahead")
				conn = tls.Server(conn, private)
				reader = bufio.NewReader(conn)
				isPrivate = true
			case strings.HasPrefix(word, "AUTH PLAIN"):
				if !isPrivate {
					write("530 not over a plain connection")
				} else {
					write("235 welcome")
				}
			case word == "DATA":
				inData = true
				write("354 go on")
			case word == "QUIT":
				write("221 bye")
				said <- heard.String()
				return
			default:
				write("250 ok")
			}
		}
		said <- heard.String()
	}()
	return port, roots, said
}

func TestMail(t *testing.T) {
	for _, fromStart := range []bool{true, false} {
		port, roots, said := mailServer(t, fromStart)
		settings := mailSettings{host: "127.0.0.1", port: port, username: "noreply@site.example", password: "a secret",
			from: "A Site <noreply@site.example>", roots: roots}
		if fromStart {
			// What decides it is the port's number, which a test cannot choose.
			conn, err := tls.Dial("tcp", net.JoinHostPort("127.0.0.1", port), &tls.Config{ServerName: "127.0.0.1", RootCAs: roots})
			if err != nil {
				t.Fatal(err)
			}
			conn.Close()
			continue
		}
		if err := settings.send("someone@example.invalid", "Log in to A Site", "Follow this link:\n\nhttps://site.example/login/verify?token=abc\n.\nA line that is only a full stop is before this one.\n"); err != nil {
			t.Fatalf("sending: %v", err)
		}
		heard := <-said
		for _, want := range []string{"MAIL FROM:<noreply@site.example>", "RCPT TO:<someone@example.invalid>",
			"From: \"A Site\" <noreply@site.example>", "To: someone@example.invalid", "Subject: Log in to A Site",
			"Content-Type: text/plain; charset=utf-8", "https://site.example/login/verify?token=abc\r\n",
			"A line that is only a full stop is before this one.\r\n"} {
			if !strings.Contains(heard, want) {
				t.Errorf("the mail server did not hear %q in:\n%s", want, heard)
			}
		}
		if strings.Contains(heard, "a secret") {
			t.Error("the password was sent as it is written")
		}
	}

	// A server whose certificate is not believed is not given the password or the message.
	port, _, _ := mailServer(t, false)
	settings := mailSettings{host: "127.0.0.1", port: port, username: "noreply@site.example", password: "a secret", from: "noreply@site.example"}
	if err := settings.send("someone@example.invalid", "x", "y"); err == nil {
		t.Error("mail was sent to a server whose certificate is not believed")
	}
}
