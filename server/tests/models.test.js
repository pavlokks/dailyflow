import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Task from '../models/Task.js';
import Event from '../models/Event.js';
import User from '../models/User.js';

const userId = new mongoose.Types.ObjectId();
const task = (fields = {}) => new Task({ title: 'Test task', user: userId, ...fields });
const event = (fields = {}) => new Event({ title: 'Test event', date: new Date(), user: userId, ...fields });
const user = (fields = {}) => new User({ name: 'Test', email: 'test@example.test', password: 'hashed', ...fields });

test('Task accepts supported priorities and rejects unknown values', () => {
  for (const priority of ['low', 'medium', 'high']) assert.equal(task({ priority }).validateSync(), undefined);
  assert.ok(task({ priority: 'urgent' }).validateSync().errors.priority);
});

test('Task estimated duration is optional but must be a positive integer', () => {
  assert.equal(task().validateSync(), undefined);
  for (const value of [0, -5, 1.5]) assert.ok(task({ estimatedDurationMinutes: value }).validateSync().errors.estimatedDurationMinutes);
  assert.equal(task({ estimatedDurationMinutes: 30 }).validateSync(), undefined);
});

test('Task importance defaults to 3 and is an integer from 1 through 5', () => {
  assert.equal(task().importance, 3);
  for (const value of [0, 6, 2.5]) assert.ok(task({ importance: value }).validateSync().errors.importance);
  assert.equal(task({ importance: 5 }).validateSync(), undefined);
});

test('Task preferred time window is optional and validates shape, clock values, and ordering', () => {
  assert.equal(task().validateSync(), undefined);
  assert.equal(task({ preferredTimeWindow: { startTime: '09:00', endTime: '12:00' } }).validateSync(), undefined);
  for (const value of [
    { startTime: '09:00' },
    { startTime: '25:00', endTime: '26:00' },
    { startTime: '12:00', endTime: '09:00' },
  ]) assert.ok(task({ preferredTimeWindow: value }).validateSync());
});

test('Event duration defaults to 60 and must be a positive integer', () => {
  assert.equal(event().durationMinutes, 60);
  for (const value of [0, -1, 2.5]) assert.ok(event({ durationMinutes: value }).validateSync().errors.durationMinutes);
  assert.equal(event({ durationMinutes: 90 }).validateSync(), undefined);
});

test('User availability defaults and validates timezone, working hours, and working days', () => {
  const defaults = user();
  assert.equal(defaults.timezone, 'Europe/Kyiv');
  assert.deepEqual(defaults.workingHours.toObject(), { startTime: '09:00', endTime: '18:00' });
  assert.deepEqual(defaults.workingDays, [1, 2, 3, 4, 5]);
  assert.equal(defaults.validateSync(), undefined);
  assert.ok(user({ timezone: 'Mars/Olympus' }).validateSync().errors.timezone);
  assert.ok(user({ workingHours: { startTime: '18:00', endTime: '09:00' } }).validateSync());
  assert.ok(user({ workingHours: { startTime: '9am', endTime: '18:00' } }).validateSync());
  assert.ok(user({ workingDays: [1, 8] }).validateSync().errors.workingDays);
});
