import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { api } from '../utils/api';
import { Bell, Moon, Sun } from 'lucide-react';
import styles from './Header.module.css';

function formatNotificationDate(dateValue) {
  if (!dateValue) return '';
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export default function Header() {
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isMarkingAll, setIsMarkingAll] = useState(false);
  const notificationRef = useRef(null);

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!user || !token) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    let cancelled = false;

    const loadNotifications = async () => {
      try {
        const res = await api.getNotifications();
        if (!cancelled) {
          setNotifications(Array.isArray(res.data) ? res.data : []);
          setUnreadCount(typeof res.no_leidas === 'number' ? res.no_leidas : 0);
        }
      } catch {
        // Silenciar errores de red/polling en el header para no interrumpir la navegación
      }
    };

    loadNotifications();
    const intervalId = setInterval(loadNotifications, 60000);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [user]);

  useEffect(() => {
    if (!isDropdownOpen) return;

    const handleClickOutside = (event) => {
      if (notificationRef.current && !notificationRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
    };

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setIsDropdownOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isDropdownOpen]);

  if (!user) return null;

  // Map roles to Spanish friendly tags
  const getRoleLabel = (rol) => {
    switch (rol) {
      case 'alumno': return 'Estudiante';
      case 'profesor': return 'Profesor';
      case 'administrador':
      case 'admin': return 'Administrador';
      case 'secretaria': return 'Secretaría';
      default: return rol;
    }
  };

  const handleProfileClick = () => {
    navigate('/perfil');
  };

  const handleToggleDropdown = () => {
    setIsDropdownOpen((prev) => !prev);
  };

  const handleMarkAsRead = async (notif) => {
    if (!notif || notif.leida) return;
    try {
      await api.markNotificationRead(notif.id);
      setNotifications((prev) =>
        prev.map((item) => (item.id === notif.id ? { ...item, leida: true } : item))
      );
      setUnreadCount((prev) => Math.max(0, prev - 1));
    } catch {
      // Ignorar fallo puntual al marcar notificación
    }
  };

  const handleMarkAllRead = async () => {
    if (unreadCount === 0 || isMarkingAll) return;
    setIsMarkingAll(true);
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((item) => ({ ...item, leida: true })));
      setUnreadCount(0);
    } catch {
      // Ignorar fallo puntual al marcar todas
    } finally {
      setIsMarkingAll(false);
    }
  };

  return (
    <header className={styles.header}>
      <div className={styles.headerContainer}>
        {/* Left Side placeholder */}
        <div className={styles.pageTitlePlaceholder}>
          {/* Vacío ya que la barra lateral contiene el título */}
        </div>

        {/* Right Side: Notifications, Dark Mode & User Profile details */}
        <div className={styles.userSection}>
          {/* Campana de Notificaciones */}
          <div className={styles.notificationWrapper} ref={notificationRef}>
            <button
              type="button"
              className={styles.notificationButton}
              onClick={handleToggleDropdown}
              aria-label="Notificaciones"
              aria-expanded={isDropdownOpen}
              title="Notificaciones"
            >
              <Bell size={18} />
              {unreadCount > 0 && (
                <span className={styles.notificationBadge}>
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

            {isDropdownOpen && (
              <div className={styles.notificationDropdown} role="region" aria-label="Lista de notificaciones">
                <div className={styles.dropdownHeader}>
                  <span className={styles.dropdownTitle}>Notificaciones</span>
                  <button
                    type="button"
                    className={styles.markAllButton}
                    onClick={handleMarkAllRead}
                    disabled={unreadCount === 0 || isMarkingAll}
                  >
                    Marcar todas como leídas
                  </button>
                </div>

                <div className={styles.notificationList}>
                  {notifications.length === 0 ? (
                    <div className={styles.emptyNotifications}>
                      <Bell size={24} className={styles.emptyIcon} />
                      <p className={styles.emptyText}>No tienes notificaciones por ahora.</p>
                    </div>
                  ) : (
                    notifications.map((notif) => {
                      const isUnread = !notif.leida;
                      const formattedDate = formatNotificationDate(
                        notif.created_at || notif.fecha_creacion || notif.fecha
                      );
                      return (
                        <button
                          key={notif.id}
                          type="button"
                          className={`${styles.notificationItem} ${isUnread ? styles.notificationUnread : ''}`}
                          onClick={() => handleMarkAsRead(notif)}
                        >
                          <div className={styles.notificationItemHeader}>
                            <span className={styles.notificationTitle}>{notif.titulo}</span>
                            {isUnread && <span className={styles.unreadDot} aria-label="No leída" />}
                          </div>
                          <p className={styles.notificationMessage}>{notif.mensaje}</p>
                          {formattedDate && (
                            <span className={styles.notificationDate}>{formattedDate}</span>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Botón de Modo Oscuro */}
          <button 
            className={styles.themeToggle} 
            onClick={toggleTheme}
            aria-label="Alternar modo oscuro"
            title={theme === 'light' ? 'Activar Modo Oscuro' : 'Activar Modo Claro'}
          >
            <span className={styles.toggleIcon} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
            </span>
          </button>

          {/* Widget de Usuario y Avatar */}
          <div className={styles.profileWidget} onClick={handleProfileClick} title="Ver mi perfil">
            <div className={styles.profileText}>
              <span className={styles.userName}>{user.nombre}</span>
              <span className={`${styles.roleTag} ${styles[`role-${user.rol}`]}`}>
                {getRoleLabel(user.rol)}
              </span>
            </div>
            <img 
              src={user.avatar || 'https://api.dicebear.com/7.x/fun-emoji/svg?seed=avatar'} 
              alt={`Avatar de ${user.nombre}`} 
              className={styles.avatar} 
            />
          </div>
        </div>
      </div>
    </header>
  );
}
