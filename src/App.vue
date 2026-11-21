<script setup>
import { ref, reactive, computed, onMounted, onBeforeUnmount } from 'vue';
import { createSipPhone } from './lib/sipPhone';

// Local storage keys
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
    loginError.value = 'Username and password required';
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
    
    // Listen for timer interval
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
    loginError.value = err.message || 'Could not connect to server';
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
  if (phone) phone.dtmf(k);
  if (phoneState.call?.state !== 'active') {
    dialTarget.value += k;
  }
}

function handleBackspace() {
  dialTarget.value = dialTarget.value.slice(0, -1);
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
</script>

<template>
  <div class="dialer-container">
    <audio ref="audioElement" autoplay class="hidden-audio" />

    <!-- 1. LOGIN VIEW -->
    <div v-if="!isLoggedIn" class="login-box">
      <div class="brand-header">
        <div class="logo-badge">
          <svg class="logo-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
          </svg>
        </div>
        <h1 class="brand-title">PingoLine</h1>
        <p class="brand-subtitle">Ultra-lightweight Business Softphone</p>
      </div>

      <form @submit.prevent="handleLogin" class="login-form">
        <div v-if="loginError" class="alert-error">
          {{ loginError }}
        </div>

        <div class="form-group">
          <label>PBX Server</label>
          <input v-model="serverUrl" type="url" placeholder="https://pingoline.com" required class="input-field" />
        </div>

        <div class="form-group">
          <label>Extension / SIP Username</label>
          <input v-model="username" type="text" placeholder="e.g. 1001" required class="input-field" />
        </div>

        <div class="form-group">
          <label>SIP Password</label>
          <input v-model="password" type="password" placeholder="••••••••" required class="input-field" />
        </div>

        <div class="remember-row">
          <label class="checkbox-label">
            <input v-model="rememberMe" type="checkbox" />
            <span>Remember credentials</span>
          </label>
        </div>

        <button type="submit" :disabled="isLoggingIn" class="btn-primary">
          <span v-if="isLoggingIn">Connecting...</span>
          <span v-else>Sign In</span>
        </button>
      </form>
    </div>

    <!-- 2. MAIN DIALER VIEW -->
    <div v-else class="phone-interface">
      <!-- Status Topbar -->
      <header class="top-bar">
        <div class="user-meta">
          <div class="status-indicator" :class="phoneState.status"></div>
          <span class="user-ext">Ext {{ phoneState.extension || username }}</span>
          <span class="status-label">({{ statusText }})</span>
        </div>
        <button @click="handleLogout" title="Logout" class="btn-icon-ghost">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15m3 0l3-3m0 0l-3-3m3 3H9" />
          </svg>
        </button>
      </header>

      <!-- Active / Ringing Call Overlay -->
      <div v-if="phoneState.call" class="call-overlay">
        <div class="call-avatar" :class="{ 'pulse-ring': phoneState.call.state === 'ringing' || phoneState.call.state === 'calling' }">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-10 h-10">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 6a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0zM4.501 20.118a7.5 7.5 0 0114.998 0A17.933 17.933 0 0112 21.75c-2.676 0-5.216-.584-7.499-1.632z" />
          </svg>
        </div>

        <h2 class="call-remote">{{ phoneState.call.remote }}</h2>
        <p class="call-state-tag">
          {{ phoneState.call.state === 'active' ? callDuration : (phoneState.call.state === 'incoming' ? 'Incoming Call...' : 'Calling...') }}
        </p>

        <!-- DTMF Pad when requested in call -->
        <div v-if="showDtmfPad" class="dtmf-inline-pad">
          <div class="pad-grid">
            <button v-for="k in keyMap" :key="k.key" @click="handleKeyPress(k.key)" class="key-btn sm">
              <span class="num">{{ k.key }}</span>
            </button>
          </div>
        </div>

        <!-- In-Call Actions -->
        <div class="call-actions">
          <template v-if="phoneState.call.state === 'incoming'">
            <button @click="answerCall" class="btn-round btn-accept" title="Answer">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="w-7 h-7">
                <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
              </svg>
            </button>
            <button @click="hangupCall" class="btn-round btn-decline" title="Decline">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="w-7 h-7">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </template>

          <template v-else>
            <button @click="toggleMute" :class="{ active: phoneState.call.muted }" class="btn-round btn-secondary-call" title="Mute">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5">
                <path v-if="!phoneState.call.muted" stroke-linecap="round" stroke-linejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15a3 3 0 01-3-3V4.5a3 3 0 116 0V12a3 3 0 01-3 3z" />
                <path v-else stroke-linecap="round" stroke-linejoin="round" d="M17.25 9.75v2.25m-10.5-2.25v2.25m6 6.75v3.75m-3.75 0h7.5M9.75 15a3 3 0 01-3-3V4.5a3 3 0 016 0v.75m3 6.75a3 3 0 01-3 3m-9-12l18 18" />
              </svg>
            </button>

            <button @click="showDtmfPad = !showDtmfPad" :class="{ active: showDtmfPad }" class="btn-round btn-secondary-call" title="Keypad">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
              </svg>
            </button>

            <button @click="hangupCall" class="btn-round btn-decline" title="Hangup">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" class="w-7 h-7">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </template>
        </div>
      </div>

      <!-- Normal Dialer / History Views -->
      <div v-else class="main-body">
        <!-- Navigation Tabs -->
        <div class="tabs-bar">
          <button @click="activeTab = 'dialer'" :class="{ active: activeTab === 'dialer' }" class="tab-btn">Keypad</button>
          <button @click="activeTab = 'history'" :class="{ active: activeTab === 'history' }" class="tab-btn">Recent Calls</button>
        </div>

        <!-- KEYPAD VIEW -->
        <div v-if="activeTab === 'dialer'" class="keypad-panel">
          <div class="display-box">
            <input v-model="dialTarget" type="text" placeholder="Enter number..." class="dial-input" />
            <button v-if="dialTarget" @click="handleBackspace" class="backspace-btn" title="Backspace">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-5 h-5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 9.75L14.25 12m0 0l2.25 2.25M14.25 12l2.25-2.25M14.25 12L12 14.25m-2.58 4.92l-6.375-6.375a1.125 1.125 0 010-1.59L9.42 4.83c.211-.211.498-.33.796-.33H19.5a2.25 2.25 0 012.25 2.25v10.5a2.25 2.25 0 01-2.25 2.25h-9.284c-.298 0-.585-.119-.796-.33z" />
              </svg>
            </button>
          </div>

          <div class="pad-grid">
            <button v-for="k in keyMap" :key="k.key" @click="handleKeyPress(k.key)" class="key-btn">
              <span class="num">{{ k.key }}</span>
              <span class="sub" v-if="k.sub">{{ k.sub }}</span>
            </button>
          </div>

          <div class="call-btn-row">
            <button @click="startCall()" :disabled="!dialTarget" class="btn-dial">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" class="w-6 h-6">
                <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 6.75c0 8.284 6.716 15 15 15h2.25a2.25 2.25 0 002.25-2.25v-1.372c0-.516-.351-.966-.852-1.091l-4.423-1.106c-.44-.11-.902.055-1.173.417l-.97 1.293c-.282.376-.769.542-1.21.38a12.035 12.035 0 01-7.143-7.143c-.162-.441.004-.928.38-1.21l1.293-.97c.363-.271.527-.734.417-1.173L6.963 3.102a1.125 1.125 0 00-1.091-.852H4.5A2.25 2.25 0 002.25 4.5v2.25z" />
              </svg>
            </button>
          </div>
        </div>

        <!-- RECENT CALLS VIEW -->
        <div v-else class="history-panel">
          <div v-if="!phoneState.history.length" class="empty-state">
            <p>No recent calls</p>
          </div>
          <div v-else class="history-list">
            <div v-for="(h, idx) in phoneState.history" :key="idx" class="history-item" @click="startCall(h.remote)">
              <div class="h-icon" :class="h.direction">
                <svg v-if="h.direction === 'outbound'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 19.5l15-15m0 0H8.25m11.25 0v11.25" />
                </svg>
                <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 4.5l-15 15m0 0h11.25m-11.25 0V8.25" />
                </svg>
              </div>
              <div class="h-details">
                <p class="h-num">{{ h.remote }}</p>
                <p class="h-meta">{{ h.outcome }} · {{ new Date(h.at).toLocaleTimeString() }}</p>
              </div>
              <button class="h-call-btn">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" class="w-4 h-4">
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
/* CSS Reset & App Styles */
* {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  user-select: none;
}

body {
  font-family: 'Plus Jakarta Sans', system-ui, sans-serif;
  background-color: #0b1a2b;
  color: #f8fafc;
  height: 100vh;
  overflow: hidden;
}

.dialer-container {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: #0b1a2b;
}

.hidden-audio {
  display: none;
}

/* 1. Login Styles */
.login-box {
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  height: 100%;
  padding: 24px;
}

.brand-header {
  text-align: center;
  margin-bottom: 24px;
}

.logo-badge {
  width: 52px;
  height: 52px;
  background: #ea580c;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 12px;
  box-shadow: 0 4px 14px rgba(234, 88, 12, 0.4);
}

.logo-icon {
  width: 28px;
  height: 28px;
  color: #fff;
}

.brand-title {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.5px;
}

.brand-subtitle {
  font-size: 12px;
  color: #94a3b8;
  margin-top: 4px;
}

.login-form {
  width: 100%;
  max-width: 320px;
}

.alert-error {
  background: rgba(239, 68, 68, 0.15);
  border: 1px solid rgba(239, 68, 68, 0.4);
  color: #fca5a5;
  padding: 10px;
  border-radius: 8px;
  font-size: 12px;
  margin-bottom: 14px;
  text-align: center;
}

.form-group {
  margin-bottom: 14px;
}

.form-group label {
  display: block;
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  color: #94a3b8;
  margin-bottom: 6px;
  letter-spacing: 0.5px;
}

.input-field {
  width: 100%;
  height: 40px;
  background: #14273d;
  border: 1px solid #1e3a5f;
  border-radius: 8px;
  color: #fff;
  padding: 0 12px;
  font-size: 14px;
  outline: none;
  transition: border-color 0.15s;
}

.input-field:focus {
  border-color: #ea580c;
}

.remember-row {
  margin-bottom: 20px;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #cbd5e1;
  cursor: pointer;
}

.btn-primary {
  width: 100%;
  height: 42px;
  background: #ea580c;
  border: none;
  border-radius: 8px;
  color: #fff;
  font-weight: 600;
  font-size: 14px;
  cursor: pointer;
  transition: background 0.15s;
}

.btn-primary:hover:not(:disabled) {
  background: #c2410c;
}

.btn-primary:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* 2. Main Phone Interface */
.phone-interface {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: #112237;
  border-bottom: 1px solid #1e3a5f;
}

.user-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.status-indicator {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  background: #64748b;
}

.status-indicator.registered {
  background: #10b981;
  box-shadow: 0 0 8px #10b981;
}

.status-indicator.connecting {
  background: #f59e0b;
}

.status-indicator.failed {
  background: #ef4444;
}

.user-ext {
  font-weight: 600;
  font-size: 13px;
}

.status-label {
  font-size: 11px;
  color: #94a3b8;
}

.btn-icon-ghost {
  background: none;
  border: none;
  color: #94a3b8;
  cursor: pointer;
  padding: 6px;
  border-radius: 6px;
  display: flex;
  align-items: center;
}

.btn-icon-ghost:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
}

