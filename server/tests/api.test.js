import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { createServer } from 'node:http';
import app from '../app.js';
import User from '../models/User.js';
import Task from '../models/Task.js';
import Event from '../models/Event.js';

test('API isolates task/event data by authenticated user and supplies legacy event duration', async (t) => {
  const testUri = process.env.MONGO_TEST_URI;
  if (!testUri) return t.skip('MONGO_TEST_URI is not set; integration tests were safely skipped.');
  if (process.env.MONGO_URI && testUri === process.env.MONGO_URI) {
    return t.skip('MONGO_TEST_URI matches MONGO_URI; refusing to use the configured primary database.');
  }

  try {
    await mongoose.connect(testUri, { serverSelectionTimeoutMS: 2500 });
  } catch (error) {
    await mongoose.disconnect().catch(() => {});
    return t.skip(`Test database is unavailable; integration tests were safely skipped (${error.message}).`);
  }

  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'dailyflow-isolated-api-test-secret';
  const server = createServer(app);
  let owner;
  let other;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const unique = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    [owner, other] = await User.create([
      { name: 'Owner', email: `owner-${unique}@test.invalid`, password: 'hash' },
      { name: 'Other', email: `other-${unique}@test.invalid`, password: 'hash' },
    ]);
    const ownTask = await Task.create({ title: 'Visible task', user: owner._id });
    const foreignTask = await Task.create({ title: 'Private task', user: other._id });
    const ownEvent = await Event.create({ title: 'Visible event', date: new Date(), user: owner._id });
    const foreignEvent = await Event.create({ title: 'Private event', date: new Date(), user: other._id });
    const legacyEventId = new mongoose.Types.ObjectId();
    await Event.collection.insertOne({
      _id: legacyEventId,
      title: 'Legacy event',
      date: new Date(),
      user: owner._id,
      deletedAt: null,
      createdAt: new Date(),
    });

    const token = jwt.sign({ id: owner._id }, process.env.JWT_SECRET);
    const request = (path, options = {}) => fetch(`${baseUrl}${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    });
    const tasksResponse = await request('/api/tasks');
    const tasks = await tasksResponse.json();
    assert.equal(tasksResponse.status, 200);
    assert.deepEqual(tasks.map((item) => item._id), [String(ownTask._id)]);

    const eventsResponse = await request('/api/events');
    const events = await eventsResponse.json();
    assert.equal(eventsResponse.status, 200);
    assert.equal(events.some((item) => item._id === String(foreignEvent._id)), false);
    assert.equal(events.find((item) => item._id === String(legacyEventId)).durationMinutes, 60);

    const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date()).map(({ type, value }) => [type, value]));
    const scheduleResponse = await request('/api/schedules/generate', {
      method: 'POST', body: JSON.stringify({ date: `${dateParts.year}-${dateParts.month}-${dateParts.day}` }),
    });
    const schedulePayload = await scheduleResponse.json();
    assert.equal(scheduleResponse.status, 200);
    assert.equal(schedulePayload.schedule.timeZone, 'Europe/Kyiv');
    assert.ok(schedulePayload.schedule.unscheduled.some((item) => item.taskId === String(ownTask._id)));
    assert.equal(schedulePayload.schedule.unscheduled.some((item) => item.taskId === String(foreignTask._id)), false);
    assert.equal(schedulePayload.fixedEvents.some((item) => item._id === String(foreignEvent._id)), false);
    assert.equal(schedulePayload.fixedEvents.find((item) => item._id === String(legacyEventId)).durationMinutes, 60);

    const explanationResponse = await request('/api/ai/explain-schedule', {
      method: 'POST', body: JSON.stringify({ date: `${dateParts.year}-${dateParts.month}-${dateParts.day}` }),
    });
    const explanationPayload = await explanationResponse.json();
    assert.equal(explanationResponse.status, 200);
    assert.equal(typeof explanationPayload.summary, 'string');
    assert.equal(Array.isArray(explanationPayload.recommendations), true);
    assert.equal(JSON.stringify(explanationPayload).includes('Private task'), false);

    const taskUpdate = await request(`/api/tasks/${foreignTask._id}`, { method: 'PUT', body: JSON.stringify({ title: 'Stolen' }) });
    const taskDelete = await request(`/api/tasks/${foreignTask._id}`, { method: 'DELETE' });
    const eventUpdate = await request(`/api/events/${foreignEvent._id}`, { method: 'PUT', body: JSON.stringify({ title: 'Stolen' }) });
    const eventDelete = await request(`/api/events/${foreignEvent._id}`, { method: 'DELETE' });
    assert.equal(taskUpdate.status, 404);
    assert.equal(taskDelete.status, 404);
    assert.equal(eventUpdate.status, 404);
    assert.equal(eventDelete.status, 404);
    assert.equal((await Task.findById(foreignTask._id)).title, 'Private task');
    assert.equal((await Event.findById(foreignEvent._id)).title, 'Private event');
    assert.ok(await Task.findById(ownTask._id));
    assert.ok(await Event.findById(ownEvent._id));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (owner?._id || other?._id) {
      const ids = [owner?._id, other?._id].filter(Boolean);
      await Promise.all([
        Task.deleteMany({ user: { $in: ids } }),
        Event.deleteMany({ user: { $in: ids } }),
        User.deleteMany({ _id: { $in: ids } }),
      ]);
    }
    await mongoose.disconnect();
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  }
});
