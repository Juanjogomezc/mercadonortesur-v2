/* ============================================================
   Mercado Norte Sur — Conexión con Firebase
   Auth (Google + correo) · Firestore · Storage

   Se importa como módulo ES desde cada página:
     <script type="module"> import { ... } from "../assets/firebase.js"; </script>

   Nota: los módulos ES no cargan abriendo el HTML con doble clic (file://).
   Para probar en local usar Live Server; en GitHub Pages funciona normal.
   ============================================================ */

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, connectAuthEmulator, setPersistence, browserLocalPersistence, onAuthStateChanged,
  createUserWithEmailAndPassword, signInWithEmailAndPassword, signInWithPopup,
  GoogleAuthProvider, sendPasswordResetEmail, signOut, updateProfile
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc, collection,
  query, where, getDocs, serverTimestamp, orderBy, limit, arrayUnion, arrayRemove, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
  getStorage, connectStorageEmulator, ref, uploadBytesResumable, getDownloadURL, deleteObject
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-storage.js";
import { getAnalytics, isSupported } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-analytics.js";

// Esta configuración es pública por diseño (no es una clave secreta).
// Lo que protege los datos son las reglas de seguridad (ver /firebase/*.rules).
const firebaseConfig = {
  apiKey: "AIzaSyBUFIRvyBoPdlWMBMaCCtOATFUX5TGRTcU",
  authDomain: "mercadonortesur.firebaseapp.com",
  projectId: "mercadonortesur",
  storageBucket: "mercadonortesur.firebasestorage.app",
  messagingSenderId: "738979961235",
  appId: "1:738979961235:web:1b53ec0ca13a3c40a0b066",
  measurementId: "G-JLVCE57VPM"
};

const app = initializeApp(firebaseConfig);

// En localhost, todos los servicios se aíslan en Firebase Emulator Suite.
// En cualquier dominio publicado se mantiene la conexión normal de producción.
const useFirebaseEmulators = typeof window !== "undefined"
  && ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname);

export { onAuthStateChanged };
export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);

if (useFirebaseEmulators) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectStorageEmulator(storage, "127.0.0.1", 9199);
  console.info("Mercado Norte Sur: conectado a Firebase Emulator Suite (entorno local).");
}

// Persistencia local explícita: mantiene la sesión al recargar o navegar entre páginas.
export const authPersistenceReady = setPersistence(auth, browserLocalPersistence).catch(error => {
  console.warn("No se pudo configurar la persistencia local de Firebase Auth; se conserva el comportamiento predeterminado.", error);
  return false;
});
auth.languageCode = "es";

// Analytics solo en producción y si el navegador lo soporta.
if (!useFirebaseEmulators) {
  isSupported().then(ok => { if (ok) getAnalytics(app); }).catch(() => {});
}

const googleProvider = new GoogleAuthProvider();
// No forzar el selector de cuenta en cada acceso: Google puede reutilizar la sesión disponible.

/* ---------- Utilidades ---------- */

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function safeUrl(u) {
  return typeof u === "string" && /^https:\/\//i.test(u) ? u : "";
}

