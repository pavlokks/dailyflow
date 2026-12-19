import mongoose from 'mongoose';

const preferredTimeWindowSchema = new mongoose.Schema({
  startTime: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  endTime: {
    type: String,
    required: true,
    match: /^([01]\d|2[0-3]):[0-5]\d$/,
    validate: { validator(value) { return !this.startTime || value > this.startTime; }, message: 'End time must be later than start time.' }
  }
}, { _id: false });

const taskSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    default: '',
    trim: true
  },
  priority: {
    type: String,
    enum: ['low', 'medium', 'high'],
    default: 'medium'
  },
  estimatedDurationMinutes: {
    type: Number,
    min: 1,
    validate: { validator: Number.isInteger, message: 'Тривалість має бути цілим числом хвилин' }
  },
  importance: { type: Number, min: 1, max: 5, default: 3, validate: Number.isInteger },
  preferredTimeWindow: { type: preferredTimeWindowSchema, default: undefined },
  deadline: {
    type: Date,
    default: null
  },
  completed: {
    type: Boolean,
    default: false
  },
  position: {
    type: Number,
    default: 0
  },
  deletedAt: {
    type: Date,
    default: null
  },
  project: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    default: null
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

const Task = mongoose.model('Task', taskSchema);

export default Task;
