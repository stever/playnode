-- The order a user puts their own tracks in, on their profile. One that has not been placed (0) comes first,
-- the newest of those first.
alter table remixes add column sort_order integer not null default 0;
