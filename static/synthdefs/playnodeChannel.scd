// playnodeChannel — the source of playnodeChannel.scsyndef, which the player loads beside a track's own
// synths. One of these stands between each sound of a track and the mixer part that the sound plays into,
// and gives the sound its volume and pan dials on the page, and its sends to the track's delay and reverb.
//
// To compile it again after a change, run this file with SuperCollider's language:
//   sclang playnodeChannel.scd
//
// The pan is a balance: it turns one side down as it turns towards the other, with equal power.
// SuperCollider's Balance2 gives each side 0.707 at the centre, so the level is raised to make the
// centre exactly what came in: a sound whose dials have not been turned is not changed.
// `echo` and `verb` are how much of the sound is also sent to the buses `echoBus` and `verbBus`.
SynthDef(\playnodeChannel, { |in = 0, out = 0, level = 1, pan = 0, echo = 0, verb = 0, echoBus = 0, verbBus = 0|
	var sig = In.ar(in, 2);
	sig = Balance2.ar(sig[0], sig[1], Lag.kr(pan, 0.03), Lag.kr(level, 0.03) * 2.sqrt);
	Out.ar(out, sig);
	Out.ar(echoBus, sig * Lag.kr(echo, 0.05));
	Out.ar(verbBus, sig * Lag.kr(verb, 0.05));
}).writeDefFile(thisProcess.nowExecutingPath.dirname);
"CHANNEL_DONE".postln;
0.exit;