.tabs-bar {
  display: flex;
  background: #0f1d2f;
  border-bottom: 1px solid #1e3a5f;
}

.tab-btn {
  flex: 1;
  height: 38px;
  background: none;
  border: none;
  color: #94a3b8;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  border-bottom: 2px solid transparent;
}

.tab-btn.active {
  color: #ea580c;
  border-bottom-color: #ea580c;
}

.main-body {
  flex: 1;
  display: flex;
  flex-direction: column;
}

.keypad-panel {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 16px;
  justify-content: space-between;
}

.display-box {
  position: relative;
  margin-bottom: 12px;
}

.dial-input {
  width: 100%;
  height: 52px;
  background: #14273d;
  border: 1px solid #1e3a5f;
  border-radius: 12px;
  color: #fff;
  font-size: 20px;
  font-weight: 600;
  text-align: center;
  letter-spacing: 1px;
  outline: none;
}

.backspace-btn {
  position: absolute;
  right: 12px;
  top: 50%;
  transform: translateY(-50%);
  background: none;
  border: none;
  color: #94a3b8;
  cursor: pointer;
}

.backspace-btn:hover {
  color: #fff;
}

.pad-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  margin-bottom: 16px;
}

.key-btn {
  height: 56px;
  background: #14273d;
  border: 1px solid #1e3a5f;
  border-radius: 14px;
  color: #fff;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  transition: all 0.1s;
}

