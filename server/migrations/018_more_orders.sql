-- The order a user puts their live sets in, and their favourite live sets and rooms. What has not been
-- placed (0) comes first, the newest of those first. (Tracks and remixes have remixes.sort_order.)
alter table mixes add column sort_order integer not null default 0;
alter table mix_favourites add column sort_order integer not null default 0;
alter table room_favourites add column sort_order integer not null default 0;
