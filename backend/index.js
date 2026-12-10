import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import bcrypt from 'bcrypt';
import multer from 'multer';
import { createClient } from '@supabase/supabase-js';
import { hasProfanity } from './profanityFilter.js';
import { Config } from './config.js';
import { isEmailConfigured, sendPasswordResetEmail } from './emailService.js';
import {
  normalizeRole,
  signAuthToken,
  verifyToken,
  optionalAuth,
  requireRole
} from './authMiddleware.js';
import {
  suggestionLimiter,
  commentLimiter,
  authLimiter
} from './rateLimiter.js';

const app = express();

// Confiar en el primer proxy (Nginx / Render / Railway) para obtener IP real en rate limiter
app.set('trust proxy', 1);

// Encabezados de seguridad HTTP
app.use(helmet());

// Configuración de orígenes CORS permitidos
const configuredOrigins = Config.CORS_ORIGIN
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const devOrigins = Config.NODE_ENV !== 'production'
  ? ['http://localhost:5173', 'http://127.0.0.1:5173']
  : [];

const allowedOrigins = [...new Set([...configuredOrigins, ...devOrigins])];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  }
}));

// Middleware para procesar cuerpos JSON con límite de tamaño seguro
app.use(express.json({ limit: '1mb' }));

// Inicializar cliente de Supabase
const supabase = createClient(Config.SUPABASE_URL, Config.SUPABASE_KEY);

// =======================================================
// CONSTANTES Y HELPERS DE VALIDACIÓN REUTILIZABLES
// =======================================================

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_ROLES = ['alumno', 'profesor', 'secretaria', 'admin'];
const VALID_ESTADOS = ['pendiente', 'En Proceso', 'Aprobada', 'Rechazada'];

/**
 * Valida que una cadena tenga formato UUID estándar.
 * @param {unknown} val
 * @returns {boolean}
 */
const isValidUUID = (val) => typeof val === 'string' && UUID_REGEX.test(val.trim());

/**
 * Valida que una URL utilice exclusivamente los esquemas http:// o https://.
 * @param {unknown} url
 * @returns {boolean}
 */
const isValidHttpUrl = (url) => {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * Emite una respuesta HTTP 500 sin exponer detalles internos en producción.
 * @param {import('express').Response} res
 * @param {string} message
 * @param {unknown} error
 */
const safeServerError = (res, message, error) => {
  console.error(message, error);
  const payload = { error: message };
  if (Config.NODE_ENV !== 'production' && error?.message) {
    payload.details = error.message;
  }
  return res.status(500).json(payload);
};

/**
 * Extrae parámetros opcionales de paginación (?page=&limit=).
 * @param {Record<string, unknown>} query
 * @returns {{ from: number, to: number } | null}
 */
const parsePagination = (query) => {
  if (query.page === undefined && query.limit === undefined) return null;
  const page = Math.max(1, parseInt(String(query.page ?? '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(query.limit ?? '20'), 10) || 20));
  const from = (page - 1) * limit;
  const to = from + limit - 1;
  return { from, to };
};

const ALLOWED_IMAGE_MIME_TYPES = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
};

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_IMAGE_MIME_TYPES[file.mimetype]) {
      return cb(null, true);
    }
    const err = new Error('Formato de imagen no permitido. Solo se aceptan JPEG, PNG o WEBP.');
    err.code = 'INVALID_IMAGE_TYPE';
    return cb(err);
  }
});

/**
 * Obtiene el conteo de comentarios por sugerencia en una sola consulta.
 * @param {Array<{ id: string }>} records
 * @returns {Promise<Record<string, number>>}
 */
const attachCommentCounts = async (records) => {
  const countsMap = {};
  const ids = (records || []).map((r) => r.id).filter(Boolean);
  if (ids.length === 0) return countsMap;

  const { data: comentariosRows, error } = await supabase
    .from('comentarios_sugerencias')
    .select('sugerencia_id')
    .in('sugerencia_id', ids);

  if (!error && comentariosRows) {
    comentariosRows.forEach((c) => {
      countsMap[c.sugerencia_id] = (countsMap[c.sugerencia_id] || 0) + 1;
    });
  }
  return countsMap;
};

/**
 * Crea una notificación interna sin interrumpir el flujo principal si falla.
 * @param {{ usuario_id?: string | null, sugerencia_id?: string | null, titulo: string, mensaje: string }} params
 * @returns {Promise<void>}
 */
const createNotification = async ({ usuario_id, sugerencia_id, titulo, mensaje }) => {
  if (!usuario_id) return;
  try {
    const { error } = await supabase
      .from('notificaciones')
      .insert([
        {
          usuario_id,
          sugerencia_id: sugerencia_id || null,
          titulo,
          mensaje,
          leida: false
        }
      ]);
    if (error) {
      console.warn('[Notificaciones] No se pudo registrar la notificación:', error.message);
    }
  } catch (err) {
    console.warn('[Notificaciones] Error inesperado al crear notificación:', err?.message || err);
  }
};

/**
 * Busca un usuario por correo (insensible a mayúsculas) o por cédula.
 * @param {{ correo?: unknown, cedula?: unknown, selectFields: string }} params
 * @returns {Promise<{ data: any, error: any }>}
 */
const findUserByCorreoOrCedula = async ({ correo, cedula, selectFields }) => {
  const cleanCorreo = typeof correo === 'string' ? correo.trim() : '';
  const cleanCedula = typeof cedula === 'string' ? cedula.trim() : '';

  let query = supabase.from('usuarios').select(selectFields);
  if (cleanCorreo) {
    query = query.ilike('correo', cleanCorreo);
  } else {
    query = query.eq('cedula', cleanCedula);
  }
  return query.maybeSingle();
};

/**
 * Valida y normaliza los campos de creación o edición de una sugerencia.
 * @param {{ titulo?: unknown, descripcion?: unknown, categoria?: unknown, foto_url?: unknown }} body
 * @param {{ requireAll?: boolean }} [options]
 * @returns {{ error?: string, cleanTitulo?: string, cleanDescripcion?: string, cleanCategoria?: string, cleanFotoUrl?: string | null }}
 */
const validateSuggestionPayload = ({ titulo, descripcion, categoria, foto_url }, { requireAll = true } = {}) => {
  const result = {};

  if (requireAll || titulo !== undefined) {
    if (!titulo || typeof titulo !== 'string' || !titulo.trim()) {
      return { error: requireAll
        ? "Faltan campos obligatorios. Debes proporcionar: titulo, descripcion y categoria."
        : "El campo 'titulo' no puede estar vacío." };
    }
    const cleanTitulo = titulo.trim();
    if (cleanTitulo.length > 150) {
      return { error: "El título no puede exceder los 150 caracteres." };
    }
    result.cleanTitulo = cleanTitulo;
  }

  if (requireAll || descripcion !== undefined) {
    if (!descripcion || typeof descripcion !== 'string' || !descripcion.trim()) {
      return { error: requireAll
        ? "Faltan campos obligatorios. Debes proporcionar: titulo, descripcion y categoria."
        : "El campo 'descripcion' no puede estar vacía." };
    }
    const cleanDescripcion = descripcion.trim();
    if (cleanDescripcion.length > 2000) {
      return { error: "La descripción no puede exceder los 2000 caracteres." };
    }
    result.cleanDescripcion = cleanDescripcion;
  }

  if (requireAll || categoria !== undefined) {
    if (!categoria || typeof categoria !== 'string' || !categoria.trim()) {
      return { error: requireAll
        ? "Faltan campos obligatorios. Debes proporcionar: titulo, descripcion y categoria."
        : "El campo 'categoria' no puede estar vacío." };
    }
    const cleanCategoria = categoria.trim();
    if (cleanCategoria.length > 50) {
      return { error: "La categoría no puede exceder los 50 caracteres." };
    }
    result.cleanCategoria = cleanCategoria;
  }

  if (foto_url !== undefined) {
    if (foto_url === null || String(foto_url).trim() === '') {
      result.cleanFotoUrl = null;
    } else if (!isValidHttpUrl(foto_url)) {
      return { error: "El campo 'foto_url' debe ser una URL válida con esquema http:// o https://." };
    } else {
      result.cleanFotoUrl = String(foto_url).trim();
    }
  } else if (requireAll) {
    result.cleanFotoUrl = null;
  }

  return result;
};