.key-btn:active {
  background: #ea580c;
  border-color: #ea580c;
  transform: scale(0.96);
}

.key-btn .num {
  font-size: 19px;
  font-weight: 600;
  line-height: 1.1;
}

.key-btn .sub {
  font-size: 9px;
  color: #94a3b8;
  letter-spacing: 1.2px;
}

.key-btn.sm {
  height: 44px;
  border-radius: 10px;
}

.key-btn.sm .num {
  font-size: 16px;
}

.call-btn-row {
  display: flex;
  justify-content: center;
  margin-top: 4px;
}

.btn-dial {
  width: 64px;
  height: 64px;
  border-radius: 50%;
  background: #10b981;
  border: none;
  color: #fff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 4px 16px rgba(16, 185, 129, 0.4);
  transition: transform 0.1s;
}

.btn-dial:hover:not(:disabled) {
  background: #059669;
  transform: scale(1.04);
}

.btn-dial:disabled {
  opacity: 0.4;
  cursor: not-allowed;
  box-shadow: none;
}

/* Call Overlay */
.call-overlay {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: #0b1a2b;
}

.call-avatar {
  width: 90px;
  height: 90px;
  border-radius: 50%;
  background: #172c45;
  border: 2px solid #1e3a5f;
  color: #ea580c;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 20px;
}

