-- What a recorded mix's owner says about it: a few lines, shown on its page.
alter table mixes add column about text not null default '';
