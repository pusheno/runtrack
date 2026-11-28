import { useEffect, useState } from 'react';
import { fetchUserAttributes } from 'aws-amplify/auth';
import { useData } from '../context/DataContext';
import { api, apiAvailable } from '../lib/awsApi';
import { loadAvatarUrl, removeAvatar, uploadAvatar } from '../lib/storage';

export default function Profile() {
  const { profile, email, saveProfile, signOut } = useData();
  const [nickname, setNickname] = useState(profile.nickname);
  const [goal, setGoal] = useState(profile.monthlyGoalKm ? String(profile.monthlyGoalKm) : '');
  const [show, setShow] = useState(!!profile.showInRanking);
  const [remind, setRemind] = useState(!!profile.remindersOn);
  const [msg, setMsg] = useState({ type: '', text: '' });
  const [busy, setBusy] = useState(false);

  // zdjęcie profilowe (Amazon S3)
  const [avatar, setAvatar] = useState(null);
  const [avatarMsg, setAvatarMsg] = useState({ type: '', text: '' });
  const [avatarBusy, setAvatarBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    loadAvatarUrl().then((u) => alive && setAvatar(u));
    return () => {
      alive = false;
    };
  }, []);

  const pickAvatar = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setAvatarBusy(true);
    setAvatarMsg({ type: '', text: '' });
    try {
      await uploadAvatar(file);
      setAvatar(await loadAvatarUrl());
      setAvatarMsg({ type: 'good', text: 'Zdjęcie zapisane ✔' });
    } catch (err) {
      setAvatarMsg({ type: 'bad', text: err.message || 'Nie udało się wysłać zdjęcia.' });
    } finally {
      setAvatarBusy(false);
    }
  };

  const dropAvatar = async () => {
    setAvatarBusy(true);
    try {
      await removeAvatar();
      setAvatar(null);
      setAvatarMsg({ type: 'good', text: 'Zdjęcie usunięte.' });
    } catch (err) {
      setAvatarMsg({ type: 'bad', text: err.message || 'Nie udało się usunąć zdjęcia.' });
    } finally {
      setAvatarBusy(false);
    }
  };

  // opinia dla administratora (API Gateway -> Lambda -> SNS -> e-mail)
  const [fbText, setFbText] = useState('');
  const [fbContact, setFbContact] = useState(false);
  const [fbBusy, setFbBusy] = useState(false);
  const [fbMsg, setFbMsg] = useState({ type: '', text: '' });

  const sendFeedback = async (e) => {
    e.preventDefault();
    setFbBusy(true);
    setFbMsg({ type: '', text: '' });
    try {
      await api('/feedback', {
        method: 'POST',
        auth: true,
        body: { message: fbText, nickname: profile.nickname, contactOk: fbContact },
      });
      setFbText('');
      setFbMsg({ type: 'good', text: 'Dziękuję, wiadomość wysłana ✔' });
    } catch (err) {
      setFbMsg({ type: 'bad', text: err.message || 'Nie udało się wysłać.' });
    } finally {
      setFbBusy(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setMsg({ type: '', text: '' });
    const nick = nickname.trim();
    const goalKm = goal === '' ? 0 : parseFloat(goal.replace(',', '.'));
    if (nick.length < 3 || nick.length > 20) return setMsg({ type: 'bad', text: 'Pseudonim: 3-20 znaków.' });
    if (isNaN(goalKm) || goalKm < 0 || goalKm > 5000) return setMsg({ type: 'bad', text: 'Podaj poprawny cel (km).' });

    let mail = null;
    if (remind) {
      mail = email;
      if (!mail) {
        try {
          mail = (await fetchUserAttributes()).email;
        } catch (err) {
          mail = null;
        }
      }
      if (!mail) return setMsg({ type: 'bad', text: 'Nie znam adresu e-mail konta, więc nie włączę przypomnień.' });
    }

    setBusy(true);
    try {
      await saveProfile({
        nickname: nick,
        monthlyGoalKm: goalKm,
        showInRanking: show,
        remindersOn: remind,
        email: remind ? mail : null,
      });
      setMsg({ type: 'good', text: 'Zapisano ✔' });
    } catch (err) {
      setMsg({ type: 'bad', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1 className="page-title">Profil</h1>

      <section className="card">
        <p className="muted">Konto: {email}</p>
        <form onSubmit={submit} className="profile-form">
          <label>
            Pseudonim (widoczny w rankingu)
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} />
          </label>
          <label>
            Cel miesięczny (km)
            <input value={goal} onChange={(e) => setGoal(e.target.value)} inputMode="decimal" placeholder="np. 100" />
          </label>
          <label className="check">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
            Pokazuj mnie w rankingu (pseudonim + sumy miesięczne; bez e-maila i szczegółów treningów)
          </label>
          <label className="check">
            <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
            Przypomnienia o treningu: e-mail rano w dni, w które masz jednostkę w planie (adres konta zapisujemy tylko do wysyłki; nie widzi go administrator)
          </label>
          <div className="form-actions">
            <button type="submit" disabled={busy}>{busy ? 'Zapisuję…' : 'Zapisz'}</button>
          </div>
          {msg.text && <p className={msg.type}>{msg.text}</p>}
        </form>
      </section>

      <section className="card">
        <h2>Zdjęcie profilowe</h2>
        <div className="avatar-row">
          {avatar ? <img className="avatar-lg" src={avatar} alt="Zdjęcie profilowe" /> : <div className="avatar-lg empty">👤</div>}
          <div className="form-actions">
            <label className="btn-like">
              {avatarBusy ? 'Wysyłam…' : avatar ? 'Zmień' : 'Dodaj zdjęcie'}
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={pickAvatar} disabled={avatarBusy} hidden />
            </label>
            {avatar && <button className="ghost" onClick={dropAvatar} disabled={avatarBusy}>Usuń</button>}
          </div>
        </div>
        <p className="muted small">JPG, PNG lub WebP, do 2 MB. Zdjęcie jest przechowywane w Amazon S3.</p>
        {avatarMsg.text && <p className={avatarMsg.type}>{avatarMsg.text}</p>}
      </section>

      {apiAvailable() && (
        <section className="card">
          <h2>Napisz do administratora</h2>
          <form onSubmit={sendFeedback} className="profile-form">
            <textarea
              className="wide"
              rows={4}
              maxLength={1000}
              value={fbText}
              onChange={(e) => setFbText(e.target.value)}
              placeholder="Pomysł, błąd, uwaga…"
            />
            <label className="check">
              <input type="checkbox" checked={fbContact} onChange={(e) => setFbContact(e.target.checked)} />
              Mogę dostać odpowiedź na e-mail konta (domyślnie administrator nie zobaczy Twojego adresu)
            </label>
            <div className="form-actions">
              <button type="submit" disabled={fbBusy || fbText.trim().length < 5}>{fbBusy ? 'Wysyłam…' : 'Wyślij'}</button>
            </div>
            {fbMsg.text && <p className={fbMsg.type}>{fbMsg.text}</p>}
          </form>
        </section>
      )}

      <section className="card">
        <h2>Prywatność</h2>
        <p className="muted small">
          Trasy GPS, notatki i szczegóły treningów widzisz tylko Ty. Administrator aplikacji widzi wyłącznie
          zbiorcze podsumowanie: pseudonim, sumę kilometrów, liczbę biegów, średnie i najlepsze tempo, sumy
          miesięczne oraz informację, czy masz plan. Nie widzi Twojego e-maila.
        </p>
      </section>

      <section className="card">
        <button className="ghost" onClick={signOut}>Wyloguj</button>
      </section>
    </>
  );
}
