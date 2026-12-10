import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { normalizeRole } from './authMiddleware.js';
import { Config } from './config.js';

/**
 * Determina si el usuario autenticado está exento de limitación de tasa.
 * Prioriza req.user?.rol proveniente del JWT verificado.
 * Solo exime si el rol normalizado es distinto de 'alumno'.
 * Si no hay usuario autenticado, aplica el límite.
 *
 * @param {import('express').Request} req
 * @returns {boolean}
 */
export const isExemptRole = (req) => {
  if (!req.user?.rol) {
    return false;
  }

  const role = normalizeRole(req.user.rol);
  return role !== 'alumno';
};

/**
 * Generador de claves para entornos de red institucional compartida (NAT).
 * Prioriza req.user?.id proveniente del JWT verificado y recurre a ipKeyGenerator(clientIp).
 *
 * @param {import('express').Request} req
 * @returns {string}
 */
export const customKeyGenerator = (req) => {
  if (req.user?.id) {
    const trimmed = String(req.user.id).trim();
    if (trimmed.length > 0) {
      return `user:${trimmed}`;
    }
  }

  const clientIp = req.ip || req.socket?.remoteAddress || '127.0.0.1';
  return ipKeyGenerator(clientIp);
};

/**
 * Limitador para endpoints de autenticación (/auth/login, /auth/primer-ingreso, recuperación):
 * - Ventana: 15 minutos (15 * 60 * 1000 ms)
 * - Cupo: 10 intentos fallidos en producción (50 en desarrollo)
 * - Omite peticiones exitosas (HTTP 2xx/3xx) para no bloquear cambios de cuenta o redes NAT compartidas
 */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Config.NODE_ENV === 'production' ? 10 : 50,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: "Demasiados intentos de autenticación. Por favor, espera 15 minutos."
  },
  handler: (req, res, next, options) => {
    res.status(options.statusCode).json(options.message);
  }
});

/**
 * Limitador para creación de sugerencias:
 * - Ventana: 24 horas continuas (24 * 60 * 60 * 1000 ms)
 * - Cupo: 1 publicación exitosa por ventana para alumnos
 * - Omite peticiones fallidas (HTTP 4xx / 5xx) para no descontar saldo ante rechazos de moderación o errores
 */
export const suggestionLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: 1,
  skip: isExemptRole,
  keyGenerator: customKeyGenerator,
  skipFailedRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: "Has alcanzado el límite de 1 sugerencia cada 24 horas. Por favor, intenta de nuevo más tarde."
  },
  handler: (req, res, next, options) => {
    res.status(options.statusCode).json(options.message);
  }
});

/**
 * Limitador para creación de comentarios:
 * - Ventana: 1 hora continua (60 * 60 * 1000 ms)
 * - Cupo: 5 publicaciones exitosas por ventana para alumnos
 * - Omite peticiones fallidas (HTTP 4xx / 5xx) para no descontar saldo ante rechazos de moderación o errores
 */
export const commentLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  skip: isExemptRole,
  keyGenerator: customKeyGenerator,
  skipFailedRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: {
    error: "Has alcanzado el límite de 5 comentarios por hora. Por favor, espera antes de publicar nuevos comentarios."
  },
  handler: (req, res, next, options) => {
    res.status(options.statusCode).json(options.message);
  }
});

export default {
  authLimiter,
  suggestionLimiter,
  commentLimiter,
  customKeyGenerator,
  isExemptRole
};
