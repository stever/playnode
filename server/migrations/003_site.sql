-- Everything that the earlier server (Python) kept in two SQLite files: the site's tracks and the presets of
-- its visuals, and the users with what is theirs. Times are seconds since 1970, as they were, which is what
-- the player is sent. Settings, pictures and crates are JSON kept as text: the server passes them on and
-- does not look inside, but for a picture's kind.

-- A track is played in the page by a synth engine, from a piece: the files in a folder of pieces/ in the
-- site folder. "piece" names that folder, as <slug>/<version>; every version published is kept, so that a
-- track made from an earlier one still plays. "settings" is what the track changes about its piece.
-- "licence" is what it is shared under (see licences.go). Without one, all rights are reserved.
create table tracks (
    id          bigserial primary key,
    slug        text not null unique,
    title       text not null,
    about       text not null default '',
    bpm         double precision,
    length      double precision not null default 0,   -- Seconds, left to play through.
    piece       text,
    settings    text not null default '{}',
    licence     text,
    cover       text,                                   -- Its picture (see covers.go), or null.
    sort_order  integer,
    enabled     boolean not null default true,
    created     bigint not null,
    updated     bigint not null
);

-- The settings of the visuals. "json" is a program that runs in the browser: import only what is trusted.
create table presets (
    id          bigserial primary key,
    name        text not null unique,
    enabled     boolean not null default true,
    favourite   boolean not null default false,
    json        text
);

-- "username" is the user's email address, which is never shown to anyone else. "handle" is the name in the
-- address of their profile, which they choose. "display_name" is the name they are shown by, if not the
-- handle. "full_name" and "birth_year" are for the site only. "roles" are names with commas between them:
-- publisher, moderator. "crate" is the tracks and remixes they have starred, in their order.
-- An image of a user's own as their picture is seen by nobody else until a moderator has accepted it:
-- "avatar_pending" is when it was sent, while it waits (0 otherwise).
create table users (
    id              bigserial primary key,
    username        text not null unique,
    password        text not null,                      -- A hash (see passwords.go).
    full_name       text not null default '',
    display_name    text not null default '',
    birth_year      integer,
    decade_public   boolean not null default false,
    enabled         boolean not null default true,
    roles           text not null default '',
    handle          text unique,
    public          boolean not null default false,
    bio             text not null default '',
    link            text not null default '',
    follows_public  boolean not null default true,
    crate           text not null default '[]',
    avatar          text,
    avatar_pending  bigint not null default 0,
    avatar_refused  boolean not null default false,
    date_created    bigint not null
);

-- A login. What the browser holds is not kept, only its hash, so that reading this table lets nobody in.
create table sessions (
    id          bigserial primary key,
    token_hash  bytea not null unique,
    user_id     bigint not null references users (id) on delete cascade,
    created     bigint not null,
    last_used   bigint not null
);

create table users_presets (
    user_id     bigint not null references users (id) on delete cascade,
    preset_id   bigint not null,
    primary key (user_id, preset_id)
);

-- What a user has changed about one of the site's tracks.
create table users_tracks (
    user_id     bigint not null references users (id) on delete cascade,
    track_slug  text not null,
    settings    text not null,
    updated     bigint not null,
    primary key (user_id, track_slug)
);

create table follows (
    follower_id bigint not null references users (id) on delete cascade,
    followed_id bigint not null references users (id) on delete cascade,
    created     bigint not null,
    primary key (follower_id, followed_id)
);

create index follows_followed on follows (followed_id);

-- A remix: a track that a user has made from another. "key" is what the player knows it by and never
-- changes; "slug" is its name in its address, /<handle>/<slug>. It carries a credit for what it was made
-- from ("source_kind" is 'track' or 'remix', "source_ref" the slug or key) and for the site's track at the
-- start of the chain. "licence_bound" is what licences it may take (see licences.go).
create table remixes (
    id            bigserial primary key,
    key           text not null unique,
    slug          text,
    user_id       bigint not null references users (id) on delete cascade,
    title         text not null,
    piece         text not null,
    settings      text not null default '{}',
    bpm           double precision,
    length        double precision not null default 0,
    source_kind   text not null,
    source_ref    text not null,
    source_title  text not null,
    origin_slug   text not null,
    origin_title  text not null,
    public        boolean not null default false,
    published     bigint,
    cover         text,
    cover_pending bigint not null default 0,
    cover_refused boolean not null default false,
    licence       text,
    licence_bound text not null default '',
    created       bigint not null,
    updated       bigint not null,
    unique (user_id, slug)
);

create index remixes_source on remixes (source_kind, source_ref);
