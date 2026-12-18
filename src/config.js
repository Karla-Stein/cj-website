// Site-wide configuration. Change values here, not in the HTML.

// The Django booking API. Locally it's the runserver; on Netlify set VITE_API_URL
// (Site configuration → Environment variables) to the Railway address, e.g. https://api.example.com
export const API_URL = (import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:8000' : '')).replace(/\/$/, '');

// Fallback while the booking API isn't live (API_URL empty) or can't be reached.
// TODO: CJ's real Calendly event URL, or '' to show a "try again" message instead.
export const CALENDLY_URL = 'https://calendly.com/';

// Currency sign shown with session prices. Pounds while CJ trains in the UK;
// change to '€' at the Marbella move (March 2027), together with the prices in the admin.
export const CURRENCY = '£';
