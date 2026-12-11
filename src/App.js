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
});
I18n.setLanguage('pl');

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
    <Authenticator components={authComponents}>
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
