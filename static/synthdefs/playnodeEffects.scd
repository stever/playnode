// playnodeEffects — the source of playnodeEcho.scsyndef and playnodeVerb.scsyndef: the delay and the
// reverb behind the page's Delay and Reverb dials. The player has its own, so that they are the same for
// every track and let the whole of a sound through. (A track's own mixer may have a delay and a reverb
// too, which cut everything below 250 Hz or so: a kick sent to those is hardly heard.)
//
// To compile them again after a change, run this file with SuperCollider's language:
//   sclang playnodeEffects.scd
//
// The delay is a ping-pong that darkens on each repeat. `time` is set by the page to a dotted eighth
// note at the track's tempo. `lowcut` keeps only the very lowest rumble out of the repeats.
// `level` is how loud the effect is in the mix: the page's Delay and Reverb dials for the whole track.
// The repeats go round through a bus of the delay's own, `loopBus` (two channels), read a block late with
// InFeedback. They cannot go round inside the synth with LocalIn and LocalOut, the usual way: the engine
// in the browser does not carry those round, though SuperCollider itself does, so there was one repeat and
// no more (found 2026-12-18).
SynthDef(\playnodeEcho, { |in = 0, out = 0, loopBus = 0, level = 1, time = 0.34, fb = 0.45, tone = 3200, lowcut = 45|
	var input = Mix(In.ar(in, 2)) * 0.7;
	var loop = InFeedback.ar(loopBus, 2);
	var del = DelayC.ar([input, DC.ar(0)] + (loop * fb), 2, Lag.kr(time, 0.2) - ControlDur.ir);
	del = LPF.ar(HPF.ar(del, lowcut), tone);
	Out.ar(loopBus, del.reverse);
	Out.ar(out, del * Lag.kr(level, 0.05));
}).writeDefFile(thisProcess.nowExecutingPath.dirname);

SynthDef(\playnodeVerb, { |in = 0, out = 0, level = 1, room = 0.78, damp = 0.45, lowcut = 80|
	var input = In.ar(in, 2);
	Out.ar(out, HPF.ar(FreeVerb2.ar(input[0], input[1], 1, room, damp), lowcut) * Lag.kr(level, 0.05));
}).writeDefFile(thisProcess.nowExecutingPath.dirname);
"EFFECTS_DONE".postln;
0.exit;
