import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import User from '../models/User.js';

const createToken = (userId) => {
  const jwtSecret = process.env.JWT_SECRET;

  if (!jwtSecret) {
    throw new Error('JWT_SECRET невизначений');
  }

  return jwt.sign({ id: userId }, jwtSecret, {
    expiresIn: '7d',
  });
};

const toUserResponse = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  city: user.city,
  timezone: user.timezone || 'Europe/Kyiv',
  workingHours: user.workingHours || { startTime: '09:00', endTime: '18:00' },
  workingDays: user.workingDays || [1, 2, 3, 4, 5],
  createdAt: user.createdAt,
});

export const registerUser = async (req, res) => {
  try {
    const { name, email, password, city } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        message: "Ім'я, емейл і пароль необхідні",
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const existingUser = await User.findOne({ email: normalizedEmail });

    if (existingUser) {
      return res.status(409).json({
        message: 'Такий користувач вже є у системі',
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const user = await User.create({
      name,
      email: normalizedEmail,
      password: hashedPassword,
      city,
    });

    const token = createToken(user._id);

    return res.status(201).json({
      token,
      user: toUserResponse(user),
    });
  } catch (error) {
    return res.status(500).json({
      message: 'Реєстрація неуспішна',
      error: error.message,
    });
  }
};

export const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        message: 'Емейл і пароль необхідні',
      });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail });

    if (!user) {
      return res.status(401).json({
        message: 'Невірний емейл або пароль',
      });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      return res.status(401).json({
        message: 'Невірний емейл або пароль',
      });
    }

    const token = createToken(user._id);

    return res.json({
      token,
      user: toUserResponse(user),
    });
  } catch (error) {
    return res.status(500).json({
      message: 'Авторизація неуспішна',
      error: error.message,
    });
  }
};

export const getCurrentUser = (req, res) => {
  return res.json({
    user: toUserResponse(req.user),
  });
};

export const updateCurrentUser = async (req, res) => {
  try {
    const { city, timezone, workingHours, workingDays } = req.body;
    if (city === undefined && timezone === undefined && workingHours === undefined && workingDays === undefined) {
      return res.status(400).json({ message: 'At least one profile field is required.' });
    }
    if (city !== undefined) {
      if (typeof city !== 'string') return res.status(400).json({ message: 'City must be a string.' });
      req.user.city = city.trim();
    }
    if (timezone !== undefined) {
      if (typeof timezone !== 'string' || !timezone.trim()) return res.status(400).json({ message: 'Timezone is required.' });
      try { new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(); } catch { return res.status(400).json({ message: 'Timezone must be a valid IANA timezone.' }); }
      req.user.timezone = timezone;
    }
    if (workingHours !== undefined) {
      const pattern = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (!workingHours || typeof workingHours !== 'object' || !pattern.test(workingHours.startTime || '') || !pattern.test(workingHours.endTime || '') || workingHours.startTime >= workingHours.endTime) {
        return res.status(400).json({ message: 'Working hours must be a valid increasing HH:mm interval.' });
      }
      req.user.workingHours = { startTime: workingHours.startTime, endTime: workingHours.endTime };
    }
    if (workingDays !== undefined) {
      if (!Array.isArray(workingDays) || !workingDays.every((day) => Number.isInteger(day) && day >= 1 && day <= 7) || new Set(workingDays).size !== workingDays.length) {
        return res.status(400).json({ message: 'Working days must be unique integers from 1 to 7.' });
      }
      req.user.workingDays = workingDays;
    }
    const updatedUser = await req.user.save();
    return res.json({ user: toUserResponse(updatedUser) });
  } catch (error) {
    return res.status(500).json({ message: 'Profile update failed.', error: error.message });
  }
};
