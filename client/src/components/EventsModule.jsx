import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import useAsyncList from '../hooks/useAsyncList.js';
import api from '../services/api.js';
import { getApiErrorMessage } from '../utils/errors.js';
import { getUserStorageKey } from '../utils/userStorage.js';
import ModuleState from './ModuleState.jsx';
import useUserTimeZone from '../hooks/useUserTimeZone.js';
import { formatDateInTimeZone, toDateTimeLocalInTimeZone } from '../utils/dateTime.js';

const formatEventDate = (date, timeZone) =>
  formatDateInTimeZone(date, {
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    month: 'short',
    year: 'numeric',
  }, timeZone);

const formatEventDuration = (minutes) => {
  const total = Math.max(1, Number(minutes) || 60);
  const hours = Math.floor(total / 60);
  const remainder = total % 60;
  const plural = (value, one, few, many) => {
    const lastTwo = value % 100;
    const last = value % 10;
    if (lastTwo >= 11 && lastTwo <= 14) return many;
    if (last === 1) return one;
    if (last >= 2 && last <= 4) return few;
    return many;
  };
  if (!hours) return `${total} ${plural(total, '\u0445\u0432\u0438\u043b\u0438\u043d\u0430', '\u0445\u0432\u0438\u043b\u0438\u043d\u0438', '\u0445\u0432\u0438\u043b\u0438\u043d')}`;
  if (!remainder) return `${hours} ${plural(hours, '\u0433\u043e\u0434\u0438\u043d\u0430', '\u0433\u043e\u0434\u0438\u043d\u0438', '\u0433\u043e\u0434\u0438\u043d')}`;
  return `${hours} ${plural(hours, '\u0433\u043e\u0434\u0438\u043d\u0430', '\u0433\u043e\u0434\u0438\u043d\u0438', '\u0433\u043e\u0434\u0438\u043d')} ${remainder} ${plural(remainder, '\u0445\u0432\u0438\u043b\u0438\u043d\u0430', '\u0445\u0432\u0438\u043b\u0438\u043d\u0438', '\u0445\u0432\u0438\u043b\u0438\u043d')}`;
};

const notifyEventsUpdated = () => {
  window.dispatchEvent(new Event('dailyflow:events-updated'));
};

const eventFormOpenKey = 'dailyflowEventFormOpen';

const readSessionFlag = (key) => {
  try {
    return sessionStorage.getItem(getUserStorageKey(key)) === 'true';
  } catch {
    return false;
  }
};