// Normaliza formatos actuales y heredados. Resuelve rutas de Storage una a una,
// para no bloquear la ficha con rutas antiguas o inexistentes.
export async function resolveListingImages(listing, maxImages = 4) {
  if (!listing || typeof listing !== "object") return [];
  const candidates = [];
  for (const field of ["images", "photos", "imageUrls", "pictures", "gallery"]) {
    if (Array.isArray(listing[field])) candidates.push(...listing[field]);
  }
  for (const field of ["imageUrl", "imageURL", "image", "photo", "photoURL", "thumbnail", "coverImage", "mainImage", "imagePath", "storagePath"]) {
    if (listing[field]) candidates.push(listing[field]);
  }
  const resolved = [];
  const seen = new Set();
  for (const item of candidates) {
    if (resolved.length >= maxImages) break;
    const value = typeof item === "string" ? item : (
      item && typeof item === "object"
        ? (item.url || item.downloadURL || item.downloadUrl || item.src || item.imageUrl || item.imageURL || item.fullPath || item.path || item.storagePath || "")
        : ""
    );
    if (typeof value !== "string" || !value.trim()) continue;
    const raw = value.trim();
    if (seen.has(raw)) continue;
    seen.add(raw);
    if (/^https:\/\//i.test(raw)) { resolved.push(raw); continue; }
    if (/^(gs:\/\/|listings\/)/i.test(raw)) {
      try {
        const url = await getDownloadURL(ref(storage, raw));
        if (/^https:\/\//i.test(url)) resolved.push(url);
      } catch (error) {
        console.warn("No se pudo resolver una fotografía de Storage:", raw, error?.code || error);
      }
    }
  }
  return [...new Set(resolved)];
}

export function ms(ts) {
  if (!ts) return 0;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts instanceof Date) return ts.getTime();
  return Number(ts) || 0;
}

export function friendlyError(err) {
  const map = {
    "auth/invalid-email": "El correo no es válido.",
    "auth/missing-email": "Ingresa tu correo.",
    "auth/missing-password": "Ingresa tu contraseña.",
    "auth/invalid-credential": "Correo o contraseña incorrectos.",
    "auth/wrong-password": "Correo o contraseña incorrectos.",
    "auth/user-not-found": "Correo o contraseña incorrectos.",
    "auth/user-disabled": "Esta cuenta fue deshabilitada. Escríbenos para revisarla.",
    "auth/email-already-in-use": "Ya existe una cuenta con ese correo. Prueba iniciando sesión.",
    "auth/weak-password": "La contraseña es muy débil (mínimo 8 caracteres).",
    "auth/too-many-requests": "Demasiados intentos. Espera unos minutos e inténtalo de nuevo.",
    "auth/popup-closed-by-user": "Cerraste la ventana de Google antes de terminar.",
    "auth/cancelled-popup-request": "El acceso con Google se canceló. Vuelve a intentarlo.",
    "auth/popup-blocked": "Tu navegador bloqueó la ventana de Google. Permite las ventanas emergentes e inténtalo de nuevo.",
    "auth/network-request-failed": "Sin conexión. Revisa tu internet e inténtalo de nuevo.",
    "auth/operation-not-allowed": "Este método de acceso no está activado en Firebase (Authentication → Sign-in method).",
    "auth/unauthorized-domain": "Este dominio no está autorizado en Firebase (Authentication → Configuración → Dominios autorizados).",
    "permission-denied": "No tienes permiso para hacer esto. Revisa las reglas de Firestore o tu rol.",
    "unavailable": "No pudimos conectar con el servidor. Inténtalo de nuevo.",
    "storage/unauthorized": "No se pudieron subir las fotos (permisos de Storage).",
    "storage/unknown": "No se pudieron subir las fotos (¿Storage está activado en Firebase?).",
    "storage/retry-limit-exceeded": "La subida de fotos tardó demasiado. Inténtalo de nuevo."
  };
  if (err && err.code in map) return map[err.code];
  return "Ocurrió un error: " + ((err && (err.code || err.message)) || "desconocido");
}

/* ---------- Autenticación ---------- */

// Caché breve por pestaña para que volver atrás o cambiar de sección no espere
// una lectura de Firestore en cada página. Las reglas de Firebase siguen siendo
// la autoridad real para permitir o rechazar cualquier operación protegida.
const PROFILE_CACHE_PREFIX = "mns.profile.v1.";
const PROFILE_CACHE_TTL = 30 * 1000;

function readCachedProfile(uid) {
  try {
    const raw = sessionStorage.getItem(PROFILE_CACHE_PREFIX + uid);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    if (!entry || Date.now() - entry.savedAt > PROFILE_CACHE_TTL) {
      sessionStorage.removeItem(PROFILE_CACHE_PREFIX + uid);
      return null;
    }
    return entry.profile || null;
  } catch (_) {
    return null;
  }
}

function writeCachedProfile(uid, profile) {
  try {
    const safeProfile = {};
    for (const key of ["name", "email", "photoURL", "provider", "role", "status", "contactPhone", "whatsapp", "phone"]) {
      if (profile && profile[key] != null) safeProfile[key] = profile[key];
    }
    sessionStorage.setItem(PROFILE_CACHE_PREFIX + uid, JSON.stringify({ savedAt: Date.now(), profile: safeProfile }));
  } catch (_) {}
}

function clearCachedProfiles() {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key && key.startsWith(PROFILE_CACHE_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch (_) {}
}

export async function ensureUserDoc(user, extra = {}) {
  await authPersistenceReady;
  const refDoc = doc(db, "users", user.uid);
  const snap = await getDoc(refDoc);
  if (snap.exists()) {
    let profile = snap.data();
    // Activar automáticamente cuentas antiguas que quedaron pendientes.
    // No altera cuentas suspendidas/rechazadas ni perfiles administradores.
    if (profile.role === "user" && profile.status === "pending") {
      await updateDoc(refDoc, { status: "approved", reviewedAt: serverTimestamp() });
      profile = { ...profile, status: "approved" };
    }
    writeCachedProfile(user.uid, profile);
    return profile;
  }
  const data = {
    name: extra.name || user.displayName || (user.email || "").split("@")[0] || "Usuario",
    email: user.email || "",
    photoURL: user.photoURL || "",
    provider: (user.providerData && user.providerData[0] && user.providerData[0].providerId) || "password",
    role: "user",
    status: "approved",
    createdAt: serverTimestamp()
  };
  await setDoc(refDoc, data);
  const profile = { ...data, createdAt: null };
  writeCachedProfile(user.uid, profile);
  return profile;
}

export async function registerWithEmail(name, email, password) {
  await authPersistenceReady;
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  await updateProfile(cred.user, { displayName: name });
  const profile = await ensureUserDoc(cred.user, { name });
  return { user: cred.user, profile };
}

export async function loginWithEmail(email, password) {
  await authPersistenceReady;
  const cred = await signInWithEmailAndPassword(auth, email, password);
  const profile = await ensureUserDoc(cred.user, {});
  return { user: cred.user, profile };
}

export async function loginWithGoogle() {
  // Abrir el popup inmediatamente dentro del gesto del usuario. No esperar
  // promesas antes de signInWithPopup: el navegador podría bloquearlo.
  const cred = await signInWithPopup(auth, googleProvider);
  await authPersistenceReady;
  const profile = await ensureUserDoc(cred.user, {});
  return { user: cred.user, profile };
}

export function resetPassword(email) {
  return sendPasswordResetEmail(auth, email);
}

export async function logout() {
  await authPersistenceReady;
  clearCachedProfiles();
  return signOut(auth);
}

// Observa solo el estado de autenticación, sin consultar el perfil.
// Útil en login/registro para detectar sesiones previas sin duplicar lecturas
// cuando el propio formulario acaba de iniciar una sesión.
export function watchAuthSession(cb) {
  return onAuthStateChanged(auth, async user => {
    await authPersistenceReady;
    cb(user || null);
  });
}

// cb(user, profile, error). Si no hay sesión: cb(null, null).
export function watchUser(cb) {
  return onAuthStateChanged(auth, async user => {
    await authPersistenceReady;
    if (!user) {
      clearCachedProfiles();
      return cb(null, null);
    }
    const cached = readCachedProfile(user.uid);
    if (cached) return cb(user, cached);
    try {
      const profile = await ensureUserDoc(user);
      cb(user, profile);
    } catch (e) {
      console.error(e);
      cb(user, null, e);
    }
  });
}

export function homeFor(profile) {
  return profile && profile.role === "admin" ? "../admin/dashboard.html" : "../cuenta/dashboard.html";
}

/* ---------- Publicaciones ---------- */

function mapDocs(snap) {
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

export async function fetchApprovedListings() {
  const snap = await getDocs(query(collection(db, "listings"), where("status", "==", "approved")));
  return mapDocs(snap).sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
}

export async function fetchMyListings(uid) {
  const snap = await getDocs(query(collection(db, "listings"), where("sellerId", "==", uid)));
  return mapDocs(snap).sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
}

export async function fetchListing(id) {
  const snap = await getDoc(doc(db, "listings", id));
  return snap.exists() ? { id: snap.id, ...snap.data() } : null;
}

// Compresión rápida: como máximo dos codificaciones JPEG por foto.
// Evita los hasta 35 intentos de canvas anteriores, que bloqueaban móviles.
async function resizeImage(file) {
  let source, bitmap = null;
  if (typeof createImageBitmap === "function") {
    try { bitmap = await createImageBitmap(file); source = bitmap; } catch (_) {}
  }
  if (!source) {
    source = await new Promise((resolve, reject) => {
      const image = new Image(), url = URL.createObjectURL(file);
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No pudimos leer una de las imágenes. Usa JPG o PNG.")); };
      image.src = url;
    });
  }
  try {
    const encode = async (maxSide, quality) => {
      const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(source.width * scale));
      canvas.height = Math.max(1, Math.round(source.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Este navegador no pudo procesar la fotografía.");
      ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      return new Promise((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error("No se pudo comprimir la fotografía.")),
        "image/jpeg", quality
      ));
    };
    let blob = await encode(1280, 0.78);
    if (blob.size > 2.5 * 1024 * 1024) blob = await encode(1024, 0.66);
    if (blob.size > 2.8 * 1024 * 1024) throw new Error("Una fotografía supera el tamaño permitido. Prueba con otra foto.");
    return blob;
  } finally {
    if (bitmap && typeof bitmap.close === "function") bitmap.close();
  }
}

// Sube con progreso real. El tercer argumento informa etapa y porcentaje al formulario.
export async function uploadListingImages(uid, files, onProgress = null) {
  if (!uid) throw new Error("Inicia sesión para subir fotografías.");
  if (!Array.isArray(files) || !files.length) return [];
  const uploadedRefs = [];
  const progress = files.map(() => 0);
  const report = (stage, index) => {
    if (typeof onProgress === "function") {
      onProgress({ stage, index, total: files.length, percent: Math.round(progress.reduce((a,b)=>a+b,0) / files.length) });
    }
  };
  const tasks = files.map(async (file, index) => {
    const mime = String(file?.type || "").toLowerCase();
    const filename = String(file?.name || "").toLowerCase();
    if (!file || (!["image/jpeg", "image/png"].includes(mime) && !/\.(jpe?g|png)$/.test(filename))) {
      throw new Error("Solo puedes subir fotografías JPG, JPEG o PNG.");
    }
    report("processing", index);
    const blob = await resizeImage(file);
    const unique = (globalThis.crypto && crypto.randomUUID)
      ? crypto.randomUUID()
      : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
    const storageRef = ref(storage, "listings/" + uid + "/" + unique + "-" + index + ".jpg");
    let lastError;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const task = uploadBytesResumable(storageRef, blob, {
          contentType: "image/jpeg",
          cacheControl: "public,max-age=31536000"
        });
        await new Promise((resolve, reject) => {
          task.on("state_changed", snapshot => {
            progress[index] = snapshot.totalBytes ? snapshot.bytesTransferred / snapshot.totalBytes * 100 : 0;
            report("uploading", index);
          }, reject, resolve);
        });
        uploadedRefs.push(storageRef);
        const url = await getDownloadURL(storageRef);
        if (!/^https:\/\//i.test(url)) throw new Error("Firebase no devolvió una dirección válida para la fotografía.");
        progress[index] = 100;
        report("uploaded", index);
        return url;
      } catch (err) {
        lastError = err;
        if (attempt === 0 && ["storage/retry-limit-exceeded", "storage/unknown", "unavailable", "deadline-exceeded"].includes(err?.code)) {
          await new Promise(resolve => setTimeout(resolve, 400));
        } else break;
      }
    }
    throw lastError || new Error("No se pudo subir una fotografía.");
  });
  const results = await Promise.allSettled(tasks);
  const failed = results.find(result => result.status === "rejected");
  if (failed) {
    await Promise.allSettled(uploadedRefs.map(fileRef => deleteObject(fileRef)));
    throw failed.reason;
  }
  return results.map(result => result.value);
}

// Elimina archivos recién subidos si Firestore no pudo guardar la publicación.
export async function deleteListingImageUrls(urls) {
  const valid = (Array.isArray(urls) ? urls : []).filter(url => typeof url === "string" && /^https:\/\//i.test(url));
  await Promise.allSettled(valid.map(url => deleteObject(ref(storage, url))));
}

function listingPayload(f) {
  return {
    title: f.title.trim(),
    category: f.category,
    condition: f.condition,
    description: (f.description || "").trim(),
    price: Number(f.price),
    oldPrice: f.oldPrice ? Number(f.oldPrice) : null,
    unit: f.unit || "",
    location: (f.location || "").trim(),
    contactPhone: (f.contactPhone || "").replace(/\D/g, "").replace(/^9(?=\d{8}$)/, "569")
  };
}

export async function createListing(form, images, user, profile, listingId = null) {
  const isAdmin = !!(user && profile && profile.role === "admin");
  if (!user || !profile || (!isAdmin && profile.status !== "approved")) {
    throw new Error("Tu cuenta debe estar habilitada para publicar.");
  }
  const listingRef = listingId
    ? doc(db, "listings", listingId)
    : doc(collection(db, "listings"));

  // Las publicaciones de usuarios entran a revisión. Las del administrador
  // quedan publicadas inmediatamente y se identifican como institucionales.
  const data = {
    ...listingPayload(form),
    images: images || [],
    sellerId: user.uid,
    sellerName: isAdmin ? "Mercado Norte Sur" : (profile.name || user.displayName || (user.email || "").split("@")[0] || "Usuario"),
    ...(isAdmin ? { sellerType: "admin", adminCatalog: true } : {}),
    status: isAdmin ? "approved" : "pending",
    rejectionReason: null,
    createdAt: serverTimestamp(),
    reviewedAt: isAdmin ? serverTimestamp() : null
  };
  await setDoc(listingRef, data);
  return listingRef.id;
}

// Adjunta fotos después de crear la publicación. Si Storage falla, el anuncio
// ya existe en Firestore y no se pierde el formulario ni el registro.
export async function updateListingImages(id, images) {
  await updateDoc(doc(db, "listings", id), { images: images || [] });
}

// Las ediciones de usuarios vuelven a revisión; las del administrador siguen publicadas.
export async function resubmitListing(id, form, images, user = null, profile = null) {
  const isAdmin = !!(user && profile && profile.role === "admin");
  const data = {
    ...listingPayload(form),
    status: isAdmin ? "approved" : "pending",
    rejectionReason: null,
    reviewedAt: isAdmin ? serverTimestamp() : null
  };
  if (Array.isArray(images)) data.images = images;
  await updateDoc(doc(db, "listings", id), data);
}

export function removeListing(id) {
  return deleteDoc(doc(db, "listings", id));
}

/* ---------- Administración (requiere role = "admin") ---------- */

// Importación idempotente del catálogo institucional. Solo puede ejecutarla un administrador.
export async function importAdminCatalog(items, user, profile) {
  if (!user || !profile || profile.role !== "admin") throw new Error("Solo un administrador puede cargar el catálogo institucional.");
  let created = 0, skipped = 0;
  for (const item of items) {
    const listingRef = doc(db, "listings", item.id);
    const existing = await getDoc(listingRef);
    if (existing.exists()) { skipped++; continue; }
    await setDoc(listingRef, {
      title: item.title,
      category: item.category,
      condition: item.condition,
      description: item.description,
      price: Number(item.price),
      oldPrice: item.oldPrice == null ? null : Number(item.oldPrice),
      unit: item.unit || "",
      location: item.location || "",
      images: item.image ? [item.image] : [],
      attributes: item.attributes || {},
      contactPhone: String(profile.contactPhone || profile.whatsapp || profile.phone || "").replace(/\D/g, ""),
      sellerId: user.uid,
      sellerName: "Mercado Norte Sur",
      sellerType: "admin",
      adminCatalog: true,
      status: "pending",
      rejectionReason: null,
      createdAt: serverTimestamp(),
      reviewedAt: null
    });
    await updateDoc(listingRef, { status: "approved", reviewedAt: serverTimestamp() });
    created++;
  }
  return { created, skipped, total: items.length };
}

// Actualiza el WhatsApp institucional y las publicaciones que pertenecen a la cuenta admin.
export async function setAdminContactPhone(uid, phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) throw new Error("Ingresa un WhatsApp con código de país válido (por ejemplo, +56 9 1234 5678).");
  await updateDoc(doc(db, "users", uid), { contactPhone: digits });
  const own = await getDocs(query(collection(db, "listings"), where("sellerId", "==", uid)));
  for (const item of own.docs) {
    if (item.data().sellerType === "admin" || item.data().adminCatalog) {
      await updateDoc(item.ref, { contactPhone: digits });
    }
  }
  return digits;
}

export async function fetchAllListings() {
  return mapDocs(await getDocs(collection(db, "listings")));
}

export async function fetchAllUsers() {
  const snap = await getDocs(collection(db, "users"));
  return snap.docs.map(d => ({ uid: d.id, ...d.data() }));
}

// markReviewed=true solo al aprobar/rechazar desde la cola (para medir tiempo de revisión)
export function setListingStatus(id, status, { reason = null, markReviewed = false } = {}) {
  const data = { status, rejectionReason: status === "rejected" ? reason : null };
  if (markReviewed) data.reviewedAt = serverTimestamp();
  return updateDoc(doc(db, "listings", id), data);
}

export function setUserStatus(uid, status) {
  return updateDoc(doc(db, "users", uid), { status, reviewedAt: serverTimestamp() });
}



/* ---------- Conversación comunitaria del Blog ---------- */
export async function fetchBlogComments(postId) {
  const cleanId = String(postId || "").trim();
  if (!cleanId) return [];
  const snap = await getDocs(collection(db, "blogPosts", cleanId, "comments"));
  return mapDocs(snap).sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
}

export async function addBlogComment(postId, data) {
  const cleanId = String(postId || "").trim();
  const content = String(data?.content || "").trim();
  const parentId = String(data?.parentId || "").trim();
  if (!cleanId || content.length < 2 || content.length > 1200) {
    throw new Error("El comentario debe tener entre 2 y 1.200 caracteres.");
  }
  const user = auth.currentUser;
  if (!user) throw new Error("Inicia sesión para participar.");
  const post = await getDoc(doc(db, "blogPosts", cleanId));
  if (!post.exists() || post.data().status !== "published") throw new Error("Este artículo ya no está disponible.");
  const profileSnap = await getDoc(doc(db, "users", user.uid));
  if (!profileSnap.exists() || profileSnap.data().status !== "approved") {
    throw new Error("Tu cuenta debe estar habilitada para comentar.");
  }
  const authorName = String(data?.authorName || user.displayName || user.email?.split("@")[0] || "Usuario").trim().slice(0, 70);
  const authorPhoto = safeUrl(data?.authorPhoto || user.photoURL || "");
  if (parentId) {
    const parent = await getDoc(doc(db, "blogPosts", cleanId, "comments", parentId));
    if (!parent.exists()) throw new Error("El comentario al que respondes ya no existe.");
  }
  const created = await addDoc(collection(db, "blogPosts", cleanId, "comments"), {
    content, parentId: parentId || null, authorId: user.uid, authorName,
    authorPhoto, likes: [], createdAt: serverTimestamp()
  });

  const postData = post.data();
  const notificationBase = {
    postId: cleanId, postSlug: String(postData.slug || ""),
    postTitle: String(postData.title || "Artículo del Blog").slice(0, 140),
    commentId: created.id, parentId: parentId || null, actorId: user.uid, actorName: authorName,
    preview: content.slice(0, 180), read: false, createdAt: serverTimestamp()
  };
  const recipients = new Map();
  if (postData.authorId && postData.authorId !== user.uid) {
    recipients.set(postData.authorId, "post_comment");
  }
  if (parentId) {
    const parent = await getDoc(doc(db, "blogPosts", cleanId, "comments", parentId));
    const parentAuthor = parent.exists() ? parent.data().authorId : "";
    if (parentAuthor && parentAuthor !== user.uid) recipients.set(parentAuthor, "comment_reply");
  }
  try {
    await Promise.all([...recipients].map(([uid, type]) =>
      addDoc(collection(db, "users", uid, "notifications"), { ...notificationBase, type, recipientId: uid })
    ));
  } catch (notificationError) {
    console.warn("El comentario se publicó, pero no se pudieron generar todas las notificaciones.", notificationError);
  }
  return created.id;
}

export function watchMyBlogNotifications(uid, callback, onError = () => {}) {
  const feed = query(collection(db, "users", String(uid), "notifications"), orderBy("createdAt", "desc"), limit(30));
  return onSnapshot(feed, snap => callback(mapDocs(snap)), onError);
}

export async function markBlogNotificationRead(uid, notificationId) {
  return updateDoc(doc(db, "users", String(uid), "notifications", String(notificationId)), { read: true });
}

export async function toggleBlogCommentLike(postId, commentId, liked) {
  const user = auth.currentUser;
  if (!user) throw new Error("Inicia sesión para indicar que te gusta.");
  const target = doc(db, "blogPosts", String(postId), "comments", String(commentId));
  await updateDoc(target, { likes: liked ? arrayRemove(user.uid) : arrayUnion(user.uid) });
}

export async function deleteBlogComment(postId, commentId) {
  const user = auth.currentUser;
  if (!user) throw new Error("Inicia sesión para continuar.");
  const target = doc(db, "blogPosts", String(postId), "comments", String(commentId));
  const snap = await getDoc(target);
  if (!snap.exists()) return;
  if (snap.data().authorId !== user.uid) {
    const profile = await getDoc(doc(db, "users", user.uid));
    if (!profile.exists() || profile.data().role !== "admin") throw new Error("Solo puedes eliminar tus propios comentarios.");
  }
  await deleteDoc(target);
}

/* ---------- Blog editorial ---------- */
function blogData(data) {
  const clean = { ...data };
  delete clean.id;
  return clean;
}
export async function fetchAdminBlogPosts() {
  const snap = await getDocs(collection(db, "blogPosts"));
  return mapDocs(snap).sort((a,b) => ms(b.updatedAt || b.createdAt) - ms(a.updatedAt || a.createdAt));
}
export async function fetchPublishedBlogPosts(maxItems = 12) {
  const safeLimit = Math.min(100, Math.max(1, Math.floor(Number(maxItems) || 12)));
  // No ordenar en Firestore: los artículos heredados pueden no tener publishedAt.
  // Se usa createdAt/updatedAt como respaldo y se ordena de forma segura en cliente.
  const postsQuery = query(
    collection(db, "blogPosts"),
    where("status", "==", "published"),
    limit(100)
  );
  const snap = await getDocs(postsQuery);
  return mapDocs(snap)
    .sort((a, b) => ms(b.publishedAt || b.createdAt || b.updatedAt) - ms(a.publishedAt || a.createdAt || a.updatedAt))
    .slice(0, safeLimit);
}
export async function fetchPublishedBlogPost(slug) {
  const cleanSlug = String(slug || "").trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug)) return null;

  // Consultar solo por estado evita depender de un índice compuesto
  // status + slug. Las reglas públicas permiten esta consulta y el slug
  // se compara en cliente para conservar compatibilidad con artículos existentes.
  const postsQuery = query(
    collection(db, "blogPosts"),
    where("status", "==", "published")
  );
  const snap = await getDocs(postsQuery);
  const item = snap.docs.find(docSnap => String(docSnap.data().slug || "").trim() === cleanSlug);
  return item ? { id: item.id, ...item.data() } : null;
}
export async function saveBlogPost(data, id = null) {
  const title = String(data?.title || "").trim();
  const slug = String(data?.slug || "").trim();
  const category = String(data?.category || "").trim();
  const excerpt = String(data?.excerpt || "").trim();
  const content = String(data?.content || "").trim();
  if (title.length < 3 || title.length > 140) throw new Error("El título debe tener entre 3 y 140 caracteres.");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 140) throw new Error("El enlace del artículo no es válido.");
  if (!["Reseñas", "Guías y cursos", "Consejos", "Novedades", "Mensajes"].includes(category)) throw new Error("Selecciona una categoría válida.");
  if (!excerpt || excerpt.length > 240 || !content || content.length > 50000) throw new Error("Revisa el resumen y el contenido del artículo.");
  if (data.coverImage && !safeUrl(data.coverImage)) throw new Error("La portada debe usar una dirección HTTPS válida.");

  const duplicateQuery = query(collection(db, "blogPosts"), where("slug", "==", slug), limit(2));
  const duplicateSnap = await getDocs(duplicateQuery);
  if (duplicateSnap.docs.some(item => item.id !== id)) throw new Error("Ya existe un artículo con ese enlace. Cambia el título para generar otro enlace.");

  const payload = blogData({
    ...data, title, slug, category, excerpt, content,
    updatedAt: serverTimestamp(),
    ...(id ? {} : { createdAt: serverTimestamp() }),
    ...(data.status === "published" && !data.publishedAt ? { publishedAt: serverTimestamp() } : {})
  });
  if (id) {
    const postRef = doc(db, "blogPosts", id);
    const previousSnap = await getDoc(postRef);
    const previousCover = previousSnap.exists() ? safeUrl(previousSnap.data().coverImage) : "";
    await updateDoc(postRef, payload);
    const nextCover = safeUrl(payload.coverImage);
    if (previousCover && previousCover !== nextCover) await removeBlogCoverFile(previousCover);
    return id;
  }
  const created = await addDoc(collection(db, "blogPosts"), payload);
  return created.id;
}

