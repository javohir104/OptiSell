import { Router } from 'express';
import cors from 'cors';
import { z } from 'zod';
import { publicShop } from '../services/shop.service.js';
import { validate } from '../middleware/validate.js';
import { sendSuccess } from '../utils/response.js';

/**
 * Public, read-only API (no sign-in). Used by shop pages on <slug>.optisell.uz and anyone who
 * links to a shop, so any origin may read it (no cookies / credentials are involved).
 */
const router = Router();
router.use(cors({ origin: '*', credentials: false, methods: ['GET', 'HEAD', 'OPTIONS'] }));

const slugParams = z.strictObject({ slug: z.string().trim().toLowerCase().max(64) });

router.get('/shops/:slug', validate({ params: slugParams }), (req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  sendSuccess(res, publicShop(req.valid.params.slug));
});

export default router;
