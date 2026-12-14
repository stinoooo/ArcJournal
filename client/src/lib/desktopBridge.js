/**
 * window.arcjournal: what the page can ask of the desktop shell (src-tauri).
 * Same contract the Electron preload offered as window.electronAPI. Loaded by
 * main.jsx before the app renders, only inside the Tauri window.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getVersion } from '@tauri-apps/api/app';

// Commands reject with the sentence the shell returned; the pages expect Errors.
const call = (command, args) => invoke(command, args).catch((err) => {
  throw new Error(String(err?.message ?? err));
});

const { platform, canRemember } = await call('bridge_info');

window.arcjournal = {
  platform,

  auth: {
    signIn: () => call('auth_sign_in'),
    cancel: () => call('auth_cancel'),
    signOut: () => call('auth_sign_out'),
    isSignedIn: () => call('auth_signed_in'),
    getAccessToken: () => call('auth_access_token'),
  },

  // Only present when the system keychain can protect a remembered journal key.
  vault: canRemember ? {
    remember: (userId, payload) => call('vault_remember', { userId: String(userId), payload: String(payload) }),
    recall: (userId) => call('vault_recall', { userId: String(userId) }),
    forget: (userId) => call('vault_forget', { userId: String(userId) }),
  } : null,

  backups: {
    write: (name, json) => call('backup_write', { name: String(name), json: String(json) }),
    reveal: (file) => call('backup_reveal', { file: String(file) }),
  },

  getVersion,
  updates: {
    check: () => call('update_check'),
    current: () => call('update_current'),
    install: () => call('update_install'),
    onAvailable: (cb) => {
      let stop = null;
      let stopped = false;
      listen('update-available', (event) => cb(event.payload)).then((unlisten) => {
        if (stopped) unlisten();
        else stop = unlisten;
      });
      return () => { stopped = true; stop?.(); };
    },
  },
};
