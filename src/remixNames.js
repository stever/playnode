// Small things that the page of a track and the page about it both need.

// The name that a remix has in its address, made from its title: small letters, digits and hyphens.
export const addressName = (title) => title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "").slice(0, 60).replace(/-+$/, "");
// As it is typed: the same, but a hyphen may be at the end while more is to come.
export const typedName = (text) => text.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+/, "").slice(0, 60);

// A server that has not been started again since licences came in does not send one.
export const NO_LICENCE = {
    id: "arr", name: "All rights reserved", url: null, canRemix: true, canSet: false,
    remixOptions: [{id: "arr", name: "All rights reserved"}], remixDefault: "arr"
};
