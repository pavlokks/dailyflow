import React, { useEffect, useState } from 'react';
import { CalendarDays, Clock3, LogOut, Mail, MapPin, Save, Sun, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import AppTopbar from '../components/AppTopbar.jsx';
import DashboardShell from '../components/DashboardShell.jsx';
import ModuleState from '../components/ModuleState.jsx';
import api from '../services/api.js';
import { getApiErrorMessage } from '../utils/errors.js';

const defaultWorkingHours = { startTime: '09:00', endTime: '18:00' };
const defaultWorkingDays = [1, 2, 3, 4, 5];
const weekDays = [
  { value: 1, short: 'Пн', label: 'Понеділок' },
  { value: 2, short: 'Вт', label: 'Вівторок' },
  { value: 3, short: 'Ср', label: 'Середа' },
  { value: 4, short: 'Чт', label: 'Четвер' },
  { value: 5, short: 'Пт', label: 'П’ятниця' },
  { value: 6, short: 'Сб', label: 'Субота' },
  { value: 7, short: 'Нд', label: 'Неділя' },
];

const getBrowserTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv';

const ProfilePage = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [city, setCity] = useState('');
  const [timezone, setTimezone] = useState(getBrowserTimeZone);
  const [workingHours, setWorkingHours] = useState(defaultWorkingHours);
  const [workingDays, setWorkingDays] = useState(defaultWorkingDays);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const loadProfile = async () => {
      try {
        const { data } = await api.get('/auth/me');
        if (!active) return;
        setUser(data.user);
        setCity(data.user.city || '');
        setTimezone(data.user.timezone || getBrowserTimeZone());
        setWorkingHours(data.user.workingHours || defaultWorkingHours);
        setWorkingDays(data.user.workingDays || defaultWorkingDays);
      } catch (requestError) {
        if (active) setError(getApiErrorMessage(requestError, 'Не вдалося завантажити профіль. Спробуйте ще раз.'));
      } finally {
        if (active) setIsLoading(false);
      }
    };
    loadProfile();
    return () => { active = false; };
  }, []);

  const handleSaveProfile = async (event) => {
    event.preventDefault();
    setError('');
    setSuccess('');

    try {
      new Intl.DateTimeFormat('uk-UA', { timeZone: timezone });
    } catch {
      setError('Вкажіть коректний часовий пояс IANA, наприклад Europe/Kyiv.');
      return;
    }
    if (!workingHours.startTime || !workingHours.endTime || workingHours.startTime >= workingHours.endTime) {
      setError('Початок робочого дня має бути раніше його завершення.');
      return;
    }
    if (workingDays.length === 0) {
      setError('Оберіть щонайменше один робочий день.');
      return;
    }

    try {
      setIsSaving(true);
      const { data } = await api.put('/auth/me', { city: city.trim(), timezone: timezone.trim(), workingHours, workingDays });
      setUser(data.user);
      setCity(data.user.city || '');
      setTimezone(data.user.timezone || timezone);
      setWorkingHours(data.user.workingHours || workingHours);
      setWorkingDays(data.user.workingDays || workingDays);
      setSuccess('Налаштування профілю збережено.');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося зберегти налаштування. Спробуйте ще раз.'));
    } finally {
      setIsSaving(false);
    }
  };

  const toggleWorkingDay = (day) => {
    setWorkingDays((current) => current.includes(day)
      ? current.filter((value) => value !== day)
      : [...current, day].sort((first, second) => first - second));
  };

  const handleLogout = () => {
    localStorage.removeItem('dailyflowToken');
    navigate('/login');
  };

  return (
    <DashboardShell>
      <AppTopbar title='Профіль' subtitle='Керуйте особистими даними та доступністю для планування.' />

      {isLoading ? <ModuleState tone='loading'>Завантажуємо профіль…</ModuleState> : user ? (
        <section className='profile-page-layout'>
          <article className='profile-identity-card'>
            <div className='profile-avatar profile-avatar-large' aria-hidden='true'>
              {user.name?.charAt(0)?.toUpperCase() || <UserRound size={24} />}
            </div>
            <div className='profile-identity-copy'>
              <span className='profile-section-kicker'>Ваш обліковий запис</span>
              <h2>{user.name}</h2>
              <p><Mail size={15} /> {user.email}</p>
            </div>
            <span className='profile-account-badge'>DailyFlow</span>
          </article>

          <div className='profile-content-grid'>
            <form className='dashboard-card profile-settings-form' onSubmit={handleSaveProfile}>
              <div className='profile-section-heading'>
                <span className='profile-section-icon'><CalendarDays size={18} /></span>
                <div>
                  <h2>Налаштування планування</h2>
                  <p>Визначте робочий час, дні та часовий пояс для свого розкладу.</p>
                </div>
              </div>

              <div className='profile-fields-grid'>
                <label className='profile-setting-field'>Місто для погоди
                  <span className='profile-input-wrap'><MapPin size={16} /><input type='text' value={city} onChange={(event) => setCity(event.target.value)} placeholder='Київ' /></span>
                  <small>Використовується для прогнозу погоди на dashboard.</small>
                </label>
                <label className='profile-setting-field'>Часовий пояс
                  <input type='text' value={timezone} onChange={(event) => setTimezone(event.target.value)} placeholder='Europe/Kyiv' required />
                  <small>Впливає на дати подій і побудову розкладу.</small>
                </label>
              </div>
              <button className='profile-detect-timezone' type='button' onClick={() => setTimezone(getBrowserTimeZone())}>
                Визначити часовий пояс цього пристрою
              </button>

              <fieldset className='profile-settings-group'>
                <legend><Clock3 size={16} /> Робочі години</legend>
                <p>У цей проміжок планувальник розміщуватиме задачі.</p>
                <div className='profile-hours-grid'>
                  <label className='profile-setting-field'>Початок дня
                    <input type='time' value={workingHours.startTime} onChange={(event) => setWorkingHours((current) => ({ ...current, startTime: event.target.value }))} required />
                  </label>
                  <label className='profile-setting-field'>Завершення дня
                    <input type='time' value={workingHours.endTime} onChange={(event) => setWorkingHours((current) => ({ ...current, endTime: event.target.value }))} required />
                  </label>
                </div>
              </fieldset>

              <fieldset className='profile-settings-group profile-days-group'>
                <legend><CalendarDays size={16} /> Робочі дні</legend>
                <p>Оберіть дні, для яких потрібно створювати розклад.</p>
                <div className='profile-day-picker' role='group' aria-label='Оберіть робочі дні'>
                  {weekDays.map((day) => (
                    <label className={workingDays.includes(day.value) ? 'profile-day-chip profile-day-chip-active' : 'profile-day-chip'} key={day.value} title={day.label}>
                      <input type='checkbox' checked={workingDays.includes(day.value)} onChange={() => toggleWorkingDay(day.value)} />
                      <span>{day.short}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {error && <ModuleState tone='error'>{error}</ModuleState>}
              {success && <ModuleState tone='success'>{success}</ModuleState>}

              <div className='profile-save-row'>
                <span>Зміни застосуються до наступного сформованого розкладу.</span>
                <button className='profile-save-button' type='submit' disabled={isSaving}>
                  <Save size={16} /> {isSaving ? 'Зберігаємо…' : 'Зберегти налаштування'}
                </button>
              </div>
            </form>

            <aside className='profile-side-stack'>
              <article className='dashboard-card profile-timezone-card'>
                <span className='profile-section-icon profile-sun-icon'><Sun size={18} /></span>
                <div>
                  <span className='profile-section-kicker'>Ваш час</span>
                  <h3>Часовий пояс профілю</h3>
                  <code>{timezone || 'Europe/Kyiv'}</code>
                  <p>Події та розклад відображаються за цим часовим поясом.</p>
                </div>
              </article>

              <article className='dashboard-card profile-account-card'>
                <div>
                  <span className='profile-section-kicker'>Обліковий запис</span>
                  <h3>Завершити сеанс</h3>
                  <p>Ви вийдете з DailyFlow на цьому пристрої.</p>
                </div>
                <button className='profile-logout-button' type='button' onClick={handleLogout}>
                  <LogOut size={16} /> Вийти з акаунта
                </button>
              </article>
            </aside>
          </div>
        </section>
      ) : (
        <ModuleState tone='error'>{error || 'Не вдалося завантажити профіль.'}</ModuleState>
      )}
    </DashboardShell>
  );
};

export default ProfilePage;
