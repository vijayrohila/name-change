-- Monitoring: job heartbeats (the backup script writes one too) and alert state
CREATE TABLE "system_heartbeats" (
    "key" TEXT NOT NULL,
    "last_ok_at" TIMESTAMPTZ(6),
    "last_fail_at" TIMESTAMPTZ(6),
    "detail" TEXT,

    CONSTRAINT "system_heartbeats_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "system_heartbeats_key_chk" CHECK ("key" ~ '^[a-z][a-z0-9_-]{1,39}$'),
    CONSTRAINT "system_heartbeats_detail_chk" CHECK (char_length("detail") <= 300)
);

CREATE TABLE "system_alerts" (
    "key" TEXT NOT NULL,
    "firing" BOOLEAN NOT NULL DEFAULT false,
    "since" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_sent_at" TIMESTAMPTZ(6),
    "detail" TEXT,

    CONSTRAINT "system_alerts_pkey" PRIMARY KEY ("key"),
    CONSTRAINT "system_alerts_detail_chk" CHECK (char_length("detail") <= 300)
);
