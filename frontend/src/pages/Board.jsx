import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { api, getAuthorInfo, formatRole } from '../utils/api';
import { 
  MessageCircle, 
  ThumbsUp, 
  ThumbsDown, 
  Search, 
  Tag, 
  CheckSquare, 
  ArrowUpDown, 
  Flame, 
  RefreshCw, 
  X, 
  Send, 
  Clock, 
  AlertOctagon, 
  AlertTriangle, 
  User, 
  Wifi, 
  ChevronLeft, 
  ChevronRight,
  MessageSquare,
  Trash2,
  Edit3,
  Upload,
  Loader2,
  Globe,
  FileText,
  EyeOff
} from 'lucide-react';
import './Pages.css';

const ITEMS_PER_PAGE = 6;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_SIZE_BYTES = 3 * 1024 * 1024; // 3 MB

export default function Board() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('public'); // 'public' | 'mine'
  const [suggestions, setSuggestions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterCategory, setFilterCategory] = useState('Todas');
  const [filterStatus, setFilterStatus] = useState('Todos');
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState('recientes'); // 'recientes', 'antiguas', 'votadas'
  const [errorMessage, setErrorMessage] = useState('');
  const [votingId, setVotingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  // Paginación estricta de 6 sugerencias por página
  const [currentPage, setCurrentPage] = useState(1);

  // Registro en tiempo real de conteo de comentarios por sugerencia { [id]: count }
  const [commentCounts, setCommentCounts] = useState({});

  // Estados para el Modal Flotante de Detalles y Comentarios Split
  const [activeCommentsSug, setActiveCommentsSug] = useState(null);
  const [comments, setComments] = useState([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [newCommentText, setNewCommentText] = useState('');
  const [commentError, setCommentError] = useState('');
  const [commentErrorStatus, setCommentErrorStatus] = useState(null);
  const [commentSubmitting, setCommentSubmitting] = useState(false);

  // Estados para el Modal de Edición de Sugerencia Propia
  const [editingSug, setEditingSug] = useState(null);
  const [editTitulo, setEditTitulo] = useState('');
  const [editDescripcion, setEditDescripcion] = useState('');
  const [editCategoria, setEditCategoria] = useState('Academico');
  const [editFotoUrl, setEditFotoUrl] = useState('');
  const [editEsAnonimo, setEditEsAnonimo] = useState(true);
  const [editError, setEditError] = useState('');
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editUploadingImage, setEditUploadingImage] = useState(false);
  const [editUploadError, setEditUploadError] = useState('');
  const editFileInputRef = useRef(null);

  const loadSuggestions = useCallback(async () => {
    setLoading(true);
    setErrorMessage('');
    try {
      let result;
      if (activeTab === 'mine' && user) {
        result = await api.getMySuggestions();
      } else {
        const userId = user ? (user.usuario_id || user.cedula) : null;
        result = await api.getSuggestions(user ? user.rol : 'alumno', userId);
      }
      const suggestionsData = result.data || [];
      setSuggestions(suggestionsData);

      // Usar comentarios_count provisto directamente por GET /sugerencias (sin peticiones N+1)
      const counts = {};
      for (const item of suggestionsData) {
        counts[item.id] = item.comentarios_count ?? 0;
      }
      setCommentCounts(counts);
    } catch (err) {
      setErrorMessage(err.message || 'No se pudieron cargar las sugerencias del servidor.');
    } finally {
      setLoading(false);
    }
  }, [user, activeTab]);

  useEffect(() => {
    if (!user && activeTab === 'mine') {
      setActiveTab('public');
    }
  }, [user, activeTab]);

  useEffect(() => {
    loadSuggestions();
  }, [loadSuggestions]);

  // Resetear paginación al cambiar criterios de búsqueda, filtros o pestaña
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterCategory, filterStatus, sortBy, activeTab]);

  // Manejo de votación con Toggle y Actualización Optimista (Optimistic UI)
  const handleVote = async (id, voteType, e) => {
    if (e) e.stopPropagation();
    if (!user) return;

    const targetSug = suggestions.find(s => s.id === id) || (activeCommentsSug?.id === id ? activeCommentsSug : null);
    if (!targetSug) return;

    const userId = user.usuario_id || user.cedula || 'usr-default';
    const prevVote = targetSug.user_vote || api.getUserVote(id, userId);
    const prevLikes = targetSug.likes !== undefined ? targetSug.likes : (targetSug.votos || 0);
    const prevDislikes = targetSug.dislikes || 0;

    let optLikes = prevLikes;
    let optDislikes = prevDislikes;
    let optVote = voteType;

    if (prevVote === voteType) {
      optVote = null;
      if (voteType === 'like') optLikes = Math.max(0, prevLikes - 1);
      if (voteType === 'dislike') optDislikes = Math.max(0, prevDislikes - 1);
    } else if (!prevVote) {
      if (voteType === 'like') optLikes = prevLikes + 1;
      if (voteType === 'dislike') optDislikes = prevDislikes + 1;
    } else if (prevVote === 'dislike' && voteType === 'like') {
      optLikes = prevLikes + 1;
      optDislikes = Math.max(0, prevDislikes - 1);
    } else if (prevVote === 'like' && voteType === 'dislike') {
      optLikes = Math.max(0, prevLikes - 1);
      optDislikes = prevDislikes + 1;
    }

    const previousSuggestions = suggestions;
    const previousActiveSug = activeCommentsSug;

    // Aplicar cambio optimista de inmediato
    setSuggestions(prev =>
      prev.map(s => (s.id === id ? { ...s, votos: optLikes, likes: optLikes, dislikes: optDislikes, user_vote: optVote } : s))
    );
    if (activeCommentsSug && activeCommentsSug.id === id) {
      setActiveCommentsSug(prev => ({ ...prev, votos: optLikes, likes: optLikes, dislikes: optDislikes, user_vote: optVote }));
    }

    setVotingId(id);

    try {
      const result = await api.voteSuggestion(id, voteType, userId, user.rol);

      if (result.success) {
        const newLikes = result.likes !== undefined ? result.likes : (result.votos !== undefined ? result.votos : optLikes);
        const newDislikes = result.dislikes !== undefined ? result.dislikes : optDislikes;

        setSuggestions(prev =>
          prev.map(s => (s.id === id ? { ...s, votos: newLikes, likes: newLikes, dislikes: newDislikes, user_vote: result.currentVote } : s))
        );

        if (activeCommentsSug && activeCommentsSug.id === id) {
          setActiveCommentsSug(prev => ({ ...prev, votos: newLikes, likes: newLikes, dislikes: newDislikes, user_vote: result.currentVote }));
        }
      }
    } catch (err) {
      // Revertir si falla la petición
      setSuggestions(previousSuggestions);
      if (previousActiveSug && previousActiveSug.id === id) {
        setActiveCommentsSug(previousActiveSug);
      }
      setErrorMessage(err.message || 'No se pudo registrar tu voto. Intenta nuevamente.');
    } finally {
      setVotingId(null);
    }
  };

  // Abrir modal flotante de detalles y comentarios
  const handleOpenCommentsModal = async (sug, e) => {
    if (e) e.stopPropagation();
    setActiveCommentsSug(sug);
    setCommentsLoading(true);
    setComments([]);
    setCommentError('');
    setCommentErrorStatus(null);
    setNewCommentText('');

    try {
      const res = await api.getComments(sug.id, user ? user.rol : 'alumno');
      const fetchedComments = res.data || [];
      setComments(fetchedComments);

      // Actualizar conteo en tiempo real
      setCommentCounts(prev => ({
        ...prev,
        [sug.id]: fetchedComments.length
      }));
    } catch (err) {
      setCommentError(err.message || 'No se pudieron cargar los comentarios del servidor.');
    } finally {
      setCommentsLoading(false);
    }
  };

  // Enviar comentario
  const handlePostComment = async (e) => {
    e.preventDefault();
    if (!activeCommentsSug || !newCommentText.trim() || !user) return;

    setCommentSubmitting(true);
    setCommentError('');
    setCommentErrorStatus(null);

    try {
      const userId = user.usuario_id || user.cedula || 'usr-default';
      const res = await api.createComment(activeCommentsSug.id, {
        usuario_id: userId,
        texto: newCommentText.trim()
      }, user.rol);

      const addedComment = {
        ...(res.data || {}),
        usuarios: {
          id: userId,
          nombre: user.nombre,
          foto_url: user.avatar,
          rol: user.rol
        }
      };

      setComments(prev => {
        const updated = [...prev, addedComment];
        setCommentCounts(cPrev => ({
          ...cPrev,
          [activeCommentsSug.id]: updated.length
        }));
        return updated;
      });

      setNewCommentText('');
      setCommentError('');
      setCommentErrorStatus(null);
    } catch (err) {
      const status = err.status || err.response?.status;
      const apiMessage = err.response?.data?.error || err.data?.error || err.message;
      setCommentErrorStatus(status);

      if (status === 429 || (apiMessage && (apiMessage.includes('límite') || apiMessage.includes('hora')))) {
        setCommentErrorStatus(429);
        setCommentError(
          apiMessage ||
          'Has alcanzado el límite de 5 comentarios por hora. Por favor, espera antes de publicar nuevos comentarios.'
        );
      } else if (status === 400 || (apiMessage && apiMessage.toLowerCase().includes('inapropiado'))) {
        setCommentErrorStatus(400);
        setCommentError(
          apiMessage ||
          '¡ATENCIÓN! Tu comentario contiene lenguaje inapropiado. Por favor, utiliza un vocabulario respetuoso.'
        );
      } else {
        setCommentErrorStatus(status || 500);
        setCommentError(
          apiMessage && !apiMessage.startsWith('Error ') && apiMessage !== 'Failed to fetch'
            ? apiMessage
            : 'Error en el servidor al publicar el comentario. Intenta nuevamente más tarde.'
        );
      }
    } finally {
      setCommentSubmitting(false);
    }
  };

  // Eliminar comentario (solo profesores y administradores)
  const handleDeleteComment = async (commentId) => {
    if (!activeCommentsSug || !user) return;
    const role = (user.rol || '').toLowerCase();
    if (!['profesor', 'admin', 'administrador'].includes(role)) return;
    if (!window.confirm('¿Estás seguro de eliminar este comentario del debate?')) return;

    try {
      await api.deleteComment(activeCommentsSug.id, commentId, user.rol, user.usuario_id || user.cedula);
      setComments(prev => {
        const updated = prev.filter(c => c.id !== commentId);
        setCommentCounts(cPrev => ({
          ...cPrev,
          [activeCommentsSug.id]: updated.length
        }));
        return updated;
      });
    } catch (err) {
      setCommentError(err.message || 'No se pudo eliminar el comentario.');
    }
  };

  const handleAuthorClick = (authorInfo, e) => {
    if (e) e.stopPropagation();
    if (!authorInfo.canInteract || authorInfo.isDeleted || authorInfo.isAnonymous) {
      return;
    }
    const currentUserId = user?.usuario_id || user?.cedula;
    if (currentUserId && authorInfo.authorId === currentUserId) {
      navigate('/perfil');
    }
  };

  // Filtrado y Ordenamiento
  const processedSuggestions = suggestions
    .filter(item => {
      const matchesCategory = filterCategory === 'Todas' ||
        item.categoria.toLowerCase() === filterCategory.toLowerCase();

      const matchesStatus = filterStatus === 'Todos' ||
        (item.estado || 'Pendiente').toLowerCase().replace(' ', '-') === filterStatus.toLowerCase().replace(' ', '-');

      const term = searchTerm.toLowerCase();
      const matchesSearch =
        (item.titulo || '').toLowerCase().includes(term) ||
        (item.descripcion || '').toLowerCase().includes(term);

      return matchesCategory && matchesStatus && matchesSearch;
    })
    .sort((a, b) => {
      if (sortBy === 'votadas') {
        return (b.likes || b.votos || 0) - (a.likes || a.votos || 0);
      }

      const dateA = new Date(a.created_at || 0);
      const dateB = new Date(b.created_at || 0);

      if (sortBy === 'antiguas') {
        return dateA - dateB;
      }
      return dateB - dateA;
    });

  // Paginación estricta a 6 elementos por página
  const totalPages = Math.ceil(processedSuggestions.length / ITEMS_PER_PAGE) || 1;
  const paginatedSuggestions = processedSuggestions.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE
  );

  const getCategoryLabel = (cat) => {
    switch (cat) {
      case 'Academico': return 'Académico';
      case 'Infraestructura': return 'Infraestructura';
      case 'Convivencia': return 'Convivencia';
      default: return cat || 'Otros';
    }
  };

  const getStatusNormalized = (estado) => {
    if (!estado) return 'pendiente';
    return estado.toLowerCase().replace(/\s+/g, '-');
  };

  const canManageSuggestion = (item) => {
    if (!user || !user.usuario_id || !item) return false;
    const isOwner = String(item.usuario_id) === String(user?.usuario_id);
    const isPending = String(item.estado || 'pendiente').toLowerCase() === 'pendiente';
    return isOwner && isPending;
  };

  const handleOpenEditModal = (item, e) => {
    if (e) e.stopPropagation();
    setEditingSug(item);
    setEditTitulo(item.titulo || '');
    setEditDescripcion(item.descripcion || '');
    setEditCategoria(item.categoria || 'Academico');
    setEditFotoUrl(item.foto_url || '');
    setEditEsAnonimo(Boolean(item.es_anonimo));
    setEditError('');
    setEditUploadError('');
    setEditSubmitting(false);
    setEditUploadingImage(false);
    if (editFileInputRef.current) {
      editFileInputRef.current.value = '';
    }
  };

  const handleCloseEditModal = () => {
    if (editSubmitting || editUploadingImage) return;
    setEditingSug(null);
    setEditError('');
    setEditUploadError('');
  };

  const handleEditImageSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    e.target.value = '';
    setEditUploadError('');

    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setEditUploadError('Formato no permitido. Solo se aceptan imágenes JPG, PNG o WEBP.');
      return;
    }

    if (file.size > MAX_IMAGE_SIZE_BYTES) {
      setEditUploadError('La imagen supera el tamaño máximo permitido de 3 MB.');
      return;
    }

    setEditUploadingImage(true);
    try {
      const result = await api.uploadImage(file);
      setEditFotoUrl(result.url || '');
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'No se pudo subir la imagen. Intenta de nuevo.';
      setEditUploadError(msg);
    } finally {
      setEditUploadingImage(false);
    }
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editingSug || editUploadingImage) return;

    if (!editTitulo.trim() || !editDescripcion.trim()) {
      setEditError('Por favor completa el título y la descripción sin dejar campos vacíos.');
      return;
    }

    setEditSubmitting(true);
    setEditError('');

    try {
      const res = await api.updateSuggestion(editingSug.id, {
        titulo: editTitulo.trim(),
        descripcion: editDescripcion.trim(),
        categoria: editCategoria,
        foto_url: editFotoUrl.trim() || null,
        es_anonimo: editEsAnonimo
      });

      const updatedFields = res.data || {
        titulo: editTitulo.trim(),
        descripcion: editDescripcion.trim(),
        categoria: editCategoria,
        foto_url: editFotoUrl.trim() || null,
        es_anonimo: editEsAnonimo
      };

      setSuggestions(prev =>
        prev.map(s => (s.id === editingSug.id ? { ...s, ...updatedFields } : s))
      );

      if (activeCommentsSug && activeCommentsSug.id === editingSug.id) {
        setActiveCommentsSug(prev => ({ ...prev, ...updatedFields }));
      }

      setEditingSug(null);
    } catch (err) {
      const status = err.status || err.response?.status;
      const apiMessage = err.response?.data?.error || err.data?.error || err.message;
      if (status === 400 || status === 409) {
        setEditError(apiMessage || 'No se pudo actualizar la sugerencia. Revisa el contenido o el estado actual.');
      } else {
        setEditError(apiMessage || 'Error en el servidor al actualizar la sugerencia.');
      }
    } finally {
      setEditSubmitting(false);
    }
  };

  const handleDeleteSuggestion = async (item, e) => {
    if (e) e.stopPropagation();
    if (!user || !item) return;

    if (!window.confirm('¿Estás seguro de que deseas eliminar esta sugerencia? Esta acción no se puede deshacer.')) {
      return;
    }

    setDeletingId(item.id);
    setErrorMessage('');
    try {
      await api.deleteSuggestion(item.id, user.rol);
      setSuggestions(prev => prev.filter(s => s.id !== item.id));
      if (activeCommentsSug && activeCommentsSug.id === item.id) {
        setActiveCommentsSug(null);
      }
    } catch (err) {
      setErrorMessage(err.message || 'No se pudo eliminar la sugerencia.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="container">
      {/* Cabecera del Tablero */}
      <div className="page-header">
        <h1 className="page-title">Tablero de Sugerencias</h1>
        <p className="page-subtitle">
          Propuestas de la comunidad educativa Montepiedra y respuestas oficiales de la institución.
        </p>

        {/* Indicador de Conexión */}
        <div style={{ marginTop: '0.75rem', display: 'inline-flex', gap: '0.5rem', alignItems: 'center' }}>
          <span className="status-indicator backend-online" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <Wifi size={14} /> Conectado al Servidor (Supabase)
          </span>
          <button onClick={loadSuggestions} className="btn-refresh" title="Actualizar sugerencias" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
            <RefreshCw size={13} /> Recargar
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="alert-banner alert-error" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <AlertOctagon size={18} />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Selector de Pestañas (solo usuarios autenticados) */}
      {user && (
        <div className="board-tabs-nav" role="tablist" aria-label="Vistas del tablero">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'public'}
            className={`board-tab-btn ${activeTab === 'public' ? 'active' : ''}`}
            onClick={() => setActiveTab('public')}
          >
            <Globe size={16} />
            <span>Tablero Público</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'mine'}
            className={`board-tab-btn ${activeTab === 'mine' ? 'active' : ''}`}
            onClick={() => setActiveTab('mine')}
          >
            <FileText size={16} />
            <span>Mis Sugerencias</span>
          </button>
        </div>
      )}

      {/* Barra de Filtros y Búsqueda */}
      <div className="toolbar-container">
        <div className="toolbar-search">
          <span className="toolbar-icon">
            <Search size={16} />
          </span>
          <input
            type="text"
            placeholder="Buscar propuestas por palabras clave..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <div className="toolbar-filters">
          <div className="filter-select-wrapper">
            <span className="select-icon">
              <Tag size={15} />
            </span>
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              title="Filtrar por categoría"
            >
              <option value="Todas">Todas las categorías</option>
              <option value="Academico">Académico</option>
              <option value="Infraestructura">Infraestructura</option>
              <option value="Convivencia">Convivencia / Actividades</option>
              <option value="Otros">Otros</option>
            </select>
          </div>

          <div className="filter-select-wrapper">
            <span className="select-icon">
              <CheckSquare size={15} />
            </span>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              title="Filtrar por estado"
            >
              <option value="Todos">Todos los estados</option>
              <option value="pendiente">Pendientes</option>
              <option value="aprobada">Aprobadas</option>
              <option value="en-proceso">En Proceso</option>
              <option value="realizada">Realizadas</option>
              <option value="rechazada">Rechazadas</option>
            </select>
          </div>

          <div className="filter-select-wrapper">
            <span className="select-icon">
              <ArrowUpDown size={15} />
            </span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              title="Ordenar sugerencias"
            >
              <option value="recientes">Más recientes</option>
              <option value="antiguas">Más antiguas</option>
              <option value="votadas">Más apoyadas (Likes)</option>
            </select>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="loading-spinner-container">
          <div className="spinner"></div>
          <p>Cargando sugerencias del buzón...</p>
        </div>
      ) : processedSuggestions.length === 0 ? (
        <div className="empty-state">
          <p style={{ color: 'var(--color-text-muted)', marginBottom: 0, fontSize: '1.1rem' }}>
            No se encontraron sugerencias con los criterios seleccionados.
          </p>
        </div>
      ) : (
        <>
          <div className="suggestions-grid">
            {paginatedSuggestions.map((item) => {
              const statusNorm = getStatusNormalized(item.estado);
              const displayDate = item.created_at ? item.created_at.split('T')[0] : '2026-07-08';
              const authorInfo = getAuthorInfo(item, user ? user.rol : 'alumno');
              const userId = user ? (user.usuario_id || user.cedula) : null;
              const userVote = item.user_vote || api.getUserVote(item.id, userId);
              const likesCount = item.likes !== undefined ? item.likes : (item.votos || 0);
              const dislikesCount = item.dislikes || 0;
              const isPopular = likesCount >= 5;
              const currentItemComments = commentCounts[item.id] !== undefined 
                ? commentCounts[item.id] 
                : (item.comentarios_count ?? 0);

              return (
                <div
                  key={item.id || item.created_at}
                  className={`suggestion-card clickable-card ${statusNorm}`}
                  onClick={(e) => handleOpenCommentsModal(item, e)}
                  title="Haz clic para ver detalles completos y comentarios de la propuesta"
                >
                  <div>
                    {/* Top Badges */}
                    <div className="card-top">
                      <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className={`badge badge-${(item.categoria || 'otros').toLowerCase()}`}>
                          {getCategoryLabel(item.categoria)}
                        </span>
                        {activeTab === 'mine' && item.es_anonimo && (
                          <span className="badge badge-anon-mine" title="Enviada de forma anónima">
                            <EyeOff size={12} style={{ marginRight: '0.2rem' }} /> Anónima
                          </span>
                        )}
                        {isPopular && (
                          <span className="badge badge-popular animate-pulse" title="¡Propuesta muy votada por la comunidad!">
                            <Flame size={12} style={{ marginRight: '0.2rem' }} /> Popular
                          </span>
                        )}
                      </div>
                      <span className={`status-badge status-${statusNorm}`}>
                        {item.estado || 'Pendiente'}
                      </span>
                    </div>

                    <h3 className="card-title">{item.titulo}</h3>
                    <p className="card-desc">{item.descripcion}</p>

                    {item.foto_url && (
                      <div className="card-image-preview">
                        <img src={item.foto_url} alt={item.titulo} className="card-media-thumbnail" />
                      </div>
                    )}
                  </div>

                  <div>
                    {item.respuesta_moderador && (
                      <div className="card-response">
                        <div className="response-header">
                          <MessageSquare size={14} style={{ marginRight: '0.35rem' }} /> Respuesta Institucional:
                        </div>
                        <p className="response-text">&ldquo;{item.respuesta_moderador}&rdquo;</p>
                      </div>
                    )}

                    {canManageSuggestion(item) && (
                      <div className="card-owner-actions" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="btn-card-action btn-card-edit"
                          onClick={(e) => handleOpenEditModal(item, e)}
                          title="Editar sugerencia"
                        >
                          <Edit3 size={14} />
                          <span>Editar</span>
                        </button>
                        <button
                          type="button"
                          className="btn-card-action btn-card-delete"
                          onClick={(e) => handleDeleteSuggestion(item, e)}
                          disabled={deletingId === item.id}
                          title="Eliminar sugerencia"
                        >
                          <Trash2 size={14} />
                          <span>{deletingId === item.id ? 'Eliminando...' : 'Eliminar'}</span>
                        </button>
                      </div>
                    )}

                    <div className="card-footer-toolbar">
                      {/* Autor y Avatar */}
                      <div
                        className={`card-author-section ${authorInfo.canInteract && !authorInfo.isDeleted ? 'clickable' : 'anonymous-author'}`}
                        onClick={(e) => handleAuthorClick(authorInfo, e)}
                        title={authorInfo.canInteract && !authorInfo.isDeleted ? `Ver perfil de ${authorInfo.name}` : ''}
                      >
                        {authorInfo.avatar ? (
                          <img
                            src={authorInfo.avatar}
                            alt="Avatar"
                            className="card-author-avatar"
                            onError={(e) => {
                              e.target.style.display = 'none';
                              e.target.nextSibling.style.display = 'flex';
                            }}
                          />
                        ) : null}
                        <span
                          className="card-author-avatar-placeholder"
                          style={{ display: authorInfo.avatar ? 'none' : 'flex' }}
                        >
                          <User size={13} />
                        </span>
                        <span>
                          Por:{' '}
                          <strong className={`card-author ${authorInfo.isDeleted ? 'author-deleted' : ''}`}>
                            {authorInfo.name}
                          </strong>
                        </span>
                      </div>

                      {/* Votación y Botón de Comentarios Interactivo Estilo Red Social */}
                      <div className="card-actions-section">
                        <div className="vote-buttons-group">
                          <button
                            className={`vote-btn like-btn ${userVote === 'like' ? 'active-like' : ''}`}
                            onClick={(e) => handleVote(item.id, 'like', e)}
                            title={userVote === 'like' ? "Quitar mi voto" : "Apoyar propuesta (Like)"}
                            disabled={votingId === item.id}
                          >
                            <span className="vote-icon">
                              <ThumbsUp size={14} />
                            </span>
                            <span className="vote-count">{likesCount}</span>
                          </button>

                          <button
                            className={`vote-btn dislike-btn ${userVote === 'dislike' ? 'active-dislike' : ''}`}
                            onClick={(e) => handleVote(item.id, 'dislike', e)}
                            title={userVote === 'dislike' ? "Quitar mi voto" : "No apoyar propuesta (Dislike)"}
                            disabled={votingId === item.id}
                          >
                            <span className="vote-icon">
                              <ThumbsDown size={14} />
                            </span>
                            <span className="vote-count">{dislikesCount}</span>
                          </button>

                          {/* Botón de Comentarios Interactivo estilo Instagram / TikTok */}
                          <button
                            className="social-comment-btn"
                            onClick={(e) => handleOpenCommentsModal(item, e)}
                            title="Ver detalles e hilo de comentarios"
                          >
                            <MessageCircle size={15} className="social-comment-icon" />
                            <span className="social-comment-count">{currentItemComments}</span>
                          </button>
                        </div>

                        <span className="card-date-label">{displayDate}</span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Barra de Paginación Estricta (Máximo 6 sugerencias por página) */}
          {totalPages > 1 && (
            <div className="pagination-wrapper">
              <button
                className="pagination-nav-btn"
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                title="Página anterior"
              >
                <ChevronLeft size={16} />
                <span>Anterior</span>
              </button>

              <div className="pagination-numbers-group">
                {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((pageNum) => (
                  <button
                    key={pageNum}
                    className={`pagination-num-btn ${currentPage === pageNum ? 'active' : ''}`}
                    onClick={() => setCurrentPage(pageNum)}
                    title={`Ir a página ${pageNum}`}
                  >
                    {pageNum}
                  </button>
                ))}
              </div>

              <button
                className="pagination-nav-btn"
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
                title="Página siguiente"
              >
                <span>Siguiente</span>
                <ChevronRight size={16} />
              </button>
            </div>
          )}
        </>
      )}

      {/* MODAL FLOTANTE DE DETALLES Y COMENTARIOS SPLIT SCREEN */}
      {activeCommentsSug && (() => {
        const modalAuthor = getAuthorInfo(activeCommentsSug, user ? user.rol : 'alumno');
        const modalUserVote = activeCommentsSug.user_vote || (user ? api.getUserVote(activeCommentsSug.id, user.usuario_id || user.cedula) : null);
        const modalLikes = activeCommentsSug.likes !== undefined ? activeCommentsSug.likes : (activeCommentsSug.votos || 0);
        const modalDislikes = activeCommentsSug.dislikes || 0;
        const modalStatusNorm = getStatusNormalized(activeCommentsSug.estado);

        return (
          <div className="modal-backdrop floating-detail-backdrop" onClick={() => setActiveCommentsSug(null)}>
            <div className="modal-content split-detail-modal animate-fadeIn" onClick={(e) => e.stopPropagation()}>

              {/* Encabezado del Modal */}
              <div className="modal-header split-modal-header">
                <div>
                  <span className={`badge badge-${(activeCommentsSug.categoria || 'otros').toLowerCase()}`} style={{ marginRight: '0.5rem' }}>
                    {getCategoryLabel(activeCommentsSug.categoria)}
                  </span>
                  <span className={`status-badge status-${modalStatusNorm}`}>
                    {activeCommentsSug.estado || 'Pendiente'}
                  </span>
                </div>
                <button className="modal-close" onClick={() => setActiveCommentsSug(null)} aria-label="Cerrar modal">
                  <X size={18} />
                </button>
              </div>

              {/* Cuerpo Split: Izquierda Detalles, Derecha Comentarios */}
              <div className="split-modal-body">

                {/* COLUMNA IZQUIERDA: Detalles de la Sugerencia */}
                <div className="split-pane-left">
                  <h2 className="split-sug-title">{activeCommentsSug.titulo}</h2>

                  {/* Autor y Fecha */}
                  <div className="split-author-box">
                    {modalAuthor.avatar ? (
                      <img src={modalAuthor.avatar} alt="Avatar" className="card-author-avatar" />
                    ) : (
                      <span className="card-author-avatar-placeholder">
                        <User size={14} />
                      </span>
                    )}
                    <div>
                      <strong className={modalAuthor.isDeleted ? 'author-deleted' : ''}>
                        {modalAuthor.name}
                      </strong>
                      <span style={{ display: 'block', fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                        Fecha: {activeCommentsSug.created_at ? activeCommentsSug.created_at.split('T')[0] : 'Reciente'}
                      </span>
                    </div>
                  </div>

                  {/* Descripción completa */}
                  <div className="split-sug-desc-container">
                    <h4>Descripción de la Propuesta:</h4>
                    <p className="split-sug-desc">{activeCommentsSug.descripcion}</p>
                  </div>

                  {/* Imagen adjunta si existe */}
                  {activeCommentsSug.foto_url && (
                    <div className="split-image-container">
                      <img src={activeCommentsSug.foto_url} alt={activeCommentsSug.titulo} className="split-sug-image" />
                    </div>
                  )}

                  {/* Respuesta oficial de Moderación si existe */}
                  {activeCommentsSug.respuesta_moderador && (
                      <div className="card-response" style={{ marginTop: '1rem' }}>
                        <div className="response-header">
                          <MessageSquare size={14} style={{ marginRight: '0.35rem' }} /> Respuesta Institucional:
                        </div>
                        <p className="response-text">&ldquo;{activeCommentsSug.respuesta_moderador}&rdquo;</p>
                      </div>
                  )}

                  {/* Botones Interactivos de Votación */}
                  <div className="split-voting-bar">
                    <span>¿Qué opinas de esta sugerencia?</span>
                    <div className="vote-buttons-group">
                      <button
                        className={`vote-btn like-btn ${modalUserVote === 'like' ? 'active-like' : ''}`}
                        onClick={(e) => handleVote(activeCommentsSug.id, 'like', e)}
                        disabled={votingId === activeCommentsSug.id}
                      >
                        <span className="vote-icon">
                          <ThumbsUp size={14} />
                        </span>
                        <span className="vote-count">{modalLikes} Likes</span>
                      </button>

                      <button
                        className={`vote-btn dislike-btn ${modalUserVote === 'dislike' ? 'active-dislike' : ''}`}
                        onClick={(e) => handleVote(activeCommentsSug.id, 'dislike', e)}
                        disabled={votingId === activeCommentsSug.id}
                      >
                        <span className="vote-icon">
                          <ThumbsDown size={14} />
                        </span>
                        <span className="vote-count">{modalDislikes} Dislikes</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* COLUMNA DERECHA: Sistema de Comentarios */}
                <div className="split-pane-right">
                  <h3 className="comments-pane-title">
                    <MessageCircle size={17} style={{ marginRight: '0.4rem', verticalAlign: 'text-bottom' }} />
                    Comentarios ({comments.length})
                  </h3>

                  <div className="comments-list-scroll">
                    {commentsLoading ? (
                      <div style={{ textAlign: 'center', padding: '2rem 0' }}>
                        <div className="spinner"></div>
                        <p>Cargando comentarios...</p>
                      </div>
                    ) : comments.length === 0 ? (
                      <div style={{ textAlign: 'center', padding: '2rem 0', color: 'var(--color-text-muted)' }}>
                        <p>No hay comentarios aún. ¡Sé el primero en aportar a esta propuesta!</p>
                      </div>
                    ) : (
                      comments.map((com, index) => {
                        const authorName = com.usuarios?.nombre || com.nombre || 'Comunidad Montepiedra';
                        const authorRole = com.usuarios?.rol || com.rol;
                        const authorAvatar = com.usuarios?.foto_url || com.foto_url || `https://api.dicebear.com/7.x/fun-emoji/svg?seed=${encodeURIComponent(authorName)}`;
                        const displayDate = com.created_at ? new Date(com.created_at).toLocaleString() : 'Reciente';

                        const canModerateComments = user && ['profesor', 'admin', 'administrador'].includes((user.rol || '').toLowerCase());

                        return (
                          <div key={com.id || index} className="comment-item-card">
                            <img src={authorAvatar} alt={authorName} className="comment-avatar" />
                            <div className="comment-body">
                              <div className="comment-header">
                                <strong className="comment-author-name">{authorName}</strong>
                                {authorRole && (
                                  <span className={`badge-role-pill role-${authorRole}`} style={{ fontSize: '0.65rem', padding: '0.1rem 0.4rem' }}>
                                    {formatRole(authorRole)}
                                  </span>
                                )}
                                <span className="comment-date">{displayDate}</span>
                                {canModerateComments && com.id && (
                                  <button
                                    type="button"
                                    className="btn-delete-row"
                                    onClick={() => handleDeleteComment(com.id)}
                                    title="Eliminar comentario"
                                    style={{ marginLeft: 'auto', padding: '0.2rem 0.4rem' }}
                                  >
                                    <Trash2 size={13} />
                                  </button>
                                )}
                              </div>
                              <p className="comment-text">{com.texto}</p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {commentError && (
                    <div
                      className={`alert-banner ${commentErrorStatus === 429 ? 'alert-warning' : 'alert-error'}`}
                      style={{
                        marginBottom: '0.75rem',
                        fontSize: '0.85rem',
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '0.5rem'
                      }}
                    >
                      <span style={{ display: 'inline-flex', marginTop: '2px' }}>
                        {commentErrorStatus === 429 ? <Clock size={16} /> : commentErrorStatus === 400 ? <AlertOctagon size={16} /> : <AlertTriangle size={16} />}
                      </span>
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {commentErrorStatus === 429 && <strong>Límite horario alcanzado</strong>}
                        {commentErrorStatus === 400 && <strong>Moderación de comentario</strong>}
                        <span>{commentError}</span>
                      </div>
                    </div>
                  )}

                  <form onSubmit={handlePostComment} className="comment-post-form">
                    <input
                      type="text"
                      placeholder="Escribe un comentario respetuoso..."
                      value={newCommentText}
                      onChange={(e) => setNewCommentText(e.target.value)}
                      disabled={commentSubmitting}
                      required
                    />
                    <button type="submit" className="btn btn-primary" disabled={commentSubmitting || !newCommentText.trim()} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                      {commentSubmitting ? '...' : (
                        <>
                          <span>Enviar</span>
                          <Send size={14} />
                        </>
                      )}
                    </button>
                  </form>
                </div>

              </div>
            </div>
          </div>
        );
      })()}
      {/* MODAL DE EDICIÓN DE SUGERENCIA PROPIA */}
      {editingSug && (
        <div className="modal-backdrop" onClick={handleCloseEditModal}>
          <div className="modal-content edit-suggestion-modal animate-fadeIn" onClick={(e) => e.stopPropagation()}>
            <div className="edit-modal-header">
              <h2 className="edit-modal-title">
                <Edit3 size={20} />
                <span>Editar Sugerencia</span>
              </h2>
              <button
                type="button"
                className="modal-close"
                onClick={handleCloseEditModal}
                aria-label="Cerrar modal de edición"
                disabled={editSubmitting || editUploadingImage}
              >
                <X size={18} />
              </button>
            </div>

            {editError && (
              <div className="alert-banner alert-error" style={{ marginBottom: '1rem' }}>
                <AlertOctagon size={18} style={{ flexShrink: 0 }} />
                <span>{editError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="edit-suggestion-form">
              <div className="form-group">
                <label className="form-label" htmlFor="edit-titulo">Título de la propuesta</label>
                <input
                  id="edit-titulo"
                  type="text"
                  className="form-control"
                  value={editTitulo}
                  onChange={(e) => setEditTitulo(e.target.value)}
                  disabled={editSubmitting}
                  placeholder="Título claro y conciso"
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="edit-categoria">Categoría</label>
                <select
                  id="edit-categoria"
                  className="form-control"
                  value={editCategoria}
                  onChange={(e) => setEditCategoria(e.target.value)}
                  disabled={editSubmitting}
                >
                  <option value="Academico">Académico</option>
                  <option value="Infraestructura">Infraestructura</option>
                  <option value="Convivencia">Convivencia / Actividades</option>
                  <option value="Otros">Otros</option>
                </select>
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="edit-descripcion">Descripción</label>
                <textarea
                  id="edit-descripcion"
                  className="form-control"
                  rows={4}
                  value={editDescripcion}
                  onChange={(e) => setEditDescripcion(e.target.value)}
                  disabled={editSubmitting}
                  placeholder="Explica los detalles de tu propuesta..."
                  required
                />
              </div>

              <div className="form-group">
                <label className="form-label" htmlFor="edit-foto-url">Imagen adjunta (opcional)</label>
                <div className="edit-image-controls">
                  <input
                    id="edit-foto-url"
                    type="text"
                    className="form-control"
                    value={editFotoUrl}
                    onChange={(e) => setEditFotoUrl(e.target.value)}
                    disabled={editSubmitting || editUploadingImage}
                    placeholder="https://... o sube una nueva imagen"
                  />
                  <input
                    ref={editFileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleEditImageSelect}
                    style={{ display: 'none' }}
                    id="edit-image-file-input"
                  />
                  <button
                    type="button"
                    className="btn-upload-edit"
                    onClick={() => editFileInputRef.current?.click()}
                    disabled={editSubmitting || editUploadingImage}
                  >
                    {editUploadingImage ? (
                      <>
                        <Loader2 size={15} className="spin-icon" />
                        <span>Subiendo...</span>
                      </>
                    ) : (
                      <>
                        <Upload size={15} />
                        <span>Subir foto</span>
                      </>
                    )}
                  </button>
                </div>
                <small className="edit-image-hint">Formatos permitidos: JPG, PNG o WEBP (máx. 3 MB).</small>

                {editUploadError && (
                  <div className="alert-banner alert-error" style={{ marginTop: '0.5rem', marginBottom: 0, padding: '0.6rem 0.75rem', fontSize: '0.85rem' }}>
                    <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                    <span>{editUploadError}</span>
                  </div>
                )}

                {editFotoUrl && (
                  <div className="edit-image-preview-box">
                    <img src={editFotoUrl} alt="Vista previa" className="edit-image-preview" />
                    <button
                      type="button"
                      className="btn-remove-edit-img"
                      onClick={() => setEditFotoUrl('')}
                      disabled={editSubmitting || editUploadingImage}
                      title="Quitar imagen"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}
              </div>

              <div className="form-group">
                <label className="edit-anon-checkbox">
                  <input
                    type="checkbox"
                    checked={editEsAnonimo}
                    onChange={(e) => setEditEsAnonimo(e.target.checked)}
                    disabled={editSubmitting}
                  />
                  <span>Mantener esta sugerencia como anónima en el tablero público</span>
                </label>
              </div>

              <div className="edit-modal-footer">
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleCloseEditModal}
                  disabled={editSubmitting || editUploadingImage}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={editSubmitting || editUploadingImage}
                >
                  {editSubmitting ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
