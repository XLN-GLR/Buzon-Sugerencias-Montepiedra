import jwt from 'jsonwebtoken';
import { Config } from './config.js';

/**
 * Normaliza el rol institucional recibido a uno de los cuatro roles válidos del sistema.
 * Roles válidos: 'alumno', 'profesor', 'secretaria', 'admin'.
 *
 * @param {string | null | undefined} role
 * @returns {'alumno' | 'profesor' | 'secretaria' | 'admin'}
 */
export const normalizeRole = (role) => {
  if (!role) return 'alumno';
  const r = String(role).trim().toLowerCase();
  if (r === 'admin' || r === 'administrador') return 'admin';
  if (r === 'secretaria' || r === 'secretaría') return 'secretaria';
  if (r === 'profesor' || r === 'docente') return 'profesor';
  return 'alumno';
};

/**
 * Firma un token JWT con los datos esenciales del usuario autenticado.
 *
 * @param {{ id: string, rol: string, nombre: string, correo: string }} usuario
 * @returns {string}
 */
export const signAuthToken = (usuario) => {
  const payload = {
    id: usuario.id,
    rol: normalizeRole(usuario.rol),
    nombre: usuario.nombre,
    correo: usuario.correo
  };
  return jwt.sign(payload, Config.JWT_SECRET, { expiresIn: Config.JWT_EXPIRES_IN });
};

/**
 * Extrae el token Bearer del encabezado Authorization si tiene formato válido.
 *
 * @param {import('express').Request} req
 * @returns {string | null}
 */
const extractBearerToken = (req) => {
  const authHeader = req.headers?.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  return parts[1] || null;
};

/**
 * Middleware obligatorio que verifica el JWT en Authorization: Bearer <token>.
 * Asigna req.user o responde HTTP 401 si falta o es inválido.
 */
export const verifyToken = (req, res, next) => {
  const token = extractBearerToken(req);
  if (!token) {
    return res.status(401).json({
      error: "Autenticación requerida. Proporciona un token Bearer válido."
    });
  }

  try {
    const decoded = jwt.verify(token, Config.JWT_SECRET);
    req.user = {
      id: decoded.id,
      rol: normalizeRole(decoded.rol),
      nombre: decoded.nombre,
      correo: decoded.correo
    };
    return next();
  } catch {
    return res.status(401).json({
      error: "Token de autenticación inválido o expirado."
    });
  }
};

/**
 * Middleware opcional que intenta verificar el JWT si está presente.
 * Si no hay token o es inválido, continúa con req.user = null sin rechazar la petición.
 */
export const optionalAuth = (req, res, next) => {
  const token = extractBearerToken(req);
  if (!token) {
    req.user = null;
    return next();
  }

  try {
    const decoded = jwt.verify(token, Config.JWT_SECRET);
    req.user = {
      id: decoded.id,
      rol: normalizeRole(decoded.rol),
      nombre: decoded.nombre,
      correo: decoded.correo
    };
  } catch {
    req.user = null;
  }
  return next();
};

/**
 * Middleware de autorización por rol. Debe ejecutarse después de verifyToken.
 *
 * @param {...string} roles
 * @returns {import('express').RequestHandler}
 */
export const requireRole = (...roles) => {
  const allowed = roles.map((r) => normalizeRole(r));
  return (req, res, next) => {
    if (!req.user || !allowed.includes(req.user.rol)) {
      return res.status(403).json({
        error: "Acceso denegado. No tienes permisos suficientes para realizar esta acción."
      });
    }
    return next();
  };
};

export default {
  normalizeRole,
  signAuthToken,
  verifyToken,
  optionalAuth,
  requireRole
};
