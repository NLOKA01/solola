import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { io } from "socket.io-client";
import Peer from "peerjs";
import { startRingtone, stopRingtone, playMessageSound } from "./sounds";
import {
  MessageCircle, Phone, Video, Search, MoreVertical, Paperclip, Smile,
  Send, Mic, Users, LogOut, Plus, ArrowLeft, CheckCheck, FileText,
  X, PhoneOff, Menu, UserPlus, Archive, Trash2, CheckSquare, Square, SearchCheck, MicOff, VideoOff
} from "lucide-react";

const API = import.meta.env.VITE_API_URL || "http://localhost:4000";

// Options PeerJS : serveur de signalisation privé (monté sur l'API, chemin /peerjs) + STUN/TURN.
function peerOptions() {
  const url = new URL(API);
  const secure = url.protocol === "https:";
  const iceServers = [{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }];
  const turnUrl = import.meta.env.VITE_TURN_URL;
  if (turnUrl) iceServers.push({
    urls: turnUrl,
    username: import.meta.env.VITE_TURN_USERNAME || "",
    credential: import.meta.env.VITE_TURN_CREDENTIAL || ""
  });
  return {
    host: url.hostname,
    port: Number(url.port) || (secure ? 443 : 80),
    path: "/peerjs",
    secure,
    debug: 1,
    config: { iceServers }
  };
}

// Les fichiers sont servis par l'API : on préfixe les chemins relatifs (/api/files/...).
const mediaUrl = value => (value && value.startsWith("/") ? `${API}${value}` : value);

// Affiche un flux WebRTC (vidéo ou audio) et rattache le flux une seule fois.
function StreamMedia({ stream, video = false, muted = false, className = "" }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream;
  }, [stream]);
  return video
    ? <video ref={ref} className={className} autoPlay playsInline muted={muted} />
    : <audio ref={ref} autoPlay />;
}

async function api(path, token, options = {}) {
  const headers = {
    ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers
  };
  const response = await fetch(`${API}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Erreur HTTP ${response.status}`);
  return data;
}

const initials = (name = "?") =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase() || "?";

function Avatar({ name, src, online = false, size = "normal" }) {
  return (
    <div className={`avatar ${size}`}>
      {src ? <img src={src} alt="" /> : initials(name)}
      {online && <i />}
    </div>
  );
}