async function removeBlogCoverFile(url) {
  if (!safeUrl(url)) return;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "firebasestorage.googleapis.com") return;
    await deleteObject(ref(storage, url));
  } catch (error) {
    // El artículo ya se guardó/eliminó; un fallo de limpieza no debe revertirlo.
    console.warn("No se pudo limpiar una portada antigua del Blog:", error);
  }
}

export async function deleteBlogPost(id) {
  const postRef = doc(db, "blogPosts", id);
  const snap = await getDoc(postRef);
  const cover = snap.exists() ? safeUrl(snap.data().coverImage) : "";
  await deleteDoc(postRef);
  if (cover) await removeBlogCoverFile(cover);
}

export async function deleteBlogCover(url) {
  await removeBlogCoverFile(url);
}

/* Gestor de banner principal */
const HERO_POSITION_VALUES=["0% 0%","50% 0%","100% 0%","0% 50%","50% 50%","100% 50%","0% 100%","50% 100%","100% 100%"];
function validHeroPosition(value){return HERO_POSITION_VALUES.includes(value)?value:"50% 50%";}
const HERO_DEFAULTS=[
{eyebrow:"Temporada de verano",brand:"Doite",tagline:"Carpas para toda condición",category:"camping",image:"https://commons.wikimedia.org/wiki/Special:FilePath/Camping_among_beautiful_mountains.jpg?width=1400"},
{eyebrow:"Nueva colección",brand:"Osprey",tagline:"Mochilas que cargan tu aventura",category:"trekking",image:"https://commons.wikimedia.org/wiki/Special:FilePath/Adventurous_Mountain_Hikes_(Unsplash).jpg?width=1400"},
{eyebrow:"Pre-temporada",brand:"Burton",tagline:"Nieve sin límites",category:"nieve",image:"https://commons.wikimedia.org/wiki/Special:FilePath/Snowboarding.jpg?width=1400"},
{eyebrow:"Recomendado",brand:"Black Diamond",tagline:"Escalada con equipo verificado",category:"escalada",image:"https://commons.wikimedia.org/wiki/Special:FilePath/Man_rock_climbing_(Unsplash).jpg?width=1400"}];
export async function fetchHeroSlides(){
 const snap=await getDoc(doc(db,"siteSettings","homepage"));
 const saved=snap.exists()&&Array.isArray(snap.data().heroSlides)?snap.data().heroSlides:[];
 return saved.filter(s=>s&&typeof s.image==="string"&&s.image.trim());
}
export async function saveHeroSlides(slides,user,profile){
 if(!user||profile?.role!=="admin")throw new Error("Solo un administrador puede modificar el banner.");
 if(!Array.isArray(slides)||slides.length<1||slides.length>6)throw new Error("El banner debe tener entre 1 y 6 imágenes.");
 const clean=slides.map((s,i)=>{
  const image=safeUrl(s.image),imageMobile=s.imageMobile?safeUrl(s.imageMobile):"",objectPosition=validHeroPosition(s.objectPosition),objectPositionMobile=validHeroPosition(s.objectPositionMobile||s.objectPosition),eyebrow=String(s.eyebrow||"").trim().slice(0,60),brand=String(s.brand||"").trim().slice(0,60),tagline=String(s.tagline||"").trim().slice(0,120),category=String(s.category||"all");
  if(!image||!eyebrow||!brand||!tagline)throw new Error("Completa imagen, etiqueta, título y descripción en la diapositiva "+(i+1)+".");
  if(!["all","camping","escalada","trekking","surf","pesca","ciclismo","nieve","navegacion","servicios"].includes(category))throw new Error("Categoría no válida en diapositiva "+(i+1)+".");
  return {image,imageMobile,objectPosition,objectPositionMobile,eyebrow,brand,tagline,category};
 });
 await setDoc(doc(db,"siteSettings","homepage"),{heroSlides:clean,updatedAt:serverTimestamp(),updatedBy:user.uid});return clean;
}
async function optimizeHeroImage(file,mobile=false){
 let source,release=()=>{};
 try{
  if(typeof createImageBitmap==="function")source=await createImageBitmap(file);
  else{const url=URL.createObjectURL(file),img=new Image();release=()=>URL.revokeObjectURL(url);await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url;});source=img;}
  const maxWidth=mobile?1080:1920,maxHeight=mobile?1440:1200,ratio=Math.min(1,maxWidth/source.width,maxHeight/source.height);
  const width=Math.max(1,Math.round(source.width*ratio)),height=Math.max(1,Math.round(source.height*ratio));
  const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
  const context=canvas.getContext("2d",{alpha:false});context.imageSmoothingEnabled=true;context.imageSmoothingQuality="high";context.drawImage(source,0,0,width,height);
  const toBlob=quality=>new Promise(resolve=>canvas.toBlob(resolve,"image/webp",quality));
  let blob=await toBlob(.84);if(!blob)throw new Error("No se pudo optimizar la imagen. Prueba con JPG o WEBP.");
  if(blob.size>850*1024){const smaller=await toBlob(.76);if(smaller&&smaller.size<blob.size)blob=smaller;}
  return blob;
 }finally{if(source&&typeof source.close==="function")source.close();release();}
}
export async function uploadHeroBanner(uid,file,index=0,options={}){
 if(!uid||!file)throw new Error("Selecciona una imagen e inicia sesión.");
 const mime=String(file.type||"").toLowerCase();
 if(!["image/jpeg","image/png","image/webp"].includes(mime))throw new Error("Usa imágenes JPG, PNG o WEBP.");
 if(file.size>8*1024*1024)throw new Error("Cada imagen puede pesar hasta 8 MB antes de optimizar.");
 const blob=await optimizeHeroImage(file,options.mobile===true);
 const key=(globalThis.crypto&&crypto.randomUUID)?crypto.randomUUID():Date.now().toString(36),variant=options.mobile?"mobile":"desktop";
 const storageRef=ref(storage,"hero-banners/"+uid+"/"+key+"-"+index+"-"+variant+".webp");
 const task=uploadBytesResumable(storageRef,blob,{contentType:"image/webp",cacheControl:"public,max-age=31536000, immutable"});
 await new Promise((resolve,reject)=>task.on("state_changed",null,reject,resolve));
 try{return await getDownloadURL(storageRef);}catch(error){await deleteObject(storageRef).catch(()=>{});throw error;}
}

