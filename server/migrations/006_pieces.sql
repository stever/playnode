-- What a track is played from: for each version of each piece that has been published, its notes
-- (bundle.json) and its compiled synths (synthdefs/<name>.scsyndef). They are kept here, not as files.
-- "piece" is <track>/<version>, as tracks and remixes name the piece they play; the version is made from
-- what the files hold, so a piece never changes. "name" is the piece and then the file, which is what it is
-- served by, at /pieces/<name>.
create table piece_files (
    name     text primary key,
    piece    text not null,
    data     bytea not null,
    etag     text not null
);

create index piece_files_piece on piece_files (piece);
