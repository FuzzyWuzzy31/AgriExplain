/* Sign-up, sign-in and profile helpers used by both dashboards */
import { supabase } from './supabase.js';

export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

/** Returns { session } — session is null when email confirmation is turned on. */
export async function signUp({ email, password, fullName, location, language, captchaToken }) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: fullName, location, preferred_language: language },
      captchaToken,
      emailRedirectTo: `${location_origin()}/`, // where the confirmation link in the email leads (signs them in)
    },
  });
  if (error) throw error;
  return data;
}

/** Guest mode: an anonymous Supabase user, no email or password.
    Needs "Allow anonymous sign-ins" turned on in Authentication settings. */
export async function startGuest(language = 'en', captchaToken) {
  const { data, error } = await supabase.auth.signInAnonymously({
    options: { data: { preferred_language: language }, captchaToken },
  });
  if (error) throw error;
  return data;
}

export const isGuestSession = session => Boolean(session?.user?.is_anonymous);

export async function signIn(email, password, captchaToken) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken } });
  if (error) throw error;
  return data;
}

/** The farmer app's address (works locally and when deployed). */
const location_origin = () => window.location.origin + window.location.pathname.replace(/[^/]*$/, '').replace(/\/$/, '');

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/** The signed-in user's profile row, plus their email. Null when signed out. */
export async function getProfile() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase.from('profiles').select('*').eq('id', user.id).single();
  if (error) throw error;
  return { ...data, email: user.email };
}

export async function updateProfile(changes) {
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from('profiles').update(changes).eq('id', user.id);
  if (error) throw error;
}

/** Turns Supabase errors into plain messages for farmers. */
export function friendlyError(err) {
  const msg = (err?.message || '').toLowerCase();
  if (msg.includes('invalid login')) return 'Wrong email or password.';
  if (msg.includes('email not confirmed')) return 'Please confirm your email first. Check your inbox.';
  if (msg.includes('already registered')) return 'This email already has an account. Try signing in.';
  if (msg.includes('password') && msg.includes('6')) return 'Password must be at least 6 characters.';
  if (msg.includes('anonymous sign-ins are disabled')) return 'Guest mode is turned off. Turn on "Allow anonymous sign-ins" in Supabase Authentication settings.';
  if (msg.includes('rate limit')) return 'Too many tries. Please wait a few minutes.';
  if (msg.includes('captcha')) return 'The security check did not pass. Please try again.';
  if (msg.includes('schema cache') || msg.includes('does not exist')) return 'The database needs an update: run the newest SQL file from supabase/migrations in the Supabase SQL Editor.';
  if (msg.includes('fetch')) return 'No internet connection. Please try again.';
  return err?.message || 'Something went wrong. Please try again.';
}

export const initials = name =>
  (name || '?').trim().split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') || '?';
