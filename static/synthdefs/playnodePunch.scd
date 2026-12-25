// playnodePunch — the source of playnodePunch.scsyndef: the effects behind the page's punch pads.
// It sits on a track's mix, just before the mixer's last stage, and does nothing until a pad is held:
// what it adds to the mix is the difference its effects make, which is exactly nothing with every pad off.
//
// To compile it again after a change, run this file with SuperCollider's language:
//   sclang playnodePunch.scd
//
// `bus` is the mix (two channels). `buf` is a buffer of a few seconds, two channels, which the page
// allocates: the mix is recorded into it all the time, for the repeat and the tape stop to play from.
//   gate, gateHz        chops the mix: on and off `gateHz` times a second, starting "on" when the pad goes down
//   rep, repLen         repeats the last `repLen` seconds, over and over, for as long as the pad is down
//   stop, stopTime      slows the mix to a halt over `stopTime` seconds, like a tape stopped by hand,
//                       then is silent until the pad comes up
//   lp, hp              sweeps a low-pass filter down, or a high-pass filter up, while the pad is down
// Nothing here goes round a LocalIn/LocalOut loop, which the browser's engine does not carry round.
SynthDef(\playnodePunch, { |bus = 0, buf = 0, gate = 0, gateHz = 8, rep = 0, repLen = 0.25, stop = 0, stopTime = 0.8,
		lp = 0, hp = 0|
	var dry = In.ar(bus, 2);
	var frames = BufFrames.kr(buf);
	// A pad's amount: smoothed so that it does not click, and exactly nothing once it is off.
	var amount = { |pad, time| var a = Lag.kr(pad > 0, time); a * (a > 0.001) };
	var sig, mix, writePos, loopFrames, repPhase, repSig, stopRate, stopStart, stopPhase, stopSig, gatePhase, pulse;

	// Record the mix. While a repeat is held the recording stands still, so the repeat is not written over.
	writePos = Phasor.ar(0, 1 - (rep > 0), 0, frames);
	BufWr.ar(dry, buf, writePos);

	// Repeat: play the stretch that ends where the recording stood when the pad went down.
	loopFrames = (repLen * SampleRate.ir).max(64);
	repPhase = Phasor.ar(rep, 1, 0, loopFrames);
	repSig = BufRd.ar(2, buf, (writePos - loopFrames + repPhase).wrap(0, frames), 1, 1);
	mix = amount.(rep, 0.004);
	sig = (dry * (1 - mix)) + (repSig * mix);

	// Tape stop: play the recording from where it is now, slower and slower. (The envelope's first level is
	// where it rests; the second is where it jumps to when the pad goes down.)
	stopRate = EnvGen.ar(Env([0, 1, 0], [0.0005, stopTime], [0, -1.5]), stop);
	stopStart = Latch.ar(writePos, stop);
	stopPhase = Phasor.ar(stop, stopRate, 0, frames * 8);
	stopSig = BufRd.ar(2, buf, (stopStart + stopPhase).wrap(0, frames), 1, 4) * (stopRate * 8).min(1);
	mix = amount.(stop, 0.004);
	sig = (sig * (1 - mix)) + (stopSig * mix);

	// Gate.
	gatePhase = Phasor.ar(gate, gateHz / SampleRate.ir, 0, 1);
	pulse = Lag.ar(gatePhase < 0.5, 0.002);
	mix = amount.(gate, 0.003);
	sig = sig * ((1 - mix) + (pulse * mix));

	// Filters.
	mix = amount.(lp, 0.03);
	sig = (sig * (1 - mix)) + (RLPF.ar(sig, Lag.kr(Select.kr(lp > 0, [16000, 280]), 0.3), 0.4) * mix);
	mix = amount.(hp, 0.03);
	sig = (sig * (1 - mix)) + (RHPF.ar(sig, Lag.kr(Select.kr(hp > 0, [30, 2200]), 0.3), 0.4) * mix);

	Out.ar(bus, sig - dry);
}).writeDefFile(thisProcess.nowExecutingPath.dirname);
"PUNCH_DONE".postln;
0.exit;
