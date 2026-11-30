import { Router } from 'express';
import { addDemoProducts, demoStatus, removeDemoProducts } from '../services/onboarding.service.js';
import { sendSuccess } from '../utils/response.js';

// Mounted behind requireAuth + ownerOnly.
const router = Router();

router.get('/demo', (req, res) => sendSuccess(res, demoStatus(req.user.id)));
router.post('/demo', async (req, res) => sendSuccess(res, await addDemoProducts(req.user.id), { status: 201 }));
router.delete('/demo', async (req, res) => sendSuccess(res, await removeDemoProducts(req.user.id)));

export default router;
