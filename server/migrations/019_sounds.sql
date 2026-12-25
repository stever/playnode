-- Sounds that users have uploaded: each a synth compiled by SuperCollider (a .scsyndef file holding one
-- synth), which its user can add to their tracks. "name" is the synth's name inside the file, "controls" its
-- controls and their values when nothing sets them, and "settings" what its user has said about it (how far
-- each dial goes). One that is removed is no longer listed, but its file is kept: tracks may play it.
create table sounds (
    id       bigserial primary key,
    key      text not null unique,
    user_id  bigint not null references users (id) on delete cascade,
    name     text not null,
    title    text not null,
    data     bytea not null,
    controls jsonb not null,
    settings jsonb not null default '{}',
    removed  boolean not null default false,
    created  bigint not null
);

create index sounds_user on sounds (user_id, created);
