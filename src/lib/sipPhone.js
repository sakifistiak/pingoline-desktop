import JsSIP from 'jssip';
import { reactive } from 'vue';
import { createTones } from './tones';

/**
 * Browser SIP phone on top of JsSIP. One instance per page; state is a
 * reactive object the template renders directly.
 *
 *   status: 'idle' | 'connecting' | 'registered' | 'failed'
 *   call:   null | { direction, remote, state: 'calling'|'ringing'|'incoming'|'active', startedAt, muted }
 */
export function createSipPhone({ wsUrl, domain, iceServers, audioElement }) {
    const state = reactive({ status: 'idle', error: null, extension: null, call: null, history: [] });

    let ua = null;
    let session = null;
    const tones = createTones();
    let titleTimer = null;
    const baseTitle = document.title;

    // Incoming calls also flash the tab title, in case the tab is in the background.
    function flashTitle(text) {
        stopFlash();
        let on = false;
        titleTimer = setInterval(() => {
            on = !on;
            document.title = on ? text : baseTitle;
        }, 900);
    }

    function stopFlash() {
        clearInterval(titleTimer);
        titleTimer = null;
        document.title = baseTitle;
    }

    const pcConfig = { iceServers, iceTransportPolicy: 'all' };
    const mediaConstraints = { audio: true, video: false };

    function attachRemoteAudio(peerconnection) {
        peerconnection.addEventListener('track', (event) => {
            const [stream] = event.streams;
            if (stream && audioElement()) {
                audioElement().srcObject = stream;
                audioElement().play().catch(() => {});
            }
        });
    }

    function record(outcome) {
        if (!state.call) return;

        state.history.unshift({
            id: Date.now(),
            direction: state.call.direction,
            remote: state.call.remote,
            outcome,
            seconds: state.call.startedAt ? Math.round((Date.now() - state.call.startedAt) / 1000) : 0,
            at: new Date().toISOString(),
        });
        state.history.splice(20);
    }

    function bindSession(newSession, direction) {
        session = newSession;
        const remote = newSession.remote_identity?.uri?.user ?? '';

        state.call = { direction, remote, state: direction === 'in' ? 'incoming' : 'calling', startedAt: null, muted: false, held: false };

        if (direction === 'in') {
            tones.play('ring');
            flashTitle(`☎ ${remote}`);
        }

        newSession.on('peerconnection', (e) => attachRemoteAudio(e.peerconnection));
        // Our ringback plays until the call is answered, or until early media
        // (183 with SDP) actually carries sound: ICC answers 180 then 183 with
        // silent early media, so stopping on the 183 alone left the caller in silence.
        let farEndAudible = false;
        let stopWatching = null;
        const stopEarlyMedia = () => {
            stopWatching?.();
            stopWatching = null;
        };

        newSession.on('progress', (e) => {
            if (!state.call || direction !== 'out') return;
            state.call.state = 'ringing';
            if (!farEndAudible) tones.play('ringback');

            if (e.response?.status_code === 183 && e.response.body && newSession.connection && !stopWatching) {
                const early = new MediaStream(newSession.connection.getReceivers().map((r) => r.track).filter(Boolean));
                stopWatching = tones.onSound(early, () => {
                    farEndAudible = true;
                    tones.stop();
                });
            }
        });
        newSession.on('confirmed', () => {
            stopEarlyMedia();
            tones.stop();
            stopFlash();
            if (!state.call) return;
            state.call.state = 'active';
            state.call.startedAt = Date.now();
            if (newSession.connection && !audioElement()?.srcObject) {
                const stream = new MediaStream();
                newSession.connection.getReceivers().forEach((r) => r.track && stream.addTrack(r.track));
                audioElement().srcObject = stream;
                audioElement().play().catch(() => {});
            }
        });
        newSession.on('ended', () => {
            stopEarlyMedia();
            finish('ended');
        });
        newSession.on('failed', (e) => {
            stopEarlyMedia();
            console.error('[SIP] Call failed:', e.cause, e.message);
            if (e.cause && e.cause !== JsSIP.C.causes.CANCELED) {
                state.error = `Call failed: ${e.cause}`;
            }
            finish(e.cause === JsSIP.C.causes.CANCELED ? 'cancelled' : (e.cause ?? 'failed'));
        });
    }

    function finish(outcome) {
        tones.stop();
        stopFlash();
        record(outcome);
        session = null;
        state.call = null;
        if (audioElement()) audioElement().srcObject = null;
    }

    function connect({ username, password, displayName, extension }) {
        disconnect();
        state.status = 'connecting';
        state.error = null;
        state.extension = extension;

        JsSIP.debug.disable('JsSIP:*');

        ua = new JsSIP.UA({
            sockets: [new JsSIP.WebSocketInterface(wsUrl)],
            uri: `sip:${username}@${domain}`,
            password,
            display_name: displayName,
            register: true,
            session_timers: false,
            user_agent: 'PingoLine Web Phone',
        });

        ua.on('registered', () => {
            state.status = 'registered';
        });
        ua.on('registrationFailed', (e) => {
            state.status = 'failed';
            state.error = e.cause ?? 'registration failed';
        });
        ua.on('disconnected', () => {
            if (state.status !== 'idle') {
                state.status = 'failed';
                state.error = 'disconnected';
            }
        });
        ua.on('newRTCSession', ({ session: newSession, originator }) => {
            if (originator !== 'remote') return;

            if (session) {
                newSession.terminate({ status_code: 486, reason_phrase: 'Busy Here' });
                return;
            }

            bindSession(newSession, 'in');
        });

        ua.start();
    }

    function disconnect() {
        if (session) session.terminate();
        if (ua) {
            ua.stop();
            ua = null;
        }
        state.status = 'idle';
        state.extension = null;
    }

    function call(target) {
        if (!ua || state.status !== 'registered' || session || !target) {
            console.warn('[SIP] Call aborted:', { hasUa: !!ua, status: state.status, hasSession: !!session, target });
            return;
        }

        try {
            state.error = null;
            console.log(`[SIP] Placing call to: sip:${target}@${domain}`);
            const outgoing = ua.call(`sip:${target}@${domain}`, {
                mediaConstraints,
                pcConfig,
                rtcOfferConstraints: { offerToReceiveAudio: true, offerToReceiveVideo: false },
            });

            bindSession(outgoing, 'out');
            state.call.remote = target;
        } catch (err) {
            console.error('[SIP] ua.call failed:', err);
            state.error = err.message || 'Call failed';
            state.call = null;
        }
    }

    function answer() {
        tones.stop();
        stopFlash();
        session?.answer({ mediaConstraints, pcConfig });
    }

    function hangup() {
        if (session) {
            try { session.terminate(); } catch (e) {}
        }
        finish('terminated');
    }

    function toggleMute() {
        if (!session || !state.call) return;

        if (state.call.muted) {
            session.unmute({ audio: true });
        } else {
            session.mute({ audio: true });
        }
        state.call.muted = !state.call.muted;
    }

    function dtmf(tone) {
        tones.playDtmf(tone);
        // In-band RFC 4733 events: Asterisk endpoints use dtmf_mode=rfc4733, and IVRs
        // (order confirmation "press 1") need it; JsSIP defaults to SIP INFO.
        if (session && state.call?.state === 'active') session.sendDTMF(tone, { transportType: 'RFC2833', duration: 160, interToneGap: 80 });
    }

    function toggleHold() {
        if (!session || !state.call) return;
        if (state.call.held) {
            session.unhold();
            state.call.held = false;
        } else {
            session.hold();
            state.call.held = true;
        }
    }

    function transfer(target) {
        if (!session || !state.call || !target) return;
        const clean = target.replace(/[^0-9*#+]/g, '');
        session.refer(clean);
    }

    // Must run inside a click handler (browser autoplay rules).
    const unlockAudio = () => tones.unlock();

    return { state, connect, disconnect, call, answer, hangup, toggleMute, toggleHold, transfer, dtmf, unlockAudio };
}