export async function uploadBlogCover(uid, file) {
  if (!uid || !file) throw new Error("Selecciona una imagen e inicia sesión.");
  const mime = String(file.type || "").toLowerCase();
  if (!["image/jpeg", "image/png", "image/webp"].includes(mime)) {
    throw new Error("La portada debe ser JPG, PNG o WEBP.");
  }
  if (file.size > 8 * 1024 * 1024) throw new Error("La portada no puede superar 8 MB.");
  const blob = await resizeImage(file);
  const unique = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36);
  const storageRef = ref(storage, "blog-covers/" + uid + "/" + unique + ".jpg");
  const task = uploadBytesResumable(storageRef, blob, {
    contentType: "image/jpeg",
    cacheControl: "public,max-age=31536000"
  });
  await new Promise((resolve, reject) => task.on("state_changed", null, reject, resolve));
  try {
    return await getDownloadURL(storageRef);
  } catch (error) {
    await deleteObject(storageRef).catch(() => {});
    throw error;
  }
}

/* ---------- Favoritos ---------- */
export async function fetchFavoriteIds(uid) {
  if (!uid) return [];
  const snap = await getDocs(collection(db, "users", uid, "favorites"));
  return snap.docs.map(d => d.id);
}
export async function toggleFavorite(uid, listingId) {
  if (!uid) throw new Error("Inicia sesión para guardar favoritos.");
  const favoriteRef = doc(db, "users", uid, "favorites", listingId);
  const snap = await getDoc(favoriteRef);
  if (snap.exists()) { await deleteDoc(favoriteRef); return false; }
  await setDoc(favoriteRef, { listingId, createdAt: serverTimestamp() });
  return true;
}
export async function fetchFavoriteListings(uid) {
  const ids = await fetchFavoriteIds(uid);
  const listings = await Promise.all(ids.map(id => fetchListing(id).catch(() => null)));
  return listings.filter(item => item && item.status === "approved");
}

