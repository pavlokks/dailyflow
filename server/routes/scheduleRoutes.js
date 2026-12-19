import { Router } from 'express';
import { generateSchedule, getSchedule, reschedule } from '../controllers/scheduleController.js';
import { protect } from '../middleware/authMiddleware.js';

const router = Router();

router.use(protect);
router.post('/generate', generateSchedule);
router.post('/reschedule', reschedule);
router.get('/:date', getSchedule);

export default router;
