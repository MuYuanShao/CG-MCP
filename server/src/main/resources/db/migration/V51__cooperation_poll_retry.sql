ALTER TABLE supplier_cooperation_request
    ADD COLUMN poll_failures INT NOT NULL DEFAULT 0,
    ADD COLUMN poll_paused BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN next_poll_at DATETIME(3) NULL;