.call-avatar.pulse-ring {
  animation: pulse-ring-anim 1.5s infinite;
}

@keyframes pulse-ring-anim {
  0% { box-shadow: 0 0 0 0 rgba(234, 88, 12, 0.6); }
  70% { box-shadow: 0 0 0 20px rgba(234, 88, 12, 0); }
  100% { box-shadow: 0 0 0 0 rgba(234, 88, 12, 0); }
}

.call-remote {
  font-size: 22px;
  font-weight: 700;
  margin-bottom: 6px;
}

.call-state-tag {
  font-size: 14px;
  color: #10b981;
  font-weight: 600;
  margin-bottom: 24px;
}

.call-actions {
  display: flex;
  align-items: center;
  gap: 20px;
}

.btn-round {
  width: 58px;
  height: 58px;
  border-radius: 50%;
  border: none;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  transition: transform 0.1s;
}

.btn-round:hover {
  transform: scale(1.06);
}

.btn-accept {
  background: #10b981;
  box-shadow: 0 4px 14px rgba(16, 185, 129, 0.4);
}

.btn-decline {
  background: #ef4444;
  box-shadow: 0 4px 14px rgba(239, 68, 68, 0.4);
}

.btn-secondary-call {
  background: #172c45;
  border: 1px solid #1e3a5f;
  color: #94a3b8;
}

.btn-secondary-call.active {
  background: #ea580c;
  color: #fff;
  border-color: #ea580c;
}

.dtmf-inline-pad {
  width: 100%;
  max-width: 260px;
  margin-bottom: 20px;
}

/* History List */
.history-panel {
  flex: 1;
  overflow-y: auto;
  padding: 12px;
}

.empty-state {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: #64748b;
  font-size: 13px;
}

.history-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #112237;
  border: 1px solid #1e3a5f;
  margin-bottom: 8px;
  cursor: pointer;
  transition: background 0.15s;
}

.history-item:hover {
  background: #172c45;
}

.h-icon {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.h-icon.outbound {
  background: rgba(16, 185, 129, 0.15);
  color: #10b981;
}

.h-icon.inbound {
  background: rgba(59, 130, 246, 0.15);
  color: #3b4c59;
}

.h-details {
  flex: 1;
}

.h-num {
  font-size: 14px;
  font-weight: 600;
}

.h-meta {
  font-size: 11px;
  color: #94a3b8;
}

.h-call-btn {
  background: none;
  border: none;
  color: #10b981;
  cursor: pointer;
  padding: 6px;
}
</style>
