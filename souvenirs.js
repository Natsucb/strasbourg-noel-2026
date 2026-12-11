// Onglet Souvenirs : album photo commun à la famille, mis à jour en direct.
// Firestore : config/album garde la clé secrète de l'album (lisible seulement par
// le compte famille) ; albums/{clé}/photos (miniature + légende) et
// albums/{clé}/full (photo en grand) sont lisibles par ceux qui ont le lien de partage.
import { doc, getDoc, getDocFromServer, setDoc, updateDoc, collection, onSnapshot, writeBatch, Bytes } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { renderGrid, lightbox, wireGrid, sortPhotos, readFull, FULL_PARTS } from "./album-ui.js?v=13";

const $ = s => document.querySelector(s);
const EMPTY = `<div class="al-empty"><b>L'album est encore vide</b>Ajoutez la première photo du séjour : tout le monde la verra aussitôt.</div>`;

const CHUNK = 900000, CHUNK_B = 990000; // morceaux de la photo en grand (texte / octets) : un document Firestore ne dépasse pas 1 Mo
let ctx = null, wired = false, unsub = null, key = null, photos = [], lb = null, pendingFiles = [], retry = null;

export function startAlbum(db, { myName, toast, ls }){
  ctx = { db, myName, toast, ls };
  if (!wired) wire();
  connect();
}
export function stopAlbum(){
  if (unsub) unsub(); unsub = null; key = null; photos = [];
  if (retry) window.removeEventListener("online", retry); retry = null;
  state("");
}

function state(txt, off){ const el = $("#albSync"); if (el) { el.textContent = txt; el.classList.toggle("off", !!off); } }
const rid = n => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join(""); };

// Clé de l'album : créée une seule fois, par le premier qui ouvre l'onglet
async function albumKey(){
  const saved = ctx.ls.get("albumKey", ""); if (saved) return saved;
  const ref = doc(ctx.db, "config", "album");
  let snap;
  try { snap = await getDocFromServer(ref); }
  catch (e) { snap = await getDoc(ref); if (!snap.exists()) throw e; }
  let k = snap.exists() ? snap.data().key : "";
  if (!k) {
    k = rid(24);
    try { await setDoc(ref, { key: k }); }
    catch (e) { const again = await getDocFromServer(ref); if (!again.exists()) throw e; k = again.data().key; } // quelqu'un l'a créée en même temps
  }
  ctx.ls.set("albumKey", k);
  return k;
}

