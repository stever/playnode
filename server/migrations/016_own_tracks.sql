-- A track that starts with a user, not with the site: kept where remixes are, with no source
-- (source_kind 'none') and a piece of its own, which is put there with "publish --as <handle>". It says
-- something about itself, as a site's track does. A remix that comes from one names it as its origin by
-- "~<key>" in origin_slug, where a remix that comes from a site's track has that track's slug.
alter table remixes add column about text not null default '';
