// Package ids generates RFC 9562 UUIDv7 identifiers: time-ordered (good for
// B-tree locality) and unguessable. Clients generate their own v7 ids for
// offline-created records, so the server never has to remap ids on sync.
package ids

import (
	"crypto/rand"
	"encoding/hex"
	"time"
)

// New returns a UUIDv7 string.
func New() string { return NewAt(time.Now()) }

// NewAt returns a UUIDv7 for the given instant.
func NewAt(t time.Time) string {
	var b [16]byte
	if _, err := rand.Read(b[6:]); err != nil {
		panic(err) // crypto/rand never fails on supported platforms
	}
	ms := uint64(t.UnixMilli())
	b[0], b[1], b[2] = byte(ms>>40), byte(ms>>32), byte(ms>>24)
	b[3], b[4], b[5] = byte(ms>>16), byte(ms>>8), byte(ms)
	b[6] = 0x70 | (b[6] & 0x0f) // version 7
	b[8] = 0x80 | (b[8] & 0x3f) // RFC 4122 variant
	var out [36]byte
	hex.Encode(out[0:8], b[0:4])
	out[8] = '-'
	hex.Encode(out[9:13], b[4:6])
	out[13] = '-'
	hex.Encode(out[14:18], b[6:8])
	out[18] = '-'
	hex.Encode(out[19:23], b[8:10])
	out[23] = '-'
	hex.Encode(out[24:36], b[10:16])
	return string(out[:])
}
