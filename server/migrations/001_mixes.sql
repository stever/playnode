-- A mix is not kept as sound. It is what each deck did and when, which the player follows to make the mix
-- again from the tracks' own synths (see src/recording.js). The server keeps it and does not read it.
create table mixes (
    id          bigserial primary key,
    key         text not null unique,           -- What it is reached by. Says nothing about who made it.
    owner       bigint not null,                -- The user's id in the accounts database.
    by_handle   text,                           -- Who it is by, as they were when it was last saved, if their
    by_name     text,                           -- profile was public then. Accounts are not kept here yet.
    title       text not null,
    length      double precision not null,      -- Seconds.
    tracklist   jsonb not null,                 -- [{title, at}], taken from the mix when it is saved.
    public      boolean not null default false,
    published   timestamptz,                    -- When it was first made public.
    created     timestamptz not null default now(),
    data        jsonb not null                  -- The mix itself.
);

create index mixes_owner on mixes (owner, created desc);