async function connect(){
  if (unsub) return;
  state("Ouverture de l'album…", true);
  try { key = await albumKey(); allAlbums(key); }
  catch (e) {
    state("Album indisponible pour l'instant (pas de réseau, ou règles Firebase à mettre à jour).", true);
    if (!retry) { retry = () => { window.removeEventListener("online", retry); retry = null; connect(); }; window.addEventListener("online", retry); }
    return;
  }
  let first = true;
  unsub = onSnapshot(collection(ctx.db, "albums", key, "photos"), { includeMetadataChanges: true }, snap => {
    photos = sortPhotos(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    renderGrid($("#albGrid"), photos, EMPTY);
    lb && lb.update(photos);
    if (!first && !snap.metadata.hasPendingWrites) {
      const who = new Set();
      snap.docChanges().forEach(c => { if (c.type === "added") { const b = c.doc.data().by; if (b && b !== ctx.myName()) who.add(b); } });
      if (who.size) ctx.toast(`${[...who].join(" et ")} a ajouté des photos aux souvenirs.`);
    }
    first = false;
    const n = photos.length, nb = `${n} photo${n > 1 ? "s" : ""}`;
    state(snap.metadata.fromCache ? `${nb} · hors ligne : les nouvelles photos partiront au retour du réseau.` :
          snap.metadata.hasPendingWrites ? `${nb} · envoi en cours…` : `${nb} · album commun, à jour en direct.`, snap.metadata.fromCache);
  }, () => state("Album indisponible (règles Firebase à mettre à jour ?).", true));
}

// ---------- Préparer une photo : redimensionnée, sans les données GPS ----------
async function loadImage(file){
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return img; }
  finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
// Réduction par paliers de moitié : bien plus net que d'un coup (Safari ignore imageSmoothingQuality)
function scaled(img, w, h){
  let src = img, sw = img.naturalWidth, sh = img.naturalHeight;
  while (sw / 2 >= w * 1.2) {
    const c = document.createElement("canvas"); c.width = Math.round(sw / 2); c.height = Math.round(sh / 2);
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, c.width, c.height);
    src = c; sw = c.width; sh = c.height;
  }
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, w, h);
  return c;
}
// WebP quand le navigateur sait l'écrire (Android, Chrome, Firefox) : ~30 % plus léger
// que le JPEG à qualité égale ; sinon (iPhone) JPEG. Tous les navigateurs savent l'afficher.
let webpOk = null;
function encode(c, q){
  if (webpOk !== false) {
    const w = c.toDataURL("image/webp", q);
    webpOk = w.startsWith("data:image/webp");
    if (webpOk) return w;
  }
  return c.toDataURL("image/jpeg", q);
}
// Image sous une taille limite : on baisse d'abord un peu la qualité, la taille de l'image en dernier
function jpeg(img, max, q, limit, qMin = 0.72){
  const w0 = img.naturalWidth, h0 = img.naturalHeight;
  let s = Math.min(1, max / Math.max(w0, h0)), out = "", w = 0, h = 0;
  for (let tries = 0; tries < 10; tries++) {
    w = Math.max(1, Math.round(w0 * s)); h = Math.max(1, Math.round(h0 * s));
    const c = scaled(img, w, h);
    for (let qq = q; ; qq = Math.round((qq - 0.05) * 100) / 100) {
      out = encode(c, qq);
      if (out.length <= limit || qq <= qMin) break;
    }
    if (out.length <= limit) break;
    s *= 0.88;
  }
  return { data: out, w, h };
}
const toBytes = dataUrl => { const bin = atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; };
// Documents de la photo en grand : octets bruts (nouveau), ou texte si les règles Firebase n'ont pas encore été mises à jour
function fullDocs(id, dataUrl, asText){
  const out = [];
  if (asText) {
    const parts = []; for (let o = 0; o < dataUrl.length; o += CHUNK) parts.push(dataUrl.slice(o, o + CHUNK));
    parts.forEach((d, j) => out.push([j ? `${id}~${j}` : id, { data: j ? d : (parts.length > 1 ? `#${parts.length}#` : "") + d }]));
  } else {
    const bytes = toBytes(dataUrl), type = dataUrl.slice(5, dataUrl.indexOf(";")), n = Math.ceil(bytes.length / CHUNK_B);
    for (let j = 0; j < n; j++) {
      const data = Bytes.fromUint8Array(bytes.subarray(j * CHUNK_B, (j + 1) * CHUNK_B));
      out.push([j ? `${id}~${j}` : id, j ? { data } : { data, type, n }]);
    }
  }
  return out;
}
// Date de prise de vue lue dans la photo (EXIF), sinon la date du fichier
async function takenAt(file){
  try {
    const v = new DataView(await file.slice(0, 196608).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) throw 0;
    let o = 2;
    while (o + 10 < v.byteLength) {
      const m = v.getUint16(o), len = v.getUint16(o + 2);
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {
        const t = o + 10, le = v.getUint16(t) === 0x4949, u16 = p => v.getUint16(p, le), u32 = p => v.getUint32(p, le);
        const find = (p, tag) => { const n = u16(p); for (let i = 0; i < n; i++) { const e = p + 2 + i * 12; if (u16(e) === tag) return e; } return 0; };
        const ifd0 = t + u32(t + 4), ex = find(ifd0, 0x8769);
        let e = ex ? (find(t + u32(ex + 8), 0x9003) || find(t + u32(ex + 8), 0x9004)) : 0;
        if (!e) e = find(ifd0, 0x0132);
        if (!e) break;
        const at = t + u32(e + 8); let s = ""; for (let i = 0; i < 19; i++) s += String.fromCharCode(v.getUint8(at + i));
        const d = s.match(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
        if (d) return new Date(+d[1], d[2] - 1, +d[3], +d[4], +d[5], +d[6]).getTime();
        break;
      }
      if ((m & 0xFF00) !== 0xFF00) break;
      o += 2 + len;
    }
  } catch (e) {}
  const t = file.lastModified || Date.now();
  return t > Date.now() + 86400000 ? Date.now() : t;
}

// ---------- Ajouter des photos ----------
function openPicker(files){
  pendingFiles = files.map(f => ({ file: f, url: URL.createObjectURL(f) }));
  $("#mPhT").textContent = files.length > 1 ? `Ajouter ${files.length} photos` : "Ajouter une photo";
  $("#mPhL").innerHTML = pendingFiles.map((p, i) => `<div class="phup"><img src="${p.url}" alt=""><input data-cap="${i}" type="text" maxlength="300" placeholder="Légende (facultatif)" enterkeyhint="done"></div>`).join("");
  $("#mPhS").textContent = ""; $("#mPhOk").disabled = false; $("#mPhNo").disabled = false;
  $("#mPh").hidden = false;
}
function closePicker(){
  pendingFiles.forEach(p => URL.revokeObjectURL(p.url)); pendingFiles = [];
  $("#mPh").hidden = true; $("#mPhL").innerHTML = "";
}
async function upload(){
  if (!key) { ctx.toast("L'album n'est pas encore prêt : réessayez dans un instant."); return; }
  const items = pendingFiles.map((p, i) => ({ file: p.file, cap: ($(`[data-cap="${i}"]`).value || "").trim().slice(0, 300) }));
  $("#mPhOk").disabled = true; $("#mPhNo").disabled = true;
  let ok = 0, bad = 0;
  for (let i = 0; i < items.length; i++) {
    $("#mPhS").textContent = `Préparation de la photo ${i + 1} sur ${items.length}…`;
    try {
      const it = items[i], img = await loadImage(it.file);
      // grand : 2048 px, bien plus que l'écran d'un téléphone ; petite : 800 px pour la grille
      const thumb = jpeg(img, 800, 0.82, 148000, 0.62), full = jpeg(img, 2048, 0.86, 5000000, 0.78);
      const id = Date.now().toString(36) + rid(6);
      const meta = { thumb: thumb.data, cap: it.cap, by: ctx.myName().slice(0, 20), taken: await takenAt(it.file), t: Date.now(), w: thumb.w, h: thumb.h };
      const send = asText => {
        const b = writeBatch(ctx.db);
        fullDocs(id, full.data, asText).forEach(([d, v]) => b.set(doc(ctx.db, "albums", key, "full", d), v));
        b.set(doc(ctx.db, "albums", key, "photos", id), meta);
        return b.commit();
      };
      send(false).catch(e => (e && e.code === "permission-denied" ? send(true) : Promise.reject(e)))
        .catch(() => ctx.toast("Une photo n'a pas pu être envoyée."));
      ok++;
    } catch (e) { bad++; }
  }
  closePicker();
  if (ok) ctx.toast(`${ok > 1 ? ok + " photos ajoutées" : "Photo ajoutée"} aux souvenirs.${bad ? ` ${bad} n'a pas pu être lue.` : ""}`);
  else ctx.toast("Ces photos n'ont pas pu être lues (format non pris en charge ?).");
}

// ---------- Tous les albums de la famille (consultation, sur le site du ski) ----------
async function allAlbums(k){
  const a = $("#allVoy"); if (!a) return;
  let ski = "";
  try { const s = await getDoc(doc(ctx.db, "config", "album-ski")); ski = s.exists() ? s.data().key || "" : ""; } catch (e) {}
  a.href = `https://natsucb.github.io/ski-2026/album.html#v=all&strasbourg=${k}${ski ? "&ski=" + ski : ""}`;
  a.hidden = false;
}

// ---------- Partager l'album ----------
async function share(){
  if (!key) { ctx.toast("L'album n'est pas encore prêt : réessayez dans un instant."); return; }
  const url = new URL("album.html#k=" + key, location.href).href;
  const data = { title: "Nos souvenirs de Strasbourg", text: "L'album photo de notre Noël à Strasbourg, en direct :", url };
  try { if (navigator.share) { await navigator.share(data); return; } } catch (e) { if (e && e.name === "AbortError") return; }
  try { await navigator.clipboard.writeText(url); ctx.toast("Lien de l'album copié : collez-le dans la conversation de la famille."); }
  catch (e) { prompt("Copiez ce lien :", url); }
}

function wire(){
  wired = true;
  lb = lightbox({
    getFull: id => readFull(async d => { const s = await getDoc(doc(ctx.db, "albums", key, "full", d)); return s.exists() ? s.data() : null; }, id),
    actions: () => `<button data-act="cap">Modifier la légende</button><button data-act="del">Supprimer</button>`,
    onAction: async (act, p) => {
      if (act === "cap") {
        const c = prompt("Légende de la photo :", p.cap || ""); if (c == null) return;
        updateDoc(doc(ctx.db, "albums", key, "photos", p.id), { cap: c.trim().slice(0, 300) }).catch(() => ctx.toast("La légende n'a pas pu être enregistrée."));
      }
      if (act === "del") {
        if (!confirm("Supprimer cette photo de l'album, pour tout le monde ?")) return;
        const b = writeBatch(ctx.db);
        b.delete(doc(ctx.db, "albums", key, "photos", p.id)); for (let j = 0; j < FULL_PARTS; j++) b.delete(doc(ctx.db, "albums", key, "full", j ? `${p.id}~${j}` : p.id));
        b.commit().catch(() => ctx.toast("La photo n'a pas pu être supprimée."));
      }
    },
  });
  wireGrid($("#albGrid"), () => photos, lb);
  $("#albFile").addEventListener("change", e => { const f = [...e.target.files]; e.target.value = ""; if (f.length) openPicker(f.slice(0, 30)); });
  $("#albShare").addEventListener("click", share);
  $("#mPhOk").addEventListener("click", upload);
  $("#mPhNo").addEventListener("click", closePicker);
  $("#mPhL").addEventListener("keydown", e => { if (e.key === "Enter") e.target.blur(); });
}

