// Package redisx is a deliberately small RESP2 client: a connection pool
// plus Do(). Accretion only needs a handful of commands (EVAL, SET NX PX,
// GET, DEL, PING), so this keeps the core dependency-free.
package redisx

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"time"
)

// Error is an error reply from the server.
type Error string

func (e Error) Error() string { return "redis: " + string(e) }

// ErrNil is returned by helpers when the server replied with a null.
var ErrNil = errors.New("redis: nil reply")

type conn struct {
	net.Conn
	r *bufio.Reader
}

// Client is a pooled connection to one Redis server.
type Client struct {
	Addr     string
	Password string
	DB       int
	Timeout  time.Duration
	pool     chan *conn
}

// New returns a client with up to poolSize idle connections.
func New(addr, password string, db, poolSize int) *Client {
	if poolSize <= 0 {
		poolSize = 8
	}
	return &Client{Addr: addr, Password: password, DB: db, Timeout: 3 * time.Second, pool: make(chan *conn, poolSize)}
}

func (c *Client) dial(ctx context.Context) (*conn, error) {
	d := net.Dialer{Timeout: c.Timeout}
	nc, err := d.DialContext(ctx, "tcp", c.Addr)
	if err != nil {
		return nil, err
	}
	cn := &conn{Conn: nc, r: bufio.NewReader(nc)}
	if c.Password != "" {
		if _, err := c.roundTrip(ctx, cn, []string{"AUTH", c.Password}); err != nil {
			nc.Close()
			return nil, err
		}
	}
	if c.DB != 0 {
		if _, err := c.roundTrip(ctx, cn, []string{"SELECT", strconv.Itoa(c.DB)}); err != nil {
			nc.Close()
			return nil, err
		}
	}
	return cn, nil
}

// Do sends one command and returns its reply: string, int64, []any, nil
// (null reply) or an Error.
func (c *Client) Do(ctx context.Context, args ...string) (any, error) {
	var cn *conn
	select {
	case cn = <-c.pool:
	default:
		var err error
		if cn, err = c.dial(ctx); err != nil {
			return nil, err
		}
	}
	reply, err := c.roundTrip(ctx, cn, args)
	var redisErr Error
	if err != nil && !errors.As(err, &redisErr) {
		cn.Close() // the stream may be out of sync: never reuse it
		return nil, err
	}
	select {
	case c.pool <- cn:
	default:
		cn.Close()
	}
	return reply, err
}

func (c *Client) roundTrip(ctx context.Context, cn *conn, args []string) (any, error) {
	deadline := time.Now().Add(c.Timeout)
	if d, ok := ctx.Deadline(); ok && d.Before(deadline) {
		deadline = d
	}
	if err := cn.SetDeadline(deadline); err != nil {
		return nil, err
	}
	buf := make([]byte, 0, 64)
	buf = append(buf, '*')
	buf = strconv.AppendInt(buf, int64(len(args)), 10)
	buf = append(buf, '\r', '\n')
	for _, a := range args {
		buf = append(buf, '$')
		buf = strconv.AppendInt(buf, int64(len(a)), 10)
		buf = append(buf, '\r', '\n')
		buf = append(buf, a...)
		buf = append(buf, '\r', '\n')
	}
	if _, err := cn.Write(buf); err != nil {
		return nil, err
	}
	return readReply(cn.r)
}

func readLine(r *bufio.Reader) (string, error) {
	line, err := r.ReadString('\n')
	if err != nil {
		return "", err
	}
	if len(line) < 2 || line[len(line)-2] != '\r' {
		return "", errors.New("redis: malformed line")
	}
	return line[:len(line)-2], nil
}

func readReply(r *bufio.Reader) (any, error) {
	line, err := readLine(r)
	if err != nil {
		return nil, err
	}
	if line == "" {
		return nil, errors.New("redis: empty reply")
	}
	switch line[0] {
	case '+':
		return line[1:], nil
	case '-':
		return nil, Error(line[1:])
	case ':':
		return strconv.ParseInt(line[1:], 10, 64)
	case '$':
		n, err := strconv.Atoi(line[1:])
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, nil
		}
		b := make([]byte, n+2)
		if _, err := io.ReadFull(r, b); err != nil {
			return nil, err
		}
		return string(b[:n]), nil
	case '*':
		n, err := strconv.Atoi(line[1:])
		if err != nil {
			return nil, err
		}
		if n < 0 {
			return nil, nil
		}
		out := make([]any, n)
		for i := range out {
			v, err := readReply(r)
			var redisErr Error
			if err != nil && !errors.As(err, &redisErr) {
				return nil, err
			}
			if err != nil {
				v = err
			}
			out[i] = v
		}
		return out, nil
	}
	return nil, fmt.Errorf("redis: unexpected reply type %q", line[0])
}

// Int runs a command expected to return an integer.
func (c *Client) Int(ctx context.Context, args ...string) (int64, error) {
	v, err := c.Do(ctx, args...)
	if err != nil {
		return 0, err
	}
	switch x := v.(type) {
	case int64:
		return x, nil
	case nil:
		return 0, ErrNil
	}
	return 0, fmt.Errorf("redis: expected integer, got %T", v)
}

// Ping checks connectivity.
func (c *Client) Ping(ctx context.Context) error {
	v, err := c.Do(ctx, "PING")
	if err != nil {
		return err
	}
	if v != "PONG" {
		return fmt.Errorf("redis: unexpected PING reply %v", v)
	}
	return nil
}

// Close drops idle connections.
func (c *Client) Close() error {
	for {
		select {
		case cn := <-c.pool:
			cn.Close()
		default:
			return nil
		}
	}
}
