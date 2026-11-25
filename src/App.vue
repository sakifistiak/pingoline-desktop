<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue';
import { createSipPhone } from './lib/sipPhone';
import { createTones } from './lib/tones';

const tones = createTones();

// Local storage key
const STORAGE_KEY = 'pingoline_credentials';

// Auth State
const serverUrl = ref('https://pingoline.com');
const username = ref('');
const password = ref('');
const rememberMe = ref(true);
const isLoggingIn = ref(false);
const loginError = ref('');
const isLoggedIn = ref(false);

// Dialer State
const activeTab = ref('dialer'); // 'dialer' | 'history'
const dialTarget = ref('');
const audioElement = ref(null);
const showDtmfPad = ref(false);
const callDuration = ref('00:00');
let timerInterval = null;

// SIP Phone instance
let phone = null;
const phoneState = reactive({
  status: 'idle',
  error: null,
  extension: null,
  call: null,
  history: []
});

onMounted(() => {
  // Load saved credentials if any
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const data = JSON.parse(saved);
      serverUrl.value = data.serverUrl || 'https://pingoline.com';
      username.value = data.username || '';
      password.value = data.password || '';
      if (username.value && password.value) {
        handleLogin();
      }
    }
  } catch (e) {
    console.error('Failed to parse saved credentials', e);
  }
});

onBeforeUnmount(() => {
  if (timerInterval) clearInterval(timerInterval);
  if (phone) phone.disconnect();
});

// Watch call state for duration counter
function updateCallTimer() {
  if (phoneState.call?.state === 'active' && phoneState.call?.startedAt) {
    const diff = Math.floor((Date.now() - phoneState.call.startedAt) / 1000);
    const m = Math.floor(diff / 60).toString().padStart(2, '0');
    const s = (diff % 60).toString().padStart(2, '0');
    callDuration.value = `${m}:${s}`;
  } else {
    callDuration.value = '00:00';
  }
}

function normalizeServer(input) {
  let url = (input || '').trim().replace(/\/+$/, '');
  if (!url) return 'https://pingoline.com';
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = url.includes('.') ? `https://${url}` : `https://${url}.pingoline.com`;
  }
  return url;
}

