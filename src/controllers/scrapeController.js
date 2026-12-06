import { getDocsData, getHomeData, getInfoData } from '../services/scraperService.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { sendSuccess } from '../utils/response.js';

export const getHome = asyncHandler(async (req, res) => {
  const data = await getHomeData(req.shouldRefreshCache);
  return sendSuccess(res, data);
});

export const getDocs = asyncHandler(async (req, res) => {
  const data = await getDocsData(req.shouldRefreshCache);
  return sendSuccess(res, data);
});

export const getInfo = asyncHandler(async (req, res) => {
  const data = await getInfoData(req.shouldRefreshCache);
  return sendSuccess(res, data);
});