/* ---------- Editor del contenido general del sitio ---------- */
const DEFAULT_SITE_CONTENT = {
 announcementMessages:["🚚 Envío gratis en compras sobre $50.000 · Devolución fácil en 15 días"],
 categoryLabels:{all:"Todos",camping:"Camping",escalada:"Escalada",trekking:"Trekking",surf:"Surf",pesca:"Pesca",ciclismo:"Ciclismo",nieve:"Nieve",navegacion:"Navegación",vela:"Vela",calzado:"Calzado",otros:"Otros",servicios:"Servicios y arriendos"},
 footerGroups:[
  {title:"Marketplace",links:[{label:"Explorar productos",url:"#",action:"all"},{label:"Categorías",url:"#catStrip"},{label:"Ofertas",url:"#productGrid"},{label:"Nuevos productos",url:"#productGrid"}]},
  {title:"Vendedores",links:[{label:"Comenzar a vender",url:"cuenta/publicar.html"},{label:"Centro de vendedores",url:"cuenta/dashboard.html"},{label:"Comisiones",url:"pagina.html?slug=comisiones"},{label:"Guía de envíos",url:"pagina.html?slug=guia-de-envios"}]},
  {title:"Empresa",links:[{label:"Sobre nosotros",url:"pagina.html?slug=sobre-nosotros"},{label:"Blog",url:"blog.html"},{label:"Prensa",url:"pagina.html?slug=prensa"},{label:"Trabaja con nosotros",url:"pagina.html?slug=trabaja-con-nosotros"}]},
  {title:"Soporte",links:[{label:"Centro de ayuda",url:"pagina.html?slug=centro-de-ayuda"},{label:"Contacto",url:"pagina.html?slug=contacto"},{label:"Términos y condiciones",url:"pagina.html?slug=terminos-y-condiciones"},{label:"Política de privacidad",url:"pagina.html?slug=politica-de-privacidad"}]}
 ]
};
function normalizeSiteContent(data={}){
 return {announcementMessages:Array.isArray(data.announcementMessages)?data.announcementMessages:DEFAULT_SITE_CONTENT.announcementMessages,categoryLabels:{...DEFAULT_SITE_CONTENT.categoryLabels,...(data.categoryLabels||{})},categoryOrder:Array.isArray(data.categoryOrder)?data.categoryOrder: Object.keys(DEFAULT_SITE_CONTENT.categoryLabels).filter(k=>k!=="all"),hiddenCategories:Array.isArray(data.hiddenCategories)?data.hiddenCategories:[],footerGroups:Array.isArray(data.footerGroups)?data.footerGroups:DEFAULT_SITE_CONTENT.footerGroups};
}
// El editor administrativo carga la proyección pública, que contiene únicamente
// textos, categorías y enlaces destinados a mostrarse en el sitio. El panel sigue
// protegido por el control de rol y las reglas mantienen las escrituras solo para admins.
// Así evitamos que una lectura del documento privado bloquee la carga del editor.
export async function fetchSiteContent(){
 return fetchPublicSiteContent();
}
// Lectura pública: solo contiene los textos y enlaces que deben mostrarse en la tienda.
export async function fetchPublicSiteContent(){
 const snap=await getDoc(doc(db,"siteSettings","siteContent"));
 return snap.exists()?normalizeSiteContent(snap.data()||{}):JSON.parse(JSON.stringify(DEFAULT_SITE_CONTENT));
}
export async function saveSiteContent(content,user,profile){
 if(!user||profile?.role!=="admin")throw new Error("Solo un administrador puede editar el contenido del sitio.");
 const messages=(content.announcementMessages||[]).map(v=>String(v||"").trim().slice(0,180)).filter(Boolean).slice(0,8);
 if(!messages.length)throw new Error("Agrega al menos un mensaje para la barra superior.");
 const baseKeys=["camping","escalada","trekking","surf","pesca","ciclismo","nieve","navegacion","vela","calzado","otros","servicios"],keys=[...new Set([...(Array.isArray(content.categoryOrder)?content.categoryOrder:baseKeys),...baseKeys])].filter(key=>/^[a-z0-9_]{1,30}$/.test(key)),labels={all:"Todos"};
 for(const key of keys){const value=String(content.categoryLabels?.[key]||DEFAULT_SITE_CONTENT.categoryLabels[key]||"").trim().slice(0,40);if(!value)throw new Error("Completa el nombre de la categoría: "+key);labels[key]=value;}
 const groups=(content.footerGroups||[]).slice(0,4).map(group=>({title:String(group.title||"").trim().slice(0,50),links:(group.links||[]).slice(0,8).map(link=>({label:String(link.label||"").trim().slice(0,70),url:String(link.url||"#").trim().slice(0,300),action:String(link.action||"").slice(0,30)}))}));
 if(groups.length!==4||groups.some(g=>!g.title||g.links.some(l=>!l.label||!l.url)))throw new Error("Revisa los títulos y enlaces del pie de página.");
 const categoryOrder=(Array.isArray(content.categoryOrder)?content.categoryOrder:keys.filter(k=>k!=="all")).filter((key,index,arr)=>keys.includes(key)&&key!=="all"&&arr.indexOf(key)===index);
 for(const key of keys.filter(k=>k!=="all"))if(!categoryOrder.includes(key))categoryOrder.push(key);
 const hiddenCategories=[...new Set((content.hiddenCategories||[]).filter(key=>keys.includes(key)&&key!=="all"))];
 const published={announcementMessages:messages,categoryLabels:labels,categoryOrder,hiddenCategories,footerGroups:groups};
 const metadata={updatedAt:serverTimestamp(),updatedBy:user.uid};
 // El editor y la web utilizan el mismo documento. Evita una segunda escritura
 // innecesaria a siteContentAdmin, que puede no estar autorizada en reglas ya desplegadas.
 await setDoc(doc(db,"siteSettings","siteContent"),{...published,...metadata});
 return published;
}
export async function ensureDefaultContentPages(user,profile){
 if(!user||profile?.role!=="admin")throw new Error("Solo un administrador puede preparar las páginas del sitio.");
 const defaults=[
  ["comisiones","Comisiones"],["guia-de-envios","Guía de envíos"],["sobre-nosotros","Sobre nosotros"],["prensa","Prensa"],
  ["trabaja-con-nosotros","Trabaja con nosotros"],["centro-de-ayuda","Centro de ayuda"],["contacto","Contacto"],
  ["terminos-y-condiciones","Términos y condiciones"],["politica-de-privacidad","Política de privacidad"]
 ];
 for(const [slug,title] of defaults){
  const pageRef=doc(db,"contentPages",slug),snap=await getDoc(pageRef);
  if(!snap.exists())await setDoc(pageRef,{slug,title,description:"Completa una breve descripción desde el administrador.",content:"Esta página está creada como borrador. Edita este texto desde Administración → Contenido del sitio y publícala cuando esté lista.",status:"draft",createdAt:serverTimestamp(),updatedAt:serverTimestamp(),updatedBy:user.uid});
 }
}
export async function fetchContentPages(){
 const snap=await getDocs(collection(db,"contentPages"));
 return snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>String(a.title||"").localeCompare(String(b.title||""),"es"));
}
export async function fetchPublishedContentPage(slug){
 const key=String(slug||"").toLowerCase();
 if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key))return null;
 const snap=await getDoc(doc(db,"contentPages",key));
 if(!snap.exists())return null;
 const data=snap.data();return data.status==="published"?{id:snap.id,...data}:null;
}
export async function saveContentPage(page,user,profile){
 if(!user||profile?.role!=="admin")throw new Error("Solo un administrador puede editar páginas.");
 const slug=String(page.slug||"").trim().toLowerCase(),title=String(page.title||"").trim().slice(0,140),description=String(page.description||"").trim().slice(0,300),content=String(page.content||"").trim().slice(0,50000),status=page.status==="draft"?"draft":"published";
 if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))throw new Error("La URL debe usar minúsculas, números y guiones.");
 if(title.length<3||!content)throw new Error("Completa un título y el contenido de la página.");
 await setDoc(doc(db,"contentPages",slug),{title,slug,description,content,status,updatedAt:serverTimestamp(),updatedBy:user.uid,createdAt:page.createdAt||serverTimestamp()});
 return {title,slug,description,content,status};
}
