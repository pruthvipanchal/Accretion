//go:build postgres

package app

// The pgx driver registers itself with database/sql as "pgx". It is linked
// only into binaries built with `-tags postgres`, which keeps the default
// build free of third-party modules.
import _ "github.com/jackc/pgx/v5/stdlib"
