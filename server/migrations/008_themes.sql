-- Themes: how a site looks. A theme is made in the site's own theme builder (or brought in from a folder
-- with the theme-import command) and is kept here whole: its settings (colours, fonts, backdrop, logo,
-- corners, and any CSS of its own) and the files those name (pictures, fonts, icons). The stylesheet a
-- browser is sent is written from the settings when it is asked for. Which theme the site wears is "theme"
-- in its site.json: a key from here, or "default" for the player's own look.
create table themes (
    key      text primary key,
    name     text not null,
    settings jsonb not null,
    created  bigint not null,
    updated  bigint not null
);

create table theme_files (
    theme    text not null references themes (key) on delete cascade,
    name     text not null,
    data     bytea not null,
    etag     text not null,
    updated  bigint not null,
    primary key (theme, name)
);

-- A site's theme used to be files among the site's own, as "theme/<path>". Those are brought in as a theme
-- from the folder they were put from (theme-import); the copies here are no longer read.
delete from site_files where name like 'theme/%';
