-- What a site calls itself and says about itself, as one row: its name, the line on the front page, the HTML
-- it adds to every page, and the theme it wears (none: the player's default look). The site's admin changes
-- these from the site. They were kept before as a file's worth of JSON, "site.json", in site_files, from when
-- a site was a folder of files; what that holds is brought over, and that table goes.
create table site_settings (
    one_row   boolean primary key default true check (one_row),   -- There is one row.
    name      text not null default '',                         -- '' is the player's own name.
    intro     text not null default '',
    head_html text not null default '',
    body_html text not null default '',
    theme     text references themes (key) on delete set null,
    updated   bigint not null default 0
);

insert into site_settings (name, intro, head_html, body_html, theme)
select coalesce(j ->> 'name', ''), coalesce(j ->> 'intro', ''), coalesce(j ->> 'headHtml', ''), coalesce(j ->> 'bodyHtml', ''),
       (select key from themes where key = j ->> 'theme')
from (select convert_from(data, 'UTF8')::jsonb as j from site_files where name = 'site.json') kept;

insert into site_settings default values on conflict do nothing;

drop table site_files;
