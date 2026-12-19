import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Brain, Timer } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../services/api.js';
import { getClientAIContext, getClientLocalTimeParts } from '../utils/aiContext.js';
import { getUserStorageKey } from '../utils/userStorage.js';
import ModuleState from './ModuleState.jsx';
import useUserTimeZone from '../hooks/useUserTimeZone.js';
import { getDateKeyInTimeZone } from '../utils/dateTime.js';

const cacheKey = 'dailyflowAiNextActionCache';
const autoRefreshDelay = 2500;
const nextActionRequestPromises = new Map();

const buildContextSignature = ({ events, tasks, schedule }, timeZone) => {
  const localTimeParts = getClientLocalTimeParts(timeZone);
  const taskSignature = tasks
    .map((task) => ({
      completed: Boolean(task.completed),
      deadline: task.deadline || null,
      estimatedDurationMinutes: task.estimatedDurationMinutes ?? null,
      importance: task.importance ?? 3,
      id: task._id,
      priority: task.priority || 'medium',
      preferredTimeWindow: task.preferredTimeWindow || null,
      title: task.title,
    }))
    .sort((firstTask, secondTask) => String(firstTask.id).localeCompare(String(secondTask.id)));

  const eventSignature = events
    .map((event) => ({
      date: event.date,
      durationMinutes: event.durationMinutes ?? 60,
      id: event._id,
      title: event.title,
    }))
    .sort((firstEvent, secondEvent) => String(firstEvent.id).localeCompare(String(secondEvent.id)));

  return JSON.stringify({
    events: eventSignature,
    schedule: schedule ? {
      date: schedule.date,
      timeZone: schedule.timeZone,
      revisions: schedule.revisions,
      scheduled: schedule.scheduled.map((entry) => ({ taskId: entry.taskId, start: entry.start, status: entry.status })),
    } : null,
    tasks: taskSignature,
    userTime: {
      hour: localTimeParts.hour,
      timezone: localTimeParts.timezone,
    },
  });
};

const readCache = () => {
  try {
    return JSON.parse(localStorage.getItem(getUserStorageKey(cacheKey)));
  } catch {
    return null;
  }
};

const writeCache = (value) => {
  localStorage.setItem(getUserStorageKey(cacheKey), JSON.stringify(value));
};

const loadContext = async (timeZone) => {
  const [tasksResponse, eventsResponse, scheduleResponse] = await Promise.all([
    api.get('/tasks'),
    api.get('/events'),
    api.get(`/schedules/${getDateKeyInTimeZone(new Date(), timeZone)}`).catch((error) => {
      if (error?.response?.status === 404) return { data: null };
      throw error;
    }),
  ]);

  return {
    events: eventsResponse.data,
    tasks: tasksResponse.data,
    schedule: scheduleResponse.data?.schedule || null,
  };
};

const runSingleRequest = async (timeZone) => {
  const requestKey = getUserStorageKey(cacheKey);

  if (!nextActionRequestPromises.has(requestKey)) {
    const requestPromise = api.post('/ai/next-action', getClientAIContext(timeZone)).finally(() => {
      nextActionRequestPromises.delete(requestKey);
    });

    nextActionRequestPromises.set(requestKey, requestPromise);
  }

  return nextActionRequestPromises.get(requestKey);
};

const formatUpdatedAt = (date, timeZone) => {
  if (!date) return 'Ще не оновлювалось';

  return new Intl.DateTimeFormat('uk-UA', {
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    month: 'short',
    timeZone,
  }).format(new Date(date));
};

const AINextActionWidget = () => {
  const timeZone = useUserTimeZone();
  const [recommendation, setRecommendation] = useState(() => readCache());
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(() => !readCache());
  const debounceTimerRef = useRef(null);
  const isMountedRef = useRef(true);

  const refreshRecommendation = useCallback(async ({ initial = false } = {}) => {
    const cachedRecommendation = readCache();

    try {
      if (isMountedRef.current) {
        setError('');
        setIsLoading(!cachedRecommendation || !initial);
      }

      const context = await loadContext(timeZone);
      const signature = buildContextSignature(context, timeZone);

      if (initial && cachedRecommendation?.signature === signature) {
        if (isMountedRef.current) {
          setRecommendation(cachedRecommendation);
          setIsLoading(false);
        }
        return;
      }

      const { data } = await runSingleRequest(timeZone);
      const nextValue = {
        ...data,
        signature,
        updatedAt: new Date().toISOString(),
      };

      writeCache(nextValue);

      if (isMountedRef.current) {
        setRecommendation(nextValue);
      }
    } catch {
      if (isMountedRef.current) {
        setError('Не вдалося оновити AI пораду. Залишили останню збережену.');
      }
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, [timeZone]);

  useEffect(() => {
    isMountedRef.current = true;
    const cachedRecommendation = readCache();

    if (cachedRecommendation) {
      setRecommendation(cachedRecommendation);
      setIsLoading(false);
      loadContext(timeZone)
        .then((context) => {
          if (
            isMountedRef.current &&
            buildContextSignature(context, timeZone) !== cachedRecommendation.signature
          ) {
            window.clearTimeout(debounceTimerRef.current);
            debounceTimerRef.current = window.setTimeout(() => {
              refreshRecommendation();
            }, autoRefreshDelay);
          }
        })
        .catch(() => {
          // Keep cached recommendation visible.
        });
    } else {
      refreshRecommendation({ initial: true });
    }

    return () => {
      isMountedRef.current = false;
      window.clearTimeout(debounceTimerRef.current);
    };
  }, [refreshRecommendation]);

  useEffect(() => {
    const handleContextChanged = () => {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = window.setTimeout(() => {
        refreshRecommendation();
      }, autoRefreshDelay);
    };

    window.addEventListener('dailyflow:tasks-updated', handleContextChanged);
    window.addEventListener('dailyflow:events-updated', handleContextChanged);

    return () => {
      window.clearTimeout(debounceTimerRef.current);
      window.removeEventListener('dailyflow:tasks-updated', handleContextChanged);
      window.removeEventListener('dailyflow:events-updated', handleContextChanged);
    };
  }, [refreshRecommendation]);

  return (
    <article className='dashboard-card ai-next-action-card'>
      <div className='card-heading'>
        <div>
          <h2>
            <Brain size={18} /> Що робити зараз?
          </h2>
          <p>Оновлено: {formatUpdatedAt(recommendation?.updatedAt, timeZone)}</p>
        </div>
      </div>

      {isLoading && !recommendation ? (
        <ModuleState tone='loading'>AI обирає наступну дію...</ModuleState>
      ) : (
        <>
          {error && <ModuleState tone='error'>{error}</ModuleState>}
          {recommendation ? (
            <div className='ai-next-action-content'>
              <div>
                <strong>{recommendation.title}</strong>
                <p>{recommendation.action}</p>
              </div>
              <div className='ai-next-action-meta'>
                <span>
                  <Timer size={14} /> {recommendation.focusMinutes || 25} хв
                </span>
                <small>{recommendation.reason}</small>
                {recommendation.scheduledFor && <small className='ai-next-action-schedule-time'>За планом: {recommendation.scheduledFor.date} о {recommendation.scheduledFor.time}</small>}
              </div>
              <Link
                className='overview-link'
                to={recommendation.taskId ? `/tasks?task=${recommendation.taskId}` : '/tasks'}
              >
                Перейти до задач
              </Link>
            </div>
          ) : (
            <ModuleState>AI-поради ще немає.</ModuleState>
          )}
        </>
      )}
    </article>
  );
};

export default AINextActionWidget;
