# Sync protocol

Accretion is local-first: the app reads and writes only its own IndexedDB, and a background sync engine reconciles with the server. The protocol is one endpoint and four ideas.

## 1. Records are documents with a clock

Habits, entries and moods are JSON documents identified by client-generated UUIDv7s, so records created offline never need their ids remapped. Every write stamps the record with a **hybrid logical clock** (HLC):

```
1765267200123-0004-k3f9x2ab
└─ wall ms ─┘ └ctr┘ └─node─┘
```

The fixed-width format makes string order equal causal order. The counter breaks ties within one millisecond, and the node id breaks ties between devices. When a device sees a newer remote clock it moves its own clock forward (the HLC receive rule), so its next write always wins over what it has already seen.

## 2. Last writer wins, deletes are tombstones

The server applies a mutation only if its HLC is strictly newer than the stored one:

| Incoming vs stored | Result |
|---|---|
| no stored version | `applied` |
| newer | `applied`, takes a new `seq` |
| equal or older | `stale`, server copy unchanged |
| record belongs to another user | `rejected: forbidden` |
| entry for a habit the user doesn't own | `rejected: unknown_habit` |

A delete keeps the row as a tombstone with its clock. Without tombstones, a slow device could push an old upsert after the delete and resurrect the record.

Conflicts resolve per document. If a phone renames a habit while a laptop changes its target, the later edit wins as a whole. Per-field clocks are on the roadmap.

## 3. Pulls are cursor-based and gap-free

Every applied write takes the next value of a global sequence (`seq`). A client remembers the highest `seq` it has seen, and pulls `seq > cursor` in order.

The subtle part: with concurrent transactions, sequence values are handed out in one order and committed in another. A pull could read seq 12 before seq 11 commits and then skip 11 forever. Accretion avoids this by taking `pg_advisory_xact_lock(hashtextextended(user_id))` at the start of every write transaction. Writes for one user are serialised, so for that user seq order equals commit order, and pulls only ever read their own user's rows. Different users still write in parallel.

## 4. One round trip does both directions

```http
POST /v1/sync
{
  "cursor": 1840,
  "mutations": [
    { "entity": "habit", "id": "0193…", "op": "upsert", "hlc": "…", "data": { … } },
    { "entity": "entry", "id": "0193…", "op": "delete", "hlc": "…" }
  ]
}
```

```json
{
  "results": [{ "entity": "habit", "id": "0193…", "status": "applied", "seq": 1841 }, …],
  "changes": [{ "entity": "habit", "id": "0193…", "deleted": false, "hlc": "…", "seq": 1841, "data": { … } }, …],
  "cursor": 1842,
  "hasMore": false,
  "serverTime": "2026-12-09T05:30:00Z"
}
```

The server validates and normalises every document with the same domain rules the engine uses (names trimmed, check habits forced to target 1, schedules canonicalised), so stored data is always well-formed. Changes include the client's own writes; echoing them is how every device converges on the server's canonical form. The client repeats rounds until its outbox is empty and `hasMore` is false.

A client skips changes of an `entity` it doesn't know, so the server can be upgraded first. The version of the client that learns a new kind clears its cursor in the same database upgrade and pulls everything once more, which brings in what it skipped before.

## Client side

- **Outbox coalescing.** Each local write replaces any queued mutation for the same record, because LWW only ever needs the newest version. Editing a habit ten times offline sends one mutation.
- **Applying changes.** A pulled change is skipped if the local copy has a newer clock: that local edit is still waiting in the outbox and will win when pushed.
- **Clock skew.** The server rejects clocks more than five minutes in its future (`clock_skew`); otherwise one device with a broken clock would win every conflict forever. The client learns the offset from `serverTime`, re-stamps the mutation and retries.
- **Triggers.** Sync runs 400 ms after a local change, when the tab regains focus or connectivity, and every minute. Failures back off exponentially up to five minutes.
- **No account required.** Signed out, writes still queue in the outbox. Signing in pushes everything, so a week of offline use becomes your account's history.

## Sessions

Refresh tokens rotate on every use, and presenting an already-rotated token revokes the whole session family (a sign of theft). Two innocent situations look the same and must not trip that alarm:

- **Two tabs refreshing at once.** Refreshes run inside a Web Locks API lock, and a tab that waited for the lock re-reads the freshly rotated token before deciding whether it still needs to refresh.
- **An answer that never arrives**, because the signal dropped or the app was closed. The client chooses the next token itself (32 random bytes) and stores it before asking:

  ```http
  POST /v1/auth/refresh
  { "refreshToken": "<current>", "nextToken": "<chosen by the client>" }
  ```

  Until it hears back it repeats exactly this pair. The server answers a repeat like the first time for as long as `nextToken` hasn't been used itself. Someone holding only the old token can't name the next one, so theft is still detected. Without `nextToken`, the server picks one.

When a session does end, the device keeps its habits, keeps working, and says that it is signed out. Only the same account can sign back in there; using another one first removes the first one's data from the device, after asking.
