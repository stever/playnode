-- A listening room: where its owner mixes for whoever is listening. What is played in it is not kept here;
-- while a room is live the server passes on what the decks do (see live.go).
create table rooms (
    id          bigserial primary key,
    key         text not null unique,           -- What it is reached by. A private room is found only by its address.
    owner       bigint not null,                -- The user's id in the accounts database.
    by_handle   text,                           -- Whose it is, as they were when it was last saved, if their
    by_name     text,                           -- profile was public then.
    name        text not null,
    public      boolean not null default false, -- Whether it is listed for everyone.
    created     timestamptz not null default now()
);

create index rooms_owner on rooms (owner, created desc);
