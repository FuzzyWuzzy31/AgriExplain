/* Cloudflare Turnstile (CAPTCHA) for guest starts, sign-ups and sign-ins.
   Off until VITE_TURNSTILE_SITE_KEY is set in .env (the site key is public; the SECRET key goes only
   in Supabase → Authentication → Attack Protection). Supabase then checks each token itself. */

const SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim().replace(/^['"]|['"]$/g, '');
export const captchaOn = Boolean(SITE_KEY);

const WAIT_MS = 120_000; // give up if the check is not finished in 2 minutes
let loading = null;

function loadTurnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return (loading ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve(window.turnstile);
    s.onerror = () => { loading = null; s.remove(); reject(new Error('Could not load the security check. Check your internet and try again.')); };
    document.head.append(s);
  }));
}

const widgets = new Map(); // container element → { id, pending }

/**
 * A fresh CAPTCHA token for one sign-in attempt (undefined when CAPTCHA is off).
 * `slot` is an empty element in the form: Turnstile only shows something there when it needs the user to tap.
 */
export async function captchaToken(slot) {
  if (!captchaOn) return undefined;
  const ts = await loadTurnstile();
  return new Promise((resolve, reject) => {
    let w = widgets.get(slot);
    const timer = setTimeout(() => finish(new Error('The security check took too long. Please try again.')), WAIT_MS);
    function finish(err, token) {
      clearTimeout(timer);
      if (w) w.pending = null;
      err ? reject(err) : resolve(token);
    }
    if (!w) {
      w = { id: null, pending: null };
      widgets.set(slot, w);
      w.id = ts.render(slot, {
        sitekey: SITE_KEY,
        execution: 'execute',          // runs only when asked (on submit)
        appearance: 'interaction-only', // invisible unless a tap is needed
        callback: token => w.pending?.(null, token),
        'error-callback': code => { console.warn('Turnstile error', code); w.pending?.(new Error(`The security check failed (code ${code}). Please try again.`)); return true; },
        'expired-callback': () => ts.reset(w.id),
      });
    } else {
      ts.reset(w.id); // tokens work once: start a new check
    }
    w.pending = finish;
    ts.execute(w.id);
  });
}
