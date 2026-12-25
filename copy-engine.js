// Copies the synth engine (SuperSonic) from node_modules to static/dist, where the page loads it from.
// It is not bundled with the site's code: it is a native module with its own workers and WebAssembly.
const fs = require("fs");
const path = require("path");

const copies = [
    ["node_modules/supersonic-scsynth/dist", "static/dist/supersonic"],
    ["node_modules/supersonic-scsynth-core/workers", "static/dist/supersonic-core/workers"],
    ["node_modules/supersonic-scsynth-core/wasm", "static/dist/supersonic-core/wasm"],
];

for (const [from, to] of copies) {
    fs.rmSync(path.join(__dirname, to), {recursive: true, force: true});
    fs.cpSync(path.join(__dirname, from), path.join(__dirname, to), {
        recursive: true,
        filter: (source) => !/\.(map|symbols\.json)$/.test(source),
    });
}

for (const name of ["supersonic-scsynth", "supersonic-scsynth-core"]) {
    fs.copyFileSync(path.join(__dirname, "node_modules", name, "LICENSE"), path.join(__dirname, "static/dist", name + "-LICENSE"));
}
