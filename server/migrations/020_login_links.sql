-- Logging in by a link sent to the user's email address. What the email holds is not kept, only its hash, so
-- that reading this table lets nobody in. A link is good once, and for a short while.
create table login_links (
    id          bigserial primary key,
    token_hash  bytea not null unique,
    email       text not null,              -- In small letters.
    created     bigint not null,
    expires     bigint not null,
    used        bigint                      -- When it was used, or when a later link took its place.
);
create index login_links_email on login_links (email);

-- A user who only ever logs in by a link has no password: the empty hash matches nothing.
alter table users alter column password set default '';
