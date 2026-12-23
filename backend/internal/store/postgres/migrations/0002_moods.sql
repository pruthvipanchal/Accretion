-- Mood check-ins, synced like habits and entries: a validated JSON document
-- plus the columns the server indexes.

CREATE TABLE moods (
    id         UUID PRIMARY KEY,
    user_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    day        DATE,
    hlc        TEXT        NOT NULL,
    deleted    BOOLEAN     NOT NULL DEFAULT false,
    seq        BIGINT      NOT NULL,
    data       JSONB,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX moods_user_seq_idx ON moods (user_id, seq);
