-- What a site says about itself and how it looks: "site.json" (its name, the line above the track list, and
-- HTML added to every page) and the files of its theme, as "theme/<path>" ("theme/theme.css", its logo, its
-- fonts, its icons). They are put here from a folder with the site-push command, and are no part of the
-- player.
create table site_files (
    name     text primary key,
    data     bytea not null,
    etag     text not null,
    updated  bigint not null
);