async function handleLogin() {
  loginError.value = '';
  if (!username.value || !password.value) {
    loginError.value = 'Extension username and password required';
    return;
  }

  isLoggingIn.value = true;
  try {
    const cleanUrl = normalizeServer(serverUrl.value);
    const res = await fetch(`${cleanUrl}/api/mobile/v1/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        username: username.value.trim(),
        password: password.value.trim()
      })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || data.error?.message || 'Login failed');
    }

    if (rememberMe.value) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        serverUrl: cleanUrl,
        username: username.value,
        password: password.value
      }));
    }

    // Initialize SIP
    phone = createSipPhone({
      wsUrl: data.sip.ws_url,
      domain: data.sip.domain,
      iceServers: data.sip.ice_servers,
      audioElement: () => audioElement.value
    });

    // Mirror phone state to local reactive state
    Object.assign(phoneState, phone.state);

    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      Object.assign(phoneState, phone.state);
      updateCallTimer();
    }, 500);

    // Connect to Asterisk WSS
    phone.unlockAudio();
    phone.connect({
      username: data.username,
      password: password.value,
      displayName: data.display_name || data.extension,
      extension: data.extension
    });

    isLoggedIn.value = true;
  } catch (err) {
    loginError.value = err.message || 'Could not connect to PBX server';
  } finally {
    isLoggingIn.value = false;
  }
}

function handleLogout() {
  if (phone) {
    phone.disconnect();
    phone = null;
  }
  if (timerInterval) clearInterval(timerInterval);
  localStorage.removeItem(STORAGE_KEY);
  isLoggedIn.value = false;
  phoneState.status = 'idle';
  phoneState.call = null;
}

const keyMap = [
  { key: '1', sub: '' },
  { key: '2', sub: 'ABC' },
  { key: '3', sub: 'DEF' },
  { key: '4', sub: 'GHI' },
  { key: '5', sub: 'JKL' },
  { key: '6', sub: 'MNO' },
  { key: '7', sub: 'PQRS' },
  { key: '8', sub: 'TUV' },
  { key: '9', sub: 'WXYZ' },
  { key: '*', sub: '' },
  { key: '0', sub: '+' },
  { key: '#', sub: '' },
];

function handleKeyPress(k) {
  tones.playDtmf(k);
  if (phone && phoneState.call?.state === 'active') {
    phone.dtmf(k);
  } else {
    dialTarget.value += k;
  }
}

function handleBackspace() {
  dialTarget.value = dialTarget.value.slice(0, -1);
}

function handleClear() {
  dialTarget.value = '';
}

function startCall(num = null) {
  const number = (num || dialTarget.value).replace(/[^0-9*#+]/g, '');
  if (!number) return;
  phone.unlockAudio();
  phone.call(number);
  dialTarget.value = number;
}

function answerCall() {
  if (phoneState.call?.state === 'incoming') {
    phone.unlockAudio();
    phone.answer();
  }
}

function hangupCall() {
  if (phone) {
    phone.hangup();
  }
}

function toggleMute() {
  if (phone) {
    phone.toggleMute();
  }
}

const statusText = computed(() => {
  switch (phoneState.status) {
    case 'registered': return 'Online';
    case 'connecting': return 'Connecting...';
    case 'failed': return 'Registration Failed';
    default: return 'Offline';
  }
});

const callLabel = computed(() => {
  if (!phoneState.call) return '';
  switch (phoneState.call.state) {
    case 'calling': return 'Calling...';
    case 'ringing': return 'Ringing...';
    case 'incoming': return 'Incoming Call...';
    case 'active': return callDuration.value;
    default: return '';
  }
});

function formatTime(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function formatDuration(sec) {
  if (!sec || sec <= 0) return '0s';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}
</script>

<template>
  <div class="app-root">
    <audio ref="audioElement" autoplay class="hidden-audio" />

    <!-- 1. LOGIN SCREEN -->
    <div v-if="!isLoggedIn" class="login-view">
      <div class="login-card">
        <div class="brand-badge-row">
          <div class="logo-box">
            <svg class="w-6 h-6 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3">
              <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
            </svg>
          </div>
          <div>
            <h1 class="brand-name">PingoLine</h1>
            <p class="brand-tag">Cloud Telephony Softphone</p>
          </div>
        </div>

        <form @submit.prevent="handleLogin" class="login-form">
          <div v-if="loginError" class="alert-error">
            {{ loginError }}
          </div>

          <div class="form-group">
            <label class="form-label">PBX Domain / Server</label>
            <input v-model="serverUrl" type="url" placeholder="https://pingoline.com" required class="form-input" />
          </div>

          <div class="form-group">
            <label class="form-label">Extension Username</label>
            <input v-model="username" type="text" placeholder="e.g. 1001" required class="form-input" />
          </div>

          <div class="form-group">
            <label class="form-label">SIP Password</label>
            <input v-model="password" type="password" placeholder="••••••••" required class="form-input" />
          </div>

          <div class="remember-box">
            <label class="remember-label">
              <input v-model="rememberMe" type="checkbox" class="accent-checkbox" />
              <span>Remember login</span>
            </label>
          </div>

          <button type="submit" :disabled="isLoggingIn" class="btn-primary w-full">
            <span v-if="isLoggingIn">Connecting to PBX...</span>
            <span v-else>Connect Extension</span>
          </button>
        </form>
      </div>
    </div>

    <!-- 2. MAIN DIALER INTERFACE (Website Style) -->
    <div v-else class="dialer-view">
      <!-- Top Brand & Extension Header -->
      <header class="app-header">
        <div class="flex items-center gap-2">
          <div class="header-logo-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" class="w-4 h-4 text-white">
              <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
            </svg>
          </div>
          <div>
            <div class="font-bold text-[14px] text-ink leading-tight">PingoLine</div>
            <div class="status-pill" :class="phoneState.status">
              <span class="status-dot" :class="phoneState.status" />
              <span>Ext {{ phoneState.extension || username }} · {{ statusText }}</span>
            </div>
          </div>
        </div>

        <button @click="handleLogout" class="btn-ghost" title="Logout / Disconnect">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
          </svg>
        </button>
      </header>

      <!-- Active / Ringing Call Overlay (Website Phone.vue Style) -->
      <div v-if="phoneState.call" class="active-call-card">
        <div class="call-card-body">
          <div class="call-dir-tag">
            {{ phoneState.call.direction === 'incoming' ? 'Incoming Call' : 'Outbound Call' }}
          </div>
          <div class="call-remote-number">
            {{ phoneState.call.remote || 'Unknown' }}
          </div>
          <div class="call-state-timer" :class="{ 'is-active': phoneState.call.state === 'active' }">
            <span v-if="phoneState.call.state === 'active'" class="timer-dot animate-pulse"></span>
            <span>{{ callLabel }}</span>
          </div>

          <!-- Inline DTMF Pad -->
          <div v-if="showDtmfPad" class="dtmf-box">
            <div class="dtmf-grid">
              <button v-for="k in keyMap" :key="k.key" @click="handleKeyPress(k.key)" class="dtmf-btn">
                {{ k.key }}
              </button>
            </div>
          </div>

          <!-- Action Buttons -->
          <div class="call-ctrl-row">
            <template v-if="phoneState.call.state === 'incoming'">
              <button @click="answerCall" class="btn-answer">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" class="w-6 h-6">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
                </svg>
                <span>Answer</span>
              </button>
              <button @click="hangupCall" class="btn-hangup">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" class="w-6 h-6">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
                <span>Reject</span>
              </button>
            </template>

            <template v-else>
              <button @click="toggleMute" :class="{ 'btn-ctrl-active': phoneState.call.muted }" class="btn-ctrl" title="Mute Microphone">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5">
                  <path v-if="!phoneState.call.muted" stroke-linecap="round" stroke-linejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15a3 3 0 01-3-3V4.5a3 3 0 116 0V12a3 3 0 01-3 3z" />
                  <path v-else stroke-linecap="round" stroke-linejoin="round" d="M17.25 9.75v2.25m-10.5-2.25v2.25m6 6.75v3.75m-3.75 0h7.5M9.75 15a3 3 0 01-3-3V4.5a3 3 0 016 0v.75m3 6.75a3 3 0 01-3 3m-9-12l18 18" />
                </svg>
                <span class="text-[11px]">{{ phoneState.call.muted ? 'Unmute' : 'Mute' }}</span>
              </button>

              <button @click="showDtmfPad = !showDtmfPad" :class="{ 'btn-ctrl-active': showDtmfPad }" class="btn-ctrl" title="Keypad">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
                </svg>
                <span class="text-[11px]">Keypad</span>
              </button>

              <button @click="hangupCall" class="btn-hangup" title="End Call">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" class="w-6 h-6">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
                <span>End Call</span>
              </button>
            </template>
          </div>
        </div>
      </div>

      <!-- Main Dialer / History Navigation Body -->
      <div v-else class="content-body">
        <!-- Tab Navigation Bar (Signal Clean Design) -->
        <nav class="nav-tabs">
          <button @click="activeTab = 'dialer'" :class="{ 'tab-active': activeTab === 'dialer' }" class="nav-tab-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
            </svg>
            <span>Keypad</span>
          </button>
          <button @click="activeTab = 'history'" :class="{ 'tab-active': activeTab === 'history' }" class="nav-tab-btn">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4">
              <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>Call History</span>
          </button>
        </nav>

        <!-- 1. KEYPAD VIEW -->
        <div v-if="activeTab === 'dialer'" class="keypad-container">
          <!-- Number Input Area (Styled after Landing.vue / Phone.vue) -->
          <div class="display-container">
            <div class="display-subtext">
              <span v-if="!dialTarget">Enter phone number to call</span>
              <span v-else class="text-accent font-medium">Ready to call</span>
            </div>
            <div class="display-row">
              <input
                v-model="dialTarget"
                type="text"
                placeholder="—"
                class="phone-input"
                inputmode="tel"
                @keydown.enter.prevent="startCall()"
              />
              <button
                v-if="dialTarget"
                @click="handleBackspace"
                class="btn-delete"
                title="Delete digit"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M12 9.75L14.25 12m0 0l2.25 2.25M14.25 12l2.25-2.25M14.25 12L12 14.25m-2.58 4.92l-6.375-6.375a1.125 1.125 0 010-1.59L9.42 4.83c.211-.211.498-.33.796-.33H19.5a2.25 2.25 0 012.25 2.25v10.5a2.25 2.25 0 01-2.25 2.25h-9.284c-.298 0-.585-.119-.796-.33z" />
                </svg>
              </button>
            </div>
          </div>

          <!-- 3x4 Keypad Grid (Clean website styling) -->
          <div class="keypad-grid">
            <button
              v-for="k in keyMap"
              :key="k.key"
              type="button"
              @click="handleKeyPress(k.key)"
              class="dial-key"
            >
              <span class="key-digit">{{ k.key }}</span>
              <span class="key-letters" v-if="k.sub">{{ k.sub }}</span>
            </button>
          </div>

          <!-- Action Button: Call -->
          <div class="call-action-box">
            <button
              type="button"
              @click="startCall()"
              :disabled="phoneState.status !== 'registered' || !dialTarget"
              class="btn-call-primary"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" class="w-5 h-5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
              </svg>
              <span>Call</span>
            </button>
          </div>
        </div>

        <!-- 2. RECENT CALL HISTORY (Website Table / List Style) -->
        <div v-else class="history-container">
          <div v-if="!phoneState.history.length" class="empty-history">
            <div class="empty-icon-circle">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" class="w-7 h-7 text-muted">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
            </div>
            <p class="text-[14px] font-semibold text-ink">No recent calls</p>
            <p class="text-[12px] text-muted mt-1">Calls made or received on this extension will appear here.</p>
          </div>

          <div v-else class="history-list">
            <div
              v-for="(h, idx) in phoneState.history"
              :key="idx"
              class="history-card"
              @click="startCall(h.remote)"
            >
              <div class="dir-icon-badge" :class="h.direction">
                <svg v-if="h.direction === 'outbound'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="w-4 h-4 text-accent">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 19.5l15-15m0 0H8.25m11.25 0v11.25" />
                </svg>
                <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="w-4 h-4 text-ok">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 4.5l-15 15m0 0h11.25m-11.25 0V8.25" />
                </svg>
              </div>

              <div class="history-info">
                <div class="history-num">{{ h.remote }}</div>
                <div class="history-meta">
                  <span class="capitalize">{{ h.outcome || 'Completed' }}</span>
                  <span>·</span>
                  <span>{{ formatDuration(h.seconds) }}</span>
                  <span>·</span>
                  <span>{{ formatTime(h.at) }}</span>
                </div>
              </div>

              <button class="btn-history-call" title="Call back">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4 text-accent">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
                </svg>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style>
/* PingoLine "Signal" Theme Tokens */
:root {
  --color-canvas: #f4f6f7;
  --color-card: #ffffff;
  --color-subtle: #f8fafb;
  --color-line: #e3e8ec;
  --color-line-2: #eef2f4;
  --color-field: #d5dde3;
  --color-ink: #0b1a2b;
  --color-ink-2: #3b4c59;
  --color-muted: #5b6b78;
  --color-faint: #8a98a3;
  --color-accent: #ea580c;
  --color-accent-soft: #fff3ec;
  --color-accent-strong: #c2410c;
  --color-ok: #0f8a5f;
  --color-ok-soft: #e6f7ef;
  --color-warn: #c27803;
  --color-warn-soft: #fef7ea;
  --color-bad: #c4452a;
  --color-bad-soft: #fdf2f0;
}

* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  user-select: none;
}

body {
  font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  background-color: var(--color-canvas);
  color: var(--color-ink);
  height: 100vh;
  overflow: hidden;
  font-size: 14px;
}

.app-root {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--color-canvas);
}

.hidden-audio {
  display: none;
}

/* 1. Login View Styling */
.login-view {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 20px;
  background: var(--color-canvas);
}

.login-card {
  width: 100%;
  max-width: 340px;
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 14px;
  padding: 24px;
  box-shadow: 0 4px 16px rgba(11, 26, 43, 0.05);
}

.brand-badge-row {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 22px;
}

.logo-box {
  width: 44px;
  height: 44px;
  background: var(--color-accent);
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 3px 10px rgba(234, 88, 12, 0.35);
}

.brand-name {
  font-size: 18px;
  font-weight: 700;
  color: var(--color-ink);
  letter-spacing: -0.3px;
}

.brand-tag {
  font-size: 12px;
  color: var(--color-muted);
}

.login-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.form-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-ink-2);
}

.form-input {
  height: 38px;
  background: var(--color-subtle);
  border: 1px solid var(--color-field);
  border-radius: 8px;
  padding: 0 12px;
  font-size: 13px;
  color: var(--color-ink);
  outline: none;
  transition: border-color 0.15s, background-color 0.15s;
}

.form-input:focus {
  background: #ffffff;
  border-color: var(--color-accent);
  box-shadow: 0 0 0 3px rgba(234, 88, 12, 0.12);
}

.remember-box {
  margin-top: 2px;
}

.remember-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--color-muted);
  cursor: pointer;
}

.accent-checkbox {
  accent-color: var(--color-accent);
  width: 15px;
  height: 15px;
}

.alert-error {
  background: var(--color-bad-soft);
  border: 1px solid var(--color-bad);
  color: var(--color-bad);
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
  text-align: center;
}

/* 2. Main Softphone Layout */
.dialer-view {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  background: var(--color-card);
  border-bottom: 1px solid var(--color-line);
}

.header-logo-icon {
  width: 28px;
  height: 28px;
  background: var(--color-accent);
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 500;
  color: var(--color-muted);
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-faint);
}

.status-dot.registered {
  background: var(--color-ok);
  box-shadow: 0 0 6px rgba(15, 138, 95, 0.6);
}

.status-dot.connecting {
  background: var(--color-warn);
}

.status-dot.failed {
  background: var(--color-bad);
}

.btn-ghost {
  background: none;
  border: none;
  color: var(--color-muted);
  cursor: pointer;
  padding: 6px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  transition: background-color 0.15s, color 0.15s;
}

.btn-ghost:hover {
  background: var(--color-line-2);
  color: var(--color-ink);
}

/* Tab Navigation */
.nav-tabs {
  display: flex;
  background: var(--color-card);
  border-bottom: 1px solid var(--color-line);
  padding: 0 12px;
  gap: 8px;
}

.nav-tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 10px 12px;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  color: var(--color-muted);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}

.nav-tab-btn:hover {
  color: var(--color-ink);
}

.nav-tab-btn.tab-active {
  color: var(--color-accent);
  border-bottom-color: var(--color-accent);
}

/* Content Body */
.content-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* Keypad Section */
.keypad-container {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 14px 18px 18px 18px;
}

.display-container {
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 12px;
  padding: 10px 14px;
  margin-bottom: 12px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02);
}

.display-subtext {
  font-size: 11px;
  font-weight: 500;
  color: var(--color-faint);
  text-align: center;
  margin-bottom: 4px;
}

.display-row {
  display: flex;
  align-items: center;
  position: relative;
}

.phone-input {
  width: 100%;
  border: none;
  background: transparent;
  outline: none;
  font-family: 'IBM Plex Mono', monospace;
  font-size: 24px;
  font-weight: 700;
  text-align: center;
  color: var(--color-ink);
  letter-spacing: 1.5px;
}

.phone-input::placeholder {
  color: var(--color-faint);
  font-weight: 400;
}

.btn-delete {
  position: absolute;
  right: 0;
  background: none;
  border: none;
  color: var(--color-muted);
  cursor: pointer;
  padding: 6px;
  display: flex;
  align-items: center;
  border-radius: 6px;
  transition: color 0.15s, background-color 0.15s;
}

.btn-delete:hover {
  color: var(--color-bad);
  background: var(--color-bad-soft);
}

/* Keypad Grid (3 columns) */
.keypad-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-bottom: 14px;
}

.dial-key {
  height: 52px;
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  transition: all 0.12s ease-in-out;
}

.dial-key:hover {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}

.dial-key:active {
  transform: scale(0.96);
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
}

.key-digit {
  font-family: 'IBM Plex Mono', monospace;
  font-size: 20px;
  font-weight: 700;
  color: var(--color-ink);
  line-height: 1.1;
}

.key-letters {
  font-size: 9px;
  font-weight: 600;
  color: var(--color-faint);
  letter-spacing: 1.2px;
}

/* Call Button */
.call-action-box {
  display: flex;
}

.btn-call-primary {
  width: 100%;
  height: 48px;
  background: var(--color-accent);
  color: #ffffff;
  border: none;
  border-radius: 10px;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  box-shadow: 0 2px 8px rgba(234, 88, 12, 0.3);
  transition: background-color 0.15s, transform 0.1s;
}

.btn-call-primary:hover:not(:disabled) {
  background: var(--color-accent-strong);
}

.btn-call-primary:active:not(:disabled) {
  transform: scale(0.99);
}

.btn-call-primary:disabled {
  background: var(--color-field);
  color: var(--color-faint);
  box-shadow: none;
  cursor: not-allowed;
}

.btn-primary {
  height: 42px;
  background: var(--color-accent);
  color: #ffffff;
  border: none;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.15s;
}

.btn-primary:hover:not(:disabled) {
  background: var(--color-accent-strong);
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* Active Call Card (Styled strictly after website's Phone.vue) */
.active-call-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  padding: 24px;
  background: var(--color-canvas);
}

.call-card-body {
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 16px;
  padding: 24px 20px;
  text-align: center;
  box-shadow: 0 4px 20px rgba(11, 26, 43, 0.06);
}

.call-dir-tag {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-muted);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.call-remote-number {
  font-family: 'IBM Plex Mono', monospace;
  font-size: 26px;
  font-weight: 700;
  color: var(--color-ink);
  margin: 10px 0 4px;
}

.call-state-timer {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-warn);
}

.call-state-timer.is-active {
  color: var(--color-ok);
  font-family: 'IBM Plex Mono', monospace;
}

.timer-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-ok);
}

/* DTMF In-call Pad */
.dtmf-box {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--color-line);
}

.dtmf-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}

.dtmf-btn {
  height: 38px;
  background: var(--color-subtle);
  border: 1px solid var(--color-field);
  border-radius: 8px;
  font-weight: 700;
  color: var(--color-ink);
  cursor: pointer;
}

.dtmf-btn:hover {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
}

/* Call Control Action Row */
.call-ctrl-row {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  margin-top: 24px;
}

.btn-ctrl {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 64px;
  height: 58px;
  background: var(--color-subtle);
  border: 1px solid var(--color-field);
  border-radius: 12px;
  color: var(--color-ink-2);
  cursor: pointer;
  transition: all 0.15s;
}

.btn-ctrl:hover {
  background: var(--color-line-2);
  color: var(--color-ink);
}

.btn-ctrl-active {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.btn-answer {
  flex: 1;
  height: 52px;
  background: var(--color-ok);
  color: #ffffff;
  border: none;
  border-radius: 12px;
  font-weight: 700;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
}

.btn-hangup {
  flex: 1;
  max-width: 150px;
  height: 52px;
  background: var(--color-bad);
  color: #ffffff;
  border: none;
  border-radius: 12px;
  font-weight: 700;
  font-size: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  cursor: pointer;
  transition: background-color 0.15s;
}

.btn-hangup:hover {
  background: #b42318;
}

/* History Tab Styles */
.history-container {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
}

.empty-history {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 16px;
  text-align: center;
}

.empty-icon-circle {
  width: 52px;
  height: 52px;
  border-radius: 50%;
  background: var(--color-line-2);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 12px;
}

.history-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.history-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  background: var(--color-card);
  border: 1px solid var(--color-line);
  border-radius: 10px;
  cursor: pointer;
  transition: all 0.15s;
}

.history-card:hover {
  border-color: var(--color-accent);
  background: var(--color-subtle);
}

.dir-icon-badge {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.dir-icon-badge.outbound {
  background: var(--color-accent-soft);
}

.dir-icon-badge.inbound {
  background: var(--color-ok-soft);
}

.history-info {
  flex: 1;
  min-width: 0;
}

.history-num {
  font-family: 'IBM Plex Mono', monospace;
  font-size: 14px;
  font-weight: 600;
  color: var(--color-ink);
}

.history-meta {
  display: flex;
  gap: 4px;
  font-size: 11px;
  color: var(--color-muted);
  margin-top: 2px;
}

.btn-history-call {
  width: 32px;
  height: 32px;
  background: var(--color-subtle);
  border: 1px solid var(--color-line);
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.btn-history-call:hover {
  background: var(--color-accent-soft);
  border-color: var(--color-accent);
}
</style>
