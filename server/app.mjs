/**
 * Aplicación HTTP: sirve el front compilado y expone la API que habla con el
 * proveedor. La clave vive solo aquí, en el servidor.
 */
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

import { readConfig, isProviderConfigured, APP_VERSION } from './config.mjs';
import { createLimiter } from './rateLimit.mjs';
import { createCompletion, UpstreamError } from './provider.mjs';
import {
  ANALYSIS_TYPES,
  MAX_DECISION,
  MAX_LENS,
  buildMessages,
  assertPayload,
  unwrapJson,
} from './analysis.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Sesión que se reenvía al proveedor en `x-opencode-session` (la exige OpenCode
 * Go para enrutar y cachear). Prefiere la del navegador; si no llega o es rara,
 * deriva una estable por IP. Se sanea a [A-Za-z0-9-] y 8-64 caracteres para no
 * convertir la cabecera en un canal de datos.
 */
function resolveSessionId(req) {
  const raw = req.get('x-tiebreaker-session') || '';
  const sanitized = raw.replace(/[^A-Za-z0-9-]/g, '').slice(0, 64);
  if (sanitized.length >= 8) return sanitized;

  const ip = req.ip || 'anon';
  let hash = 5381;
  for (let i = 0; i < ip.length; i += 1) hash = ((hash << 5) + hash + ip.charCodeAt(i)) >>> 0;
  return `ip-${hash.toString(36)}`;
}

function fail(res, status, error, code) {
  return res.status(status).json({ error, code });
}

