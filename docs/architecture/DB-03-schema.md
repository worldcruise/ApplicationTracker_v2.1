# DB-03 · Application Tracker v3 database schema

Supabase manages `auth.users`. The seven public application tables and `private.account_sessions` use row-level security. The dotted line represents historical UUIDs retained after an Auth account is deleted.

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : identifies
    AUTH_USERS ||--|| ACCOUNT_ACCESS : has
    AUTH_USERS |o--o{ ACCOUNT_ACCESS : reviews
    AUTH_USERS |o..o{ ACCOUNT_ACCESS_AUDIT : "actor or target"
    AUTH_USERS ||--o| ACCOUNT_SESSIONS : leases
    AUTH_USERS ||--|| USER_SETTINGS : configures
    AUTH_USERS ||--o| CANDIDATE_PROFILES : owns
    AUTH_USERS ||--o{ APPLICATION_RECORDS : owns
    AUTH_USERS ||--o{ RECORD_EVENTS : owns
    CANDIDATE_PROFILES ||--o{ APPLICATION_RECORDS : submits
    CANDIDATE_PROFILES ||--o{ RECORD_EVENTS : owns
    APPLICATION_RECORDS ||--o| RECORD_EVENTS : "submission confirmed"

    AUTH_USERS {
        uuid id PK
    }
    PROFILES {
        uuid id PK, FK
        text email
        text display_name
        timestamptz created_at
        timestamptz updated_at
    }
    ACCOUNT_ACCESS {
        uuid user_id PK, FK
        text role
        text status
        uuid reviewed_by FK
        timestamptz reviewed_at
        timestamptz created_at
    }
    ACCOUNT_ACCESS_AUDIT {
        uuid id PK
        uuid actor_user_id
        uuid target_user_id
        text action
        text previous_role
        text new_role
        text previous_status
        text new_status
        timestamptz created_at
    }
    ACCOUNT_SESSIONS {
        uuid user_id PK, FK
        uuid session_id UK
        timestamptz acquired_at
        timestamptz last_seen_at
        timestamptz expires_at
    }
    USER_SETTINGS {
        uuid user_id PK, FK
        jsonb shared_preferences
        timestamptz created_at
        timestamptz updated_at
        bigint revision
    }
    CANDIDATE_PROFILES {
        text id PK
        uuid user_id FK, UK
        text display_name
        jsonb profile_data
        timestamptz created_at
        timestamptz updated_at
        bigint revision
    }
    APPLICATION_RECORDS {
        text id PK
        uuid user_id FK
        text candidate_id FK
        text source_queue_id
        text company
        text company_key "generated"
        text role
        text description
        text salary
        text url "source URL"
        text application_url
        text status
        jsonb submission_confirmation
        timestamptz created_at
        timestamptz updated_at
        timestamptz deleted_at
        bigint revision
    }
    RECORD_EVENTS {
        uuid id PK
        uuid user_id FK
        text candidate_id FK
        text record_type
        text record_id FK
        text event_type
        jsonb event_data
        timestamptz created_at
    }
```

## Ownership and uniqueness

| Table | Database guarantees |
|---|---|
| `candidate_profiles` | One row per `user_id`. Unique `(user_id, id)` anchors the composite ownership references. |
| `application_records` | `(user_id, candidate_id)` references the owning candidate. Unique `(user_id, candidate_id, id)` anchors the event reference. Separate unique constraints on `(user_id, company_key)` and `(user_id, source_queue_id)` cover every retained row. |
| `record_events` | The candidate pair and the full `(user_id, candidate_id, record_id)` must match. Unique `(user_id, record_id, event_type)` allows a single confirmation event. The confirmation function creates it atomically. |
| `account_sessions` | One lease per user. Each JWT session ID can occupy one lease. |

Auth deletion cascades to owned data. The reviewer reference uses `ON DELETE SET NULL`. Candidate and Application references restrict independent deletion of referenced rows.

The extension owns the IndexedDB queue, Candidate Profile cache, pending changes and directory handles. Only the stable queue ID crosses into the Application snapshot. Generated documents and `documents.json` belong in local folders. Original resume data stays inside `profile_data.resumeData`.

[Migration dependencies](DB-03-migration-dependencies.md) · [Implementation report](../DB-03-implementation-report.md)
