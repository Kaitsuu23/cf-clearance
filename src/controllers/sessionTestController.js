import { testWafSession } from '../services/sessionTestService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

export const handleTestSession = asyncHandler(async (req, res) => {
  const body = await testWafSession(req.body);
  return sendSuccess(res, body);
});
