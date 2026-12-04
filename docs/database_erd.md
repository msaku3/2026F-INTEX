# SR&C database ERD

This diagram combines the 16 tables and `headline_results` view in the supplied ERD with the `staff_question` table and inquiry/photo additions from migrations 001–003. It also includes `supporter_account`, which the current member registration and sign-in routes query but which was not shown in the supplied ERD.

The matching fresh-database setup script is [`db/full_schema.sql`](../db/full_schema.sql). The SQL uses PostgreSQL types and includes primary keys, foreign keys, uniqueness rules, validation checks, indexes, and the summary view.

```mermaid
erDiagram
    PILLAR {
        int pillar_id PK
        varchar pillar_name UK
    }
    PROJECT {
        int project_id PK
        int pillar_id FK
        varchar project_name
        varchar project_type
        varchar location_name
        numeric latitude
        numeric longitude
        date start_date
    }
    FIELD_ENTRY {
        bigint entry_id PK
        uuid client_entry_id UK
        int project_id FK
        int recorded_by FK
        varchar entry_type
        date entry_date
        int people_served
        int employees
        numeric hours
        numeric monthly_revenue
        text note
        varchar review_status
        boolean photo_consent
    }
    PERSON_CONSENT {
        bigint consent_id PK
        bigint entry_id FK
        varchar person_name
        boolean is_minor
        varchar guardian_name
        date consent_date
    }
    PHOTO {
        bigint photo_id PK
        bigint entry_id FK
        text s3_key UK
    }
    CONTACT {
        int contact_id PK
        int owner_id FK
        varchar name
        varchar email UK
        varchar phone
        varchar organization
        varchar contact_type
        varchar status
    }
    SUPPORTER_ACCOUNT {
        int account_id PK
        int contact_id FK,UK
        varchar password_hash
        timestamptz created_at
        timestamptz last_login_at
    }
    STAFF_USER {
        int staff_id PK
        varchar name
        varchar email UK
        varchar password_hash
        varchar role
    }
    CONTACT_NOTE {
        bigint note_id PK
        int contact_id FK
        int staff_id FK
        text note_text
        timestamptz created_at
    }
    DONATION {
        bigint donation_id PK
        int contact_id FK
        numeric amount
        char currency
        timestamptz donated_at
        varchar frequency
        varchar status
        varchar payment_reference
    }
    INQUIRY {
        bigint inquiry_id PK
        int contact_id FK
        varchar inquiry_type
        text message
        varchar source_page
        timestamptz submitted_at
        timestamptz first_response_at
        varchar status
        jsonb details
        jsonb replies
        text reply_draft
        timestamptz last_response_at
    }
    INQUIRY_PILLAR {
        bigint inquiry_id PK,FK
        int pillar_id PK,FK
    }
    UNI_PROBLEM {
        int problem_id PK
        int pillar_id FK
        int posted_by FK
        varchar title
        text description
        numeric total_funding
        varchar status
        timestamptz posted_at
    }
    UNI_APPLICATION {
        int application_id PK
        int problem_id FK
        int contact_id FK
        varchar team_name
        varchar university
        text proposal
        timestamptz submitted_at
        varchar status
    }
    MILESTONE {
        int milestone_id PK
        int application_id FK
        varchar title
        date due_date
        numeric funding_amount
        text progress_report
        varchar status
        timestamptz released_at
    }
    RUBRIC_CRITERION {
        int criterion_id PK
        varchar criterion_name UK
        numeric max_points
    }
    APPLICATION_SCORE {
        bigint score_id PK
        int application_id FK
        int criterion_id FK
        int reviewer_id FK
        numeric points
        text comment
    }
    STAFF_QUESTION {
        bigint question_id PK
        uuid client_question_id UK
        int staff_id FK
        text question_text
        timestamptz submitted_at
        text answer_text
        varchar answered_by
        timestamptz answered_at
    }

    PILLAR ||--o{ PROJECT : groups
    PROJECT ||--o{ FIELD_ENTRY : receives
    STAFF_USER ||--o{ FIELD_ENTRY : records
    FIELD_ENTRY ||--o{ PERSON_CONSENT : records
    FIELD_ENTRY ||--o{ PHOTO : has
    STAFF_USER o|--o{ CONTACT : owns
    CONTACT ||--o| SUPPORTER_ACCOUNT : can_have_login
    CONTACT ||--o{ CONTACT_NOTE : has
    STAFF_USER ||--o{ CONTACT_NOTE : writes
    CONTACT ||--o{ DONATION : makes
    CONTACT ||--o{ INQUIRY : submits
    INQUIRY ||--o{ INQUIRY_PILLAR : tagged_with
    PILLAR ||--o{ INQUIRY_PILLAR : classifies
    PILLAR ||--o{ UNI_PROBLEM : supports
    STAFF_USER ||--o{ UNI_PROBLEM : posts
    UNI_PROBLEM ||--o{ UNI_APPLICATION : receives
    CONTACT ||--o{ UNI_APPLICATION : submits
    UNI_APPLICATION ||--o{ MILESTONE : has
    UNI_APPLICATION ||--o{ APPLICATION_SCORE : receives
    RUBRIC_CRITERION ||--o{ APPLICATION_SCORE : defines
    STAFF_USER ||--o{ APPLICATION_SCORE : reviews
    STAFF_USER ||--o{ STAFF_QUESTION : asks
```

## View

`headline_results` is a view rather than a stored table. It returns one row per pillar with approved-only `people_served`, the count of approved entries, and the report date (`as_of_date`).

## Additions and assumptions

- `staff_question` stores Field app questions and answers separately from website inquiries. `client_question_id` makes offline retries idempotent.
- `inquiry.status`, `details`, `replies`, `reply_draft`, and `last_response_at` support the admin inquiry workflow. `first_response_at` remains from the original ERD.
- `field_entry.photo_consent`, the unique `photo.s3_key` index, and the photo-entry index support photo consent and private S3 references. The image bytes are not stored in PostgreSQL.
- `supporter_account` is included because the current donor/member routes create accounts and update `last_login_at`; its exact definition was inferred from those queries.
- The supplied ERD did not specify SQL types or delete behavior. The full schema chooses PostgreSQL types, validation constraints, and conservative foreign-key rules; review those choices with the database owner before running against production.
- `headline_results.as_of_date` is implemented as `CURRENT_DATE`. Change the view definition if the project defines this as the most recent approved entry date instead.
