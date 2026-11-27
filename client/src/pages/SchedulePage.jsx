import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Clock3, WandSparkles } from 'lucide-react';
import AppTopbar from '../components/AppTopbar.jsx';
import DashboardShell from '../components/DashboardShell.jsx';
import ModuleState from '../components/ModuleState.jsx';
import api from '../services/api.js';
import { getApiErrorMessage } from '../utils/errors.js';
import { getClientLocalTimeParts } from '../utils/aiContext.js';

const reasonLabels = {
  insufficient_time: 'Не вистачило вільного часу',
  deadline_conflict: 'Не встигає до дедлайну',
  outside_working_hours: 'Поза робочими годинами',
  preferred_window_conflict: 'Бажаний час недоступний',
};

const formatTime = (value, timeZone) => new Intl.DateTimeFormat('uk-UA', {
  hour: '2-digit', minute: '2-digit', timeZone,
}).format(new Date(value));

const formatDeadline = (value, timeZone) => value
  ? new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(value))
  : 'Без дедлайну';

const SchedulePage = () => {
  const [date, setDate] = useState(() => getClientLocalTimeParts().date);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [explanation, setExplanation] = useState(null);
  const [isExplaining, setIsExplaining] = useState(false);
  const [explanationError, setExplanationError] = useState('');

  const timeZone = result?.schedule?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  useEffect(() => {
    let mounted = true;
    setResult(null);
    setExplanation(null);
    setExplanationError('');
    setError('');
    api.get(`/schedules/${date}`).then(({ data }) => {
      if (mounted) setResult(data);
    }).catch((requestError) => {
      if (mounted && requestError.response?.status !== 404) setError(getApiErrorMessage(requestError, 'Не вдалося завантажити збережений розклад.'));
    });
    return () => { mounted = false; };
  }, [date]);
  const timeline = useMemo(() => {
    if (!result) return [];
    return [
      ...result.fixedEvents.map((event) => ({
        type: 'event', id: event._id, title: event.title, start: event.date,
        end: new Date(new Date(event.date).getTime() + (event.durationMinutes ?? 60) * 60_000),
        durationMinutes: event.durationMinutes ?? 60,
      })),
      ...result.schedule.scheduled.map((item) => ({ ...item, type: 'task', id: item.taskId })),
    ].sort((a, b) => new Date(a.start) - new Date(b.start));
  }, [result]);

  const generateSchedule = async (event) => {
    event.preventDefault();
    if (!date) return;
    try {
      setIsLoading(true);
      setError('');
      setExplanation(null);
      setExplanationError('');
      const { data } = result
        ? await api.post('/schedules/reschedule', { date, trigger: 'manual' })
        : await api.post('/schedules/generate', { date });
      setResult(data);
      setExplanation(null);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося сформувати розклад.'));
    } finally {
      setIsLoading(false);
    }
  };

  const explainSchedule = async () => {
    if (!result || !date) return;
    setIsExplaining(true);
    setExplanationError('');
    try {
      const { data } = await api.post('/ai/explain-schedule', { date });
      setExplanation(data);
    } catch (requestError) {
      // Explanation is optional: keep the generated schedule visible if AI/API is unavailable.
      setExplanationError(getApiErrorMessage(requestError, 'Explanation is unavailable right now. Your schedule is still available.'));
    } finally {
      setIsExplaining(false);
    }
  };

  const finishTask = async (item) => {
    try {
      setIsLoading(true);
      setError('');
      const actualEnd = new Date();
      const plannedEnd = new Date(item.end);
      const trigger = actualEnd < plannedEnd ? 'task_finished_early' : 'task_finished_late';
      const { data } = await api.post('/schedules/reschedule', {
        date,
        taskId: item.taskId,
        trigger,
        actualStart: item.actualStart || item.start,
        actualEnd: actualEnd.toISOString(),
      });
      setResult(data);
      setExplanation(null);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося завершити задачу та оновити розклад.'));
    } finally {
      setIsLoading(false);
    }
  };

  const startTask = async (item) => {
    try {
      setIsLoading(true);
      setError('');
      const { data } = await api.post('/schedules/reschedule', {
        date, taskId: item.taskId, trigger: 'task_started', actualStart: new Date().toISOString(),
      });
      setResult(data);
      setExplanation(null);
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося розпочати задачу.'));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <DashboardShell>
      <AppTopbar title='Розклад' subtitle='Сформуйте план дня з урахуванням задач, подій і доступного часу.' />
      <section className='dashboard-grid module-page-grid schedule-page-grid'>
        <article className='dashboard-card schedule-card'>
          <div className='card-heading'>
            <div><h2><CalendarDays size={18} /> План дня</h2><p>Час відображається у часовому поясі {timeZone}.</p></div>
          </div>
          <form className='schedule-controls' onSubmit={generateSchedule}>
            <label>Дата <input type='date' value={date} onChange={(event) => setDate(event.target.value)} required /></label>
            <button className='schedule-generate-button' type='submit' disabled={isLoading || !date}>
              <WandSparkles size={16} /> {isLoading ? 'Оновлюємо...' : result ? 'Перепланувати' : 'Сформувати розклад'}
            </button>
          </form>
          {error && <ModuleState tone='error'>{error}</ModuleState>}
          {isLoading && <ModuleState tone='loading'>Розраховуємо вільні інтервали та розміщуємо задачі…</ModuleState>}
          {!result && !isLoading && !error && <ModuleState>Виберіть день і сформуйте розклад.</ModuleState>}
          {result && !isLoading && (
            <>
              <div className='schedule-summary'>
                <span>{result.schedule.scheduled.length} заплановано</span>
                <span>{result.schedule.unscheduled.length} не заплановано</span>
                <span>{result.schedule.scheduledMinutes} / {result.schedule.availableMinutes} хв доступного часу</span>
              </div>
              <section className='schedule-explanation'>
                <button className='schedule-generate-button' type='button' onClick={explainSchedule} disabled={isExplaining}>
                  <WandSparkles size={16} /> {isExplaining ? 'Preparing explanation...' : 'Explain schedule'}
                </button>
                {explanationError && <p role='status'>{explanationError}</p>}
                {explanation && <div className='schedule-explanation-content' aria-live='polite'>
                  <p>{explanation.summary}</p>
                  {explanation.taskExplanations?.length > 0 && <ul>{explanation.taskExplanations.map((item) => <li key={item.taskId}>{item.explanation}</li>)}</ul>}
                  {explanation.unscheduledExplanations?.length > 0 && <ul>{explanation.unscheduledExplanations.map((item) => <li key={item.taskId}>{item.explanation}</li>)}</ul>}
                  {explanation.deadlineRisks?.length > 0 && <div><strong>Deadline risks</strong><ul>{explanation.deadlineRisks.map((item) => <li key={`${item.taskId}-${item.message}`}>{item.message}</li>)}</ul></div>}
                  {explanation.recommendations?.length > 0 && <div><strong>Recommendations</strong><ul>{explanation.recommendations.map((item) => <li key={item.taskId || item.text}>{item.text}</li>)}</ul></div>}
                  {explanation.source === 'fallback' && <small>Local explanation (AI unavailable)</small>}
                </div>}
              </section>
              {timeline.length === 0 ? <ModuleState>На цей день немає задач або подій.</ModuleState> : (
                <div className='schedule-timeline' aria-label='Часова шкала дня'>
                  {timeline.map((item) => (
                    <article className={`schedule-entry schedule-entry-${item.type}`} key={`${item.type}-${item.id}`}>
                      <div className='schedule-entry-time'><Clock3 size={14} />
                        <time>{formatTime(item.start, timeZone)}</time><span>–</span><time>{formatTime(item.end, timeZone)}</time>
                      </div>
                      <div className='schedule-entry-content'>
                        <span className='schedule-entry-kind'>{item.type === 'event' ? 'Фіксована подія' : 'Задача'}</span>
                        <strong>{item.title}</strong>
                        <small>{item.durationMinutes} хв</small>
                        {item.type === 'task' && <small>Рейтинг {item.rating.toFixed(2)} · пріоритет {item.scoreComponents.P_i === 1 ? 'високий' : item.scoreComponents.P_i === 0.5 ? 'середній' : 'низький'}</small>}
                        {item.type === 'task' && <small>Дедлайн: {formatDeadline(item.deadline, timeZone)}</small>}
                        {item.type === 'task' && item.status === 'planned' && <button className='schedule-finish-button' type='button' onClick={() => startTask(item)} disabled={isLoading}>Розпочати</button>}
                        {item.type === 'task' && item.status === 'in_progress' && <button className='schedule-finish-button' type='button' onClick={() => finishTask(item)} disabled={isLoading}>Завершити та перепланувати</button>}
                      </div>
                    </article>
                  ))}
                </div>
              )}
              <section className='unscheduled-section'>
                <h3>Незаплановані задачі</h3>
                {result.schedule.unscheduled.length === 0 ? <ModuleState>Усі задачі вмістилися у розклад.</ModuleState> : (
                  <ul className='unscheduled-list'>
                    {result.schedule.unscheduled.map((item) => <li key={item.taskId}><strong>{item.title}</strong><span>{reasonLabels[item.reason] || item.reason}</span>{item.rating != null && <small>Рейтинг {item.rating.toFixed(2)}</small>}</li>)}
                  </ul>
                )}
              </section>
            </>
          )}
        </article>
      </section>
    </DashboardShell>
  );
};

export default SchedulePage;
