import { fetchAuthSession } from 'aws-amplify/auth';
import outputs from '../amplify_outputs.json';

// Adres API Gateway trafia do amplify_outputs.json (sekcja "custom") po wdrożeniu backendu.
export const apiUrl = () => (outputs && outputs.custom && outputs.custom.apiUrl) || null;
export const apiAvailable = () => !!apiUrl();

// Wywołanie API Gateway. Trasy chronione wymagają tokenu ID z Cognito.
export async function api(path, { method = 'GET', body, auth = false } = {}) {
  const base = apiUrl();
  if (!base) throw new Error('API nie jest jeszcze wdrożone.');

  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth) {
    const session = await fetchAuthSession();
    const token = session.tokens && session.tokens.idToken && session.tokens.idToken.toString();
    if (!token) throw new Error('Zaloguj się ponownie.');
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(base.replace(/\/$/, '') + path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try {
    data = await res.json();
  } catch (e) {
    data = null;
  }
  if (!res.ok) throw new Error((data && data.error) || `Błąd ${res.status}`);
  return data;
}