function Auth({ onAuth }) {
  const [mode, setMode] = useState("login");
  const [form, setForm] = useState({ email: "", password: "", username: "", displayName: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function change(event) {
    setForm(current => ({ ...current, [event.target.name]: event.target.value }));
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const endpoint = mode === "login" ? "login" : "register";
      const data = await api(`/api/auth/${endpoint}`, null, {
        method: "POST",
        body: JSON.stringify(form)
      });
      onAuth(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <img className="auth-logo" src="/solola-logo.svg" alt="Solola" />
        <div className="eyebrow">MESSAGERIE PRIVÉE · TEMPS RÉEL</div>
        <h1>{mode === "login" ? "Content de te revoir." : "Créer un compte"}</h1>
        <p className="muted">
          {mode === "login"
            ? "Connecte-toi pour retrouver tes conversations."
            : "Rejoins ton espace de communication."}
        </p>
        <form onSubmit={submit}>
          {mode === "register" && (
            <>
              <label>Nom affiché</label>
              <input name="displayName" placeholder="Grace NLOKA" value={form.displayName} onChange={change} required />
              <label>Nom d’utilisateur</label>
              <input name="username" placeholder="grace" value={form.username} onChange={change} required />
            </>
          )}
          <label>Adresse email</label>
          <input name="email" type="email" placeholder="nom@exemple.com" value={form.email} onChange={change} required />
          <label>Mot de passe</label>
          <input name="password" type="password" placeholder="8 caractères minimum" value={form.password} onChange={change} required minLength={8} />
          {error && <div className="error">{error}</div>}
          <button className="primary full" disabled={busy}>
            {busy ? "Patiente…" : mode === "login" ? "Se connecter" : "Créer mon compte"}
          </button>
        </form>
        <button className="text-button" onClick={() => {
          setMode(current => current === "login" ? "register" : "login");
          setError("");
        }}>
          {mode === "login" ? "Pas encore de compte ? Créer un compte" : "Déjà inscrit ? Se connecter"}
        </button>
        <div className="auth-foot">Vos échanges, au même endroit.</div>
      </div>
    </div>
  );
}

export default function App() {
  const [sess, setSess] = useState(() => {
    try { return JSON.parse(localStorage.getItem("wa-session")); }
    catch { return null; }
  });
  const [me, setMe] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [sidebarView, setSidebarView] = useState("discussions");
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupTitle, setGroupTitle] = useState("");
  const [groupSearch, setGroupSearch] = useState("");
  const [selectedGroupUsers, setSelectedGroupUsers] = useState([]);
  const [groupLoading, setGroupLoading] = useState(false);
  const [groupError, setGroupError] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [typing, setTyping] = useState(false);
  const [online, setOnline] = useState({});
  const [incoming, setIncoming] = useState(null);
  const [call, setCall] = useState(null);
  const [mobileList, setMobileList] = useState(true);
  const [menu, setMenu] = useState(false);
  const [chatMenu, setChatMenu] = useState(false);
  const [messageMenuId, setMessageMenuId] = useState(null);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editingContent, setEditingContent] = useState("");
  const [socketStatus, setSocketStatus] = useState("connecting");
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [archivedView, setArchivedView] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedConversations, setSelectedConversations] = useState([]);
  const [messageSearchOpen, setMessageSearchOpen] = useState(false);
  const [messageSearch, setMessageSearch] = useState("");
  const [messageSearchResults, setMessageSearchResults] = useState([]);
  const [conversationMenuId, setConversationMenuId] = useState(null);
  const [outsideMenu, setOutsideMenu] = useState(false);

  const token = sess?.token;
  const socket = useRef(null);
  const peer = useRef(null);
  const localStream = useRef(null);
  const remoteAudio = useRef(null);
  const localVideo = useRef(null);
  const remoteVideo = useRef(null);
  const fileRef = useRef(null);
  const audioRef = useRef(null);
  const recorderRef = useRef(null);
  const recordingStreamRef = useRef(null);
  const recordingChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);
  const typingTimer = useRef(null);
  const activeIdRef = useRef(null);
  const messagesRequestRef = useRef(0);
  const messagesEndRef = useRef(null);
  const incomingRef = useRef(null);
  const callConv = useRef(null);       // conversation de l'appel en cours
  const peerCalls = useRef(new Map()); // peerId -> connexion PeerJS (maillage pour les groupes)
  const meIdRef = useRef(null);
  const recordingStartRef = useRef(0);
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);

  activeIdRef.current = active?.id || null;
  incomingRef.current = incoming;
  meIdRef.current = me?.id || sess?.user?.id || null;

  useEffect(() => {
    const closeMenus = event => {
      if (event.type === "keydown" && event.key !== "Escape") return;
      if (event.type === "pointerdown" && event.target.closest(".menu-pop,.message-menu-pop,.conversation-menu-pop,[data-menu-toggle]")) return;
      setMenu(false); setChatMenu(false); setMessageMenuId(null); setConversationMenuId(null);
    };
    document.addEventListener("pointerdown", closeMenus);
    document.addEventListener("keydown", closeMenus);
    return () => {
      document.removeEventListener("pointerdown", closeMenus);
      document.removeEventListener("keydown", closeMenus);
    };
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("wa-session");
    socket.current?.disconnect();
    peer.current?.destroy();
    localStream.current?.getTracks().forEach(track => track.stop());
    recordingStreamRef.current?.getTracks().forEach(track => track.stop());
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    socket.current = null;
    peer.current = null;
    setSess(null);
    setMe(null);
    setActive(null);
    setMessages([]);
    setConversations([]);
    setMenu(false);
    setChatMenu(false);
  }, []);

  const refreshConversations = useCallback(async () => {
    if (!token) return;
    const data = await api(`/api/conversations${archivedView ? "?archived=true" : ""}`, token);
    setConversations(data);
  }, [token, archivedView]);

  // Initialisation de la session et de Socket.IO : un seul écouteur par session.
  useEffect(() => {
    if (!token) return undefined;

    let cancelled = false;

    async function loadInitialData() {
      try {
        const [profile, list] = await Promise.all([
          api("/api/me", token),
          api(`/api/conversations${archivedView ? "?archived=true" : ""}`, token)
        ]);
        if (!cancelled) {
          setMe(profile);
          setConversations(list);
        }
      } catch (err) {
        console.error("Initialisation impossible :", err);
        if (!cancelled) logout();
      }
    }

    loadInitialData();

    const s = io(API, {
      auth: { token },
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000
    });
    socket.current = s;

    s.on("connect", () => setSocketStatus("connected"));
    s.on("disconnect", () => setSocketStatus("disconnected"));
    s.on("connect_error", err => {
      console.error("Socket.IO :", err.message);
      setSocketStatus("disconnected");
    });

    s.on("presence:update", presence => {
      setOnline(current => ({ ...current, [presence.userId]: presence.status === "online" }));
    });

    s.on("message:new", message => {
      const conversationId = message.conversation_id;
      if (message.sender_id && message.sender_id !== meIdRef.current) playMessageSound();
      if (conversationId === activeIdRef.current) {
        setMessages(current => {
          if (current.some(item => item.id === message.id)) return current;
          return [...current, message].sort(
            (a, b) => new Date(a.created_at) - new Date(b.created_at)
          );
        });
      }

      setConversations(current => {
        const updated = current.map(conversation =>
          conversation.id === conversationId
            ? { ...conversation, last_message: message }
            : conversation
        );
        return updated.sort((a, b) =>
          new Date(b.last_message?.created_at || b.created_at) -
          new Date(a.last_message?.created_at || a.created_at)
        );
      });
    });

    s.on("message:updated", updated => {
      if (updated.conversation_id === activeIdRef.current) {
        setMessages(current => current.map(message => message.id === updated.id ? { ...message, ...updated } : message));
      }
      setConversations(current => current.map(conversation =>
        conversation.id === updated.conversation_id && conversation.last_message?.id === updated.id
          ? { ...conversation, last_message: { ...conversation.last_message, ...updated } }
          : conversation
      ));
    });

    s.on("message:deleted", payload => {
      if (payload.scope === "everyone" && payload.message?.conversation_id === activeIdRef.current) {
        setMessages(current => current.map(message => message.id === payload.id ? { ...message, ...payload.message } : message));
      }
      if (payload.scope === "everyone") {
        // Recharge l'aperçu depuis le serveur : le dernier message peut être
        // celui qui vient d'être supprimé, auquel cas un message antérieur doit apparaître.
        api(`/api/conversations${archivedView ? "?archived=true" : ""}`, token)
          .then(data => { if (!cancelled) setConversations(data); })
          .catch(err => console.error("Actualisation des conversations :", err));
      }
    });

    s.on("message:error", payload => {
      window.alert(payload?.error || "Le message n’a pas pu être envoyé.");
    });

    s.on("conversation:removed", payload => {
      setConversations(current => current.filter(item => item.id !== payload.id));
      if (activeIdRef.current === payload.id) { setActive(null); setMessages([]); }
    });

    s.on("conversation:new", payload => {
      if (payload?.id) s.emit("conversation:join", { conversationId: payload.id });
      api(`/api/conversations${archivedView ? "?archived=true" : ""}`, token)
        .then(data => { if (!cancelled) setConversations(data); })
        .catch(err => console.error(err));
    });

    s.on("typing:update", payload => {
      if (payload.conversationId && payload.conversationId !== activeIdRef.current) return;
      setTyping(Boolean(payload.typing));
    });

    // ---- Appels (signalisation Socket.IO, flux média PeerJS) ----
    s.on("call:incoming", payload => {
      // Déjà en appel ou déjà une invitation : on refuse automatiquement (occupé).
      if (callConv.current || incomingRef.current) {
        s.emit("call:reject", { conversationId: payload.conversationId });
        return;
      }
      setIncoming(payload);
      startRingtone("incoming");
    });
    s.on("call:ended", payload => {
      if (callConv.current === payload.conversationId) endCall(false);
      if (incomingRef.current?.conversationId === payload.conversationId) {
        setIncoming(null);
        stopRingtone();
      }
    });
    s.on("call:rejected", payload => {
      if (!payload.isGroup) window.alert("Ton appel a été refusé.");
    });

    return () => {
      cancelled = true;
      clearTimeout(typingTimer.current);
      s.removeAllListeners();
      s.disconnect();
      if (socket.current === s) socket.current = null;
    };
  }, [token, logout, archivedView]);

  // Charger l'historique à chaque changement de conversation.
  useEffect(() => {
    if (!active?.id || !token) {
      setMessages([]);
      return undefined;
    }

    const requestId = ++messagesRequestRef.current;
    const conversationId = active.id;
    setMessages([]);
    setTyping(false);

    api(`/api/conversations/${conversationId}/messages`, token)
      .then(data => {
        if (requestId !== messagesRequestRef.current) return;
        setMessages(current => {
          // Fusionne l'historique avec les messages Socket.IO reçus pendant le chargement.
          const merged = new Map(data.map(message => [message.id, message]));
          current.forEach(message => merged.set(message.id, message));
          return [...merged.values()].sort(
            (a, b) => new Date(a.created_at) - new Date(b.created_at)
          );
        });
        socket.current?.emit("message:read", { conversationId });
      })
      .catch(err => console.error("Chargement des messages :", err));

    return () => {
      messagesRequestRef.current += 1;
    };
  }, [active?.id, token]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages]);

  const filtered = useMemo(() => {
    const query = search.toLowerCase().trim();
    return conversations.filter(conversation =>
      (conversation.contact?.display_name || conversation.title || "")
        .toLowerCase().includes(query)
    );
  }, [conversations, search]);

  async function searchMessages(value) {
    setMessageSearch(value);
    if (value.trim().length < 2 || !active?.id) { setMessageSearchResults([]); return; }
    try {
      setMessageSearchResults(await api(`/api/conversations/${active.id}/search?q=${encodeURIComponent(value.trim())}`, token));
    } catch (err) { console.error(err); }
  }

  async function archiveConversation(conversation, archived = true) {
    await api(`/api/conversations/${conversation.id}/archive`, token, {
      method: "PATCH", body: JSON.stringify({ archived })
    });
    if (active?.id === conversation.id) { setActive(null); setMessages([]); }
    await refreshConversations();
    setConversationMenuId(null);
  }

  async function removeConversation(conversation, everyone = false) {
    const label = conversation.is_group && everyone ? "supprimer définitivement ce groupe pour tous ses membres" : "supprimer cette conversation de ta liste";
    if (!window.confirm(`Confirmer : ${label} ?`)) return;
    await api(`/api/conversations/${conversation.id}${everyone ? "?everyone=true" : ""}`, token, { method: "DELETE" });
    if (active?.id === conversation.id) { setActive(null); setMessages([]); }
    await refreshConversations();
    setConversationMenuId(null);
  }

  async function bulkDeleteConversations() {
    if (!selectedConversations.length) return;
    if (!window.confirm(`Supprimer ${selectedConversations.length} conversation(s) de ta liste ?`)) return;
    await api("/api/conversations/bulk-delete", token, {
      method: "POST", body: JSON.stringify({ ids: selectedConversations, groupIds: conversations.filter(c => selectedConversations.includes(c.id) && c.is_group && ["admin","owner"].includes(c.role)).map(c => c.id) })
    });
    setSelectedConversations([]);
    setSelectionMode(false);
    if (selectedConversations.includes(active?.id)) { setActive(null); setMessages([]); }
    await refreshConversations();
  }

  async function bulkArchiveConversations() {
    const ids = [...selectedConversations];
    for (const id of ids) await api(`/api/conversations/${id}/archive`, token, {
      method: "PATCH", body: JSON.stringify({ archived: true })
    });
    setSelectedConversations([]);
    setSelectionMode(false);
    if (ids.includes(active?.id)) { setActive(null); setMessages([]); }
    await refreshConversations();
  }

  function authenticate(data) {
    localStorage.setItem("wa-session", JSON.stringify(data));
    setSess(data);
  }

  async function editMessage(message) {
    const updatedContent = editingContent.trim();
    if (!updatedContent || !message?.id) return;
    try {
      const updated = await api(`/api/messages/${message.id}`, token, {
        method: "PATCH",
        body: JSON.stringify({ content: updatedContent })
      });
      setMessages(current => current.map(item => item.id === updated.id ? { ...item, ...updated } : item));
      setConversations(current => current.map(conversation =>
        conversation.id === updated.conversation_id && conversation.last_message?.id === updated.id
          ? { ...conversation, last_message: { ...conversation.last_message, ...updated } }
          : conversation
      ));
      setEditingMessageId(null);
      setEditingContent("");
      setMessageMenuId(null);
    } catch (err) {
      window.alert(err.message);
    }
  }

  async function deleteMessage(message, scope) {
    const confirmation = scope === "everyone"
      ? "Supprimer définitivement ce message pour tous les participants ?"
      : "Supprimer ce message uniquement de ton affichage ?";
    if (!window.confirm(confirmation)) return;
    try {
      const result = await api(`/api/messages/${message.id}`, token, {
        method: "DELETE",
        body: JSON.stringify({ scope })
      });
      if (scope === "me") {
        setMessages(current => current.filter(item => item.id !== message.id));
      } else if (result.message) {
        setMessages(current => current.map(item => item.id === message.id ? { ...item, ...result.message } : item));
      }
      // La liste latérale doit être recalculée : le dernier message visible
      // peut maintenant être un message plus ancien, ou aucun message.
      await refreshConversations();
      setMessageMenuId(null);
    } catch (err) {
      window.alert(err.message);
    }
  }

  async function send() {
    const content = text.trim();
    const conversationId = active?.id;
    if (!content || !conversationId) return;

    if (!socket.current?.connected) {
      window.alert("La connexion au serveur est interrompue. Patiente quelques secondes et réessaie.");
      return;
    }

    socket.current.emit("message:send", {
      conversationId,
      content,
      type: "text"
    });
    setText("");
    socket.current.emit("typing:stop", { conversationId });
  }

  function onTyping(value) {
    setText(value);
    if (!active?.id || !socket.current?.connected) return;

    const conversationId = active.id;
    socket.current.emit("typing:start", { conversationId });
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => {
      socket.current?.emit("typing:stop", { conversationId });
    }, 900);
  }

  async function optimizeImage(file) {
    if (!file?.type?.startsWith("image/") || file.type === "image/gif" || file.size < 300 * 1024) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const maxSide = 1600;
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext("2d", { alpha: false });
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.8));
      if (!blob || blob.size >= file.size) return file;
      const base = (file.name || "image").replace(/\.[^.]+$/, "");
      return new File([blob], `${base}.webp`, { type: "image/webp", lastModified: Date.now() });
    } catch (err) {
      console.warn("Compression image ignorée :", err);
      return file;
    }
  }

  // Envoi d'un fichier : l'aperçu apparaît tout de suite (message temporaire), l'upload part en arrière-plan.
  async function sendFile(file, { duration } = {}) {
    if (!file || !active?.id) return;
    const conversationId = active.id;
    const tempId = `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const kind = file.type.startsWith("image/") ? "image" : file.type.startsWith("audio/") ? "audio" : "file";
    const previewUrl = kind === "file" ? null : URL.createObjectURL(file);
    setMessages(current => [...current, {
      id: tempId, conversation_id: conversationId, sender_id: meIdRef.current, message_type: kind,
      file_name: file.name, file_url: previewUrl, duration_seconds: duration, created_at: new Date().toISOString(), pending: true
    }]);
    if (fileRef.current) fileRef.current.value = "";
    if (audioRef.current) audioRef.current.value = "";
    try {
      const uploadFile = await optimizeImage(file);
      const formData = new FormData();
      formData.append("file", uploadFile);
      if (duration) formData.append("duration", String(duration));
      const message = await api(`/api/conversations/${conversationId}/upload`, token, { method: "POST", body: formData });
      setMessages(current => {
        const rest = current.filter(item => item.id !== tempId);
        return rest.some(item => item.id === message.id)
          ? rest
          : [...rest, message].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
      });
      refreshConversations().catch(err => console.error(err));
    } catch (err) {
      setMessages(current => current.filter(item => item.id !== tempId));
      window.alert(err.message);
    } finally {
      if (previewUrl) setTimeout(() => URL.revokeObjectURL(previewUrl), 60000);
    }
  }

  async function startRecording() {
    if (!active?.id || recording || recordingBusy) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      window.alert("L’enregistrement audio n’est pas pris en charge par ce navigateur. Utilise une version récente d’Edge ou Chrome sur localhost ou HTTPS.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      recordingStreamRef.current = stream;
      recordingChunksRef.current = [];
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
      const mimeType = candidates.find(type => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      recorder.ondataavailable = event => {
        if (event.data?.size) recordingChunksRef.current.push(event.data);
      };
      recorder.onerror = event => {
        console.error("MediaRecorder :", event.error);
        window.alert("Une erreur est survenue pendant l’enregistrement audio.");
        cancelRecording();
      };
      recorder.onstop = async () => {
        const chunks = recordingChunksRef.current;
        const type = recorder.mimeType || "audio/webm";
        const extension = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
        const blob = new Blob(chunks, { type });
        recordingStreamRef.current?.getTracks().forEach(track => track.stop());
        recordingStreamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        setRecordingBusy(false);
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
        recordingTimerRef.current = null;
        setRecordingSeconds(0);
        if (blob.size > 0) {
          const audioFile = new File([blob], `message-vocal-${Date.now()}.${extension}`, { type });
          await sendFile(audioFile, { duration: Math.max(1, Math.round((Date.now() - recordingStartRef.current) / 1000)) });
        }
      };
      recordingStartRef.current = Date.now();
      recorder.start(250);
      setRecording(true);
      setRecordingSeconds(0);
      recordingTimerRef.current = setInterval(() => setRecordingSeconds(value => value + 1), 1000);
    } catch (err) {
      recordingStreamRef.current?.getTracks().forEach(track => track.stop());
      recordingStreamRef.current = null;
      window.alert("Impossible d’accéder au microphone : " + (err.name === "NotAllowedError" ? "autorise le microphone dans le navigateur." : err.message));
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    setRecordingBusy(true);
    recorder.stop();
  }

  function cancelRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.onstop = () => {
        recordingStreamRef.current?.getTracks().forEach(track => track.stop());
        recordingStreamRef.current = null;
        recorderRef.current = null;
      };
      recorder.stop();
    } else {
      recordingStreamRef.current?.getTracks().forEach(track => track.stop());
      recordingStreamRef.current = null;
      recorderRef.current = null;
    }
    recordingChunksRef.current = [];
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
    recordingTimerRef.current = null;
    setRecording(false);
    setRecordingBusy(false);
    setRecordingSeconds(0);
  }

  async function findUsers(query) {
    setSearch(query);
    if (query.trim().length < 2) {
      setUsers([]);
      return;
    }
    try {
      setUsers(await api(`/api/users?q=${encodeURIComponent(query)}`, token));
    } catch (err) {
      console.error("Recherche utilisateurs :", err);
    }
  }

  async function loadContacts() {
    setContactsLoading(true);
    try {
      const results = await api("/api/users", token);
      setContacts(results);
    } catch (err) {
      console.error("Chargement des contacts :", err);
      setGroupError(err.message);
    } finally {
      setContactsLoading(false);
    }
  }
  async function openUser(user) {
    try {
      const conversation = await api("/api/conversations/direct", token, {
        method: "POST",
        body: JSON.stringify({ userId: user.id })
      });
      await refreshConversations();
      setActive({ id: conversation.id, contact: user, is_group: false });
      socket.current?.emit("conversation:join", { conversationId: conversation.id });
      setMobileList(false);
      setShowSearch(false);
      setChatMenu(false);
      setUsers([]);
      setSearch("");
    } catch (err) {
      window.alert(err.message);
    }
  }

function openGroupModal() {
  setGroupTitle("");
  setGroupSearch("");
  setSelectedGroupUsers([]);
  setUsers([]);
  setGroupModalOpen(true);
  setGroupLoading(false);
}

async function searchGroupUsers(value) {
  setGroupSearch(value);
  setGroupError("");

  if (value.trim().length < 2) {
    setUsers([]);
    return;
  }

  try {
    const results = await api(
      `/api/users?q=${encodeURIComponent(value.trim())}`,
      token
    );

    setUsers(results.filter(user => user.id !== me?.id));
  } catch (err) {
    setGroupError(err.message);
  }
}

function toggleGroupUser(user) {
  setSelectedGroupUsers(current =>
    current.some(item => item.id === user.id)
      ? current.filter(item => item.id !== user.id)
      : [...current, user]
  );
}

async function createGroup() {
  if (!groupTitle.trim()) {
    setGroupError("Donne un nom au groupe.");
    return;
  }

  if (selectedGroupUsers.length < 2) {
    setGroupError("Sélectionne au moins deux autres membres.");
    return;
  }

  setGroupLoading(true);
  setGroupError("");

  try {
    const conversation = await api("/api/conversations/group", token, {
      method: "POST",
      body: JSON.stringify({
        title: groupTitle.trim(),
        userIds: selectedGroupUsers.map(user => user.id)
      })
    });

    await refreshConversations();

    setActive({
      ...conversation,
      is_group: true
    });

    socket.current?.emit("conversation:join", {
      conversationId: conversation.id
    });

    setSidebarView("discussions");
    setMobileList(false);
    setUsers([]);
  } catch (err) {
    setGroupError(err.message);
  } finally {
    setGroupLoading(false);
  }
}
  // ---- Appels audio/vidéo ------------------------------------------------
  function addRemote(peerId, stream) {
    stopRingtone();
    setCall(current => current && ({
      ...current,
      status: "connected",
      remotes: [...current.remotes.filter(item => item.peerId !== peerId), { peerId, stream }]
    }));
  }

  function removeRemote(peerId) {
    peerCalls.current.delete(peerId);
    setCall(current => current && ({ ...current, remotes: current.remotes.filter(item => item.peerId !== peerId) }));
  }

  function wireConnection(connection) {
    peerCalls.current.set(connection.peer, connection);
    connection.on("stream", stream => addRemote(connection.peer, stream));
    connection.on("close", () => removeRemote(connection.peer));
    connection.on("error", () => removeRemote(connection.peer));
  }

  // Crée le Peer (serveur PeerJS privé) ; les appels reçus d'autres participants sont décrochés automatiquement.
  function createPeer(stream) {
    const p = new Peer(undefined, peerOptions());
    peer.current = p;
    p.on("call", connection => { connection.answer(stream); wireConnection(connection); });
    p.on("error", err => {
      console.error("PeerJS :", err);
      if (err.type === "network" || err.type === "server-error" || err.type === "socket-error") {
        window.alert("Le serveur d'appel PeerJS est injoignable. Vérifie que l'API est démarrée.");
        endCall(true);
      }
    });
    return p;
  }

  async function getMedia(type) {
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: type === "video" ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false
    });
  }

  async function startCall(type) {
    if (!active?.id || callConv.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      window.alert("Les appels demandent HTTPS (ou localhost) pour accéder au micro et à la caméra.");
      return;
    }
    const conversationId = active.id;
    try {
      const stream = await getMedia(type);
      localStream.current = stream;
      callConv.current = conversationId;
      setMicMuted(false); setCameraOff(false);
      const p = createPeer(stream);
      p.on("open", peerId => {
        socket.current?.emit("call:invite", { conversationId, callType: type, peerId }, ack => {
          if (ack?.error) { window.alert(ack.error); endCall(false); return; }
          setCall({ type, stream, conversationId, status: "calling", remotes: [] });
          startRingtone("outgoing");
        });
      });
    } catch (err) {
      endCall(false);
      window.alert("Accès au micro/caméra impossible : " + err.message);
    }
  }

  async function acceptCall() {
    if (!incoming) return;
    const invitation = incoming;
    setIncoming(null);
    stopRingtone();
    try {
      const stream = await getMedia(invitation.callType);
      localStream.current = stream;
      callConv.current = invitation.conversationId;
      setMicMuted(false); setCameraOff(false);
      const p = createPeer(stream);
      p.on("open", peerId => {
        socket.current?.emit("call:join", { conversationId: invitation.conversationId, peerId }, res => {
          if (res?.error) { window.alert(res.error); endCall(false); return; }
          setCall({ type: res.callType, stream, conversationId: invitation.conversationId, status: "calling", remotes: [] });
          // On appelle chaque participant déjà présent (appel privé : 1 ; groupe : plusieurs).
          res.participants.forEach(participant => {
            const connection = p.call(participant.peerId, stream);
            if (connection) wireConnection(connection);
          });
        });
      });
    } catch (err) {
      socket.current?.emit("call:reject", { conversationId: invitation.conversationId });
      endCall(false);
      window.alert("Accès au micro/caméra impossible : " + err.message);
    }
  }

  function declineCall() {
    if (incoming) socket.current?.emit("call:reject", { conversationId: incoming.conversationId });
    setIncoming(null);
    stopRingtone();
  }

  function endCall(notify = true) {
    const conversationId = callConv.current;
    if (notify && conversationId) socket.current?.emit("call:leave", { conversationId });
    stopRingtone();
    peerCalls.current.forEach(connection => connection.close());
    peerCalls.current.clear();
    localStream.current?.getTracks().forEach(track => track.stop());
    peer.current?.destroy();
    peer.current = null;
    localStream.current = null;
    callConv.current = null;
    setCall(null);
  }

  function toggleMic() {
    const track = localStream.current?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMicMuted(!track.enabled);
  }

  function toggleCamera() {
    const track = localStream.current?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setCameraOff(!track.enabled);
  }

  if (!sess) return <Auth onAuth={authenticate} />;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileList ? "mobile-visible" : "mobile-hidden"}`}>
        <header className="side-header">
          <div className="brand-lockup">
            <img className="brand-logo" src="/solola-logo.svg" alt="Solola" />
          </div>
          <div className="header-actions">
            <button title="Nouvelle discussion" onClick={() => {
              setShowSearch(value => !value);
              setMenu(false);
            }}><UserPlus size={19} /></button>
            <button title="Créer un groupe" onClick={() => { setSidebarView("group"); setGroupTitle(""); setGroupSearch(""); setSelectedGroupUsers([]); setGroupError(""); setUsers([]); setGroupLoading(false); }}><Users size={19} /></button>
            <button data-menu-toggle title="Menu" onClick={() => setMenu(value => !value)}><MoreVertical size={19} /></button>
            {menu && (
              <div className="menu-pop">
                <b>{me?.display_name}</b>
                <small>{me?.email}</small>
                <button onClick={logout}><LogOut size={15} /> Déconnexion</button>
              </div>
            )}
          </div>
        </header>

        <div className="profile-strip">
          <Avatar name={me?.display_name} src={me?.avatar_url} />
          <div><b>{me?.display_name}</b><small>Disponible</small></div>
          <span className="secure-dot" />
        </div>

        <div className="search-wrap">
          <Search size={17} />
          <input
            placeholder={showSearch ? "Rechercher un utilisateur" : "Rechercher une discussion"}
            value={search}
            onChange={event => showSearch ? findUsers(event.target.value) : setSearch(event.target.value)}
          />
          {search && <button onClick={() => { setSearch(""); setUsers([]); }}><X size={15} /></button>}
        </div>

        {showSearch && (
          <div className="user-results">
            {users.map(user => (
              <button key={user.id} onClick={() => openUser(user)}>
                <Avatar name={user.display_name} />
                <span><b>{user.display_name}</b><small>@{user.username}</small></span>
                <Plus size={17} />
              </button>
            ))}
            {users.length === 0 && <small>Recherche un nom ou un identifiant.</small>}
          </div>
        )}

        {sidebarView === "group" ? (
          <div className="group-create-panel">
            <div className="group-panel-header">
              <h3>Créer un groupe</h3>
              <button type="button" onClick={() => setSidebarView("discussions")}>
                <X size={18} />
              </button>
            </div>

            <label>Nom du groupe</label>
            <input
              type="text"
              placeholder="Ex. : Famille, Amis, Travail..."
              value={groupTitle}
              onChange={event => setGroupTitle(event.target.value)}
            />

            <label>Ajouter des membres</label>
            <div className="group-search">
              <Search size={16} />
              <input
                type="text"
                placeholder="Rechercher un utilisateur..."
                value={groupSearch}
                onChange={event => searchGroupUsers(event.target.value)}
              />
            </div>

            <div className="group-selected">
              <b>Membres sélectionnés ({selectedGroupUsers.length})</b>
              {selectedGroupUsers.map(user => (
                <div className="group-user-row" key={user.id}>
                  <Avatar name={user.display_name} />
                  <span>{user.display_name}</span>
                  <button type="button" onClick={() => toggleGroupUser(user)}>
                    <X size={15} />
                  </button>
                </div>
              ))}
              {selectedGroupUsers.length === 0 && (
                <small>Aucun membre sélectionné.</small>
              )}
            </div>

            <div className="group-search-results">
              {users.map(user => (
                <button
                  type="button"
                  key={user.id}
                  onClick={() => toggleGroupUser(user)}
                  disabled={selectedGroupUsers.some(item => item.id === user.id)}
                >
                  <Avatar name={user.display_name} />
                  <span>
                    <b>{user.display_name}</b>
                    <small>@{user.username}</small>
                  </span>
                  <Plus size={16} />
                </button>
              ))}
              {groupSearch.trim().length >= 2 && users.length === 0 && (
                <small>Aucun utilisateur trouvé.</small>
              )}
              {groupSearch.trim().length < 2 && (
                <small>Saisis au moins deux caractères pour rechercher.</small>
              )}
            </div>

            {groupError && <p className="group-error">{groupError}</p>}

            <button
              type="button"
              className="group-create-button"
              onClick={createGroup}
              disabled={groupLoading}
            >
              {groupLoading ? "Création en cours..." : "Créer le groupe"}
            </button>
            <button
              type="button"
              className="group-cancel-button"
              onClick={() => setSidebarView("discussions")}
            >
              Annuler
            </button>
          </div>
        ) : (<>        <div className="conversation-tools">
          <button className={!archivedView ? "active" : ""} onClick={() => { setArchivedView(false); setSelectionMode(false); setSelectedConversations([]); }}>Discussions</button>
          <button className={archivedView ? "active" : ""} onClick={() => { setArchivedView(true); setSelectionMode(false); setSelectedConversations([]); }}>Archivées</button>
          <button title="Sélectionner plusieurs conversations" onClick={() => { setSelectionMode(v => !v); setSelectedConversations([]); }}><CheckSquare size={15}/></button>
        </div>
        {selectionMode && <div className="bulk-toolbar">
          <span>{selectedConversations.length} sélectionnée(s)</span>
          <button disabled={!selectedConversations.length} onClick={bulkArchiveConversations}><Archive size={14}/> Archiver</button>
          <button disabled={!selectedConversations.length} onClick={bulkDeleteConversations}><Trash2 size={14}/> Supprimer</button>
        </div>}
        <div className="list-label">{archivedView ? "ARCHIVÉES" : "MESSAGES"} <span>{filtered.length}</span></div>
        <div className="conversation-list">
          {filtered.map(conversation => {
            const name = conversation.is_group
              ? conversation.title
              : conversation.contact?.display_name || "Conversation";
            return (
              <div
                key={conversation.id}
                className={`conversation-item ${active?.id === conversation.id ? "selected" : ""}`}
              >
                {selectionMode && <input className="conversation-check" type="checkbox" checked={selectedConversations.includes(conversation.id)} onChange={event => setSelectedConversations(current => event.target.checked ? [...current, conversation.id] : current.filter(id => id !== conversation.id))} />}
                <button className="conversation-open" onClick={() => {
                  if (selectionMode) { setSelectedConversations(current => current.includes(conversation.id) ? current.filter(id => id !== conversation.id) : [...current, conversation.id]); return; }
                  setActive(conversation);
                  socket.current?.emit("conversation:join", { conversationId: conversation.id });
                  setMobileList(false);
                  setChatMenu(false);
                  setMessageMenuId(null);
                  setEditingMessageId(null);
                }}>
                <Avatar name={name} src={conversation.contact?.avatar_url} online={!!online[conversation.contact?.id]} />
                <div className="conv-copy">
                  <div className="conv-top">
                    <b>{name}</b>
                    <time>
                      {conversation.last_message?.created_at
                        ? new Date(conversation.last_message.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
                        : ""}
                    </time>
                  </div>
                  <div className="conv-bottom">
                    <span>{conversation.last_message?.is_deleted || conversation.last_message?.message_type === "deleted" ? "Message supprimé" : conversation.last_message?.content || (conversation.last_message?.message_type === "image" ? "📷 Photo" : conversation.last_message?.message_type === "audio" ? "🎤 Message vocal" : conversation.last_message?.message_type === "file" ? "📎 Fichier" : "Démarrer une conversation")}</span>
                    {conversation.is_group && <Users size={13} />}
                  </div>
                </div>
                </button>
                {!selectionMode && <div className="conversation-actions">
                  <button data-menu-toggle title="Options de conversation" onClick={() => setConversationMenuId(current => current === conversation.id ? null : conversation.id)}><MoreVertical size={16}/></button>
                  {conversationMenuId === conversation.id && <div className="conversation-menu-pop">
                    <button onClick={() => archiveConversation(conversation, !archivedView)}><Archive size={14}/>{archivedView ? "Désarchiver" : "Archiver"}</button>
                    {conversation.is_group && ["admin","owner"].includes(conversation.role) && <button className="danger-action" onClick={() => removeConversation(conversation, true)}><Trash2 size={14}/>Supprimer le groupe pour tous</button>}
                    <button className="danger-action" onClick={() => removeConversation(conversation, false)}><Trash2 size={14}/>Supprimer pour moi</button>
                  </div>}
                </div>}
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="empty-list">Aucune discussion pour le moment.<br />Utilise <b>+</b> pour commencer.</div>
          )}
        </div>

        </>)}        <footer className="side-footer">
          <span className="lock-icon">⌑</span> Chiffrement en cours de configuration
          <small className={`connection-state ${socketStatus}`}>{socketStatus === "connected" ? "Connecté" : "Connexion…"}</small>
        </footer>
      </aside>

      <main className={`chat-area ${mobileList ? "mobile-hidden" : "mobile-visible"}`}>
        {!active ? (
          <div className="welcome">
            <div className="welcome-art"><div className="art-circle"><MessageCircle size={74} /><span>✦</span></div></div>
            <h1>Vos conversations,<br /><em>en toute simplicité.</em></h1>
            <p>Envoyez des messages, partagez des fichiers et retrouvez vos proches en audio ou vidéo.</p>
            <div className="welcome-note"><span className="lock-icon">⌑</span> Gardez le lien, où que vous soyez.</div>
          </div>
        ) : (
          <>
            <header className="chat-header">
              <button className="back-button" onClick={() => setMobileList(true)}><ArrowLeft /></button>
              <Avatar
                name={active.is_group ? active.title : active.contact?.display_name}
                src={active.contact?.avatar_url}
                online={!!online[active.contact?.id]}
              />
              <div className="chat-person">
                <b>{active.is_group ? active.title : active.contact?.display_name || "Discussion"}</b>
                <small>{typing ? "écrit…" : active.is_group ? "Groupe" : online[active.contact?.id] ? "en ligne" : "hors ligne"}</small>
              </div>
              <div className="chat-actions">
                <button title="Appel audio" onClick={() => startCall("audio")}><Phone size={19} /></button>
                <button title="Appel vidéo" onClick={() => startCall("video")}><Video size={20} /></button>
                <button title="Rechercher dans les messages" onClick={() => { setMessageSearchOpen(v => !v); setMessageSearch(""); setMessageSearchResults([]); }}><Search size={19} /></button>
                <button data-menu-toggle title="Options" onClick={() => setChatMenu(value => !value)}><MoreVertical size={19} /></button>
                {chatMenu && (
                  <div className="menu-pop chat-menu-pop">
                    <b>Options de discussion</b>
                    <button onClick={() => { setChatMenu(false); setMessages([]); }}>
                      Fermer la discussion
                    </button>
                  </div>
                )}
              </div>
            </header>
            {messageSearchOpen && <div className="message-search-panel">
              <div className="message-search-input"><Search size={16}/><input autoFocus placeholder="Rechercher dans cette conversation…" value={messageSearch} onChange={event => searchMessages(event.target.value)}/><button onClick={() => { setMessageSearchOpen(false); setMessageSearch(""); setMessageSearchResults([]); }}><X size={16}/></button></div>
              {messageSearchResults.map(result => <button className="message-search-result" key={result.id} onClick={() => {
                const el = document.getElementById(`message-${result.id}`);
                el?.scrollIntoView({ behavior: "smooth", block: "center" });
                setMessageSearchOpen(false);
              }}><b>{result.content || result.file_name || "Pièce jointe"}</b><small>{new Date(result.created_at).toLocaleString("fr-FR")}</small></button>)}
              {messageSearch.length >= 2 && !messageSearchResults.length && <small className="search-empty">Aucun résultat.</small>}
            </div>}
            <section className="messages-area">
              <div className="date-chip">AUJOURD’HUI</div>
              {messages.map(message => (
                <div
                  key={message.id}
                  className={`message-row ${message.sender_id === me?.id ? "mine" : "theirs"}`}
                >
                  <div className={`bubble ${message.is_deleted || message.message_type === "deleted" ? "deleted-bubble" : ""} ${message.pending ? "pending-bubble" : ""}`}>
                    {message.is_deleted || message.message_type === "deleted" ? (
                      <>
                        <p className="deleted-message">Ce message a été supprimé.</p>
                        <button className="purge-deleted-button" onClick={() => deleteMessage(message, "me")}>Supprimer définitivement pour moi</button>
                      </>
                    ) : editingMessageId === message.id ? (
                      <div className="message-edit-form">
                        <textarea value={editingContent} onChange={event => setEditingContent(event.target.value)} autoFocus />
                        <div className="message-edit-actions">
                          <button onClick={() => { setEditingMessageId(null); setEditingContent(""); }}>Annuler</button>
                          <button className="primary" onClick={() => editMessage(message)}>Enregistrer</button>
                        </div>
                      </div>
                    ) : message.message_type === "image" ? (
                      <>
                        <a href={mediaUrl(message.file_url)} target="_blank" rel="noreferrer">
                          <img className="message-image" src={mediaUrl(message.file_url)} alt={message.file_name || "Image"} />
                        </a>
                        {message.content && <p>{message.content}</p>}
                      </>
                    ) : message.message_type === "audio" ? (
                      <div className="voice-message"><span>🎙️ Note vocale{message.duration_seconds ? ` · ${Math.floor(message.duration_seconds / 60)}:${String(message.duration_seconds % 60).padStart(2, "0")}` : ""}</span><audio controls preload="metadata" src={mediaUrl(message.file_url)} /></div>
                    ) : message.message_type === "file" ? (
                      <a className="file-card" href={mediaUrl(message.file_url)} target="_blank" rel="noreferrer">
                        <FileText /><span>{message.file_name || "Fichier"}</span>
                      </a>
                    ) : (
                      <p>{message.content}</p>
                    )}
                    <div className="bubble-meta">
                      {message.edited_at && !message.is_deleted && <span className="edited-label">modifié</span>}
                      <time>
                        {message.created_at
                          ? new Date(message.created_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
                          : ""}
                      </time>
                      {message.pending ? <span className="sending-label">envoi…</span> : message.sender_id === me?.id && <CheckCheck size={15} />}
                      {!message.is_deleted && message.message_type !== "deleted" && (
                        <div className="message-actions-wrap">
                          <button data-menu-toggle className="message-more" title="Actions du message" onClick={() => setMessageMenuId(current => current === message.id ? null : message.id)}>
                            <MoreVertical size={15} />
                          </button>
                          {messageMenuId === message.id && (
                            <div className="message-menu-pop">
                              {message.sender_id === me?.id && message.message_type === "text" && (
                                <button onClick={() => { setEditingMessageId(message.id); setEditingContent(message.content || ""); setMessageMenuId(null); }}>
                                  Modifier
                                </button>
                              )}
                              <button onClick={() => deleteMessage(message, "me")}>Supprimer pour moi</button>
                              {message.sender_id === me?.id && (
                                <button className="danger-action" onClick={() => deleteMessage(message, "everyone")}>Supprimer pour tout le monde</button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {messages.length === 0 && (
                <div className="first-message">Les messages et appels de cette conversation apparaîtront ici.</div>
              )}
              <div ref={messagesEndRef} />
            </section>

            <footer className="composer">
              <button title="Joindre un fichier" onClick={() => fileRef.current?.click()}><Paperclip /></button>
              <input ref={fileRef} type="file" hidden onChange={event => sendFile(event.target.files?.[0])} />
              <button title="Emoji" onClick={() => setText(value => value + " 😊")}><Smile /></button>
              <input
                className="message-input"
                placeholder="Écrire un message…"
                value={text}
                onChange={event => onTyping(event.target.value)}
                onKeyDown={event => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    send();
                  }
                }}
              />
              {recording ? (
                <div className="recording-controls">
                  <span className="recording-indicator"><i /> REC {String(Math.floor(recordingSeconds / 60)).padStart(2, "0")}:{String(recordingSeconds % 60).padStart(2, "0")}</span>
                  <button type="button" title="Annuler l’enregistrement" onClick={cancelRecording}><X size={18} /></button>
                  <button type="button" className="send-button" title="Arrêter et envoyer le message vocal" disabled={recordingBusy} onClick={stopRecording}>{recordingBusy ? "…" : <Send size={18} />}</button>
                </div>
              ) : text.trim()
                ? <button className="send-button" title="Envoyer" onClick={send}><Send size={19} /></button>
                : <button title="Enregistrer un message vocal" onClick={startRecording}><Mic /></button>}

            </footer>
          </>
        )}
      </main>

      {incoming && (
        <div className="incoming-modal">
          <div className="incoming-card">
            <div className="call-pulse"><Phone size={28} /></div>
            <h2>{incoming.isGroup ? `Appel de groupe ${incoming.callType === "video" ? "vidéo" : "audio"}` : `Appel ${incoming.callType === "video" ? "vidéo" : "audio"} entrant`}</h2>
            <p>{incoming.isGroup ? `${incoming.fromName} appelle le groupe « ${incoming.title || "Groupe"} »` : `${incoming.fromName} essaie de vous joindre.`}</p>
            <div className="call-buttons">
              <button className="decline" onClick={declineCall}><PhoneOff /> Refuser</button>
              <button className="accept" onClick={acceptCall}><Phone /> Répondre</button>
            </div>
          </div>
        </div>
      )}

      {call && (
        <div className="call-overlay">
          <div className="call-top">
            <span className="call-live"><i /> {call.status === "connected" ? `Appel en cours · ${call.remotes.length + 1} participant${call.remotes.length ? "s" : ""}` : "Appel en attente…"}</span>
            <button onClick={() => endCall()}><X /></button>
          </div>
          <div className="call-visuals">
            {call.type === "video" && call.remotes.length > 0 ? (
              <div className="remote-grid">
                {call.remotes.map(remote => <StreamMedia key={remote.peerId} stream={remote.stream} video />)}
              </div>
            ) : (
              <div className="call-avatar">
                <Avatar name={active?.contact?.display_name || active?.title} size="large" />
                <h2>{active?.contact?.display_name || active?.title}</h2>
                <p>{call.status === "connected" ? "Connecté" : "Sonnerie…"}</p>
              </div>
            )}
            {call.type === "audio" && call.remotes.map(remote => <StreamMedia key={remote.peerId} stream={remote.stream} />)}
            {call.type === "video" && <StreamMedia className="local-video" stream={call.stream} video muted />}
          </div>
          <div className="call-controls">
            <button title="Activer/désactiver le micro" className={micMuted ? "off" : ""} onClick={toggleMic}>{micMuted ? <MicOff /> : <Mic />}</button>
            {call.type === "video" && (
              <button title="Activer/désactiver la caméra" className={cameraOff ? "off" : ""} onClick={toggleCamera}>{cameraOff ? <VideoOff /> : <Video />}</button>
            )}
            <button className="hangup" onClick={() => endCall()}><PhoneOff /></button>
          </div>
        </div>
      )}
    </div>
  );
}
