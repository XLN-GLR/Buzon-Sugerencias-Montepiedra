import dotenv from 'dotenv';
dotenv.config();

const NODE_ENV = process.env.NODE_ENV || 'development';

if (NODE_ENV === 'production' && !process.env.JWT_SECRET) {
  console.warn('[ADVERTENCIA DE SEGURIDAD] NODE_ENV=production pero JWT_SECRET no está definido. Configura JWT_SECRET en las variables de entorno.');
}

export const Config = {
  PORT: process.env.PORT || 8080,
  HOST: process.env.HOST || '0.0.0.0',
  NODE_ENV,
  SUPABASE_URL: process.env.SUPABASE_URL,
  SUPABASE_KEY: process.env.SUPABASE_KEY,
  JWT_SECRET: process.env.JWT_SECRET || 'montepiedra-dev-secret-change-in-production',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '8h',
  CORS_ORIGIN: process.env.CORS_ORIGIN || '',
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  SMTP_HOST: process.env.SMTP_HOST || 'smtp.gmail.com',
  SMTP_PORT: Number(process.env.SMTP_PORT) || 587,
  STORAGE_BUCKET: process.env.STORAGE_BUCKET || 'sugerencias-fotos'
};

if (!Config.SUPABASE_URL || !Config.SUPABASE_KEY) {
  throw new Error("Faltan las credenciales de Supabase en el archivo .env");
}
