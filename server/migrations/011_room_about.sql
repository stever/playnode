-- What a room's owner says about it: a few lines, shown on its page.
alter table rooms add column about text not null default '';
