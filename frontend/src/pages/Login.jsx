import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api, validateEcuadorianCedula } from '../utils/api';
import { 
  GraduationCap, 
  ShieldCheck, 
  BookOpen, 
  FileSpreadsheet, 
  CreditCard, 
  Lock, 
  AlertTriangle, 
  AlertCircle, 
  Sparkles,
  ArrowRight,
  ArrowLeft,
  KeyRound,
  Mail,
  CheckCircle2
} from 'lucide-react';
import logoImg from '../assets/logo.png';
import './Pages.css';

export default function Login() {
  const { validateCedula, setupPassword, loginWithPassword } = useAuth();
  const navigate = useNavigate();

  // Estados del flujo de autenticación: 'cedula' -> 'password' | 'setup_password' | 'forgot_request' | 'forgot_reset'
  const [step, setStep] = useState('cedula'); 
  const [cedula, setCedula] = useState('');
  const [cedulaError, setCedulaError] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [keepCedula, setKeepCedula] = useState(true);
  const [currentUser, setCurrentUser] = useState(null);

  // Estados de recuperación de contraseña
  const [recoveryIdentifier, setRecoveryIdentifier] = useState('');
  const [recoveryTarget, setRecoveryTarget] = useState({ correo: undefined, cedula: undefined });
  const [otpCode, setOtpCode] = useState('');
  const [recoveryNewPassword, setRecoveryNewPassword] = useState('');
  const [recoveryConfirmPassword, setRecoveryConfirmPassword] = useState('');
  
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [loading, setLoading] = useState(false);

  // Lista de credenciales de prueba para facilitar evaluación (con Cédulas Módulo 10 Válidas)
  const testAccounts = [
    { role: 'Alumno', name: 'Daniel Mendoza', cedula: '0950130260', email: 'daniel.mendoza@alumno.montepiedra.edu.ec', Icon: GraduationCap },
    { role: 'Administrador', name: 'Ing. Mauricio Ramos', cedula: '0917240327', email: 'admin@montepiedra.edu.ec', Icon: ShieldCheck },
    { role: 'Profesor', name: 'Dr. Gabriel Villalba', cedula: '0923456784', email: 'profesor@montepiedra.edu.ec', Icon: BookOpen },
    { role: 'Secretaría', name: 'Lcda. Elizabeth Ponce', cedula: '0950764043', email: 'secretaria@montepiedra.edu.ec', Icon: FileSpreadsheet }
  ];

  // Manejador de cambio en input de Cédula
  const handleCedulaInputChange = (val) => {
    const clean = val.replace(/\D/g, '').slice(0, 10);
    setCedula(clean);
    setErrorMsg('');

    if (clean.length > 0) {
      const validation = validateEcuadorianCedula(clean);
      if (!validation.isValid) {
        setCedulaError(validation.message);
      } else {
        setCedulaError('');
      }
    } else {
      setCedulaError('');
    }
  };

  // Paso 1: Validar Número de Cédula contra el backend
  const handleCedulaSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');
    const cleanCedula = cedula.trim();

    const validation = validateEcuadorianCedula(cleanCedula);
    if (!validation.isValid) {
      setCedulaError(validation.message);
      return;
    }

    setLoading(true);
    const result = await validateCedula(cleanCedula);
    setLoading(false);

    if (!result.exists) {
      setErrorMsg(result.error || 'La cédula ingresada no se encuentra registrada en la nómina institucional.');
      return;
    }

    setCurrentUser(result.user);

    if (result.isFirstLogin) {
      setStep('setup_password');
    } else {
      setStep('password');
    }
  };

  // Paso 2A: Configuración de contraseña (Primer ingreso)
  const handleSetupPasswordSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!keepCedula) {
      if (!newPassword || newPassword.length < 4) {
        setErrorMsg('La contraseña debe tener al menos 4 caracteres.');
        return;
      }
      if (newPassword !== confirmPassword) {
        setErrorMsg('Las contraseñas no coinciden. Por favor verifíquelas.');
        return;
      }
    }

    setLoading(true);
    const result = await setupPassword(currentUser.cedula, newPassword, keepCedula);
    setLoading(false);

    if (result.success) {
      navigate('/');
    } else {
      setErrorMsg(result.error || 'Error al configurar la contraseña.');
    }
  };

  // Paso 2B: Iniciar sesión con contraseña
  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!password) {
      setErrorMsg('Por favor ingrese su contraseña.');
      return;
    }

    setLoading(true);
    const result = await loginWithPassword(currentUser.cedula, password);
    setLoading(false);

    if (result.success) {
      navigate('/');
    } else if (result.isFirstLogin && result.user) {
      setCurrentUser(result.user);
      setStep('setup_password');
    } else {
      setErrorMsg(result.error || 'Contraseña incorrecta.');
    }
  };

  const handleSelectTestAccount = (testCedula) => {
    setCedula(testCedula);
    setErrorMsg('');
    setSuccessMsg('');
    setStep('cedula');
  };

  // Iniciar flujo de recuperación de contraseña
  const handleOpenForgotPassword = () => {
    const prefilled = currentUser?.cedula || cedula || '';
    setRecoveryIdentifier(prefilled);
    setRecoveryTarget({ correo: undefined, cedula: undefined });
    setOtpCode('');
    setRecoveryNewPassword('');
    setRecoveryConfirmPassword('');
    setErrorMsg('');
    setSuccessMsg('');
    setStep('forgot_request');
  };

  // Paso de recuperación 1: Solicitar código OTP por correo o cédula
  const handleForgotRequestSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    const trimmed = recoveryIdentifier.trim();
    if (!trimmed) {
      setErrorMsg('Ingresa tu correo institucional o número de cédula.');
      return;
    }

    let correo;
    let targetCedula;

    if (trimmed.includes('@')) {
      correo = trimmed;
    } else if (/^\d+$/.test(trimmed)) {
      targetCedula = trimmed;
    } else {
      setErrorMsg('Ingresa un correo institucional válido (con @) o un número de cédula (solo dígitos).');
      return;
    }

    setLoading(true);
    try {
      const res = await api.forgotPassword({ correo, cedula: targetCedula });
      if (res.ok) {
        setRecoveryTarget({ correo, cedula: targetCedula });
        setSuccessMsg(
          res.data?.message ||
            'Si los datos coinciden con un usuario registrado, recibirás un código de 6 dígitos en tu correo institucional.'
        );
        setStep('forgot_reset');
      } else if (res.status === 429) {
        setErrorMsg(
          res.data?.error ||
            res.data?.message ||
            'Has alcanzado el límite de intentos. Espera unos minutos antes de volver a intentarlo.'
        );
      } else if (res.status === 503) {
        setErrorMsg(
          res.data?.error ||
            res.data?.message ||
            'El servicio de correo institucional no está configurado o disponible en este momento.'
        );
      } else if (res.status === 400) {
        setErrorMsg(
          res.data?.error ||
            res.data?.message ||
            'Los datos ingresados no son válidos. Verifica tu correo o cédula.'
        );
      } else {
        setErrorMsg(
          res.data?.error ||
            res.data?.message ||
            'No se pudo procesar la solicitud de recuperación.'
        );
      }
    } catch {
      setErrorMsg('Error de conexión al solicitar el código de recuperación.');
    } finally {
      setLoading(false);
    }
  };

  // Paso de recuperación 2: Verificar OTP y restablecer contraseña
  const handleForgotResetSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanCode = otpCode.trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      setErrorMsg('Ingresa el código OTP de 6 dígitos enviado a tu correo.');
      return;
    }

    if (!recoveryNewPassword || recoveryNewPassword.length < 6) {
      setErrorMsg('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (recoveryNewPassword !== recoveryConfirmPassword) {
      setErrorMsg('Las contraseñas no coinciden. Por favor verifíquelas.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.resetPassword({
        correo: recoveryTarget.correo,
        cedula: recoveryTarget.cedula,
        codigo: cleanCode,
        nueva_password: recoveryNewPassword
      });

      if (res.ok) {
        setSuccessMsg(
          res.data?.message ||
            'Tu contraseña ha sido restablecida correctamente. Ya puedes iniciar sesión.'
        );
        setPassword('');
        setCurrentUser(null);
        if (recoveryTarget.cedula) {
          setCedula(recoveryTarget.cedula);
        }
        setOtpCode('');
        setRecoveryNewPassword('');
        setRecoveryConfirmPassword('');
        setStep('cedula');
      } else if (res.status === 400) {
        setErrorMsg(
          res.data?.error ||
            res.data?.message ||
            'El código ingresado es inválido o ha expirado. Verifica e inténtalo nuevamente.'
        );
      } else if (res.status === 429) {
        setErrorMsg(
          res.data?.error ||
            res.data?.message ||
            'Has superado el límite de intentos permitidos. Espera unos minutos o solicita un nuevo código.'
        );
      } else {
        setErrorMsg(
          res.data?.error ||
            res.data?.message ||
            'No se pudo restablecer la contraseña.'
        );
      }
    } catch {
      setErrorMsg('Error de conexión al restablecer la contraseña.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-container">
      <div className="login-card animate-fadeIn">
        {/* Cabecera Institucional */}
        <div className="login-header">
          <img src={logoImg} alt="Logo Montepiedra" className="login-logo" />
          <h1 className="login-title">MONTEPIEDRA</h1>
          <p className="login-subtitle">Buzón de Sugerencias Institucional</p>
        </div>

        {successMsg && (
          <div className="alert-banner alert-success animate-fadeIn" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
            <span>{successMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div className="alert-banner alert-error animate-fadeIn" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <AlertTriangle size={18} color="#DC2626" style={{ flexShrink: 0 }} />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* PASO 1: Ingreso de Cédula */}
        {step === 'cedula' && (
          <form onSubmit={handleCedulaSubmit} className="login-form">
            <div className="form-group">
              <label className="form-label" htmlFor="cedula-input">
                Número de Cédula de Identidad
              </label>
              <div className="input-icon-wrapper" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span className="input-prefix-icon" style={{ position: 'absolute', left: '0.75rem', display: 'flex', alignItems: 'center', pointerEvents: 'none', color: 'var(--color-text-muted)' }}>
                  <CreditCard size={18} />
                </span>
                <input
                  id="cedula-input"
                  type="text"
                  placeholder="Ej. 0923456781"
                  value={cedula}
                  onChange={(e) => handleCedulaInputChange(e.target.value)}
                  maxLength={10}
                  required
                  autoFocus
                  style={{ paddingLeft: '2.5rem' }}
                  className={`login-input ${cedulaError ? 'input-invalid' : ''}`}
                />
              </div>
              {cedulaError ? (
                <p className="input-error-msg" style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', color: '#DC2626', fontSize: '0.8rem', marginTop: '0.35rem' }}>
                  <AlertCircle size={14} /> {cedulaError}
                </p>
              ) : (
                <p className="form-help">
                  Ingresa tu número de cédula ecuatoriana de 10 dígitos (provincia 01-24) registrado en secretaría.
                </p>
              )}
            </div>

            <button 
              type="submit" 
              className="btn btn-primary login-submit-btn" 
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
              disabled={loading || Boolean(cedulaError) || !cedula}
            >
              <span>{loading ? 'Validando Cédula...' : 'Continuar'}</span>
              <ArrowRight size={16} />
            </button>
          </form>
        )}

        {/* PASO 2A: Configuración de Contraseña (Primer Ingreso) */}
        {step === 'setup_password' && currentUser && (
          <form onSubmit={handleSetupPasswordSubmit} className="login-form animate-fadeIn">
            <div className="first-login-banner">
              <div className="user-avatar-badge">
                <img src={currentUser.avatar} alt="Avatar" className="setup-avatar" />
                <div>
                  <h3 className="setup-user-name">¡Bienvenido(a), {currentUser.nombre}!</h3>
                  <span className={`badge-role-pill role-${currentUser.rol}`}>
                    {currentUser.rol.toUpperCase()} • {currentUser.correo}
                  </span>
                </div>
              </div>
              <p className="setup-instructions">
                Este es tu <strong>primer ingreso al sistema</strong>. Elige cómo deseas proteger tu cuenta institucional:
              </p>
            </div>

            <div className="setup-options-group">
              <label className={`setup-option-card ${keepCedula ? 'active' : ''}`}>
                <input 
                  type="radio" 
                  name="passwordChoice" 
                  checked={keepCedula} 
                  onChange={() => setKeepCedula(true)} 
                />
                <div className="option-text">
                  <strong>Mantener mi cédula como contraseña</strong>
                  <span>Tu contraseña predeterminada será tu número de cédula ({currentUser.cedula}).</span>
                </div>
              </label>

              <label className={`setup-option-card ${!keepCedula ? 'active' : ''}`}>
                <input 
                  type="radio" 
                  name="passwordChoice" 
                  checked={!keepCedula} 
                  onChange={() => setKeepCedula(false)} 
                />
                <div className="option-text">
                  <strong>Crear una nueva contraseña personalizada</strong>
                  <span>Establece una clave secreta segura para tus próximos accesos.</span>
                </div>
              </label>
            </div>

            {!keepCedula && (
              <div className="custom-password-inputs animate-fadeIn">
                <div className="form-group">
                  <label className="form-label" htmlFor="new-pass">Nueva Contraseña</label>
                  <input
                    id="new-pass"
                    type="password"
                    placeholder="Mínimo 4 caracteres"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required={!keepCedula}
                  />
                </div>
                <div className="form-group">
                  <label className="form-label" htmlFor="conf-pass">Confirmar Contraseña</label>
                  <input
                    id="conf-pass"
                    type="password"
                    placeholder="Repita la nueva contraseña"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required={!keepCedula}
                  />
                </div>
              </div>
            )}

            <div className="setup-actions">
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={() => setStep('cedula')}
              >
                Volver
              </button>
              <button 
                type="submit" 
                className="btn btn-primary" 
                disabled={loading}
              >
                {loading ? 'Guardando...' : 'Guardar y Acceder'}
              </button>
            </div>
          </form>
        )}

        {/* PASO 2B: Ingreso con Contraseña Registrada */}
        {step === 'password' && currentUser && (
          <form onSubmit={handlePasswordSubmit} className="login-form animate-fadeIn">
            <div className="user-identify-box">
              {currentUser.avatar ? (
                <img src={currentUser.avatar} alt="Avatar" className="identify-avatar" />
              ) : (
                <div className="identify-avatar" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--color-primary-light)', color: 'var(--color-primary)' }}>
                  <CreditCard size={20} />
                </div>
              )}
              <div>
                <strong className="identify-name">{currentUser.nombre || `Cédula: ${currentUser.cedula}`}</strong>
                <span className="identify-role">{currentUser.correo || 'Verificación de identidad institucional'}</span>
              </div>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="password-input">
                Contraseña
              </label>
              <div className="input-icon-wrapper" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span className="input-prefix-icon" style={{ position: 'absolute', left: '0.75rem', display: 'flex', alignItems: 'center', pointerEvents: 'none', color: 'var(--color-text-muted)' }}>
                  <Lock size={18} />
                </span>
                <input
                  id="password-input"
                  type="password"
                  placeholder="Ingresa tu contraseña"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoFocus
                  style={{ paddingLeft: '2.5rem' }}
                  className="login-input"
                />
              </div>
              <p className="form-help">
                Si no la has cambiado, tu contraseña es tu número de cédula.
              </p>
            </div>

            <div className="login-action-buttons">
              <button 
                type="button" 
                className="btn btn-secondary" 
                onClick={() => { setStep('cedula'); setPassword(''); }}
              >
                Cambiar Cédula
              </button>
              <button 
                type="submit" 
                className="btn btn-primary" 
                disabled={loading}
              >
                {loading ? 'Ingresando...' : 'Iniciar Sesión'}
              </button>
            </div>
          </form>
        )}

        {/* Enlace de recuperación debajo del formulario de inicio de sesión */}
        {(step === 'cedula' || step === 'password') && (
          <div style={{ textAlign: 'center', marginTop: '1rem' }}>
            <button
              type="button"
              onClick={handleOpenForgotPassword}
              style={{
                background: 'transparent',
                border: 'none',
                padding: '0.25rem 0.5rem',
                color: 'var(--color-primary)',
                fontSize: '0.875rem',
                fontWeight: 600,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                cursor: 'pointer'
              }}
            >
              <KeyRound size={15} />
              <span>¿Olvidaste tu contraseña?</span>
            </button>
          </div>
        )}

        {/* RECUPERACIÓN PASO 1: Solicitar código OTP */}
        {step === 'forgot_request' && (
          <form onSubmit={handleForgotRequestSubmit} className="login-form animate-fadeIn">
            <div className="form-group">
              <label className="form-label" htmlFor="recovery-identifier-input">
                Recuperar Contraseña
              </label>
              <div className="input-icon-wrapper" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span className="input-prefix-icon" style={{ position: 'absolute', left: '0.75rem', display: 'flex', alignItems: 'center', pointerEvents: 'none', color: 'var(--color-text-muted)' }}>
                  <Mail size={18} />
                </span>
                <input
                  id="recovery-identifier-input"
                  type="text"
                  placeholder="Correo institucional o número de cédula"
                  value={recoveryIdentifier}
                  onChange={(e) => {
                    setRecoveryIdentifier(e.target.value);
                    setErrorMsg('');
                  }}
                  required
                  autoFocus
                  style={{ paddingLeft: '2.5rem' }}
                  className="login-input"
                />
              </div>
              <p className="form-help">
                Ingresa tu correo institucional o tu número de cédula para enviarte un código de verificación de 6 dígitos.
              </p>
            </div>

            <div className="login-action-buttons">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setErrorMsg('');
                  setSuccessMsg('');
                  setStep('cedula');
                }}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
              >
                <ArrowLeft size={16} />
                <span>Volver</span>
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={loading || !recoveryIdentifier.trim()}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
              >
                <span>{loading ? 'Enviando...' : 'Enviar Código'}</span>
                <ArrowRight size={16} />
              </button>
            </div>
          </form>
        )}

        {/* RECUPERACIÓN PASO 2: Ingresar OTP y nueva contraseña */}
        {step === 'forgot_reset' && (
          <form onSubmit={handleForgotResetSubmit} className="login-form animate-fadeIn">
            <div className="form-group">
              <label className="form-label" htmlFor="otp-code-input">
                Código de Verificación (6 dígitos)
              </label>
              <div className="input-icon-wrapper" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span className="input-prefix-icon" style={{ position: 'absolute', left: '0.75rem', display: 'flex', alignItems: 'center', pointerEvents: 'none', color: 'var(--color-text-muted)' }}>
                  <KeyRound size={18} />
                </span>
                <input
                  id="otp-code-input"
                  type="text"
                  inputMode="numeric"
                  placeholder="Ej. 123456"
                  value={otpCode}
                  onChange={(e) => {
                    setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6));
                    setErrorMsg('');
                  }}
                  maxLength={6}
                  required
                  autoFocus
                  style={{ paddingLeft: '2.5rem', letterSpacing: '0.2em' }}
                  className="login-input"
                />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="recovery-new-pass">
                Nueva Contraseña
              </label>
              <div className="input-icon-wrapper" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span className="input-prefix-icon" style={{ position: 'absolute', left: '0.75rem', display: 'flex', alignItems: 'center', pointerEvents: 'none', color: 'var(--color-text-muted)' }}>
                  <Lock size={18} />
                </span>
                <input
                  id="recovery-new-pass"
                  type="password"
                  placeholder="Mínimo 6 caracteres"
                  value={recoveryNewPassword}
                  onChange={(e) => {
                    setRecoveryNewPassword(e.target.value);
                    setErrorMsg('');
                  }}
                  minLength={6}
                  required
                  style={{ paddingLeft: '2.5rem' }}
                  className="login-input"
                />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label" htmlFor="recovery-confirm-pass">
                Confirmar Nueva Contraseña
              </label>
              <div className="input-icon-wrapper" style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <span className="input-prefix-icon" style={{ position: 'absolute', left: '0.75rem', display: 'flex', alignItems: 'center', pointerEvents: 'none', color: 'var(--color-text-muted)' }}>
                  <Lock size={18} />
                </span>
                <input
                  id="recovery-confirm-pass"
                  type="password"
                  placeholder="Repita la nueva contraseña"
                  value={recoveryConfirmPassword}
                  onChange={(e) => {
                    setRecoveryConfirmPassword(e.target.value);
                    setErrorMsg('');
                  }}
                  minLength={6}
                  required
                  style={{ paddingLeft: '2.5rem' }}
                  className="login-input"
                />
              </div>
            </div>

            <div className="login-action-buttons">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setErrorMsg('');
                  setSuccessMsg('');
                  setStep('forgot_request');
                }}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
              >
                <ArrowLeft size={16} />
                <span>Volver</span>
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={loading}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
              >
                <span>{loading ? 'Restableciendo...' : 'Restablecer Contraseña'}</span>
                <CheckCircle2 size={16} />
              </button>
            </div>
          </form>
        )}

        {/* Sección de Cédulas de Prueba Rápidas (solo en desarrollo) */}
        {import.meta.env.DEV && (
          <div className="test-credentials-section">
            <div className="test-credentials-header" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <Sparkles size={16} color="var(--color-primary)" />
              <span>Cédulas de Prueba por Rol Institucional:</span>
            </div>
            <div className="test-credentials-grid">
              {testAccounts.map((acc) => {
                const ChipIcon = acc.Icon;
                return (
                  <button
                    key={acc.cedula}
                    type="button"
                    className={`test-acc-chip ${cedula === acc.cedula ? 'selected' : ''}`}
                    onClick={() => handleSelectTestAccount(acc.cedula)}
                    title={`Usar cédula de ${acc.name} (${acc.role})`}
                  >
                    <span className="chip-icon" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <ChipIcon size={16} />
                    </span>
                    <div className="chip-info">
                      <span className="chip-role">{acc.role}</span>
                      <span className="chip-cedula">{acc.cedula}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="login-footer">
          <span>Unidad Educativa Montepiedra &copy; {new Date().getFullYear()}</span>
        </div>
      </div>
    </div>
  );
}
