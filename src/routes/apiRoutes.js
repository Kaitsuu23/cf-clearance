import { Router } from 'express';
import { getHealth } from '../controllers/healthController.js';
import {
  handleFetch,
  handleInvalidateSession,
  handleSource,
  handleStatus,
  handleWafSession,
} from '../controllers/bypassController.js';
import {
  validateBypassFetch,
  validateBypassRequest,
} from '../utils/validator.js';
import { bypassRateLimiter } from '../middlewares/rateLimiter.js';

const router = Router();

// Browser bypass — rate limit ketat (spawn browser, ~15-20 detik per request)
router.post('/waf-session',  bypassRateLimiter, validateBypassRequest, handleWafSession);
router.post('/source',       bypassRateLimiter, validateBypassRequest, handleSource);

// Fetch via CycleTLS — rate limit umum (ringan, pakai cache)
router.post('/fetch',        validateBypassFetch,   handleFetch);
router.delete('/session',    validateBypassRequest, handleInvalidateSession);
router.get('/status',        handleStatus);
router.get('/health',        getHealth);

export default router;
