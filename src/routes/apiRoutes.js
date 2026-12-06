import { Router } from 'express';
import { getHealth } from '../controllers/healthController.js';
import {
  handleFetch,
  handleSource,
  handleStatus,
  handleWafSession,
} from '../controllers/bypassController.js';
import {
  validateBypassFetch,
  validateBypassRequest,
} from '../utils/validator.js';

const router = Router();

// Bypass endpoints — semua jalan lokal via puppeteer-real-browser + cycletls
router.post('/waf-session', validateBypassRequest, handleWafSession);
router.post('/source',      validateBypassRequest, handleSource);
router.post('/fetch',       validateBypassFetch,   handleFetch);
router.get('/status',       handleStatus);
router.get('/health',       getHealth);

export default router;
