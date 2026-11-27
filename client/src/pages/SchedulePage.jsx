import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CalendarDays, CheckCircle2, Clock3, ListTodo, WandSparkles } from 'lucide-react';
import AppTopbar from '../components/AppTopbar.jsx';
import DashboardShell from '../components/DashboardShell.jsx';
import ModuleState from '../components/ModuleState.jsx';
import api from '../services/api.js';
import { getApiErrorMessage } from '../utils/errors.js';
import useUserTimeZone from '../hooks/useUserTimeZone.js';
import { getDateKeyInTimeZone } from '../utils/dateTime.js';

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
  ? new Intl.DateTimeFormat('uk-UA', { day: '2-digit', month: 'short', year: 'numeric', timeZone }).format(new Date(value))
  : 'Без дедлайну';
const SchedulePage = () => {
  const timeZone = useUserTimeZone();
  const [date, setDate] = useState(() => getDateKeyInTimeZone(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'));
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [explanation, setExplanation] = useState(null);
  const [isExplaining, setIsExplaining] = useState(false);
  const [explanationError, setExplanationError] = useState('');

  const displayTimeZone = result?.schedule?.timeZone || timeZone || 'UTC';

  useEffect(() => {
    setDate(getDateKeyInTimeZone(new Date(), timeZone));
  }, [timeZone]);

  useEffect(() => {
    let mounted = true;
    setIsLoading(true);
    setResult(null);
    setExplanation(null);
    setExplanationError('');
    setError('');
    api.get(`/schedules/${date}`).then(({ data }) => {
      if (mounted) setResult(data);
    }).catch((requestError) => {
      if (mounted && requestError.response?.status !== 404) setError(getApiErrorMessage(requestError, 'Не вдалося завантажити збережений розклад.'));
    }).finally(() => { if (mounted) setIsLoading(false); });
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
      setExplanationError(getApiErrorMessage(requestError, '\u041f\u043e\u044f\u0441\u043d\u0435\u043d\u043d\u044f \u0437\u0430\u0440\u0430\u0437 \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0435, \u0430\u043b\u0435 \u0440\u043e\u0437\u043a\u043b\u0430\u0434 \u0437\u0430\u043b\u0438\u0448\u0430\u0454\u0442\u044c\u0441\u044f \u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0438\u043c.'));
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

  const formatDuration = (minutes) => {
    const safeMinutes = Number.isFinite(Number(minutes)) ? Math.max(0, Math.round(Number(minutes))) : 0;
    const hours = Math.floor(safeMinutes / 60);
    const remainingMinutes = safeMinutes % 60;
    if (hours && remainingMinutes) return `${hours} год ${remainingMinutes} хв`;
    if (hours) return `${hours} год`;
    return `${remainingMinutes} хв`;
  };

  const formatSelectedDate = (value) => value
    ? new Intl.DateTimeFormat('uk-UA', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${value}T12:00:00.000Z`))
    : '';

  const scheduledMinutes = Number(result?.schedule?.scheduledMinutes) || 0;
  const availableMinutes = Number(result?.schedule?.availableMinutes) || 0;
  const utilizationPercent = availableMinutes ? Math.min(100, Math.round(scheduledMinutes / availableMinutes * 100)) : 0;

  return (
    <DashboardShell>
      <AppTopbar title='Розклад' subtitle='Сформуйте план дня з урахуванням задач, подій і доступного часу.' />
      <section className='schedule-page-grid'>
        <article className='dashboard-card schedule-card'>
          <header className='schedule-page-heading'>
            <div className='schedule-page-heading-icon'><CalendarDays size={20} /></div>
            <div>
              <h2>План дня</h2>
              <p>Час відображається у часовому поясі <strong>{displayTimeZone}</strong>.</p>
            </div>
          </header>

          <form className='schedule-controls' onSubmit={generateSchedule}>
            <label htmlFor='schedule-date'>Дата розкладу
              <input id='schedule-date' type='date' value={date} onChange={(event) => setDate(event.target.value)} required />
            </label>
            <button className='schedule-generate-button' type='submit' disabled={isLoading || !date}>
              <WandSparkles size={16} /> {isLoading ? 'Оновлюємо…' : result ? 'Перепланувати' : 'Сформувати розклад'}
            </button>
          </form>

          {error && <ModuleState tone='error'>{error}</ModuleState>}
          {isLoading && <ModuleState tone='loading'>Розраховуємо вільні інтервали та розміщуємо задачі…</ModuleState>}
          {!result && !isLoading && !error && (
            <div className='schedule-empty-state'>
              <span><CalendarDays size={22} /></span>
              <strong>Розклад на цей день ще не сформовано</strong>
              <p>Оберіть дату, щоб переглянути або створити план із задач і подій.</p>
            </div>
          )}

          {result && !isLoading && (
            <>
              <div className='schedule-selected-date'>{formatSelectedDate(date)}</div>
              <div className='schedule-summary schedule-summary-cards'>
                <div className='schedule-summary-card'>
                  <span className='schedule-summary-icon'><CheckCircle2 size={17} /></span>
                  <div><strong>{result.schedule.scheduled.length}</strong><small>задач заплановано</small></div>
                </div>
                <div className='schedule-summary-card'>
                  <span className='schedule-summary-icon schedule-summary-icon-muted'><ListTodo size={17} /></span>
                  <div><strong>{result.schedule.unscheduled.length}</strong><small>не заплановано</small></div>
                </div>
                <div className='schedule-summary-card schedule-summary-card-time'>
                  <span className='schedule-summary-icon'><Clock3 size={17} /></span>
                  <div>
                    <strong>{formatDuration(scheduledMinutes)} заплановано</strong>
                    <small>{formatDuration(availableMinutes)} доступно за день з урахуванням подій</small>
                  </div>
                  <div className='schedule-time-progress' aria-label={`${result.schedule.availableMinutes ? Math.round(result.schedule.scheduledMinutes / result.schedule.availableMinutes * 100) : 0}% часу використано`}>
                    <span style={{ width: `${utilizationPercent}%` }} />
                  </div>
                </div>
              </div>

              {result.schedule.availableMinutes === 0 && (
                <div className='schedule-notice'><AlertCircle size={17} /><span>На вибрану дату немає доступного робочого часу. Перевірте робочі дні й години або виберіть інший день.</span></div>
              )}
              {scheduledMinutes > availableMinutes && (
                <div className='schedule-notice'><AlertCircle size={17} /><span>Запланований час перевищує доступну тривалість робочого дня. Перевірте фіксовані події та переплануйте цей день.</span></div>
              )}

              <section className='schedule-explanation'>
                <div className='schedule-section-heading'>
                  <div><h3>Пояснення плану</h3><p>AI пояснить уже сформований розклад, не змінюючи його.</p></div>
                  <button className='secondary-button schedule-explain-button' type='button' onClick={explainSchedule} disabled={isExplaining}>
                    <WandSparkles size={15} /> {isExplaining ? 'Готуємо пояснення…' : 'Пояснити розклад'}
                  </button>
                </div>
                {explanationError && <p className='schedule-explanation-error' role='status'>{explanationError}</p>}
                {explanation && <div className='schedule-explanation-content' aria-live='polite'>
                  <p className='schedule-explanation-summary'>{explanation.summary}</p>
                  {explanation.recommendations?.length > 0 && <details className='schedule-explanation-details schedule-recommendations-details'>
                    <summary>Рекомендації · {explanation.recommendations.length}</summary>
                    <ol className='schedule-recommendation-list'>{explanation.recommendations.map((item) => <li key={item.taskId || item.text}>{item.text}</li>)}</ol>
                  </details>}
                  {(explanation.taskExplanations?.length > 0 || explanation.unscheduledExplanations?.length > 0) && (
                    <details className='schedule-explanation-details'>
                      <summary>Чому задачі розміщені саме так</summary>
                      {explanation.taskExplanations?.length > 0 && <ul>{explanation.taskExplanations.map((item) => <li key={item.taskId}>{item.explanation}</li>)}</ul>}
                      {explanation.unscheduledExplanations?.length > 0 && <ul>{explanation.unscheduledExplanations.map((item) => <li key={item.taskId}>{item.explanation}</li>)}</ul>}
                    </details>
                  )}
                  {explanation.deadlineRisks?.length > 0 && <section className='schedule-deadline-risks'><h4>Ризики дедлайнів</h4><ul>{explanation.deadlineRisks.map((item) => <li key={`${item.taskId}-${item.message}`}>{item.message}</li>)}</ul></section>}
                  {explanation.source === 'fallback' && <small className='schedule-explanation-source'>Локальне пояснення (AI недоступний)</small>}
                </div>}
              </section>

              <section className='schedule-timeline-section'>
                <div className='schedule-section-heading'>
                  <div><h3>Часова шкала</h3><p>{timeline.length} блоків · задачі та фіксовані події</p></div>
                </div>
                {timeline.length === 0 ? <ModuleState>{result.schedule.unscheduled.length > 0 ? 'Запланованих блоків на цей день немає. Незаплановані задачі наведені нижче.' : 'На цей день немає задач або подій.'}</ModuleState> : (
                  <div className='schedule-timeline' aria-label='Часова шкала дня'>
                    {timeline.map((item) => (
                      <article className={`schedule-entry schedule-entry-${item.type}`} key={`${item.type}-${item.id}`}>
                        <div className='schedule-entry-time'>
                          <Clock3 size={15} />
                          <time>{formatTime(item.start, displayTimeZone)}</time><span>–</span><time>{formatTime(item.end, displayTimeZone)}</time>
                        </div>
                        <div className='schedule-entry-content'>
                          <div className='schedule-entry-title-row'>
                            <span className='schedule-entry-kind'>{item.type === 'event' ? 'Фіксована подія' : 'Задача'}</span>
                            <strong>{item.title}</strong>
                            {item.type === 'task' && <span className='schedule-rating-pill'>Рейтинг {Number(item.rating || 0).toFixed(2)}</span>}
                          </div>
                          <div className='schedule-entry-meta'>
                            <span>{formatDuration(item.durationMinutes)}</span>
                            {item.type === 'task' && <span>Пріоритет: {item.scoreComponents.P_i === 1 ? 'високий' : item.scoreComponents.P_i === 0.5 ? 'середній' : 'низький'}</span>}
                            {item.type === 'task' && item.deadline && <span>Дедлайн: {formatDeadline(item.deadline, displayTimeZone)}</span>}
                          </div>
                        </div>
                        {item.type === 'task' && item.status === 'planned' && <button className='schedule-finish-button' type='button' onClick={() => startTask(item)} disabled={isLoading}>Розпочати</button>}
                        {item.type === 'task' && item.status === 'in_progress' && <button className='schedule-finish-button' type='button' onClick={() => finishTask(item)} disabled={isLoading}>Завершити та перепланувати</button>}
                      </article>
                    ))}
                  </div>
                )}
              </section>

              <section className='unscheduled-section'>
                <div className='schedule-section-heading'>
                  <div><h3>Незаплановані задачі</h3><p>Їх не видалено: перевірте причину та за потреби змініть тривалість, дедлайн або доступність.</p></div>
                </div>
                {result.schedule.unscheduled.length === 0 ? <ModuleState tone='success'>Усі задачі вмістилися у розклад.</ModuleState> : (
                  <ul className='unscheduled-list'>
                    {result.schedule.unscheduled.map((item) => <li key={item.taskId}><span className='unscheduled-reason-icon'><AlertCircle size={16} /></span><strong>{item.title}</strong><span className='unscheduled-reason'>{reasonLabels[item.reason] || item.reason}</span>{item.rating != null && <small>Рейтинг {Number(item.rating || 0).toFixed(2)}</small>}</li>)}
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
