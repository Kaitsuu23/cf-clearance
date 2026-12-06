import { createTask, getResult, solveSource, solveWafSession } from '../services/solverService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

export const handleCreateTask = asyncHandler(async (req, res) => {
  const body = await createTask(req.body);
  return sendSuccess(res, body);
});

export const handleGetResult = asyncHandler(async (req, res) => {
  const body = await getResult(req.body.jobId);
  return sendSuccess(res, body);
});

export const handleSolveWafSession = asyncHandler(async (req, res) => {
  const body = await solveWafSession(req.body.url);
  return sendSuccess(res, body);
});

export const handleSolveSource = asyncHandler(async (req, res) => {
  const body = await solveSource(req.body.url);
  return sendSuccess(res, body);
});
