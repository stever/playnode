package main

// The licences a track may be shared under: the Creative Commons set, and all rights reserved.
// A licence says whether others may make a remix of the track, and what licence such a remix may take.
//
// What a remix may take is its "bound", which comes from what it was made from:
//
//	""       anything
//	"by"     anything but giving up all rights, since the source asks to be credited
//	"sa"     only CC BY-SA: the source is share-alike, which carries over and cannot be changed
//	"nc"     only a licence that keeps it non-commercial
//	"nc-sa"  only CC BY-NC-SA
//
// The rights of the maker of the source are theirs, so the bound is not tightened by a source that the
// remixer made themselves, or by a track of the site for one who may publish its tracks: it then passes on
// unchanged.

const allRightsReserved = "arr"

type licence struct {
	name  string
	url   string // Empty for none.
	remix bool
	bound string
}

var licences = map[string]licence{
	"cc0":             {"CC0 (no rights reserved)", "https://creativecommons.org/publicdomain/zero/1.0/", true, ""},
	"by":              {"CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/", true, "by"},
	"by-sa":           {"CC BY-SA 4.0", "https://creativecommons.org/licenses/by-sa/4.0/", true, "sa"},
	"by-nc":           {"CC BY-NC 4.0", "https://creativecommons.org/licenses/by-nc/4.0/", true, "nc"},
	"by-nc-sa":        {"CC BY-NC-SA 4.0", "https://creativecommons.org/licenses/by-nc-sa/4.0/", true, "nc-sa"},
	"by-nd":           {"CC BY-ND 4.0", "https://creativecommons.org/licenses/by-nd/4.0/", false, ""},
	"by-nc-nd":        {"CC BY-NC-ND 4.0", "https://creativecommons.org/licenses/by-nc-nd/4.0/", false, ""},
	allRightsReserved: {"All rights reserved", "", false, ""},
}

var licenceOptions = map[string][]string{
	"":      {"cc0", "by", "by-sa", "by-nc", "by-nc-sa", "by-nd", "by-nc-nd", allRightsReserved},
	"by":    {"by", "by-sa", "by-nc", "by-nc-sa", "by-nd", "by-nc-nd", allRightsReserved},
	"sa":    {"by-sa"},
	"nc":    {"by-nc", "by-nc-sa", "by-nc-nd", allRightsReserved},
	"nc-sa": {"by-nc-sa"},
}

// knownLicence is the licence of a track, where none has been chosen: all rights reserved.
func knownLicence(id *string) string {
	if id != nil {
		if _, ok := licences[*id]; ok {
			return *id
		}
	}
	return allRightsReserved
}

// optionsFor are the licences that something with this bound may take, the most open first.
func optionsFor(bound string) []string {
	if options, ok := licenceOptions[bound]; ok {
		return options
	}
	return licenceOptions[""]
}

func allows(options []string, id string) bool {
	for _, option := range options {
		if option == id {
			return true
		}
	}
	return false
}

// defaultLicence is what a new remix takes unless its maker chooses: all rights reserved where that is
// allowed, since a remix starts private; or else the one licence it may take.
func defaultLicence(bound string) string {
	options := optionsFor(bound)
	if allows(options, allRightsReserved) {
		return allRightsReserved
	}
	return options[0]
}

// mayRemix says whether a remix may be made of a track with this licence: by its own maker always, by
// others if the licence allows it.
func mayRemix(id *string, own bool) bool {
	return own || licences[knownLicence(id)].remix
}

// boundOfRemix is the bound of a remix made from a source with this licence and this bound of its own.
func boundOfRemix(sourceLicence *string, sourceBound string, own bool) string {
	if own {
		return sourceBound
	}
	return licences[knownLicence(sourceLicence)].bound
}

type licenceJSON struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	URL  *string `json:"url"`
}

func describeLicence(id *string) licenceJSON {
	known := knownLicence(id)
	out := licenceJSON{ID: known, Name: licences[known].name}
	if url := licences[known].url; url != "" {
		out.URL = &url
	}
	return out
}

func describeLicences(ids []string) []licenceJSON {
	out := make([]licenceJSON, 0, len(ids))
	for _, id := range ids {
		out = append(out, describeLicence(&id))
	}
	return out
}

// licenceFor is a track's licence, and what this user may do under it: whether they may make a remix of
// the track and what licences that remix may take; and, if the licence is theirs to choose, what it may be.
//
//	bound: what licences the track itself may take
//	own: the track is the user's own, or a track of the site for one who may publish its tracks
func licenceFor(id *string, bound string, own, maySet bool) map[string]any {
	described := describeLicence(id)
	remixBound := boundOfRemix(id, bound, own)
	out := map[string]any{
		"id": described.ID, "name": described.Name, "url": described.URL,
		"canRemix":     mayRemix(id, own),
		"remixOptions": describeLicences(optionsFor(remixBound)),
		"remixDefault": defaultLicence(remixBound),
		"canSet":       maySet,
	}
	if maySet {
		out["options"] = describeLicences(optionsFor(bound))
	}
	return out
}
