import { Router } from 'express';
import { generateSchedule } from '../controllers/scheduleController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

router.use(protect);
router.post('/generate', generateSchedule);

export default router;
