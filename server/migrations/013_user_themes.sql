-- A user may wear a theme of their own choosing in place of the site's, from those the site's admin offers.
-- "offered" is the admin's word that a theme may be chosen; a user's "theme" is the one they chose (none: the
-- site's own). A choice counts only while its theme is offered, and goes with the theme if that is removed.
alter table themes add column offered boolean not null default false;
alter table users add column theme text references themes (key) on delete set null;