// Ruta de comprobación de estado
app.get('/', (req, res) => {
  res.json({
    status: "Backend corriendo con Node.js y Express",
    database: "Conectada exitosamente a Supabase"
  });
});

// Ruta de verificación de salud real contra Supabase
app.get('/health', async (req, res) => {
  try {
    const { error } = await supabase
      .from('sugerencias')
      .select('id')
      .limit(1);

    if (error) {
      return res.status(503).json({
        status: 'error',
        database: 'disconnected'
      });
    }

    return res.status(200).json({
      status: 'ok',
      database: 'connected'
    });
  } catch {
    return res.status(503).json({
      status: 'error',
      database: 'disconnected'
    });
  }
});

// Función para validar cédula ecuatoriana según el algoritmo de Módulo 10
const validateEcuadorianCedula = (cedula) => {
  if (!cedula || typeof cedula !== 'string') {
    return { isValid: false, message: "El campo 'cedula' es obligatorio y debe ser una cadena." };
  }
  const clean = cedula.trim();
  if (!/^\d{10}$/.test(clean)) {
    return { isValid: false, message: "La cédula debe contener exactamente 10 dígitos numéricos (no letras ni guiones)." };
  }

  const province = parseInt(clean.substring(0, 2), 10);
  if ((province < 1 || province > 24) && province !== 30) {
    return { isValid: false, message: "Código de provincia inválido. Los 2 primeros dígitos deben estar entre 01 y 24." };
  }

  const thirdDigit = parseInt(clean.charAt(2), 10);
  if (thirdDigit >= 6) {
    return { isValid: false, message: "El tercer dígito de la cédula es inválido para personas naturales." };
  }

  const coefficients = [2, 1, 2, 1, 2, 1, 2, 1, 2];
  let sum = 0;

  for (let i = 0; i < 9; i++) {
    let val = parseInt(clean.charAt(i), 10) * coefficients[i];
    if (val >= 10) {
      val -= 9;
    }
    sum += val;
  }

  const remainder = sum % 10;
  const verifierDigit = remainder === 0 ? 0 : 10 - remainder;
  const lastDigit = parseInt(clean.charAt(9), 10);

  if (verifierDigit !== lastDigit) {
    return { isValid: false, message: "Cédula inválida: el décimo dígito verificador no coincide (Algoritmo Módulo 10)." };
  }

  return { isValid: true, message: "" };
};

// =======================================================
// MÓDULO 2: BUZÓN DE SUGERENCIAS Y VOTACIONES
// =======================================================

