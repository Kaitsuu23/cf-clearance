import cors from 'cors';
import express from 'express';
import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import { apiRateLimiter } from './middlewares/rateLimiter.js';
import { requestLogger } from './middlewares/requestLogger.js';
import apiRoutes from './routes/apiRoutes.js';

const app = express();

// Trust reverse proxy headers when deployed behind Nginx / Cloudflare on a VPS
app.set('trust proxy', 1);

// Static test website
app.use(express.static('public'));

app.use(
  cors({
    origin: env.corsOrigin === '*' ? '*' : env.corsOrigin.split(',').map((o) => o.trim()),
    methods: ['GET', 'POST']
  })
);
app.use(express.json());
app.use(requestLogger);
app.use('/api', apiRateLimiter);

app.use('/api', apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
