import type { ReactNode } from 'react';
import { AppWindow, Compass, Download, EllipsisVertical, ExternalLink, Menu, Share, Smartphone, SquarePlus } from 'lucide-react';
import { Button, Modal, useConfig, useToast } from '../shared/ui.tsx';
import { isApple, useInstall } from './pwa.ts';
type Step = [icon: ReactNode, text: ReactNode];
/** Names the device and browser in use, with the steps that work there. */
export function howToInstall(ua = navigator.userAgent, apple = isApple()): { device: string; steps: Step[]; copy?: boolean } {
  const add: Step = [<SquarePlus size={20} />, <>Choose <b>Add to Home Screen</b>, then <b>Add</b></>], inApp = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Snapchat|TikTok|musical_ly|BytedanceWebview|\bLine\/|LinkedInApp|GSA\/|; wv\)/.test(ua);
  if (apple) {
    const device = /iPhone|iPod/.test(ua) ? 'iPhone' : 'iPad';
    if (inApp) return { device, copy: true, steps: [[<ExternalLink size={20} />, <>Copy the link below</>], [<Compass size={20} />, <>Open <b>Safari</b> and paste it</>], [<Share size={20} />, <>Tap <b>Share</b>, then <b>Add to Home Screen</b></>]] };
    if (/CriOS|EdgiOS/.test(ua)) return { device, steps: [[<Share size={20} />, <>Tap <b>Share</b> next to the web address</>], add] };
    if (/FxiOS/.test(ua)) return { device, steps: [[<Menu size={20} />, <>Open the menu and tap <b>Share</b></>], add] };
    return { device, steps: [[<Share size={20} />, <>Tap <b>Share</b> in Safari. If you do not see it, tap <b>•••</b> first</>], add] };
  }
  if (/Android/.test(ua)) {
    const device = /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
    if (inApp) return { device, copy: true, steps: [[<ExternalLink size={20} />, <>Copy the link below</>], [<Compass size={20} />, <>Open <b>Chrome</b> and paste it</>], [<EllipsisVertical size={20} />, <>Tap the menu, then <b>Install app</b> or <b>Add to Home screen</b></>]] };
    if (/SamsungBrowser/.test(ua)) return { device, steps: [[<Menu size={20} />, <>Tap the menu at the bottom of the screen</>], [<SquarePlus size={20} />, <>Choose <b>Add page to</b>, then <b>Home screen</b></>]] };
    return { device, steps: [[<EllipsisVertical size={20} />, <>Tap the menu next to the web address</>], [<SquarePlus size={20} />, <>Choose <b>Install app</b> or <b>Add to Home screen</b></>]] };
  }
  const device = /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows computer' : 'computer', phone: Step = [<Smartphone size={20} />, <>On your phone, open <b>{location.host}</b> and sign in</>];
  if (/Edg\/|Chrome\//.test(ua)) return { device, steps: [[<Download size={20} />, <>Click the <b>install</b> icon at the end of the address bar</>], [<AppWindow size={20} />, <>Click <b>Install</b></>]] };
  if (/Safari\//.test(ua) && /Mac/.test(ua)) return { device, steps: [[<AppWindow size={20} />, <>Open the <b>File</b> menu at the top of the screen</>], [<SquarePlus size={20} />, <>Choose <b>Add to Dock</b>, then <b>Add</b></>]] };
  return { device, steps: [[<Compass size={20} />, <>Open <b>{location.host}</b> in Chrome or Edge to install it here</>], phone] };
}
/** One button where the browser can install by itself, or the exact steps where it cannot. */
export function InstallSteps({ done }: { done?: () => void }) {
  const { state, install } = useInstall(), toast = useToast(), h = howToInstall();
  if (state === 'ready') return <Button className="full" onClick={async () => { await install(); done?.(); }}>Install the app</Button>;
  return <><ol className="how">{h.steps.map(([icon, text], i) => <li key={i}><i>{icon}</i><span>{text}</span></li>)}</ol>
    {h.copy && <Button className="full" kind={done ? 'ghost' : 'primary'} onClick={() => navigator.clipboard.writeText(location.origin).then(() => toast('Link copied'), () => toast(location.host))}>Copy link</Button>}
    {done && <Button className="full" onClick={done}>I have added it</Button>}</>;
}
const LATER = 'crestfield-install-later', WEEK = 7 * 86400_000;
/** Remembers the answer on this device: for good once added, for a week after "Not now". */
export const installAnswered = (added: boolean) => { try { localStorage.setItem(LATER, String(added ? 8.64e15 : Date.now() + WEEK)); } catch { /* private mode */ } };
export const installDue = () => { try { return Date.now() > Number(localStorage.getItem(LATER) ?? 0); } catch { return true; } };
/** Shown after signing in on a device that does not have the app yet. */
export function InstallPopup({ close }: { close: () => void }) {
  const cfg = useConfig(), end = (added: boolean) => { installAnswered(added); close(); };
  return <Modal title={`Get ${cfg.brand} on your ${howToInstall().device}`} onClose={() => end(false)}><div className="popup get"><InstallSteps done={() => end(true)} /><button type="button" className="link self-center" onClick={() => end(false)}>Not now</button></div></Modal>;
}
