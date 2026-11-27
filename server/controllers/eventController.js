import Event from '../models/Event.js';
import { parseUserDateTime } from '../utils/zonedDateTime.js';

export const createEvent = async (req, res) => {
  try {
    const { title, description, date, durationMinutes = 60 } = req.body;

    if (!title) {
      return res.status(400).json({
        message: 'Назва події необхідна',
      });
    }

    if (!Number.isInteger(Number(durationMinutes)) || Number(durationMinutes) < 1) return res.status(400).json({ message: 'Duration must be a positive integer number of minutes.' });

    if (!date) {
      return res.status(400).json({
        message: 'Дата події необхідна',
      });
    }

    let eventDate;
    try { eventDate = parseUserDateTime(date, req.user.timezone || 'Europe/Kyiv'); }
    catch (error) { return res.status(400).json({ message: error.message }); }

    const event = await Event.create({
      title,
      description,
      date: eventDate,
      durationMinutes: Number(durationMinutes),
      user: req.user._id,
    });

    return res.status(201).json(event);
  } catch (error) {
    return res.status(500).json({
      message: 'Неуспішне створення події',
      error: error.message,
    });
  }
};

export const getUserEvents = async (req, res) => {
  try {
    const showTrash = req.query.trash === 'true';
    const events = await Event.find({
      user: req.user._id,
      deletedAt: showTrash ? { $ne: null } : null,
    }).sort({ date: 1 }).lean();

    return res.json(events.map((event) => ({ ...event, durationMinutes: Number.isInteger(event.durationMinutes) && event.durationMinutes > 0 ? event.durationMinutes : 60 })));
  } catch (error) {
    return res.status(500).json({
      message: 'Неуспішне отримання подій',
      error: error.message,
    });
  }
};

export const updateEvent = async (req, res) => {
  try {
    const { title, description, date, durationMinutes } = req.body;

    const event = await Event.findOne({
      _id: req.params.id,
      user: req.user._id,
      deletedAt: null,
    });

    if (!event) {
      return res.status(404).json({
        message: 'Подія не знайдена',
      });
    }

    if (durationMinutes !== undefined && (!Number.isInteger(Number(durationMinutes)) || Number(durationMinutes) < 1)) return res.status(400).json({ message: 'Duration must be a positive integer number of minutes.' });

    if (durationMinutes !== undefined) event.durationMinutes = Number(durationMinutes);
    if (title !== undefined) {
      event.title = title;
    }

    if (description !== undefined) {
      event.description = description;
    }

    if (date !== undefined) {
      try { event.date = parseUserDateTime(date, req.user.timezone || 'Europe/Kyiv'); }
      catch (error) { return res.status(400).json({ message: error.message }); }
    }

    const updatedEvent = await event.save();

    return res.json(updatedEvent);
  } catch (error) {
    return res.status(500).json({
      message: 'Оновлення події неуспішне',
      error: error.message,
    });
  }
};

export const deleteEvent = async (req, res) => {
  try {
    const event = await Event.findOne({
      _id: req.params.id,
      user: req.user._id,
      deletedAt: null,
    });

    if (!event) {
      return res.status(404).json({
        message: 'Подія не знайдена',
      });
    }

    event.deletedAt = new Date();
    await event.save();

    return res.json({
      message: 'Подія переміщена у кошик',
    });
  } catch (error) {
    return res.status(500).json({
      message: 'Видалення події неуспішне',
      error: error.message,
    });
  }
};

export const restoreEvent = async (req, res) => {
  try {
    const event = await Event.findOne({
      _id: req.params.id,
      user: req.user._id,
      deletedAt: { $ne: null },
    });

    if (!event) {
      return res.status(404).json({
        message: 'Подія не знайдена',
      });
    }

    event.deletedAt = null;
    const restoredEvent = await event.save();

    return res.json(restoredEvent);
  } catch (error) {
    return res.status(500).json({
      message: 'Відновлення події неуспішне',
      error: error.message,
    });
  }
};

export const permanentlyDeleteEvent = async (req, res) => {
  try {
    const event = await Event.findOneAndDelete({
      _id: req.params.id,
      user: req.user._id,
      deletedAt: { $ne: null },
    });

    if (!event) {
      return res.status(404).json({
        message: 'Подія не знайдена',
      });
    }

    return res.json({
      message: 'Подія видалена остаточно',
    });
  } catch (error) {
    return res.status(500).json({
      message: 'Видалення остаточно неуспішне',
      error: error.message,
    });
  }
};

export const emptyEventTrash = async (req, res) => {
  try {
    await Event.deleteMany({
      user: req.user._id,
      deletedAt: { $ne: null },
    });

    return res.json({
      message: 'Кошик подій порожній',
    });
  } catch (error) {
    return res.status(500).json({
      message: 'Видалення подій з кошика неуспішне',
      error: error.message,
    });
  }
};