const EventsModule = () => {
  const timeZone = useUserTimeZone();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('60');
  const [isCreating, setIsCreating] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [trashEvents, setTrashEvents] = useState([]);
  const [isTrashLoading, setIsTrashLoading] = useState(false);
  const [editEvent, setEditEvent] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editDurationMinutes, setEditDurationMinutes] = useState('60');
  const [confirmDeleteAllAction, setConfirmDeleteAllAction] = useState('');
  const [isEventFormOpen, setIsEventFormOpen] = useState(() => readSessionFlag(eventFormOpenKey));

  const loadEvents = useCallback(async () => {
    const { data } = await api.get('/events');
    return data;
  }, []);

  const loadTrashEvents = useCallback(async () => {
    try {
      setIsTrashLoading(true);
      const { data } = await api.get('/events?trash=true');
      setTrashEvents(data);
    } catch {
      setTrashEvents([]);
    } finally {
      setIsTrashLoading(false);
    }
  }, []);

  const {
    error,
    isLoading,
    items: events,
    setError,
    setItems: setEvents,
  } = useAsyncList({
    fallbackError: 'Не вдалося завантажити події. Спробуйте ще раз.',
    loadItems: loadEvents,
  });

  useEffect(() => {
    loadTrashEvents();
  }, [loadTrashEvents]);

  useEffect(() => {
    if (!editEvent) {
      return undefined;
    }

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        closeEditEvent();
      }
    };

    window.addEventListener('keydown', handleEscape);

    return () => window.removeEventListener('keydown', handleEscape);
  }, [editEvent]);

  const openEditEvent = (event) => {
    setEditEvent(event);
    setEditTitle(event.title || '');
    setEditDescription(event.description || '');
    setEditDate(toDateTimeLocalInTimeZone(event.date, timeZone));
    setEditDurationMinutes(String(event.durationMinutes ?? 60));
  };

  const closeEditEvent = () => {
    setEditEvent(null);
    setEditTitle('');
    setEditDescription('');
    setEditDate('');
  };

  const handleCreateEvent = async (event) => {
    event.preventDefault();

    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();

    if (!trimmedTitle || !date) {
      return;
    }

    try {
      setIsCreating(true);
      setError('');
      const { data } = await api.post('/events', {
        title: trimmedTitle,
        description: trimmedDescription,
        date,
        durationMinutes: Number(durationMinutes),
      });

      setEvents((currentEvents) =>
        [...currentEvents, data].sort(
          (firstEvent, secondEvent) => new Date(firstEvent.date) - new Date(secondEvent.date),
        ),
      );
      setTitle('');
      setDescription('');
      setDate('');
      setDurationMinutes('60');
      notifyEventsUpdated();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося додати подію. Спробуйте ще раз.'));
    } finally {
      setIsCreating(false);
    }
  };

  const handleDeleteEvent = async (eventId) => {
    try {
      setError('');
      await api.delete(`/events/${eventId}`);
      setEvents((currentEvents) =>
        currentEvents.filter((currentEvent) => currentEvent._id !== eventId),
      );
      loadTrashEvents();
      notifyEventsUpdated();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося видалити подію. Спробуйте ще раз.'));
    }
  };

  const handleClearEvents = async () => {
    if (events.length === 0) {
      return;
    }
    if (confirmDeleteAllAction !== 'events') {
      setConfirmDeleteAllAction('events');
      return;
    }

    try {
      setIsClearing(true);
      setError('');
      await Promise.all(events.map((event) => api.delete(`/events/${event._id}`)));
      setEvents([]);
      loadTrashEvents();
      notifyEventsUpdated();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося видалити всі події.'));
    } finally {
      setIsClearing(false);
      setConfirmDeleteAllAction('');
    }
  };

  const handleUpdateEvent = async (event) => {
    event.preventDefault();

    if (!editEvent || !editTitle.trim() || !editDate) return;

    try {
      setError('');
      const { data } = await api.put(`/events/${editEvent._id}`, {
        title: editTitle.trim(),
        description: editDescription.trim(),
        date: editDate,
        durationMinutes: Number(editDurationMinutes),
      });

      setEvents((currentEvents) =>
        currentEvents
          .map((currentEvent) => (currentEvent._id === data._id ? data : currentEvent))
          .sort(
            (firstEvent, secondEvent) => new Date(firstEvent.date) - new Date(secondEvent.date),
          ),
      );
      closeEditEvent();
      notifyEventsUpdated();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося оновити подію. Спробуйте ще раз.'));
    }
  };

  const handleRestoreEvent = async (eventId) => {
    try {
      setError('');
      const { data } = await api.put(`/events/${eventId}/restore`);
      setTrashEvents((currentEvents) =>
        currentEvents.filter((currentEvent) => currentEvent._id !== eventId),
      );
      setEvents((currentEvents) =>
        [...currentEvents, data].sort(
          (firstEvent, secondEvent) => new Date(firstEvent.date) - new Date(secondEvent.date),
        ),
      );
      notifyEventsUpdated();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося відновити подію.'));
    }
  };

  const handlePermanentlyDeleteEvent = async (eventId) => {
    try {
      setError('');
      await api.delete(`/events/${eventId}/permanent`);
      setTrashEvents((currentEvents) =>
        currentEvents.filter((currentEvent) => currentEvent._id !== eventId),
      );
      notifyEventsUpdated();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося видалити подію остаточно.'));
    }
  };

  const handleEmptyEventTrash = async () => {
    if (trashEvents.length === 0) return;
    if (confirmDeleteAllAction !== 'event-trash') {
      setConfirmDeleteAllAction('event-trash');
      return;
    }

    try {
      setError('');
      await api.delete('/events/trash');
      setTrashEvents([]);
      notifyEventsUpdated();
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Не вдалося очистити кошик подій.'));
    } finally {
      setConfirmDeleteAllAction('');
    }
  };

  const toggleEventForm = () => {
    setIsEventFormOpen((currentValue) => {
      const nextValue = !currentValue;
      try {
        sessionStorage.setItem(getUserStorageKey(eventFormOpenKey), String(nextValue));
      } catch {
        // Keep the UI state even if sessionStorage is unavailable.
      }
      return nextValue;
    });
  };

  return (
    <article className='dashboard-card events-card'>
      <div className='card-heading'>
        <div>
          <h2>
            <CalendarDays size={18} /> Події
          </h2>
          <p>Керуйте своїм розкладом та дедлайнами.</p>
        </div>
        <span>{events.length}</span>
      </div>

      <button
        className='module-form-toggle'
        type='button'
        onClick={toggleEventForm}
        aria-expanded={isEventFormOpen}
        aria-controls='event-create-form'
      >
        {isEventFormOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        <span>{isEventFormOpen ? 'Сховати форму' : 'Додати подію'}</span>
      </button>

      {isEventFormOpen && (
      <form className='event-form' id='event-create-form' onSubmit={handleCreateEvent}>
        <input
          type='text'
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder='Назва події'
        />
        <div className='event-form-row'>
          <label className='event-form-field'>{'\u0414\u0430\u0442\u0430 \u0442\u0430 \u0447\u0430\u0441'}
            <input type='datetime-local' value={date} onChange={(event) => setDate(event.target.value)} required />
          </label>
          <label className='event-form-field'>{'\u0422\u0440\u0438\u0432\u0430\u043b\u0456\u0441\u0442\u044c'}
            <div className='event-duration-input'>
              <input type='number' min='1' step='1' value={durationMinutes} onChange={(event) => setDurationMinutes(event.target.value)} required />
              <span>{'\u0445\u0432'}</span>
            </div>
          </label>
        </div>
        <textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          placeholder='Опис події'
          rows='3'
        />
        <div className='event-form-actions'>
          <button type='submit' disabled={isCreating || !title.trim() || !date}>
            <Plus size={16} /> {isCreating ? 'Додаємо...' : 'Додати подію'}
          </button>
          <button
            className={
              confirmDeleteAllAction === 'events'
                ? 'ghost-danger-button bulk-delete-button bulk-delete-button-confirm'
                : 'ghost-danger-button bulk-delete-button'
            }
            type='button'
            disabled={isClearing || events.length === 0}
            onClick={handleClearEvents}
          >
            <Trash2 size={16} />{' '}
            {isClearing
              ? 'Очищення...'
              : confirmDeleteAllAction === 'events'
                ? 'Натисніть ще раз'
                : 'Видалити всі'}
          </button>
        </div>
      </form>
      )}

      {error && <ModuleState tone='error'>{error}</ModuleState>}

      <div className='event-list'>
        {isLoading ? (
          <ModuleState tone='loading'>Завантажуємо події...</ModuleState>
        ) : events.length === 0 ? (
          <ModuleState>
            Подій поки немає. Додайте першу дату, щоб не тримати її в голові.
          </ModuleState>
        ) : (
          events.map((currentEvent) => (
            <div className='event-item' key={currentEvent._id}>
              <div>
                <div className='event-item-meta'>
                  <div className='event-item-meta'>
                  <time dateTime={currentEvent.date}>{formatEventDate(currentEvent.date, timeZone)}</time>
                  <span className='event-duration-chip'>{formatEventDuration(currentEvent.durationMinutes ?? 60)}</span>
                </div>
                </div>
                <h3>{currentEvent.title}</h3>
                {currentEvent.description && <p>{currentEvent.description}</p>}
              </div>
              <div className='event-actions'>
                <button
                  className='event-edit'
                  type='button'
                  onClick={() => openEditEvent(currentEvent)}
                >
                  <Pencil size={15} /> Редагувати
                </button>
                <button
                  className='event-delete'
                  type='button'
                  onClick={() => handleDeleteEvent(currentEvent._id)}
                >
                  <Trash2 size={15} /> Видалити
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <section className='trash-panel'>
        <div className='trash-panel-heading'>
          <div>
            <h3>
              <Trash2 size={16} /> Кошик подій
            </h3>
            <p>{trashEvents.length} у кошику</p>
          </div>
          <button
            className={
              confirmDeleteAllAction === 'event-trash'
                ? 'ghost-danger-button bulk-delete-button bulk-delete-button-confirm'
                : 'ghost-danger-button bulk-delete-button'
            }
            type='button'
            disabled={trashEvents.length === 0}
            onClick={handleEmptyEventTrash}
          >
            {confirmDeleteAllAction === 'event-trash' ? 'Натисніть ще раз' : 'Видалити всі'}
          </button>
        </div>

        {isTrashLoading ? (
          <ModuleState tone='loading'>Завантажуємо кошик...</ModuleState>
        ) : trashEvents.length === 0 ? (
          <ModuleState>Кошик подій порожній.</ModuleState>
        ) : (
          <div className='trash-list'>
            {trashEvents.map((currentEvent) => (
              <div className='trash-item' key={currentEvent._id}>
                <div>
                  <strong>{currentEvent.title}</strong>
                  <span>{formatEventDate(currentEvent.date, timeZone)}</span>
                </div>
                <div className='trash-actions'>
                  <button type='button' onClick={() => handleRestoreEvent(currentEvent._id)}>
                    <RotateCcw size={14} /> Відновити
                  </button>
                  <button
                    className='ghost-danger-button'
                    type='button'
                    onClick={() => handlePermanentlyDeleteEvent(currentEvent._id)}
                  >
                    <Trash2 size={14} /> Видалити остаточно
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {editEvent && (
        <div
          className='dashboard-modal-overlay'
          role='presentation'
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeEditEvent();
            }
          }}
        >
          <section className='dashboard-modal' role='dialog' aria-modal='true'>
            <div className='dashboard-modal-header'>
              <div>
                <h2>Редагувати подію</h2>
                <p>{'\u041e\u043d\u043e\u0432\u0456\u0442\u044c \u043d\u0430\u0437\u0432\u0443, \u0434\u0430\u0442\u0443, \u0442\u0440\u0438\u0432\u0430\u043b\u0456\u0441\u0442\u044c \u0430\u0431\u043e \u043e\u043f\u0438\u0441 \u043f\u043e\u0434\u0456\u0457.'}</p>
              </div>
              <button
                className='modal-close-button'
                type='button'
                aria-label='Закрити'
                onClick={closeEditEvent}
              >
                <X size={18} />
              </button>
            </div>

            <form className='modal-edit-form' onSubmit={handleUpdateEvent}>
              <input
                type='text'
                value={editTitle}
                onChange={(event) => setEditTitle(event.target.value)}
                placeholder='Назва події'
              />
              <div className='event-form-row'>
                <label className='event-form-field'>{'\u0414\u0430\u0442\u0430 \u0442\u0430 \u0447\u0430\u0441'}
                  <input type='datetime-local' value={editDate} onChange={(event) => setEditDate(event.target.value)} required />
                </label>
                <label className='event-form-field'>{'\u0422\u0440\u0438\u0432\u0430\u043b\u0456\u0441\u0442\u044c'}
                  <div className='event-duration-input'>
                    <input type='number' min='1' step='1' value={editDurationMinutes} onChange={(event) => setEditDurationMinutes(event.target.value)} required />
                    <span>{'\u0445\u0432'}</span>
                  </div>
                </label>
              </div>
              <textarea
                value={editDescription}
                onChange={(event) => setEditDescription(event.target.value)}
                placeholder='Опис'
                rows='3'
              />
              <div className='dashboard-modal-footer'>
                <button className='secondary-button' type='button' onClick={closeEditEvent}>
                  Скасувати
                </button>
                <button
                  className='add-generated-tasks'
                  type='submit'
                  disabled={!editTitle.trim() || !editDate}
                >
                  Зберегти
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </article>
  );
};

export default EventsModule;
