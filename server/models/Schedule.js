import mongoose from 'mongoose';

const scheduleEntrySchema = new mongoose.Schema({
  taskId: { type: mongoose.Schema.Types.ObjectId, ref: 'Task' },
  taskUpdatedAt: { type: Date, default: null },
  title: { type: String, required: true },
  status: { type: String, enum: ['planned', 'in_progress', 'completed', 'cancelled', 'unscheduled'], default: 'planned' },
  plannedStart: { type: Date, default: null },
  plannedEnd: { type: Date, default: null },
  durationMinutes: { type: Number, default: null },
  deadline: { type: Date, default: null },
  rating: { type: Number, default: null },
  scoreComponents: { type: mongoose.Schema.Types.Mixed, default: null },
  reason: { type: String, default: null },
  actualStart: { type: Date, default: null },
  actualEnd: { type: Date, default: null },
  actualDurationMinutes: { type: Number, default: null },
}, { _id: false });

const fixedEventSnapshotSchema = new mongoose.Schema({
  eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
  title: { type: String, required: true },
  start: { type: Date, required: true },
  end: { type: Date, required: true },
}, { _id: false });

const revisionSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  trigger: { type: String, required: true },
  affectedTaskIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Task' }],
}, { _id: false });

const scheduleSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dateKey: { type: String, required: true },
  timeZone: { type: String, required: true },
  workingDays: { type: [Number], required: true },
  workingHours: {
    startTime: { type: String, required: true },
    endTime: { type: String, required: true },
  },
  entries: { type: [scheduleEntrySchema], default: [] },
  fixedEvents: { type: [fixedEventSnapshotSchema], default: [] },
  revisions: { type: [revisionSchema], default: [] },
  availableMinutes: { type: Number, default: 0 },
  scheduledMinutes: { type: Number, default: 0 },
  objectiveValue: { type: Number, default: 0 },
}, { timestamps: true });

scheduleSchema.index({ user: 1, dateKey: 1 }, { unique: true });

export default mongoose.model('Schedule', scheduleSchema);
