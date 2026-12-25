-- The player's default look is not a row of themes, so whether it is offered to users is the site's own
-- setting, and a user's choice of it is a column of its own beside their choice of a theme.
alter table site_settings add column offer_default boolean not null default false;
alter table users add column theme_default boolean not null default false;
