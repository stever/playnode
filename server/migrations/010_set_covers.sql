-- A recorded mix (a live set) and a room each have a picture, chosen by their owner as a remix's is (see
-- covers.go). An image of the owner's own is seen by nobody else until a moderator has accepted it:
-- "cover_pending" is when it was sent, while it waits (0 otherwise).
alter table mixes
    add column cover          text,
    add column cover_pending  bigint not null default 0,
    add column cover_refused  boolean not null default false;

alter table rooms
    add column cover          text,
    add column cover_pending  bigint not null default 0,
    add column cover_refused  boolean not null default false;

create index mixes_public on mixes (owner, published desc) where public;
