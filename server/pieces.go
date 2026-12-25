package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sort"
)

// What tracks are played from. A piece is one version of a track's notes and synths, as it was published:
// a file bundle.json and the files synthdefs/<name>.scsyndef. Every version published is kept, in the
// database (the table "piece_files"), so that a remix made from an earlier one still plays. A version is
// named from what its files hold, so a piece never changes.

type pieceFile struct {
	path string // Within the piece, with strokes: "bundle.json", "synthdefs/kick.scsyndef".
	data []byte
}

// readPieceFolder reads the files of a piece from a folder, in the order of their names.
func readPieceFolder(folder string) ([]pieceFile, error) {
	var files []pieceFile
	err := filepath.WalkDir(folder, func(name string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		data, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		inside, _ := filepath.Rel(folder, name)
		files = append(files, pieceFile{filepath.ToSlash(inside), data})
		return nil
	})
	sort.Slice(files, func(i, j int) bool { return files[i].path < files[j].path })
	return files, err
}

// versionOf is the name of a version: made from the names and contents of its files.
func versionOf(files []pieceFile) string {
	digest := sha256.New()
	for _, file := range files {
		digest.Write([]byte(file.path))
		digest.Write([]byte{0})
		digest.Write(file.data)
		digest.Write([]byte{0})
	}
	return hex.EncodeToString(digest.Sum(nil))[:12]
}

// keepPiece keeps the files of a piece. One that is already kept is left as it is.
func (a *app) keepPiece(ctx context.Context, piece string, files []pieceFile) error {
	tx, err := a.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for _, file := range files {
		sum := sha256.Sum256(file.data)
		if _, err := tx.Exec(ctx, `insert into piece_files (name, piece, data, etag) values ($1, $2, $3, $4) on conflict (name) do nothing`,
			piece+"/"+file.path, piece, file.data, hex.EncodeToString(sum[:])[:20]); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

// servePieceFile sends a file of a piece.
func (a *app) servePieceFile(w http.ResponseWriter, r *http.Request, name string) {
	a.serveStored(w, r, a.stored(r.Context(), "piece_files", name, 0), name, "no-cache")
}

func (a *app) handlePieceFile(w http.ResponseWriter, r *http.Request) {
	a.servePieceFile(w, r, r.PathValue("name"))
}
