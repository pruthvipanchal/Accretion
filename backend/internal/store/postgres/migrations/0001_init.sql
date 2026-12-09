-- Accretion schema v1.
--
-- Habits and entries are stored as validated JSON documents plus the columns
-- the server needs to index them. Every write takes a fresh value from
-- sync_seq; clients pull "everything with seq > my cursor". Writes for one
-- user are serialised with an advisory lock, so a user's seq order always
-- matches commit order and a pull can never skip a row that commits late.

CREATE TABLE users (
    id            UUID PRIMARY KEY,
    email         TEXT        NOT NULL,
    password_hash TEXT        NOT NULL,
    display_name  TEXT        NOT NULL DEFAULT '',
    timezone      TEXT        NOT NULL DEFAULT 'UTC',
    week_start    SMALLINT    NOT NULL DEFAULT 1 CHECK (week_start IN (0, 1)),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_key ON users (lower(email));

CREATE TABLE refresh_tokens (
    id          UUID PRIMARY KEY,
    user_id     UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    family_id   UUID        NOT NULL,
    token_hash  BYTEA       NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,
    replaced_by UUID,
    user_agent  TEXT        NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);

CREATE SEQUENCE sync_seq;

CREATE TABLE habits (
    id         UUID PRIMARY KEY,
    user_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    hlc        TEXT        NOT NULL,
    deleted    BOOLEAN     NOT NULL DEFAULT false,
    seq        BIGINT      NOT NULL,
    data       JSONB,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX habits_user_seq_idx ON habits (user_id, seq);
CREATE INDEX habits_with_reminders_idx ON habits (id)
    WHERE NOT deleted AND jsonb_typeof(data -> 'reminders') = 'array';

CREATE TABLE entries (
    id         UUID PRIMARY KEY,
    user_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    habit_id   UUID,
    day        DATE,
    hlc        TEXT        NOT NULL,
    deleted    BOOLEAN     NOT NULL DEFAULT false,
    seq        BIGINT      NOT NULL,
    data       JSONB,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX entries_user_seq_idx ON entries (user_id, seq);
CREATE INDEX entries_habit_day_idx ON entries (habit_id, day) WHERE NOT deleted;

CREATE TABLE push_subscriptions (
    endpoint   TEXT PRIMARY KEY,
    user_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    p256dh     TEXT        NOT NULL,
    auth       TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_user_idx ON push_subscriptions (user_id);

-- Idempotency log so a reminder slot is delivered once even with several
-- worker replicas or retries.
CREATE TABLE reminder_log (
    habit_id UUID        NOT NULL,
    day      DATE        NOT NULL,
    slot     TEXT        NOT NULL,
    sent_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (habit_id, day, slot)
);

CREATE TABLE coach_reviews (
    user_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    week_start DATE        NOT NULL,
    content    TEXT        NOT NULL,
    model      TEXT        NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, week_start)
);
