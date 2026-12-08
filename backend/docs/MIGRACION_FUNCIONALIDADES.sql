-- =============================================================================
-- Migración de funcionalidades: Recuperación de contraseña, Notificaciones y Storage
-- Proyecto: Buzón de Sugerencias - Unidad Educativa Montepiedra
-- =============================================================================

-- 1. Tabla para códigos OTP de recuperación de contraseña
CREATE TABLE IF NOT EXISTS codigos_recuperacion (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  codigo_hash TEXT NOT NULL,
  expira_en TIMESTAMPTZ NOT NULL,
  usado BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_codigos_recuperacion_usuario_activo
  ON codigos_recuperacion (usuario_id, usado, expira_en DESC);

-- 2. Tabla de notificaciones internas para autores de sugerencias
CREATE TABLE IF NOT EXISTS notificaciones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  usuario_id UUID NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  sugerencia_id UUID REFERENCES sugerencias(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  mensaje TEXT NOT NULL,
  leida BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario_leida_fecha
  ON notificaciones (usuario_id, leida, created_at DESC);

-- =============================================================================
-- 3. Configuración de Supabase Storage (Bucket público para fotos de sugerencias)
-- =============================================================================
-- Pasos en el panel de Supabase (Storage -> New bucket):
--   1. Crear un bucket llamado: sugerencias-fotos
--      (o el nombre configurado en la variable de entorno STORAGE_BUCKET).
--   2. Marcar el bucket como "Public bucket" para que getPublicUrl() devuelva
--      URLs accesibles desde el navegador sin firma temporal.
--   3. Tamaño máximo recomendado por archivo: 3 MB (validado también por Multer).
--   4. Tipos MIME permitidos: image/jpeg, image/png, image/webp.
--
-- Alternativa vía SQL en Supabase (si se ejecuta con rol postgres/supabase_admin):
-- INSERT INTO storage.buckets (id, name, public)
-- VALUES ('sugerencias-fotos', 'sugerencias-fotos', true)
-- ON CONFLICT (id) DO NOTHING;