// 1. Ruta para crear una nueva sugerencia
app.post('/sugerencias', verifyToken, suggestionLimiter, async (req, res) => {
  const { titulo, descripcion, categoria, es_anonimo, foto_url } = req.body;
  const validated = validateSuggestionPayload({ titulo, descripcion, categoria, foto_url }, { requireAll: true });

  if (validated.error) {
    return res.status(400).json({ error: validated.error });
  }

  const { cleanTitulo, cleanDescripcion, cleanCategoria, cleanFotoUrl } = validated;

  // Validación de lenguaje inapropiado (una sola evaluación combinada para optimizar consumo de API)
  if (await hasProfanity(`${cleanTitulo}\n${cleanDescripcion}`)) {
    return res.status(400).json({
      error: "Contenido inapropiado detectado. Por favor, mantenga un lenguaje respetuoso."
    });
  }

  try {
    const { data, error } = await supabase
      .from('sugerencias')
      .insert([
        {
          titulo: cleanTitulo,
          descripcion: cleanDescripcion,
          categoria: cleanCategoria,
          usuario_id: req.user.id,
          estado: 'pendiente',
          es_anonimo: Boolean(es_anonimo),
          likes: 0,
          dislikes: 0,
          respuesta_moderador: null,
          foto_url: cleanFotoUrl
        }
      ])
      .select();

    if (error) {
      throw error;
    }

    const createdRecord = data[0];

    return res.status(201).json({
      message: "Sugerencia creada exitosamente",
      data: {
        ...createdRecord,
        votos: createdRecord.likes ?? 0
      }
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al crear la sugerencia", error);
  }
});

// 2.0 Ruta para obtener las sugerencias propias del usuario autenticado (incluyendo anónimas)
app.get('/sugerencias/mias', verifyToken, async (req, res) => {
  const pagination = parsePagination(req.query);

  try {
    let query = supabase
      .from('sugerencias')
      .select('*')
      .eq('usuario_id', req.user.id)
      .order('created_at', { ascending: false });

    if (pagination) {
      query = query.range(pagination.from, pagination.to);
    }

    const { data, error } = await query;
    if (error) {
      throw error;
    }

    const commentsCountMap = await attachCommentCounts(data);
    const processedData = (data || []).map((sugerencia) => {
      const likesCount = sugerencia.likes ?? 0;
      const dislikesCount = sugerencia.dislikes ?? 0;

      return {
        id: sugerencia.id,
        created_at: sugerencia.created_at,
        titulo: sugerencia.titulo,
        descripcion: sugerencia.descripcion,
        categoria: sugerencia.categoria,
        es_anonimo: Boolean(sugerencia.es_anonimo),
        votos: likesCount,
        likes: likesCount,
        dislikes: dislikesCount,
        comentarios_count: commentsCountMap[sugerencia.id] || 0,
        estado: sugerencia.estado || 'pendiente',
        respuesta_moderador: sugerencia.respuesta_moderador || null,
        foto_url: sugerencia.foto_url || null,
        usuario_id: sugerencia.usuario_id
      };
    });

    return res.status(200).json({
      message: "Mis sugerencias recuperadas exitosamente",
      data: processedData
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al obtener tus sugerencias", error);
  }
});

// 2. Ruta para obtener todas las sugerencias con estado del voto del usuario activo
app.get('/sugerencias', optionalAuth, async (req, res) => {
  const userRole = req.user ? req.user.rol : null;
  const currentUserId = req.user ? req.user.id : null;
  const pagination = parsePagination(req.query);

  try {
    let query = supabase
      .from('sugerencias')
      .select('*, usuarios (id, nombre, correo, foto_url)')
      .order('created_at', { ascending: false });

    if (pagination) {
      query = query.range(pagination.from, pagination.to);
    }

    const { data, error } = await query;

    if (error) {
      throw error;
    }

    const sugerenciaIds = (data || []).map((s) => s.id);
    const commentsCountMap = await attachCommentCounts(data);

    // Obtener mapa de votos del usuario autenticado
    const userVotesMap = {};
    if (currentUserId && sugerenciaIds.length > 0) {
      const { data: votosUsuario, error: votosError } = await supabase
        .from('votos_sugerencias')
        .select('sugerencia_id, tipo_voto')
        .eq('usuario_id', currentUserId)
        .in('sugerencia_id', sugerenciaIds);

      if (!votosError && votosUsuario) {
        votosUsuario.forEach((v) => {
          userVotesMap[v.sugerencia_id] = v.tipo_voto;
        });
      }
    }

    const canRevealAnonymous = userRole === 'profesor' || userRole === 'admin';

    const processedData = (data || []).map((sugerencia) => {
      let usuarioInfo = sugerencia.usuarios;
      if (Array.isArray(usuarioInfo)) {
        usuarioInfo = usuarioInfo[0] || null;
      }

      let usuarioFinal;
      if (sugerencia.es_anonimo && !canRevealAnonymous) {
        usuarioFinal = {
          id: null,
          nombre: "Anónimo",
          correo: "anonimo@montepiedra.edu.ec",
          foto_url: null
        };
      } else if (usuarioInfo) {
        usuarioFinal = {
          id: usuarioInfo.id,
          nombre: usuarioInfo.nombre,
          correo: usuarioInfo.correo,
          foto_url: usuarioInfo.foto_url
        };
      } else {
        usuarioFinal = {
          id: null,
          nombre: "Usuario eliminado",
          correo: null,
          foto_url: null
        };
      }

      const likesCount = sugerencia.likes ?? 0;
      const dislikesCount = sugerencia.dislikes ?? 0;

      return {
        id: sugerencia.id,
        created_at: sugerencia.created_at,
        titulo: sugerencia.titulo,
        descripcion: sugerencia.descripcion,
        categoria: sugerencia.categoria,
        es_anonimo: Boolean(sugerencia.es_anonimo),
        votos: likesCount,
        likes: likesCount,
        dislikes: dislikesCount,
        comentarios_count: commentsCountMap[sugerencia.id] || 0,
        estado: sugerencia.estado || 'pendiente',
        respuesta_moderador: sugerencia.respuesta_moderador || null,
        foto_url: sugerencia.foto_url || null,
        usuario_id: sugerencia.es_anonimo && !canRevealAnonymous ? null : sugerencia.usuario_id,
        user_vote: userVotesMap[sugerencia.id] || null,
        usuarios: usuarioFinal
      };
    });

    return res.status(200).json({
      message: "Sugerencias recuperadas exitosamente",
      data: processedData
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al obtener las sugerencias", error);
  }
});

// 3. Ruta para registrar / alternar un voto (Likes / Dislikes con conteo real)
app.post('/sugerencias/:id/votar', verifyToken, async (req, res) => {
  const { id } = req.params;
  const { tipo_voto } = req.body;
  const userIdClean = req.user.id;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  if (!tipo_voto || (tipo_voto !== 'like' && tipo_voto !== 'dislike')) {
    return res.status(400).json({
      error: "El campo 'tipo_voto' es inválido. Debe ser 'like' o 'dislike'."
    });
  }

  try {
    const [
      { data: sugerencia, error: fetchSugerenciaError },
      { data: votoExistente, error: fetchVotoError }
    ] = await Promise.all([
      supabase
        .from('sugerencias')
        .select('id')
        .eq('id', id)
        .maybeSingle(),
      supabase
        .from('votos_sugerencias')
        .select('id, tipo_voto')
        .eq('sugerencia_id', id)
        .eq('usuario_id', userIdClean)
        .maybeSingle()
    ]);

    if (fetchSugerenciaError) {
      return safeServerError(res, "Error interno del servidor al consultar la sugerencia", fetchSugerenciaError);
    }

    if (!sugerencia) {
      return res.status(404).json({
        error: "La sugerencia especificada no existe."
      });
    }

    if (fetchVotoError) {
      return safeServerError(res, "Error interno del servidor al verificar el voto", fetchVotoError);
    }

    let nuevoTipoVoto = tipo_voto;

    if (votoExistente && votoExistente.tipo_voto === tipo_voto) {
      const { error: deleteError } = await supabase
        .from('votos_sugerencias')
        .delete()
        .eq('id', votoExistente.id);

      if (deleteError) {
        return safeServerError(res, "Error interno del servidor al eliminar el voto", deleteError);
      }
      nuevoTipoVoto = null;
    } else if (votoExistente && votoExistente.tipo_voto !== tipo_voto) {
      const { error: updateVoteError } = await supabase
        .from('votos_sugerencias')
        .update({ tipo_voto })
        .eq('id', votoExistente.id);

      if (updateVoteError) {
        return safeServerError(res, "Error interno del servidor al actualizar el voto", updateVoteError);
      }
    } else {
      const { error: insertVoteError } = await supabase
        .from('votos_sugerencias')
        .insert([
          {
            sugerencia_id: id,
            usuario_id: userIdClean,
            tipo_voto
          }
        ]);

      if (insertVoteError) {
        return safeServerError(res, "Error interno del servidor al registrar el voto", insertVoteError);
      }
    }

    // Recalcular likes y dislikes contando los registros reales en votos_sugerencias
    const { data: todosVotos, error: countError } = await supabase
      .from('votos_sugerencias')
      .select('tipo_voto')
      .eq('sugerencia_id', id);

    if (countError) {
      return safeServerError(res, "Error interno del servidor al recalcular los votos", countError);
    }

    let realLikes = 0;
    let realDislikes = 0;
    (todosVotos || []).forEach((v) => {
      if (v.tipo_voto === 'like') realLikes += 1;
      else if (v.tipo_voto === 'dislike') realDislikes += 1;
    });

    const { data: updatedData, error: updateError } = await supabase
      .from('sugerencias')
      .update({ likes: realLikes, dislikes: realDislikes })
      .eq('id', id)
      .select('id, likes, dislikes')
      .single();

    if (updateError) {
      return safeServerError(res, "Error interno del servidor al actualizar los contadores de la sugerencia", updateError);
    }

    return res.status(200).json({
      message: nuevoTipoVoto ? "Voto registrado exitosamente" : "Voto removido exitosamente",
      id: updatedData.id,
      votos: updatedData.likes,
      likes: updatedData.likes,
      dislikes: updatedData.dislikes,
      currentVote: nuevoTipoVoto
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al registrar el voto", error);
  }
});

// 4. Ruta para moderar una sugerencia (cambiar estado y agregar respuesta)
app.patch('/sugerencias/:id/moderacion', verifyToken, requireRole('profesor', 'admin'), async (req, res) => {
  const { id } = req.params;
  const { estado, respuesta_moderador } = req.body;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  if (estado !== undefined && !VALID_ESTADOS.includes(estado)) {
    return res.status(400).json({
      error: `Estado inválido. Valores permitidos: ${VALID_ESTADOS.join(', ')}.`
    });
  }

  if (respuesta_moderador !== undefined && respuesta_moderador !== null) {
    if (typeof respuesta_moderador !== 'string') {
      return res.status(400).json({
        error: "El campo 'respuesta_moderador' debe ser una cadena de texto."
      });
    }
    if (respuesta_moderador.trim().length > 1000) {
      return res.status(400).json({
        error: "La respuesta del moderador no puede exceder los 1000 caracteres."
      });
    }
  }

  try {
    const { data: sugerencia, error: fetchError } = await supabase
      .from('sugerencias')
      .select('id, usuario_id, titulo, estado, respuesta_moderador')
      .eq('id', id)
      .maybeSingle();

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar la sugerencia", fetchError);
    }

    if (!sugerencia) {
      return res.status(404).json({
        error: "La sugerencia especificada no existe."
      });
    }

    const updatePayload = {};
    if (estado !== undefined) updatePayload.estado = estado;
    if (respuesta_moderador !== undefined) {
      updatePayload.respuesta_moderador = respuesta_moderador === null ? null : respuesta_moderador.trim();
    }

    const { data: updatedData, error: updateError } = await supabase
      .from('sugerencias')
      .update(updatePayload)
      .eq('id', id)
      .select('id, estado, respuesta_moderador')
      .single();

    if (updateError) {
      throw updateError;
    }

    const estadoCambio = estado !== undefined && updatedData.estado !== sugerencia.estado;
    const respuestaCambio = respuesta_moderador !== undefined
      && Boolean(updatedData.respuesta_moderador)
      && updatedData.respuesta_moderador !== sugerencia.respuesta_moderador;

    if (sugerencia.usuario_id && (estadoCambio || respuestaCambio)) {
      const detalles = [];
      if (estadoCambio) detalles.push(`estado cambiado a "${updatedData.estado}"`);
      if (respuestaCambio) detalles.push('se agregó una respuesta del moderador');
      await createNotification({
        usuario_id: sugerencia.usuario_id,
        sugerencia_id: sugerencia.id,
        titulo: 'Actualización en tu sugerencia',
        mensaje: `Tu sugerencia "${sugerencia.titulo || 'sin título'}" fue actualizada (${detalles.join(' y ')}).`
      });
    }

    return res.status(200).json({
      message: "Sugerencia moderada exitosamente",
      id: updatedData.id,
      estado: updatedData.estado,
      respuesta_moderador: updatedData.respuesta_moderador
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al moderar la sugerencia", error);
  }
});

// 4.1 Ruta para editar una sugerencia propia mientras esté en estado pendiente
app.put('/sugerencias/:id', verifyToken, async (req, res) => {
  const { id } = req.params;
  const { titulo, descripcion, categoria, foto_url, es_anonimo } = req.body;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  const validated = validateSuggestionPayload(
    { titulo, descripcion, categoria, foto_url },
    { requireAll: false }
  );

  if (validated.error) {
    return res.status(400).json({ error: validated.error });
  }

  try {
    const { data: sugerencia, error: fetchError } = await supabase
      .from('sugerencias')
      .select('id, usuario_id, estado, titulo, descripcion, categoria, foto_url, es_anonimo')
      .eq('id', id)
      .maybeSingle();

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar la sugerencia", fetchError);
    }

    if (!sugerencia) {
      return res.status(404).json({
        error: "No se encontró ninguna sugerencia con el ID proporcionado."
      });
    }

    if (sugerencia.usuario_id !== req.user.id) {
      return res.status(403).json({
        error: "No tienes permisos para editar esta sugerencia."
      });
    }

    if (String(sugerencia.estado).toLowerCase() !== 'pendiente') {
      return res.status(409).json({
        error: "Solo puedes editar sugerencias que aún están en estado pendiente."
      });
    }

    const nextTitulo = validated.cleanTitulo ?? sugerencia.titulo;
    const nextDescripcion = validated.cleanDescripcion ?? sugerencia.descripcion;

    if (await hasProfanity(`${nextTitulo}\n${nextDescripcion}`)) {
      return res.status(400).json({
        error: "Contenido inapropiado detectado. Por favor, mantenga un lenguaje respetuoso."
      });
    }

    const updatePayload = {};
    if (validated.cleanTitulo !== undefined) updatePayload.titulo = validated.cleanTitulo;
    if (validated.cleanDescripcion !== undefined) updatePayload.descripcion = validated.cleanDescripcion;
    if (validated.cleanCategoria !== undefined) updatePayload.categoria = validated.cleanCategoria;
    if (foto_url !== undefined) updatePayload.foto_url = validated.cleanFotoUrl;
    if (es_anonimo !== undefined) updatePayload.es_anonimo = Boolean(es_anonimo);

    if (Object.keys(updatePayload).length === 0) {
      return res.status(400).json({
        error: "Debes proporcionar al menos un campo para actualizar."
      });
    }

    const { data, error: updateError } = await supabase
      .from('sugerencias')
      .update(updatePayload)
      .eq('id', id)
      .select()
      .single();

    if (updateError) {
      throw updateError;
    }

    return res.status(200).json({
      message: "Sugerencia actualizada exitosamente",
      data
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al actualizar la sugerencia", error);
  }
});

// 5. Ruta para eliminar una sugerencia por su ID (Admin siempre, o autor mientras esté pendiente)
app.delete('/sugerencias/:id', verifyToken, async (req, res) => {
  const { id } = req.params;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  try {
    const { data: sugerencia, error: fetchError } = await supabase
      .from('sugerencias')
      .select('id, usuario_id, estado')
      .eq('id', id)
      .maybeSingle();

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar la sugerencia", fetchError);
    }

    if (!sugerencia) {
      return res.status(404).json({
        error: "No se encontró ninguna sugerencia con el ID proporcionado."
      });
    }

    const isAdmin = req.user.rol === 'admin';
    const isOwner = sugerencia.usuario_id === req.user.id;

    if (!isAdmin) {
      if (!isOwner) {
        return res.status(403).json({
          error: "No tienes permisos para eliminar esta sugerencia."
        });
      }
      if (String(sugerencia.estado).toLowerCase() !== 'pendiente') {
        return res.status(403).json({
          error: "Solo puedes eliminar tus sugerencias mientras estén en estado pendiente."
        });
      }
    }

    const { data, error } = await supabase
      .from('sugerencias')
      .delete()
      .eq('id', id)
      .select();

    if (error) {
      throw error;
    }

    return res.status(200).json({
      message: "Sugerencia eliminada exitosamente",
      data: data?.[0] || sugerencia
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al eliminar la sugerencia", error);
  }
});

// 6. Ruta para obtener todos los comentarios de una sugerencia
app.get('/sugerencias/:id/comentarios', async (req, res) => {
  const { id } = req.params;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  const pagination = parsePagination(req.query);

  try {
    let query = supabase
      .from('comentarios_sugerencias')
      .select('id, sugerencia_id, usuario_id, texto, created_at, usuarios (id, nombre, foto_url, rol)')
      .eq('sugerencia_id', id)
      .order('created_at', { ascending: true });

    if (pagination) {
      query = query.range(pagination.from, pagination.to);
    }

    const { data, error } = await query;

    if (error) {
      return safeServerError(res, "Error interno del servidor al obtener los comentarios", error);
    }

    const processedData = (data || []).map((comentario) => {
      let usuarioInfo = comentario.usuarios;
      if (Array.isArray(usuarioInfo)) {
        usuarioInfo = usuarioInfo[0] || null;
      }
      return {
        id: comentario.id,
        sugerencia_id: comentario.sugerencia_id,
        usuario_id: comentario.usuario_id,
        texto: comentario.texto,
        created_at: comentario.created_at,
        usuarios: usuarioInfo ? {
          id: usuarioInfo.id,
          nombre: usuarioInfo.nombre,
          foto_url: usuarioInfo.foto_url,
          rol: usuarioInfo.rol
        } : null
      };
    });

    return res.status(200).json({
      message: "Comentarios recuperados exitosamente",
      sugerencia_id: id,
      comentarios: processedData,
      data: processedData
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al obtener los comentarios", error);
  }
});

// 7. Ruta para agregar un nuevo comentario a una sugerencia
app.post('/sugerencias/:id/comentarios', verifyToken, commentLimiter, async (req, res) => {
  const { id } = req.params;
  const { texto } = req.body;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  if (!texto || typeof texto !== 'string' || !texto.trim()) {
    return res.status(400).json({
      error: "Faltan campos obligatorios. Debes proporcionar 'texto'."
    });
  }

  const cleanTexto = texto.trim();
  if (cleanTexto.length > 1000) {
    return res.status(400).json({
      error: "El comentario no puede exceder los 1000 caracteres."
    });
  }

  // Validación de lenguaje inapropiado
  if (await hasProfanity(cleanTexto)) {
    return res.status(400).json({
      error: "Contenido inapropiado detectado. Por favor, modifique su lenguaje."
    });
  }

  try {
    const { data: sugerencia, error: sugError } = await supabase
      .from('sugerencias')
      .select('id, usuario_id, titulo')
      .eq('id', id)
      .maybeSingle();

    if (sugError) {
      return safeServerError(res, "Error interno del servidor al verificar la sugerencia", sugError);
    }

    if (!sugerencia) {
      return res.status(404).json({
        error: "La sugerencia especificada no existe."
      });
    }

    const { data, error } = await supabase
      .from('comentarios_sugerencias')
      .insert([
        {
          sugerencia_id: id,
          usuario_id: req.user.id,
          texto: cleanTexto
        }
      ])
      .select('id, sugerencia_id, usuario_id, texto, created_at, usuarios (id, nombre, foto_url, rol)')
      .single();

    if (error) {
      return safeServerError(res, "Error interno del servidor al crear el comentario", error);
    }

    let usuarioInfo = data.usuarios;
    if (Array.isArray(usuarioInfo)) {
      usuarioInfo = usuarioInfo[0] || null;
    }

    if (sugerencia.usuario_id && sugerencia.usuario_id !== req.user.id) {
      const autorComentario = usuarioInfo?.nombre || 'Alguien';
      await createNotification({
        usuario_id: sugerencia.usuario_id,
        sugerencia_id: sugerencia.id,
        titulo: 'Nuevo comentario en tu sugerencia',
        mensaje: `${autorComentario} comentó en tu sugerencia "${sugerencia.titulo || 'sin título'}".`
      });
    }

    const createdComment = {
      id: data.id,
      sugerencia_id: data.sugerencia_id,
      usuario_id: data.usuario_id,
      texto: data.texto,
      created_at: data.created_at,
      usuarios: usuarioInfo ? {
        id: usuarioInfo.id,
        nombre: usuarioInfo.nombre,
        foto_url: usuarioInfo.foto_url,
        rol: usuarioInfo.rol
      } : null
    };

    return res.status(201).json({
      message: "Comentario creado exitosamente",
      comentario: createdComment,
      data: createdComment
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al crear el comentario", error);
  }
});

// 8. Ruta para eliminar un comentario de forma definitiva
app.delete('/sugerencias/:id/comentarios/:comentarioId', verifyToken, async (req, res) => {
  const { id, comentarioId } = req.params;

  if (!isValidUUID(id) || !isValidUUID(comentarioId)) {
    return res.status(400).json({
      error: "Los parámetros 'id' y 'comentarioId' deben ser UUIDs válidos."
    });
  }

  try {
    const { data: comentario, error: fetchError } = await supabase
      .from('comentarios_sugerencias')
      .select('id, usuario_id, sugerencia_id')
      .eq('id', comentarioId)
      .eq('sugerencia_id', id)
      .maybeSingle();

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar el comentario", fetchError);
    }

    if (!comentario) {
      return res.status(404).json({
        error: "El comentario especificado no existe o ya fue eliminado."
      });
    }

    const isAllowed =
      req.user.rol === 'profesor' ||
      req.user.rol === 'admin' ||
      comentario.usuario_id === req.user.id;

    if (!isAllowed) {
      return res.status(403).json({
        error: "Acceso denegado. No tienes permisos para eliminar este comentario."
      });
    }

    const { error: deleteError } = await supabase
      .from('comentarios_sugerencias')
      .delete()
      .eq('id', comentarioId)
      .eq('sugerencia_id', id);

    if (deleteError) {
      return safeServerError(res, "Error interno del servidor al eliminar el comentario", deleteError);
    }

    return res.status(200).json({
      message: "Comentario eliminado exitosamente",
      sugerencia_id: id,
      comentarioId
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al eliminar el comentario", error);
  }
});

// =======================================================
// MÓDULO 3: SECRETARÍA (GESTIÓN DE NÓMINAS Y USUARIOS)
// =======================================================

// 1. Ruta para registro masivo de usuarios (Nómina institucional)
app.post('/usuarios/registro-masivo', verifyToken, requireRole('secretaria', 'admin'), async (req, res) => {
  const { nomina } = req.body;

  if (!nomina || !Array.isArray(nomina) || nomina.length === 0) {
    return res.status(400).json({
      error: "El campo 'nomina' es obligatorio y debe ser un arreglo con al menos un usuario."
    });
  }

  for (let i = 0; i < nomina.length; i++) {
    const item = nomina[i];
    if (!item.cedula || !item.nombre || !item.correo) {
      return res.status(400).json({
        error: `El usuario en la posición ${i + 1} no cuenta con todos los campos obligatorios ('cedula', 'nombre', 'correo').`
      });
    }

    const cedulaVal = validateEcuadorianCedula(String(item.cedula));
    if (!cedulaVal.isValid) {
      return res.status(400).json({
        error: `Cédula inválida para el usuario en la posición ${i + 1} (${item.nombre || 'N/A'}): ${cedulaVal.message}`
      });
    }

    if (item.rol !== undefined && item.rol !== null && String(item.rol).trim() !== '') {
      const candidateRole = String(item.rol).trim().toLowerCase();
      if (!VALID_ROLES.includes(candidateRole)) {
        return res.status(400).json({
          error: `Rol inválido para el usuario en la posición ${i + 1}. Roles permitidos: ${VALID_ROLES.join(', ')}.`
        });
      }
    }

    if (item.foto_url !== undefined && item.foto_url !== null && String(item.foto_url).trim() !== '') {
      if (!isValidHttpUrl(item.foto_url)) {
        return res.status(400).json({
          error: `URL de foto inválida para el usuario en la posición ${i + 1}.`
        });
      }
    }
  }

  try {
    const saltRounds = 10;

    const usuariosParaInsertar = await Promise.all(
      nomina.map(async (usuario) => {
        const hashedPassword = await bcrypt.hash(String(usuario.cedula).trim(), saltRounds);
        const rolVal = usuario.rol && String(usuario.rol).trim() !== ''
          ? String(usuario.rol).trim().toLowerCase()
          : 'alumno';
        const cleanCurso = usuario.curso !== undefined && usuario.curso !== null && String(usuario.curso).trim() !== ''
          ? String(usuario.curso).trim()
          : (rolVal === 'alumno' ? null : 'N/A');
        return {
          cedula: String(usuario.cedula).trim(),
          nombre: String(usuario.nombre).trim(),
          correo: String(usuario.correo).trim(),
          rol: rolVal,
          curso: cleanCurso,
          password: hashedPassword,
          es_primer_ingreso: true,
          foto_url: usuario.foto_url && String(usuario.foto_url).trim() !== '' ? String(usuario.foto_url).trim() : null
        };
      })
    );

    const { data: usuariosInsertados, error: insertError } = await supabase
      .from('usuarios')
      .insert(usuariosParaInsertar)
      .select('id, cedula, nombre, correo, rol, curso, es_primer_ingreso, foto_url, created_at');

    if (insertError) {
      return safeServerError(res, "Error interno del servidor al registrar la nómina en la base de datos", insertError);
    }

    return res.status(201).json({
      message: "Nómina de usuarios registrada exitosamente",
      total_registrados: usuariosInsertados.length,
      usuarios: usuariosInsertados
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al procesar el registro masivo", error);
  }
});

// 2. Ruta para registro individual manual de usuarios
app.post('/usuarios', verifyToken, requireRole('secretaria', 'admin'), async (req, res) => {
  const { cedula, nombre, correo, rol, curso, foto_url, es_primer_ingreso } = req.body;

  if (!cedula || typeof cedula !== 'string' || !cedula.trim()) {
    return res.status(400).json({
      error: "El campo 'cedula' es obligatorio."
    });
  }

  const cedulaVal = validateEcuadorianCedula(cedula);
  if (!cedulaVal.isValid) {
    return res.status(400).json({
      error: cedulaVal.message
    });
  }

  if (!nombre || typeof nombre !== 'string' || !nombre.trim()) {
    return res.status(400).json({
      error: "El campo 'nombre' es obligatorio."
    });
  }

  if (!correo || typeof correo !== 'string' || !correo.trim()) {
    return res.status(400).json({
      error: "El campo 'correo' es obligatorio."
    });
  }

  let cleanRol = 'alumno';
  if (rol !== undefined && rol !== null && String(rol).trim() !== '') {
    cleanRol = String(rol).trim().toLowerCase();
    if (!VALID_ROLES.includes(cleanRol)) {
      return res.status(400).json({
        error: `Rol inválido. Roles permitidos: ${VALID_ROLES.join(', ')}.`
      });
    }
  }

  let cleanFotoUrl = null;
  if (foto_url !== undefined && foto_url !== null && String(foto_url).trim() !== '') {
    if (!isValidHttpUrl(foto_url)) {
      return res.status(400).json({
        error: "El campo 'foto_url' debe ser una URL válida con esquema http:// o https://."
      });
    }
    cleanFotoUrl = String(foto_url).trim();
  }

  try {
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(cedula.trim(), saltRounds);

    const cleanCurso = curso !== undefined && curso !== null && String(curso).trim() !== ''
      ? String(curso).trim()
      : (cleanRol === 'alumno' ? null : 'N/A');

    const { data: nuevoUsuario, error: insertError } = await supabase
      .from('usuarios')
      .insert([
        {
          cedula: cedula.trim(),
          nombre: nombre.trim(),
          correo: correo.trim(),
          rol: cleanRol,
          curso: cleanCurso,
          password: hashedPassword,
          es_primer_ingreso: es_primer_ingreso !== undefined ? Boolean(es_primer_ingreso) : true,
          foto_url: cleanFotoUrl
        }
      ])
      .select('id, cedula, nombre, correo, rol, curso, es_primer_ingreso, foto_url, created_at')
      .single();

    if (insertError) {
      return safeServerError(res, "Error interno del servidor al crear el usuario", insertError);
    }

    return res.status(201).json({
      message: "Usuario registrado exitosamente",
      usuario: nuevoUsuario
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al procesar el registro del usuario", error);
  }
});

// 3. Ruta para obtener usuarios (con filtro opcional por query ?rol=valor y paginación opcional)
app.get('/usuarios', verifyToken, requireRole('secretaria', 'admin'), async (req, res) => {
  const { rol } = req.query;
  const pagination = parsePagination(req.query);

  try {
    let query = supabase
      .from('usuarios')
      .select('id, cedula, nombre, correo, rol, curso, foto_url, es_primer_ingreso, created_at')
      .order('nombre', { ascending: true });

    if (rol && typeof rol === 'string' && rol.trim()) {
      query = query.eq('rol', rol.trim().toLowerCase());
    }

    if (pagination) {
      query = query.range(pagination.from, pagination.to);
    }

    const { data: usuarios, error: fetchError } = await query;

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al obtener los usuarios", fetchError);
    }

    return res.status(200).json(usuarios);
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al obtener los usuarios", error);
  }
});

// 4. Ruta para actualizar la foto de perfil de un estudiante o usuario
app.put('/usuarios/:id/foto', verifyToken, async (req, res) => {
  const { id } = req.params;
  const { foto_url } = req.body;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  const isAuthorized =
    req.user.rol === 'secretaria' ||
    req.user.rol === 'admin' ||
    req.user.id === id;

  if (!isAuthorized) {
    return res.status(403).json({
      error: "Acceso denegado. No tienes permisos para modificar este usuario."
    });
  }

  let cleanFotoUrl = null;
  if (foto_url !== undefined && foto_url !== null && String(foto_url).trim() !== '') {
    if (!isValidHttpUrl(foto_url)) {
      return res.status(400).json({
        error: "El campo 'foto_url' debe ser una URL válida con esquema http:// o https://."
      });
    }
    cleanFotoUrl = String(foto_url).trim();
  }

  try {
    const { data: usuario, error: fetchError } = await supabase
      .from('usuarios')
      .select('id')
      .eq('id', id)
      .maybeSingle();

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar el usuario", fetchError);
    }

    if (!usuario) {
      return res.status(404).json({
        error: "El usuario especificado no existe."
      });
    }

    const { data: updatedUser, error: updateError } = await supabase
      .from('usuarios')
      .update({ foto_url: cleanFotoUrl })
      .eq('id', id)
      .select('id, cedula, nombre, correo, rol, foto_url, es_primer_ingreso, created_at')
      .single();

    if (updateError) {
      throw updateError;
    }

    return res.status(200).json({
      message: "Foto de perfil actualizada exitosamente",
      id: updatedUser.id,
      foto_url: updatedUser.foto_url,
      usuario: updatedUser
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al actualizar la foto de perfil", error);
  }
});

// 5. Ruta para actualizar la información completa de un usuario
app.put('/usuarios/:id', verifyToken, async (req, res) => {
  const { id } = req.params;
  const { nombre, cedula, correo, rol, curso, foto_url, password, es_primer_ingreso } = req.body;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  const isSelf = req.user.id === id;
  const isAdminOrSecretaria = req.user.rol === 'secretaria' || req.user.rol === 'admin';

  if (!isAdminOrSecretaria && !isSelf) {
    return res.status(403).json({
      error: "Acceso denegado. Se requieren permisos de secretaría o administrador."
    });
  }

  if (foto_url !== undefined && foto_url !== null && String(foto_url).trim() !== '') {
    if (!isValidHttpUrl(foto_url)) {
      return res.status(400).json({
        error: "El campo 'foto_url' debe ser una URL válida con esquema http:// o https://."
      });
    }
  }

  try {
    const updatePayload = {};
    if (nombre !== undefined) updatePayload.nombre = String(nombre).trim();
    if (correo !== undefined) updatePayload.correo = String(correo).trim();
    if (foto_url !== undefined) {
      updatePayload.foto_url = foto_url === null || String(foto_url).trim() === '' ? null : String(foto_url).trim();
    }

    // Modificaciones administrativas restringidas a secretaría o admin
    if (isAdminOrSecretaria) {
      if (cedula !== undefined) {
        const cedulaVal = validateEcuadorianCedula(String(cedula));
        if (!cedulaVal.isValid) {
          return res.status(400).json({
            error: cedulaVal.message
          });
        }
        updatePayload.cedula = String(cedula).trim();
      }
      if (rol !== undefined) {
        const cleanRol = String(rol).trim().toLowerCase();
        if (!VALID_ROLES.includes(cleanRol)) {
          return res.status(400).json({
            error: `Rol inválido. Roles permitidos: ${VALID_ROLES.join(', ')}.`
          });
        }
        updatePayload.rol = cleanRol;
      }
      if (es_primer_ingreso !== undefined) {
        updatePayload.es_primer_ingreso = Boolean(es_primer_ingreso);
      }
      if (curso !== undefined) {
        updatePayload.curso = curso === null || String(curso).trim() === '' ? null : String(curso).trim();
      }
    }

    if (password !== undefined && String(password).trim()) {
      const saltRounds = 10;
      updatePayload.password = await bcrypt.hash(String(password).trim(), saltRounds);
      updatePayload.es_primer_ingreso = false;
    }

    const { data: updatedUser, error: updateError } = await supabase
      .from('usuarios')
      .update(updatePayload)
      .eq('id', id)
      .select('id, cedula, nombre, correo, rol, curso, foto_url, es_primer_ingreso, created_at')
      .single();

    if (updateError) {
      throw updateError;
    }

    return res.status(200).json({
      message: "Usuario actualizado exitosamente",
      usuario: updatedUser
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al actualizar el usuario", error);
  }
});

// 6. Ruta para eliminar un usuario por su ID
app.delete('/usuarios/:id', verifyToken, requireRole('secretaria', 'admin'), async (req, res) => {
  const { id } = req.params;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  try {
    const { data, error } = await supabase
      .from('usuarios')
      .delete()
      .eq('id', id)
      .select('id, cedula, nombre, correo, rol');

    if (error) {
      return safeServerError(res, "Error interno del servidor al eliminar el usuario", error);
    }

    if (!data || data.length === 0) {
      return res.status(404).json({
        error: "No se encontró ningún usuario con el ID proporcionado."
      });
    }

    return res.status(200).json({
      message: "Usuario eliminado exitosamente",
      usuario: data[0]
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al eliminar el usuario", error);
  }
});

// =======================================================
// MÓDULO 1: AUTENTICACIÓN Y PRIMER INGRESO
// =======================================================

// 1. Ruta para inicio de sesión (Login de usuarios)
app.post('/auth/login', authLimiter, async (req, res) => {
  const { cedula, password } = req.body;

  if (!cedula || typeof cedula !== 'string' || !cedula.trim()) {
    return res.status(400).json({
      error: "El campo 'cedula' es obligatorio."
    });
  }

  const cedulaVal = validateEcuadorianCedula(cedula);
  if (!cedulaVal.isValid) {
    return res.status(400).json({
      error: cedulaVal.message
    });
  }

  try {
    const { data: usuario, error: fetchError } = await supabase
      .from('usuarios')
      .select('id, cedula, nombre, correo, rol, curso, foto_url, password, es_primer_ingreso')
      .eq('cedula', cedula.trim())
      .maybeSingle();

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar el usuario", fetchError);
    }

    if (!usuario) {
      return res.status(404).json({
        error: "Usuario no encontrado. Verifique la cédula ingresada."
      });
    }

    // Caso Primer Ingreso: requerir configuración de contraseña
    if (usuario.es_primer_ingreso) {
      return res.status(200).json({
        message: "Primer ingreso detectado. Se requiere configurar la contraseña.",
        requiere_configuracion: true,
        usuario: {
          id: usuario.id,
          cedula: usuario.cedula,
          nombre: usuario.nombre,
          correo: usuario.correo,
          rol: normalizeRole(usuario.rol),
          curso: usuario.curso || null,
          foto_url: usuario.foto_url
        }
      });
    }

    // Caso Ingreso Regular: validar contraseña con hash en BD
    if (!password || typeof password !== 'string' || !password.trim()) {
      return res.status(400).json({
        error: "El campo 'password' es obligatorio para el inicio de sesión regular."
      });
    }

    if (!usuario.password) {
      return res.status(401).json({
        error: "El usuario no tiene una contraseña configurada. Comuníquese con la administración."
      });
    }

    const passwordValido = await bcrypt.compare(password, usuario.password);

    if (!passwordValido) {
      return res.status(401).json({
        error: "Credenciales inválidas. Contraseña incorrecta."
      });
    }

    const publicUser = {
      id: usuario.id,
      cedula: usuario.cedula,
      nombre: usuario.nombre,
      correo: usuario.correo,
      rol: normalizeRole(usuario.rol),
      curso: usuario.curso || null,
      foto_url: usuario.foto_url
    };

    const token = signAuthToken(publicUser);

    return res.status(200).json({
      message: "Inicio de sesión exitoso",
      requiere_configuracion: false,
      token,
      usuario: publicUser
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor durante la autenticación", error);
  }
});

// 2. Ruta para configurar la contraseña en el primer ingreso
app.post('/auth/primer-ingreso', authLimiter, async (req, res) => {
  const { cedula, nueva_password, conservar_cedula } = req.body;

  if (!cedula || typeof cedula !== 'string' || !cedula.trim()) {
    return res.status(400).json({
      error: "El campo 'cedula' es obligatorio."
    });
  }

  const cedulaVal = validateEcuadorianCedula(cedula);
  if (!cedulaVal.isValid) {
    return res.status(400).json({
      error: cedulaVal.message
    });
  }

  const conservarCedulaComoPassword = Boolean(conservar_cedula);
  if (!conservarCedulaComoPassword && (!nueva_password || typeof nueva_password !== 'string' || !nueva_password.trim())) {
    return res.status(400).json({
      error: "Debe proporcionar el campo 'nueva_password' o marcar 'conservar_cedula' como verdadero."
    });
  }

  try {
    const { data: usuario, error: fetchError } = await supabase
      .from('usuarios')
      .select('id, cedula, es_primer_ingreso')
      .eq('cedula', cedula.trim())
      .maybeSingle();

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar el usuario", fetchError);
    }

    if (!usuario) {
      return res.status(404).json({
        error: "Usuario no encontrado. Verifique la cédula proporcionada."
      });
    }

    if (!usuario.es_primer_ingreso) {
      return res.status(403).json({
        error: "Esta cuenta ya fue activada. Inicia sesión con tu contraseña."
      });
    }

    const passwordAEncriptar = conservarCedulaComoPassword ? cedula.trim() : nueva_password.trim();
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(passwordAEncriptar, saltRounds);

    const { data: updatedData, error: updateError } = await supabase
      .from('usuarios')
      .update({
        password: hashedPassword,
        es_primer_ingreso: false
      })
      .eq('id', usuario.id)
      .select('id, cedula, nombre, correo, rol, curso, foto_url, es_primer_ingreso, created_at')
      .single();

    if (updateError) {
      return safeServerError(res, "Error al actualizar la contraseña del usuario en la base de datos", updateError);
    }

    const token = signAuthToken(updatedData);

    return res.status(200).json({
      message: "Contraseña configurada exitosamente. Ya puede iniciar sesión.",
      token,
      usuario: updatedData
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al procesar el primer ingreso", error);
  }
});

// 2.1 Ruta para obtener el perfil actualizado del usuario autenticado
app.get('/auth/me', verifyToken, async (req, res) => {
  try {
    const { data: usuario, error: fetchError } = await supabase
      .from('usuarios')
      .select('id, cedula, nombre, correo, rol, curso, foto_url, es_primer_ingreso')
      .eq('id', req.user.id)
      .maybeSingle();

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar el perfil", fetchError);
    }

    if (!usuario) {
      return res.status(404).json({
        error: "Usuario no encontrado."
      });
    }

    return res.status(200).json({
      usuario: {
        id: usuario.id,
        cedula: usuario.cedula,
        nombre: usuario.nombre,
        correo: usuario.correo,
        rol: normalizeRole(usuario.rol),
        curso: usuario.curso || null,
        foto_url: usuario.foto_url
      }
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al obtener el perfil", error);
  }
});

// 3. Ruta para solicitar código de recuperación de contraseña
app.post('/auth/olvide-contrasena', authLimiter, async (req, res) => {
  const { correo, cedula } = req.body;
  const hasCorreo = typeof correo === 'string' && correo.trim().length > 0;
  const hasCedula = typeof cedula === 'string' && cedula.trim().length > 0;

  if (!hasCorreo && !hasCedula) {
    return res.status(400).json({
      error: "Debes proporcionar tu correo institucional o tu número de cédula."
    });
  }

  const genericResponse = {
    message: "Si la cuenta existe, se ha enviado un código de verificación al correo institucional."
  };

  try {
    const { data: usuario, error: fetchError } = await findUserByCorreoOrCedula({
      correo,
      cedula,
      selectFields: 'id, nombre, correo'
    });

    if (fetchError) {
      return safeServerError(res, "Error interno del servidor al consultar el usuario", fetchError);
    }

    if (!usuario || typeof usuario.correo !== 'string' || !usuario.correo.includes('@')) {
      return res.status(200).json(genericResponse);
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({
        error: "El servicio de correo no está configurado en el servidor. Contacta al administrador."
      });
    }

    const codigo = String(crypto.randomInt(100000, 1000000));
    const codigoHash = await bcrypt.hash(codigo, 10);
    const expiraEn = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    const { error: invalidateError } = await supabase
      .from('codigos_recuperacion')
      .update({ usado: true })
      .eq('usuario_id', usuario.id)
      .eq('usado', false);

    if (invalidateError) {
      throw invalidateError;
    }

    const { error: insertError } = await supabase
      .from('codigos_recuperacion')
      .insert([
        {
          usuario_id: usuario.id,
          codigo_hash: codigoHash,
          expira_en: expiraEn,
          usado: false
        }
      ]);

    if (insertError) {
      throw insertError;
    }

    await sendPasswordResetEmail({
      to: usuario.correo,
      nombre: usuario.nombre,
      codigo
    });

    return res.status(200).json(genericResponse);
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al procesar la recuperación de contraseña", error);
  }
});

// 4. Ruta para restablecer la contraseña usando el código OTP
app.post('/auth/restablecer-contrasena', authLimiter, async (req, res) => {
  const { correo, cedula, codigo, nueva_password } = req.body;
  const hasCorreo = typeof correo === 'string' && correo.trim().length > 0;
  const hasCedula = typeof cedula === 'string' && cedula.trim().length > 0;

  if (!hasCorreo && !hasCedula) {
    return res.status(400).json({
      error: "Debes proporcionar tu correo institucional o tu número de cédula."
    });
  }

  const cleanCodigo = String(codigo ?? '').trim();
  if (!/^\d{6}$/.test(cleanCodigo)) {
    return res.status(400).json({
      error: "El código de verificación debe tener exactamente 6 dígitos."
    });
  }

  if (typeof nueva_password !== 'string' || nueva_password.trim().length < 6) {
    return res.status(400).json({
      error: "La nueva contraseña debe tener al menos 6 caracteres."
    });
  }

  try {
    const { data: usuario, error: userError } = await findUserByCorreoOrCedula({
      correo,
      cedula,
      selectFields: 'id'
    });

    if (userError) {
      return safeServerError(res, "Error interno del servidor al consultar el usuario", userError);
    }

    if (!usuario) {
      return res.status(400).json({
        error: "Código inválido o expirado."
      });
    }

    const nowIso = new Date().toISOString();
    const { data: resetRow, error: resetError } = await supabase
      .from('codigos_recuperacion')
      .select('id, codigo_hash')
      .eq('usuario_id', usuario.id)
      .eq('usado', false)
      .gt('expira_en', nowIso)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (resetError) {
      return safeServerError(res, "Error interno del servidor al verificar el código", resetError);
    }

    if (!resetRow || !(await bcrypt.compare(cleanCodigo, resetRow.codigo_hash))) {
      return res.status(400).json({
        error: "Código inválido o expirado."
      });
    }

    const hashedPassword = await bcrypt.hash(nueva_password.trim(), 10);

    const { error: updateUserError } = await supabase
      .from('usuarios')
      .update({
        password: hashedPassword,
        es_primer_ingreso: false
      })
      .eq('id', usuario.id);

    if (updateUserError) {
      throw updateUserError;
    }

    const { error: markUsedError } = await supabase
      .from('codigos_recuperacion')
      .update({ usado: true })
      .eq('id', resetRow.id);

    if (markUsedError) {
      throw markUsedError;
    }

    return res.status(200).json({
      message: "Contraseña restablecida exitosamente. Ya puedes iniciar sesión."
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al restablecer la contraseña", error);
  }
});

// =======================================================
// RUTAS DE SUBIDA DE ARCHIVOS Y NOTIFICACIONES INTERNAS
// =======================================================

// 1. Subida real de imágenes a Supabase Storage
app.post('/uploads/imagen', verifyToken, upload.single('imagen'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({
      error: "Debes adjuntar una imagen en el campo 'imagen'."
    });
  }

  try {
    const ext = ALLOWED_IMAGE_MIME_TYPES[req.file.mimetype] || 'jpg';
    const filePath = `${req.user.id}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;

    const { error: uploadError } = await supabase.storage
      .from(Config.STORAGE_BUCKET)
      .upload(filePath, req.file.buffer, {
        contentType: req.file.mimetype,
        upsert: false
      });

    if (uploadError) {
      throw uploadError;
    }

    const { data: publicUrlData } = supabase.storage
      .from(Config.STORAGE_BUCKET)
      .getPublicUrl(filePath);

    return res.status(201).json({
      message: "Imagen subida exitosamente",
      url: publicUrlData?.publicUrl
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al subir la imagen", error);
  }
});

// 2. Obtener últimas 30 notificaciones del usuario autenticado + conteo de no leídas
app.get('/notificaciones', verifyToken, async (req, res) => {
  try {
    const [listResult, countResult] = await Promise.all([
      supabase
        .from('notificaciones')
        .select('*')
        .eq('usuario_id', req.user.id)
        .order('created_at', { ascending: false })
        .limit(30),
      supabase
        .from('notificaciones')
        .select('id', { count: 'exact', head: true })
        .eq('usuario_id', req.user.id)
        .eq('leida', false)
    ]);

    if (listResult.error) throw listResult.error;
    if (countResult.error) throw countResult.error;

    return res.status(200).json({
      message: "Notificaciones recuperadas exitosamente",
      data: listResult.data || [],
      no_leidas: countResult.count || 0
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al obtener las notificaciones", error);
  }
});

// 3. Marcar todas las notificaciones del usuario como leídas
app.patch('/notificaciones/leer-todas', verifyToken, async (req, res) => {
  try {
    const { error } = await supabase
      .from('notificaciones')
      .update({ leida: true })
      .eq('usuario_id', req.user.id)
      .eq('leida', false);

    if (error) {
      throw error;
    }

    return res.status(200).json({
      message: "Todas las notificaciones fueron marcadas como leídas."
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al actualizar las notificaciones", error);
  }
});

// 4. Marcar una notificación específica como leída
app.patch('/notificaciones/:id/leer', verifyToken, async (req, res) => {
  const { id } = req.params;

  if (!isValidUUID(id)) {
    return res.status(400).json({
      error: "El parámetro 'id' debe ser un UUID válido."
    });
  }

  try {
    const { data, error } = await supabase
      .from('notificaciones')
      .update({ leida: true })
      .eq('id', id)
      .eq('usuario_id', req.user.id)
      .select()
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      return res.status(404).json({
        error: "Notificación no encontrada."
      });
    }

    return res.status(200).json({
      message: "Notificación marcada como leída.",
      data
    });
  } catch (error) {
    return safeServerError(res, "Error interno del servidor al actualizar la notificación", error);
  }
});

// =======================================================
// MANEJO DE RUTAS INEXISTENTES Y ERRORES GLOBALES
// =======================================================

app.use((req, res) => {
  res.status(404).json({
    error: `Ruta no encontrada: ${req.method} ${req.originalUrl}`
  });
});

app.use((err, req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({
        error: "La imagen supera el límite máximo permitido de 3 MB."
      });
    }
    return res.status(400).json({
      error: err.message || "Error al procesar el archivo adjunto."
    });
  }
  if (err?.code === 'INVALID_IMAGE_TYPE') {
    return res.status(400).json({
      error: err.message
    });
  }
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      error: "JSON malformado en el cuerpo de la petición."
    });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({
      error: "El cuerpo de la petición excede el límite permitido de 1MB."
    });
  }
  return safeServerError(res, "Error interno inesperado del servidor", err);
});

// Iniciar servidor en el puerto y host configurados
app.listen(Config.PORT, Config.HOST, () => {
  console.log(`Servidor backend listo en http://${Config.HOST}:${Config.PORT}`);
});
