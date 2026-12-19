import { Router } from 'express';
import {
  generateDailySummary,
  explainSchedule,
  generateNextAction,
  generateTasks,
  runAssistantCommand
} from '../controllers/aiController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

router.use(protect);

router.post('/generate-tasks', generateTasks);
router.post('/daily-summary', generateDailySummary);
router.post('/explain-schedule', explainSchedule);
router.post('/next-action', generateNextAction);
router.post('/command', runAssistantCommand);

export default router;
