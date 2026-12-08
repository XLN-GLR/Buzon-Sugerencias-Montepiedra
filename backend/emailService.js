import nodemailer from 'nodemailer';
import { Config } from './config.js';

/**
 * Escapa caracteres HTML básicos para evitar inyección en plantillas de correo.
 * @param {string} value
 * @returns {string}
 */
const escapeHtml = (value) =>
  String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/**
 * Indica si las credenciales SMTP requeridas están configuradas en el servidor.
 * @returns {boolean}
 */
export function isEmailConfigured() {
  return Boolean(Config.SMTP_USER && Config.SMTP_PASS);
}

/**
 * Crea el transporter SMTP de Nodemailer usando la configuración del entorno.
 * @returns {import('nodemailer').Transporter}
 */
const createTransporter = () => {
  if (!isEmailConfigured()) {
    throw new Error('El servicio de correo (SMTP_USER / SMTP_PASS) no está configurado en el servidor.');
  }

  return nodemailer.createTransport({
    host: Config.SMTP_HOST,
    port: Config.SMTP_PORT,
    secure: Config.SMTP_PORT === 465,
    auth: {
      user: Config.SMTP_USER,
      pass: Config.SMTP_PASS
    }
  });
};

/**
 * Envía el correo institucional con el código OTP de 6 dígitos para restablecer la contraseña.
 * @param {{ to: string, nombre?: string, codigo: string }} params
 * @returns {Promise<void>}
 */
export async function sendPasswordResetEmail({ to, nombre, codigo }) {
  const transporter = createTransporter();
  const safeNombre = escapeHtml(nombre || 'Usuario');
  const safeCodigo = escapeHtml(codigo);

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #1f2937; background-color: #f9fafb; border-radius: 8px;">
      <div style="background-color: #ffffff; padding: 28px; border-radius: 8px; border: 1px solid #e5e7eb;">
        <h2 style="margin-top: 0; color: #1e3a8a; font-size: 20px;">Unidad Educativa Montepiedra</h2>
        <p style="font-size: 15px; line-height: 1.5;">Hola, <strong>${safeNombre}</strong>:</p>
        <p style="font-size: 15px; line-height: 1.5;">
          Recibimos una solicitud para restablecer la contraseña de tu cuenta en el Buzón de Sugerencias.
          Usa el siguiente código de verificación:
        </p>
        <div style="margin: 24px 0; text-align: center;">
          <span style="display: inline-block; font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #1e3a8a; background-color: #eff6ff; padding: 14px 24px; border-radius: 8px; border: 1px solid #bfdbfe;">
            ${safeCodigo}
          </span>
        </div>
        <p style="font-size: 14px; color: #4b5563; line-height: 1.5;">
          Este código expirará en <strong>15 minutos</strong>.
        </p>
        <p style="font-size: 13px; color: #6b7280; line-height: 1.5; margin-bottom: 0;">
          Si no solicitaste este cambio, puedes ignorar este correo de forma segura; tu contraseña actual seguirá intacta.
        </p>
      </div>
    </div>
  `;

  await transporter.sendMail({
    from: `"Unidad Educativa Montepiedra" <${Config.SMTP_USER}>`,
    to,
    subject: 'Código de recuperación de contraseña - Buzón Montepiedra',
    text: `Hola ${nombre || 'Usuario'}, tu código de recuperación es: ${codigo}. Expira en 15 minutos. Si no solicitaste este cambio, ignora este correo.`,
    html
  });
}

export default {
  isEmailConfigured,
  sendPasswordResetEmail
};
