import React, { useEffect, useState } from 'react';
import { LogOut, Mail, MapPin, UserRound } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import AppTopbar from '../components/AppTopbar.jsx';
import DashboardShell from '../components/DashboardShell.jsx';
import ModuleState from '../components/ModuleState.jsx';
import api from '../services/api.js';
import { getApiErrorMessage } from '../utils/errors.js';

const ProfilePage = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [city, setCity] = useState('');
  const [timezone, setTimezone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv');
  const [workingHours, setWorkingHours] = useState({ startTime: '09:00', endTime: '18:00' });
  const [workingDays, setWorkingDays] = useState([1, 2, 3, 4, 5]);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    const loadProfile = async () => {
      try {
        setError('');
        const { data } = await api.get('/auth/me');
        setUser(data.user);
        setCity(data.user.city || '');
        setTimezone(data.user.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Kyiv');
        setWorkingHours(data.user.workingHours || { startTime: '09:00', endTime: '18:00' });
        setWorkingDays(data.user.workingDays || [1, 2, 3, 4, 5]);
      } catch (requestError) {
        setError(
          getApiErrorMessage(requestError, 'Не вдалося завантажити профіль. Спробуйте ще раз.'),
        );
      } finally {
        setIsLoading(false);
      }
    };

    loadProfile();
  }, []);

  const handleUpdateCity = async (event) => {
    event.preventDefault();

    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    } catch {
      setError('Вкажіть коректний часовий пояс IANA.');
      return;
    }
    if (workingHours.startTime >= workingHours.endTime) {
      setError('Час початку має бути раніше часу завершення.');
      return;
    }

    try {
      setIsSaving(true);
      setError('');
      setSuccess('');
      const { data } = await api.put('/auth/me', {
        city,
        timezone,
        workingHours,
        workingDays,
      });

      setUser(data.user);
      setCity(data.user.city || '');
      setTimezone(data.user.timezone || timezone);
      setWorkingHours(data.user.workingHours || workingHours);
      setWorkingDays(data.user.workingDays || workingDays);
      setSuccess('Профіль оновлено.');
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося оновити місто. Спробуйте ще раз.'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('dailyflowToken');
    navigate('/login');
  };

  return (
    <DashboardShell>
      <AppTopbar title='Профіль' subtitle='Особисті дані.' />

      <section className='profile-shell'>
        <article className='dashboard-card profile-card'>
          {isLoading ? (
            <ModuleState tone='loading'>Завантажуємо профіль...</ModuleState>
          ) : user ? (
            <>
              <div className='profile-overview'>
                <div className='profile-avatar' aria-hidden='true'>
                  {user.name?.charAt(0)?.toUpperCase() || 'D'}
                </div>
                <div>
                  <p>Ваш профіль</p>
                  <h2>{user.name}</h2>
                  <span>{user.email}</span>
                </div>
              </div>

              <div className='profile-settings-grid'>
                <form className='profile-form' onSubmit={handleUpdateCity}>
                  <div>
                    <p>Погода</p>
                    <h2>Оновити місто</h2>
                  </div>
                  <input
                    type='text'
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                    placeholder='Київ'
                  />
                  <label>Часовий пояс (IANA)
                    <input type='text' value={timezone} onChange={(event) => setTimezone(event.target.value)} placeholder='Europe/Kyiv' required />
                  </label>
                  <fieldset className='working-hours-fields'>
                    <legend>Робочі години</legend>
                    <label>Початок <input type='time' value={workingHours.startTime} onChange={(event) => setWorkingHours((current) => ({ ...current, startTime: event.target.value }))} required /></label>
                    <label>Завершення <input type='time' value={workingHours.endTime} onChange={(event) => setWorkingHours((current) => ({ ...current, endTime: event.target.value }))} required /></label>
                  </fieldset>
                  <fieldset className='working-days-fields'>
                    <legend>Робочі дні</legend>
                    {[['Пн', 1], ['Вт', 2], ['Ср', 3], ['Чт', 4], ['Пт', 5], ['Сб', 6], ['Нд', 7]].map(([label, day]) => (
                      <label key={day}><input type='checkbox' checked={workingDays.includes(day)} onChange={() => setWorkingDays((current) => current.includes(day) ? current.filter((value) => value !== day) : [...current, day].sort())} /> {label}</label>
                    ))}
                  </fieldset>
                  <button type='submit' disabled={isSaving}>
                    {isSaving ? 'Збереження...' : 'Зберегти'}
                  </button>
                </form>

                <div className='profile-logout-panel'>
                  <div>
                    <p>Сесія</p>
                    <h2>Вихід з профілю</h2>
                  </div>
                  <button className='profile-logout-button' type='button' onClick={handleLogout}>
                    <LogOut size={16} />
                    Вийти
                  </button>
                </div>
              </div>
            </>
          ) : (
            <ModuleState>Профіль недоступний.</ModuleState>
          )}

          {error && <ModuleState tone='error'>{error}</ModuleState>}
          {success && <ModuleState tone='success'>{success}</ModuleState>}
        </article>
      </section>
    </DashboardShell>
  );
};

export default ProfilePage;
