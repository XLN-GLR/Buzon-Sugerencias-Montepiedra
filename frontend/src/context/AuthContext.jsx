import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import PropTypes from 'prop-types';
import { api } from '../utils/api';

const AuthContext = createContext();

function mapBackendUser(u) {
  if (!u) return null;
  const nombre = u.nombre || 'Usuario';
  return {
    usuario_id: u.id || u.usuario_id,
    cedula: u.cedula || '',
    nombre,
    rol: u.rol ? String(u.rol).toLowerCase() : 'alumno',
    correo: u.correo || '',
    curso: u.curso || 'N/A',
    avatar: u.foto_url || u.avatar || `https://api.dicebear.com/7.x/fun-emoji/svg?seed=${encodeURIComponent(nombre)}`,
    isFirstLogin: Boolean(u.es_primer_ingreso)
  };
}

export function AuthProvider({ children }) {
  const [profiles, setProfiles] = useState([]);

  // Usuario en sesión activa con manejo seguro de JSON.parse
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('user');
    if (!saved) return null;
    try {
      return JSON.parse(saved);
    } catch {
      localStorage.removeItem('user');
      localStorage.removeItem('token');
      return null;
    }
  });

  const refreshUser = useCallback(async () => {
    const token = localStorage.getItem('token');
    if (!token) return null;
    try {
      const fresh = await api.getCurrentUser();
      if (fresh) {
        const mapped = mapBackendUser(fresh);
        setUser(mapped);
        localStorage.setItem('user', JSON.stringify(mapped));
        return mapped;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  // Cargar nómina solo cuando un usuario autorizado (secretaría/admin) está autenticado con JWT
  const refreshProfiles = useCallback(async () => {
    const token = localStorage.getItem('token');
    if (!user || !token) return;
    const role = (user.rol || '').toLowerCase();
    if (!['secretaria', 'admin', 'administrador'].includes(role)) return;

    try {
      const res = await api.getUsers(user.rol);
      if (res && res.data && Array.isArray(res.data)) {
        setProfiles(res.data.map(mapBackendUser));
      }
    } catch (err) {
      console.warn('No se pudo cargar la nómina de usuarios:', err.message);
    }
  }, [user]);

  useEffect(() => {
    refreshProfiles();
  }, [refreshProfiles]);

  // Paso 1 de Login: validar cédula contra POST /auth/login
  const validateCedula = async (cedulaClean) => {
    try {
      const res = await api.login(cedulaClean);
      if (res.ok && res.data?.requiere_configuracion) {
        return {
          exists: true,
          isFirstLogin: true,
          user: mapBackendUser(res.data.usuario)
        };
      }
      if (res.status === 400 && res.data?.error && res.data.error.toLowerCase().includes('password')) {
        return {
          exists: true,
          isFirstLogin: false,
          user: { cedula: cedulaClean.trim() }
        };
      }
      return {
        exists: false,
        user: null,
        isFirstLogin: false,
        error: res.data?.error || 'La cédula ingresada no se encuentra registrada en la nómina institucional.'
      };
    } catch {
      return {
        exists: false,
        user: null,
        isFirstLogin: false,
        error: 'No se pudo conectar con el servidor de autenticación.'
      };
    }
  };

  // Paso 2A: Configuración de contraseña para primer ingreso (POST /auth/primer-ingreso)
  const setupPassword = async (cedulaClean, newPassword, keepCedulaAsPassword = false) => {
    try {
      const res = await api.setupFirstLoginPassword({
        cedula: cedulaClean,
        nueva_password: keepCedulaAsPassword ? undefined : newPassword,
        conservar_cedula: keepCedulaAsPassword
      });

      if (res.ok && res.data?.token && res.data?.usuario) {
        const loggedUser = mapBackendUser(res.data.usuario);
        localStorage.setItem('token', res.data.token);
        localStorage.setItem('user', JSON.stringify(loggedUser));
        setUser(loggedUser);
        return { success: true, user: loggedUser };
      }

      return {
        success: false,
        error: res.data?.error || 'Error al configurar la contraseña en el servidor.'
      };
    } catch {
      return {
        success: false,
        error: 'Error de conexión al configurar la contraseña.'
      };
    }
  };

  // Paso 2B: Login real con Cédula y Contraseña (POST /auth/login)
  const loginWithPassword = async (cedulaClean, password) => {
    try {
      const res = await api.login(cedulaClean, password);

      if (res.ok && res.data?.requiere_configuracion) {
        return {
          success: false,
          isFirstLogin: true,
          user: mapBackendUser(res.data.usuario)
        };
      }

      if (res.ok && res.data?.token && res.data?.usuario) {
        const loggedUser = mapBackendUser(res.data.usuario);
        localStorage.setItem('token', res.data.token);
        localStorage.setItem('user', JSON.stringify(loggedUser));
        setUser(loggedUser);
        return { success: true, user: loggedUser };
      }

      return {
        success: false,
        error: res.data?.error || 'Credenciales inválidas. Contraseña incorrecta.'
      };
    } catch {
      return {
        success: false,
        error: 'No se pudo conectar con el servidor de autenticación.'
      };
    }
  };

  // Cerrar sesión
  const logout = () => {
    setUser(null);
    setProfiles([]);
    localStorage.removeItem('user');
    localStorage.removeItem('token');
  };

  // Actualizar avatar/foto de estudiante o usuario conectado con backend
  const updateStudentAvatar = async (email, newAvatarUrl) => {
    try {
      const target = profiles.find(p => p.correo && p.correo.toLowerCase() === email.toLowerCase());
      if (target && target.usuario_id) {
        await api.updateUserPhoto(target.usuario_id, newAvatarUrl, user?.rol || 'secretaria', user?.usuario_id);
      }

      setProfiles(prev =>
        prev.map(p => (p.correo && p.correo.toLowerCase() === email.toLowerCase()) ? { ...p, avatar: newAvatarUrl } : p)
      );
      return true;
    } catch (err) {
      console.warn('Error al actualizar avatar:', err.message);
      return false;
    }
  };

  // Editar usuario completo conectado con Supabase
  const editUser = async (userId, updatedData) => {
    try {
      await api.updateUser(userId, {
        nombre: updatedData.nombre,
        cedula: updatedData.cedula,
        correo: updatedData.correo,
        rol: updatedData.rol,
        curso: updatedData.curso,
        foto_url: updatedData.avatar || updatedData.foto_url
      }, user?.rol || 'admin');

      const updatedProfiles = profiles.map(p => {
        if (p.usuario_id === userId || (p.cedula && p.cedula === updatedData.cedula)) {
          return {
            ...p,
            nombre: updatedData.nombre !== undefined ? updatedData.nombre : p.nombre,
            cedula: updatedData.cedula !== undefined ? updatedData.cedula : p.cedula,
            correo: updatedData.correo !== undefined ? updatedData.correo : p.correo,
            rol: updatedData.rol !== undefined ? updatedData.rol : p.rol,
            curso: updatedData.curso !== undefined ? updatedData.curso : p.curso,
            avatar: updatedData.avatar !== undefined ? updatedData.avatar : (updatedData.foto_url !== undefined ? updatedData.foto_url : p.avatar)
          };
        }
        return p;
      });

      setProfiles(updatedProfiles);

      if (user && (user.usuario_id === userId || user.cedula === updatedData.cedula)) {
        const activeUpdated = updatedProfiles.find(p => p.usuario_id === userId || p.cedula === updatedData.cedula);
        if (activeUpdated) {
          setUser(activeUpdated);
          localStorage.setItem('user', JSON.stringify(activeUpdated));
        }
      }

      return { success: true };
    } catch (e) {
      console.warn('Error al actualizar en backend:', e.message);
      return { success: false, error: e.message };
    }
  };

  // 1. Agregar usuario individual conectado con la BD de Supabase
  const addUser = async (userData) => {
    const cedulaClean = (userData.cedula || '').trim();
    const cedulaExists = profiles.some(p => p.cedula && p.cedula.trim() === cedulaClean);
    if (cedulaExists) {
      return { success: false, error: 'Ya existe un usuario registrado con este número de cédula.' };
    }

    try {
      const res = await api.createUser({
        cedula: cedulaClean,
        nombre: userData.nombre.trim(),
        correo: userData.correo.trim(),
        rol: userData.rol ? userData.rol.toLowerCase() : 'alumno',
        avatar: `https://api.dicebear.com/7.x/fun-emoji/svg?seed=${encodeURIComponent(userData.nombre)}`
      }, user?.rol || 'secretaria');

      const createdUserFromDb = res.data;
      const newUser = mapBackendUser({
        ...createdUserFromDb,
        curso: createdUserFromDb.curso || (userData.curso ? userData.curso.trim() : 'N/A')
      });

      setProfiles(prev => [newUser, ...prev]);
      return { success: true, user: newUser, source: 'backend' };
    } catch (error) {
      console.warn('Falla en la API Supabase backend al crear usuario:', error.message);
      return { success: false, error: error.message };
    }
  };

  // 2. Importar nómina masiva (CSV parseado) conectada con Supabase
  const importUsersBatch = async (usersList) => {
    const currentCedulas = new Set(profiles.map(p => (p.cedula || '').trim()));
    const newItemsToBackend = [];

    usersList.forEach((u) => {
      const cedulaClean = (u.cedula || '').toString().trim();
      if (cedulaClean && !currentCedulas.has(cedulaClean)) {
        currentCedulas.add(cedulaClean);
        newItemsToBackend.push({
          cedula: cedulaClean,
          nombre: (u.nombre || 'Estudiante Importado').trim(),
          rol: (u.rol || 'alumno').toLowerCase(),
          correo: (u.correo || `${cedulaClean}@alumno.montepiedra.edu.ec`).trim(),
          curso: (u.curso || '1ro de Bachillerato').trim(),
          avatar: `https://api.dicebear.com/7.x/fun-emoji/svg?seed=${encodeURIComponent(u.nombre || cedulaClean)}`
        });
      }
    });

    if (newItemsToBackend.length === 0) {
      return { success: true, count: 0 };
    }

    try {
      const res = await api.importUsersBatch(newItemsToBackend, user?.rol || 'secretaria');
      const createdList = res.data || [];
      const newProfiles = createdList.map(mapBackendUser);

      setProfiles(prev => [...newProfiles, ...prev]);
      return { success: true, count: res.count || newProfiles.length, source: 'backend' };
    } catch (error) {
      console.warn('Backend importUsersBatch falló:', error.message);
      return { success: false, error: error.message };
    }
  };

  // 3. Eliminar usuario conectado a Supabase
  const deleteUser = async (usuario_id) => {
    try {
      const res = await api.deleteUser(usuario_id, user?.rol || 'secretaria');
      if (res && res.success) {
        setProfiles(prev => prev.filter(p => p.usuario_id !== usuario_id));
        return { success: true };
      }
      return { success: false, error: 'No se pudo eliminar el usuario en el backend.' };
    } catch (e) {
      console.warn('Error al eliminar en backend Supabase:', e.message);
      return { success: false, error: e.message || 'Error al eliminar el usuario.' };
    }
  };

  // 4. Exportar nómina a CSV
  const exportUsersCSV = () => {
    const headers = ['Cédula', 'Nombre Completo', 'Rol', 'Correo Institucional', 'Curso'];
    const rows = profiles.map(p => [
      p.cedula,
      `"${p.nombre}"`,
      p.rol,
      p.correo,
      `"${p.curso || 'N/A'}"`
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF'
      + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Nomina_Montepiedra_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <AuthContext.Provider value={{
      user,
      profiles,
      refreshUser,
      refreshProfiles,
      validateCedula,
      setupPassword,
      loginWithPassword,
      logout,
      updateStudentAvatar,
      editUser,
      addUser,
      importUsersBatch,
      deleteUser,
      exportUsersCSV
    }}>
      {children}
    </AuthContext.Provider>
  );
}

AuthProvider.propTypes = {
  children: PropTypes.node.isRequired
};

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth debe ser utilizado dentro de un AuthProvider');
  }
  return context;
}
