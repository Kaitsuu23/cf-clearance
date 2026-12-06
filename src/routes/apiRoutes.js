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

const router = Router();

router.post('/waf-session',  validateBypassRequest, handleWafSession);
router.post('/source',       validateBypassRequest, handleSource);
router.post('/fetch',        validateBypassFetch,   handleFetch);
router.delete('/session',    validateBypassRequest, handleInvalidateSession);
router.get('/status',        handleStatus);
router.get('/health',        getHealth);

export default router;
