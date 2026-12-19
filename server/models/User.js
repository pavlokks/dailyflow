import mongoose from 'mongoose';

const workingHoursSchema = new mongoose.Schema({
  startTime: { type: String, default: '09:00', match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  endTime: {
    type: String,
    default: '18:00',
    match: /^([01]\d|2[0-3]):[0-5]\d$/,
    validate: { validator(value) { return !this.startTime || value > this.startTime; }, message: 'End time must be later than start time.' }
  }
}, { _id: false });

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    required: true
  },
  city: {
    type: String,
    trim: true,
    default: ''
  },
  timezone: { type: String, default: 'Europe/Kyiv', validate: (value) => {
    try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
  } },
  workingHours: { type: workingHoursSchema, default: () => ({}) },
  workingDays: { type: [Number], default: [1, 2, 3, 4, 5], validate: (days) => days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

const User = mongoose.model('User', userSchema);

export default User;