export function createApp(config = readConfig()) {
  const app = express();
  const limiter = createLimiter({
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.max,
    dailyLimit: config.dailyLimit,
  });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json({ limit: '32kb' }));

  /* ------------------------------------------------------------------ health */

  app.get('/api/health', (req, res) => {
    res.json({
      ok: true,
      ready: isProviderConfigured(config),
      provider: 'opencode',
      model: config.model,
      version: APP_VERSION,
      limits: { windowMinutes: Math.round(config.rateLimit.windowMs / 60000), perWindow: config.rateLimit.max },
    });
  });

  /* ----------------------------------------------------------------- analyze */

  app.post('/api/analyze', async (req, res) => {
    const started = Date.now();
    const body = req.body ?? {};

    const analysisType = body.analysisType;
    const decision = typeof body.decision === 'string' ? body.decision.trim() : '';
    const lens = typeof body.lens === 'string' ? body.lens.trim() : '';

    if (!ANALYSIS_TYPES.includes(analysisType)) {
      return fail(res, 400, 'Método de análisis desconocido.', 'BAD_METHOD');
    }
    if (!decision) {
      return fail(res, 400, 'Escribe tu dilema antes de pedir la lectura.', 'EMPTY_DECISION');
    }
    if (decision.length > MAX_DECISION) {
      return fail(
        res,
        400,
        `El dilema no puede pasar de ${MAX_DECISION} caracteres.`,
        'DECISION_TOO_LONG',
      );
    }
    if (lens.length > MAX_LENS) {
      return fail(res, 400, `La lente no puede pasar de ${MAX_LENS} caracteres.`, 'LENS_TOO_LONG');
    }
    if (!isProviderConfigured(config)) {
      return fail(
        res,
        503,
        'El servidor no tiene configurada la clave del proveedor (OPENCODE_API_KEY). Mientras tanto, puedes ver el caso de ejemplo.',
        'NO_KEY',
      );
    }

    const limit = limiter.take(req.ip || 'unknown');
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfter));
      return fail(res, limit.status, limit.message, limit.status === 429 ? 'RATE_LIMIT' : 'DAILY_LIMIT');
    }

    const controller = new AbortController();
    let clientGone = false;
    // `req` emite 'close' al terminar de leer el cuerpo, no al desconectarse el
    // cliente: hay que escuchar a la respuesta.
    res.on('close', () => {
      if (!res.writableEnded) {
        clientGone = true;
        controller.abort();
      }
    });

    try {
      const messages = buildMessages(analysisType, decision, lens);
      const { text, usage, model } = await createCompletion(
        messages,
        config,
        controller.signal,
        resolveSessionId(req),
      );

      let parsed;
      try {
        parsed = JSON.parse(unwrapJson(text));
      } catch {
        throw new UpstreamError('La IA devolvió una respuesta que no es JSON válido. Vuelve a intentarlo.', {
          code: 'BAD_JSON',
          status: 502,
        });
      }

      try {
        assertPayload(parsed, analysisType);
      } catch (error) {
        throw new UpstreamError('La IA devolvió una lectura incompleta. Vuelve a intentarlo.', {
          code: 'INCOMPLETE',
          status: 502,
          cause: error,
        });
      }

      const ms = Date.now() - started;
      const cost = usage && typeof usage.cost === 'number' ? usage.cost : null;
      console.log(
        `[analyze] ok method=${analysisType} ms=${ms} model=${model}${cost !== null ? ` cost=$${cost}` : ''}`,
      );
      return res.json({ result: parsed, meta: { model, ms, cost } });
    } catch (error) {
      if (clientGone || controller.signal.aborted) return;

      if (error instanceof UpstreamError) {
        if (error.retryAfter) res.setHeader('Retry-After', String(error.retryAfter));
        console.warn(`[analyze] error method=${analysisType} code=${error.code} status=${error.status}`);
        return fail(res, error.status, error.message, error.code);
      }

      console.error('[analyze] error inesperado', error instanceof Error ? error.message : error);
      return fail(res, 500, 'No se pudo completar el análisis. Vuelve a intentarlo.', 'INTERNAL');
    }
  });

  app.use('/api', (req, res) => {
    fail(res, 404, 'Ruta de API no encontrada.', 'NOT_FOUND');
  });

  /* ------------------------------------------------------------------ static */

  const distDir = path.isAbsolute(config.distDir) ? config.distDir : path.join(here, '..', config.distDir);
  const indexFile = path.join(distDir, 'index.html');
  const hasBuild = fs.existsSync(indexFile);

  if (hasBuild) {
    const assetsDir = path.join(distDir, 'assets');
    const precompressedAssets = new Map();
    if (fs.existsSync(assetsDir)) {
      for (const name of fs.readdirSync(assetsDir)) {
        if (name.endsWith('.br') || name.endsWith('.gz')) {
          precompressedAssets.set(`/${name}`, path.join(assetsDir, name));
        }
      }
    }

    const CONTENT_TYPES = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
    };

    // Sirve activos precomprimidos (.br / .gz) sin gastar CPU por petición.
    app.use('/assets', (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const accept = req.get('accept-encoding') || '';
      const ext = path.extname(req.path);
      const contentType = CONTENT_TYPES[ext];
      if (!contentType) return next();

      const encoding =
        accept.includes('br') && precompressedAssets.has(`${req.path}.br`)
          ? 'br'
          : accept.includes('gzip') && precompressedAssets.has(`${req.path}.gz`)
            ? 'gzip'
            : null;
      if (!encoding) return next();

      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.sendFile(precompressedAssets.get(`${req.path}.${encoding}`));
    });

    app.use(
      '/assets',
      express.static(assetsDir, {
        immutable: true,
        maxAge: '1y',
        fallthrough: true,
      }),
    );
    app.use(express.static(distDir, { index: false, maxAge: '10m' }));

    // Cachea index.html en memoria (crudo, br y gz) para servir rutas SPA sin I/O de disco.
    const indexRaw = fs.readFileSync(indexFile);
    const indexBr = zlib.brotliCompressSync(indexRaw, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
    });
    const indexGz = zlib.gzipSync(indexRaw, { level: 9 });

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (!req.accepts('html')) return next();

      const accept = req.get('accept-encoding') || '';
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Vary', 'Accept-Encoding');

      if (accept.includes('br')) {
        res.setHeader('Content-Encoding', 'br');
        return res.send(indexBr);
      }
      if (accept.includes('gzip')) {
        res.setHeader('Content-Encoding', 'gzip');
        return res.send(indexGz);
      }
      return res.send(indexRaw);
    });
  } else {
    app.get('/', (req, res) => {
      res.status(503).type('text/plain').send('Front no compilado. Ejecuta "npm run build" o "npm run dev".');
    });
  }

  /* ------------------------------------------------------------------ errores */

  app.use((req, res) => {
    fail(res, 404, 'Recurso no encontrado.', 'NOT_FOUND');
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === 'entity.parse.failed') {
      return fail(res, 400, 'El cuerpo de la petición no es JSON válido.', 'BAD_BODY');
    }
    if (error?.type === 'entity.too.large') {
      return fail(res, 413, 'La petición es demasiado grande.', 'TOO_LARGE');
    }
    console.error('[server] error', error instanceof Error ? error.message : error);
    return fail(res, 500, 'Error interno del servidor.', 'INTERNAL');
  });

  return app;
}
