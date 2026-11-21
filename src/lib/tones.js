/**
 * Phone tones synthesised with Web Audio, so no audio files are needed.
 *   ring:     incoming call (two-tone 400+450 Hz, 0.4 on / 0.2 off / 0.4 on / 2 off)
 *   ringback: our own "it's ringing" tone for outgoing calls until the far end
 *             sends audible early media (425 Hz, 1 s on / 4 s off, as used in Bangladesh)
 *
 * Browsers only allow audio after a user gesture: call unlock() from a click
 * (the phone does it on "Connect").
 */
const PATTERNS = {
    ring: { freqs: [400, 450], gain: 0.18, steps: [[0.4, true], [0.2, false], [0.4, true], [2.0, false]] },
    ringback: { freqs: [425], gain: 0.12, steps: [[1.0, true], [4.0, false]] },
};

const DTMF_FREQS = {
    '1': [697, 1209], '2': [697, 1336], '3': [697, 1477],
    '4': [770, 1209], '5': [770, 1336], '6': [770, 1477],
    '7': [852, 1209], '8': [852, 1336], '9': [852, 1477],
    '*': [941, 1209], '0': [941, 1336], '#': [941, 1477],
};

export function createTones() {
    let ctx = null;
    let current = null; // { name, timer, nodes }

    function unlock() {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        ctx ??= new Ctx();
        if (ctx.state === 'suspended') ctx.resume();
    }

    function playDtmf(digit, duration = 0.14) {
        unlock();
        if (!ctx) return;
        const freqs = DTMF_FREQS[digit];
        if (!freqs) return;

        const out = ctx.createGain();
        out.gain.setValueAtTime(0.12, ctx.currentTime);
        out.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
        out.connect(ctx.destination);

        freqs.forEach((freq) => {
            const osc = ctx.createOscillator();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, ctx.currentTime);
            osc.connect(out);
            osc.start();
            osc.stop(ctx.currentTime + duration);
        });
    }

    function burst(pattern, seconds) {
        const out = ctx.createGain();
        out.gain.value = pattern.gain;
        out.connect(ctx.destination);

        const oscillators = pattern.freqs.map((freq) => {
            const osc = ctx.createOscillator();
            osc.frequency.value = freq;
            osc.connect(out);
            osc.start();
            osc.stop(ctx.currentTime + seconds);
            return osc;
        });

        return { out, oscillators };
    }

    /**
     * Calls back once the stream carries sound (~300 ms above -34 dBFS), not
     * just the silence some trunks send as early media. Returns a cancel function.
     */
    function onSound(stream, callback) {
        if (!ctx || !stream?.getAudioTracks().length) return () => {};

        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);

        const samples = new Float32Array(analyser.fftSize);
        let loud = 0;
        const timer = setInterval(() => {
            analyser.getFloatTimeDomainData(samples);
            const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
            loud = rms > 0.02 ? loud + 1 : 0;
            if (loud >= 3) {
                cancel();
                callback();
            }
        }, 100);

        function cancel() {
            clearInterval(timer);
            source.disconnect();
        }

        return cancel;
    }

    function play(name) {
        if (!ctx || current?.name === name) return;
        stop();
        if (ctx.state === 'suspended') ctx.resume();

        const pattern = PATTERNS[name];
        const state = { name, timer: null, nodes: [] };
        let i = 0;

        const step = () => {
            const [seconds, on] = pattern.steps[i % pattern.steps.length];
            if (on) state.nodes.push(burst(pattern, seconds));
            i++;
            state.timer = setTimeout(step, seconds * 1000);
        };

        current = state;
        step();
    }

    function stop() {
        if (!current) return;
        clearTimeout(current.timer);
        for (const node of current.nodes) {
            node.oscillators.forEach((o) => {
                try {
                    o.stop();
                } catch {
                    /* already stopped */
                }
            });
            node.out.disconnect();
        }
        current = null;
    }

    return { unlock, play, stop, onSound, playDtmf };
}
