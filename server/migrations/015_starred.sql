-- A user's favourite live sets (recorded mixes) and rooms: the ones they have starred. A favourite goes with
-- its user and with the thing itself. Tracks and remixes are starred into the crate, which is kept on the user.
create table mix_favourites (
    user_id bigint not null references users (id) on delete cascade,
    mix_id  bigint not null references mixes (id) on delete cascade,
    starred timestamptz not null default now(),
    primary key (user_id, mix_id)
);

create table room_favourites (
    user_id bigint not null references users (id) on delete cascade,
    room_id bigint not null references rooms (id) on delete cascade,
    starred timestamptz not null default now(),
    primary key (user_id, room_id)
);
