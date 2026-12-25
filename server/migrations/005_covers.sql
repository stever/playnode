-- The pictures of tracks, remixes and users that are JPEGs (stills of the visuals, and images that users
-- send) are kept here, not as files. "name" is what the picture is served by, at /covers/<name>; it changes
-- with what the picture holds. They are small: the server takes none over 150,000 bytes.
create table covers (
    name     text primary key,
    data     bytea not null,
    created  bigint not null
);
