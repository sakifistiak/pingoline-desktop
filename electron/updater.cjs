const { app, net } = require('electron');
const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ORIGIN = 'https://pingoline.com';

/**
 * Downloads the newest .deb, checks its SHA-256 and installs it (the system
 * asks for the password), then restarts the app. The address and the checksum
 * come straight from pingoline.com, never from the page.
 */
async function installUpdate(onProgress) {
  const res = await net.fetch(`${ORIGIN}/api/app/latest?app=desktop&platform=linux&version=${app.getVersion()}`);
  if (!res.ok) throw new Error(`Update check failed (${res.status})`);
  const info = await res.json();
  if (!info.update_available) throw new Error('Already up to date');
  if (new URL(info.download_url).origin !== ORIGIN || !/^[0-9a-f]{64}$/.test(info.sha256 || '')) {
    throw new Error('Invalid update information');
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pingoline-update-')); // private (0700)
  const file = path.join(dir, 'pingoline.deb');
  try {
    const dl = await net.fetch(info.download_url);
    if (!dl.ok) throw new Error(`Download failed (${dl.status})`);
    const total = Number(dl.headers.get('content-length')) || 0;
    const hash = crypto.createHash('sha256');
    const out = fs.openSync(file, 'wx', 0o600);
    let got = 0;
    try {
      for await (const chunk of dl.body) {
        fs.writeSync(out, chunk);
        hash.update(chunk);
        got += chunk.length;
        onProgress(total ? Math.min(got / total, 0.99) : null);
      }
    } finally {
      fs.closeSync(out);
    }
    if (hash.digest('hex') !== info.sha256) throw new Error('The downloaded file is damaged');

    onProgress(1);
    await new Promise((resolve, reject) => {
      execFile('pkexec', ['dpkg', '-i', file], (err, _out, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve()));
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  app.relaunch();
  app.quit();
}

module.exports = { installUpdate };
