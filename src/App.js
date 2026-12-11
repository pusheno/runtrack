import { Authenticator, translations } from '@aws-amplify/ui-react';
import { I18n } from 'aws-amplify/utils';
import '@aws-amplify/ui-react/styles.css';
import { Routes, Route, Navigate } from 'react-router-dom';
import './App.css';

import { DataProvider, useData } from './context/DataContext';
import { TrackerProvider } from './context/TrackerContext';
import Layout from './components/Layout';
import Dashboard from './pages/Dashboard';
import Record from './pages/Record';
import Plan from './pages/Plan';
import Admin from './pages/Admin';
import Runs from './pages/Runs';
import Stats from './pages/Stats';
import Ranking from './pages/Ranking';
import Profile from './pages/Profile';

// Administrator widzi tylko panel statystyk i profil (bez biegania, planów i rankingu).
function AppRoutes() {
  const { isAdmin } = useData();
  if (isAdmin) {
    return (
      <Routes>
        <Route element={<Layout />}>
          <Route path="admin" element={<Admin />} />
          <Route path="profil" element={<Profile />} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Route>
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="bieg" element={<Record />} />
        <Route path="plan" element={<Plan />} />
        <Route path="treningi" element={<Runs />} />
        <Route path="statystyki" element={<Stats />} />
        <Route path="ranking" element={<Ranking />} />
        <Route path="profil" element={<Profile />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

// Ekran logowania po polsku (gotowe tłumaczenia Amplify UI + kilka własnych komunikatów)
I18n.putVocabularies(translations);
I18n.putVocabulariesForLanguage('pl', {
  'User is disabled.': 'To konto zostało zablokowane przez administratora.',
  'User is disabled': 'To konto zostało zablokowane przez administratora.',
  'User does not exist.': 'Niepoprawny e-mail lub hasło.',
  'Incorrect username or password.': 'Niepoprawny e-mail lub hasło.',
  'Network error': 'Brak połączenia z siecią.',
  'Enter your Email': 'Wpisz swój e-mail',
  'Enter your email': 'Wpisz swój e-mail',
  'Enter your Password': 'Wpisz hasło',
  'Enter your password': 'Wpisz hasło',
  'Please confirm your Password': 'Powtórz hasło',
  'Enter your Confirmation Code': 'Wpisz kod z e-maila',
  'Enter your Code': 'Wpisz kod z e-maila',
  'Enter your New Password': 'Wpisz nowe hasło',
});
I18n.setLanguage('pl');

// Etykiety i placeholdery pól (nadpisują angielskie domyślne teksty)
const formFields = {
  signIn: {
    username: { label: 'E-mail', placeholder: 'Wpisz swój e-mail' },
    password: { label: 'Hasło', placeholder: 'Wpisz hasło' },
  },
  signUp: {
    email: { label: 'E-mail', placeholder: 'Wpisz swój e-mail', order: 1 },
    password: { label: 'Hasło', placeholder: 'Wpisz hasło', order: 2 },
    confirm_password: { label: 'Potwierdź hasło', placeholder: 'Powtórz hasło', order: 3 },
  },
  confirmSignUp: {
    confirmation_code: { label: 'Kod weryfikacyjny', placeholder: 'Wpisz kod z e-maila' },
  },
  forgotPassword: {
    username: { label: 'E-mail', placeholder: 'Wpisz swój e-mail' },
  },
  confirmResetPassword: {
    confirmation_code: { label: 'Kod weryfikacyjny', placeholder: 'Wpisz kod z e-maila' },
    password: { label: 'Nowe hasło', placeholder: 'Wpisz nowe hasło' },
    confirm_password: { label: 'Potwierdź hasło', placeholder: 'Powtórz nowe hasło' },
  },
};

const authComponents = {
  Header() {
    return (
      <div className="auth-brand">
        <div className="auth-logo" aria-hidden="true">🏃</div>
        <h1>RunTrack</h1>
        <p>Twoje postępy w bieganiu, zawsze pod ręką.</p>
      </div>
    );
  },
};

export default function App() {
  return (
    <Authenticator components={authComponents} formFields={formFields}>
      {({ signOut, user }) => (
        <DataProvider user={user} signOut={signOut}>
          <TrackerProvider>
            <AppRoutes />
          </TrackerProvider>
        </DataProvider>
      )}
    </Authenticator>
  );
}
