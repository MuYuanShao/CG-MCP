ALTER TABLE sys_user
    ADD COLUMN auth_version BIGINT NOT NULL DEFAULT 0;

ALTER TABLE sys_user_session
    ADD COLUMN auth_version BIGINT NOT NULL DEFAULT 0;
