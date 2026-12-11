import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadUser, requireUser } from './auth.js';
import { HttpError } from './http.js';
import authRoutes from './routes/auth.js';
import imageRoutes from './routes/images.js';
import gameRoutes from './routes/games.js';
import boardRoutes from './routes/board.js';
import memberRoutes from './routes/members.js';
import challengeRoutes from './routes/challenges.js';
import { gameCatches, catches } from './routes/catches.js';
import { gameSpecies, species } from './routes/species.js';
import { gameTrips, trips } from './routes/trips.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // behind a reverse proxy / tunnel, so secure cookies work
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  const api = express.Router();
  api.use(loadUser);
  api.use('/auth', authRoutes);
  api.use(requireUser);                         // everything below needs a login
  api.use('/images', imageRoutes);
  api.use('/games/:id/board', boardRoutes);
  api.use('/games/:id/catches', gameCatches);
  api.use('/games/:id/members', memberRoutes);
  api.use('/games/:id/trips', gameTrips);
  api.use('/games/:id', gameSpecies);
  api.use('/games', gameRoutes);
  api.use('/catches', catches);
  api.use('/', challengeRoutes);
  api.use('/', species);
  api.use('/', trips);
  api.use((_req, _res, next) => next(new HttpError(404, 'No such API route.')));
  app.use('/api', api);

  // The old (Supabase) version used .html pages, and phones that installed it
  // still open home.html. Send those addresses to the matching new routes.
  const OLD_PAGES = {
    'index.html': '/', 'login.html': '/login', 'signup.html': '/signup',
    'home.html': '/home', 'create-game.html': '/create', 'join-games.html': '/join',
    'profile.html': '/profile',
  };
  app.get('/:page.html', (req, res) => res.redirect(301, OLD_PAGES[`${req.params.page}.html`] || '/home'));

  // In production Express also serves the built React app. Every non-API
  // path gets index.html so React Router can handle it.
  const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');
  if (existsSync(dist)) {
    app.use(express.static(dist, { index: false }));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
  }

  // Errors always come back as JSON: { error: "message" }
  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Images must be under 8 MB.' : err.message;
      return res.status(400).json({ error: msg });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
    if (err.code === '22P02') return res.status(400).json({ error: 'Invalid value.' });
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server.' : err.message });
  });

  return app;
}
