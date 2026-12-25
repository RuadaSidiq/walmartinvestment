// Installing the app and phone notifications.
import { useEffect, useState } from 'react';
import { api } from '../shared/api.ts';
let prompt: any = null; const watchers = new Set<() => void>(), changed = () => watchers.forEach(f => f());
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export function startPwa() {
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; changed(); });
  addEventListener('appinstalled', () => { prompt = null; changed(); });
  if (import.meta.env.PROD && 'serviceWorker' in navigator) addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}
/** `ready`: the browser can show its own install box. `apple`: only the Share menu can install. */
export function useInstall() {
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump(n => n + 1); watchers.add(f); return () => { watchers.delete(f); }; }, []);
  return { state: isInstalled() ? 'installed' : prompt ? 'ready' : isApple() ? 'apple' : 'manual', install: async () => { const p = prompt; prompt = null; await p?.prompt(); changed(); } } as const;
}
const CHOICE = 'crestfield-push', remember = (v: string | null) => { try { v ? localStorage.setItem(CHOICE, v) : localStorage.removeItem(CHOICE); } catch { /* private mode */ } };
export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const current = async () => pushSupported() ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null : null;
export async function pushState(): Promise<'unsupported' | 'blocked' | 'on' | 'off'> {
  if (!pushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return Notification.permission === 'granted' && await current() ? 'on' : 'off';
}
export async function pushOn() {
  if (await Notification.requestPermission() !== 'granted') return;
  const reg = await navigator.serviceWorker.ready, { key } = await api('/push/key');
  const s = await current() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('/push/subscribe', { body: { endpoint: s.endpoint, keys: s.toJSON().keys } }); remember('on');
}
export async function pushOff(forget = true) {
  const s = await current(); if (forget) remember(null); if (!s) return;
  await api('/push/unsubscribe', { body: { endpoint: s.endpoint } }).catch(() => {}); await s.unsubscribe();
}
/** After signing in again, point this phone at the right account without asking twice. */
export async function pushResume() { try { if (localStorage.getItem(CHOICE) && pushSupported() && Notification.permission === 'granted') await pushOn(); } catch { /* the app still lists every notification */ } }
