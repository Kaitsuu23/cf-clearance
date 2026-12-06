import { Router } from 'express';
import { getHealth } from '../controllers/healthController.js';
import { getDocs, getHome, getInfo } from '../controllers/scrapeController.js';
import {
  handleCreateTask,
  handleGetResult,
  handleSolveSource,
  handleSolveWafSession
} from '../controllers/solverController.js';
import {
  validateCreateTask,
  validateGetResult,
  validateScrapeQuery,
  validateSource,
  validateTestSession,
  validateWafSession
} from '../utils/validator.js';
import { handleTestSession } from '../controllers/sessionTestController.js';

const router = Router();

router.get('/home', validateScrapeQuery, getHome);
router.get('/docs', validateScrapeQuery, getDocs);
router.get('/info', validateScrapeQuery, getInfo);

// Upstream solver API proxies
router.post('/solver/createTask', validateCreateTask, handleCreateTask);
router.post('/solver/getResult', validateGetResult, handleGetResult);
router.post('/solver/waf-session', validateWafSession, handleSolveWafSession);
router.post('/solver/source', validateSource, handleSolveSource);
router.post('/test-session', validateTestSession, handleTestSession);

router.get('/health', getHealth);

export default router;
