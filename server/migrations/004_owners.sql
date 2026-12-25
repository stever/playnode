-- A mix and a room belong to a user. When they were first kept here the users were not, so nothing said so.
-- Any that belong to nobody are removed first: there should be none.
delete from mixes where owner not in (select id from users);
delete from rooms where owner not in (select id from users);

alter table mixes add constraint mixes_owner_user foreign key (owner) references users (id) on delete cascade;
alter table rooms add constraint rooms_owner_user foreign key (owner) references users (id) on delete cascade;
