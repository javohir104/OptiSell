import { Router } from 'express';
import * as profileService from '../services/profile.service.js';
import { validate } from '../middleware/validate.js';
import { loginLimiter } from '../middleware/rateLimiters.js';
import { sendSuccess } from '../utils/response.js';
import { checkReferralActivation } from '../services/bonus.service.js';
import { changePasswordBody, shopSlugBody, shopSlugQuery, updateProfileBody } from '../validators/profile.validators.js';
import { ownerOnly } from '../middleware/auth.js';
import { checkSlug, clearSlug, setSlug } from '../services/slug.service.js';

const router = Router();

router.get('/', (req, res) => sendSuccess(res, { user: req.profile }));

router.patch('/', validate({ body: updateProfileBody }), async (req, res) => {
  const user = await profileService.updateProfile(req.actor.id, req.valid.body);
  checkReferralActivation(req.actor.id);
  sendSuccess(res, { user });
});

// Same limiter as login: failed attempts slow down guessing the current password.
router.post('/password', loginLimiter, validate({ body: changePasswordBody }), async (req, res) => {
  sendSuccess(res, await profileService.changePassword(req.actor.id, req.valid.body));
});

// Shop address <slug>.optisell.uz: check while typing, then save. Only the owner changes it.
router.get('/shop-slug/check', ownerOnly, validate({ query: shopSlugQuery }), (req, res) => {
  sendSuccess(res, checkSlug(req.valid.query.slug, req.user.id));
});
router.put('/shop-slug', ownerOnly, validate({ body: shopSlugBody }), (req, res) => {
  sendSuccess(res, setSlug(req.user.id, req.valid.body.slug));
});
router.delete('/shop-slug', ownerOnly, (req, res) => sendSuccess(res, clearSlug(req.user.id)));

export default router;
