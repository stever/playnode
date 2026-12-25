-- A second step at login: a code from an authenticator app, for a user who has turned it on.
--
-- "secret" is what the app and the site both hold to make the codes; it has to be kept as it is, since the
-- codes are worked out from it. A row whose "enabled" is null has been started and not yet confirmed with
-- a first code. "last_used_step" is the step of time of the last code taken: no code of that step or an
-- earlier one is taken again. "tries" counts the codes given since "tries_since", right or wrong, until a
-- right one: more than a few in a while and no more are looked at.
create table user_otp (
    user_id         bigint primary key references users (id) on delete cascade,
    secret          text not null,
    created         bigint not null,
    enabled         bigint,
    last_used_step  bigint,
    tries           integer not null default 0,
    tries_since     bigint not null default 0
);

-- Codes that stand in for the app if it is lost, each good once. Only their hashes are kept.
create table otp_recovery_codes (
    id          bigserial primary key,
    user_id     bigint not null references users (id) on delete cascade,
    code_hash   bytea not null unique,
    created     bigint not null,
    used        bigint
);
create index otp_recovery_codes_user on otp_recovery_codes (user_id);

-- Someone who has passed the first step (a link, or a password) and is yet to give a code. What they hold
-- meanwhile is a token, of which only the hash is kept, good once and for a short while.
create table otp_challenges (
    id          bigserial primary key,
    token_hash  bytea not null unique,
    user_id     bigint not null references users (id) on delete cascade,
    created     bigint not null,
    expires     bigint not null,
    used        bigint
);
