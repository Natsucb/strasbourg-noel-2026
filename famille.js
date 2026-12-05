// Mot de passe d'accès, partage de position, planning commun et album souvenir entre nous 4.
// Firebase : un compte « famille » commun (Authentication) et deux collections
// Firestore, « positions » et « planning », lisibles seulement une fois connecté.
import { startAlbum, stopAlbum } from "./souvenirs.js?v=11";
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getFirestore, initializeFirestore, persistentLocalCache, collection, doc, setDoc, deleteDoc, onSnapshot, serverTimestamp, writeBatch } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

// À remplir avec la configuration du projet Firebase (elle n'est pas secrète :
// c'est le mot de passe et les règles Firestore qui protègent les positions).
const CONFIG = {
  apiKey: "AIzaSyDiMIH5FAKtwVkaX2zAxH0u2bMWFWiV3-Q",
  authDomain: "strasbourg-noel.firebaseapp.com",
  projectId: "strasbourg-noel",
  storageBucket: "strasbourg-noel.firebasestorage.app",
  messagingSenderId: "681709823564",
  appId: "1:681709823564:web:4956b5dab5fa50029fb6e9",
};
const EMAIL = "famille@strasbourg-noel.local";

const $ = s => document.querySelector(s);
const ls = { get: (k, d) => { try { const v = localStorage.getItem("sx-" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
             set: (k, v) => { try { localStorage.setItem("sx-" + k, JSON.stringify(v)); } catch (e) {} } };
const unlock = () => { document.documentElement.classList.remove("lock"); ls.set("ok", true); };

if (!CONFIG) { unlock(); }
else start();

function start(){
  const app = initializeApp(CONFIG);
  const auth = getAuth(app);
  // Cache local : le planning s'affiche et se modifie même sans réseau,
  // les changements partent dès que la connexion revient.
  let db; try { db = initializeFirestore(app, { localCache: persistentLocalCache() }); } catch (e) { db = getFirestore(app); }
  const COLORS = ["#d62d4f", "#1f7ae0", "#e08a00", "#7b3fc4", "#0f9d74", "#c2185b"];
  let user = null, unsub = null, watch = null, last = null, lastSent = 0, sentAt = null;
  const others = new Map(); // id -> {data, marker}

  // Identifiant de ce téléphone (deux prénoms identiques ne s'écrasent pas)
  let dev = ls.get("dev", ""); if (!dev) { dev = Math.random().toString(36).slice(2, 7); ls.set("dev", dev); }
  const myName = () => ls.get("name", "");
  const myId = () => (myName().toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "") || "moi") + "-" + dev;
  const colorOf = n => COLORS[[...n].reduce((h, c) => h * 31 + c.charCodeAt(0) >>> 0, 7) % COLORS.length];

  // ---------- Écran du mot de passe ----------
  $("#gName").value = myName();
  $("#gate").addEventListener("submit", async e => {
    e.preventDefault();
    const name = $("#gName").value.trim().slice(0, 20), pw = $("#gPw").value;
    if (!name) { $("#gErr").textContent = "Écris ton prénom (il s'affiche sur la carte des autres)."; return; }
    $("#gBtn").disabled = true; $("#gErr").textContent = "";
    try { ls.set("name", name); await signInWithEmailAndPassword(auth, EMAIL, pw); $("#gPw").value = ""; }
    catch (err) {
      $("#gErr").textContent = err.code === "auth/network-request-failed" ? "Pas de réseau : réessaie dans un instant." : "Mot de passe incorrect.";
    }
    $("#gBtn").disabled = false;
  });

  onAuthStateChanged(auth, u => {
    user = u;
    if (!u) { document.documentElement.classList.add("lock"); ls.set("ok", false); stopAll(); return; }
    unlock(); $("#fFam").hidden = false; $("#famMe").textContent = myName();
    listen(); listenPlan(); startAlbum(db, { myName, toast, ls });
    if (ls.get("share", true)) startShare();
    renderSwitch();
  });

  // ---------- Partager ma position ----------
  function startShare(){
    ls.set("share", true); renderSwitch();
    if (watch != null || !navigator.geolocation) return;
    watch = navigator.geolocation.watchPosition(p => { last = p; send(false); },
      err => { if (err.code === 1) { toast("Position refusée : autorise-la dans Réglages › Safari › Position."); } },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }
  async function stopShare(){
    ls.set("share", false); renderSwitch();
    if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; last = null;
    try { await deleteDoc(doc(db, "positions", myId())); } catch (e) {}
  }
  function stopAll(){
    if (watch != null) navigator.geolocation.clearWatch(watch); watch = null;
    if (unsub) unsub(); unsub = null;
    if (unsubPlan) unsubPlan(); unsubPlan = null; window.sxPlanSync = null; planState("");
    stopAlbum();
    others.forEach(o => o.marker && o.marker.remove()); others.clear();
    $("#fFam").hidden = true;
  }
  // Envoi au plus toutes les 10 s, et au moins toutes les 45 s quand l'appli est ouverte
  async function send(force){
    if (!user || !last || !ls.get("share", true)) return;
    const now = Date.now();
    if (!force && now - lastSent < 10000) return;
    lastSent = now;
    const c = last.coords;
    try {
      await setDoc(doc(db, "positions", myId()), {
        name: myName(), lat: +c.latitude.toFixed(6), lng: +c.longitude.toFixed(6),
        acc: Math.round(c.accuracy || 0), t: serverTimestamp(),
      });
      sentAt = now; renderList();
    } catch (e) {}
  }
  setInterval(() => send(true), 45000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) send(true); });

  // ---------- Voir les autres ----------
  function listen(){
    if (unsub) return;
    unsub = onSnapshot(collection(db, "positions"), snap => {
      const seen = new Set();
      snap.forEach(d => {
        if (d.id === myId()) return;
        const v = d.data(); if (typeof v.lat !== "number") return;
        seen.add(d.id);
        const o = others.get(d.id) || {}; o.data = v; others.set(d.id, o);
      });
      [...others.keys()].forEach(id => { if (!seen.has(id)) { const o = others.get(id); o.marker && o.marker.remove(); others.delete(id); } });
      draw();
    }, () => {});
  }
  const ago = v => { const t = v.t && v.t.toMillis ? v.t.toMillis() : Date.now(); return Math.max(0, Date.now() - t); };
  const agoTxt = ms => ms < 60000 ? "à l'instant" : ms < 3600000 ? `il y a ${Math.round(ms / 60000)} min` : `il y a ${Math.round(ms / 3600000)} h`;
  const dist = (a, b) => { const R = 6371000, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r;
    const h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  const distTxt = m => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function draw(){
    const map = window.sxMap;
    others.forEach(o => {
      const v = o.data, old = ago(v) > 12 * 60000, col = colorOf(v.name || "?");
      const html = `<div class="fm${old ? " old" : ""}" style="--c:${col}"><span>${esc((v.name || "?")[0].toUpperCase())}</span><em>${esc(v.name || "?")}</em></div>`;
      if (!map) return;
      if (!o.marker) o.marker = L.marker([v.lat, v.lng], { zIndexOffset: 1500 }).addTo(map).bindPopup("");
      o.marker.setLatLng([v.lat, v.lng]);
      o.marker.setIcon(L.divIcon({ className: "", html, iconSize: [40, 40], iconAnchor: [20, 20] }));
      o.marker.setPopupContent(`<b>${esc(v.name)}</b><br>${agoTxt(ago(v))}${v.acc > 60 ? ` · précision ${v.acc} m` : ""}`);
    });
    renderList();
  }
  setInterval(draw, 30000); // « il y a … » se met à jour
  document.addEventListener("sx-map", draw);

  function renderList(){
    const n = others.size;
    $("#famN").textContent = n ? n : ""; $("#famN").hidden = !n;
    const me = last ? { lat: last.coords.latitude, lng: last.coords.longitude } : null;
    const rows = [...others.entries()].sort((a, b) => ago(a[1].data) - ago(b[1].data)).map(([id, o]) => {
      const v = o.data, d = me ? " · " + distTxt(dist(me, v)) : "";
      return `<button class="famr" data-fam="${esc(id)}"><i style="background:${colorOf(v.name || "?")}">${esc((v.name || "?")[0].toUpperCase())}</i><span><b>${esc(v.name)}</b><small>${agoTxt(ago(v))}${d}</small></span><svg><use href="#i-target"/></svg></button>`;
    }).join("");
    $("#famL").innerHTML = rows || `<p class="small">Personne d'autre ne partage sa position pour l'instant. Chacun doit ouvrir le site et entrer le mot de passe.</p>`;
    $("#famState").textContent = !ls.get("share", true) ? "Les autres ne te voient pas." : sentAt ? `Envoyée ${agoTxt(Date.now() - sentAt)}.` : "En attente du GPS…";
  }
  function renderSwitch(){ $("#famSw").checked = ls.get("share", true); renderList(); }

  // ---------- Boutons ----------
  $("#fFam").addEventListener("click", () => { const p = $("#famP"); p.hidden = !p.hidden; renderList(); });
  $("#famX").addEventListener("click", () => { $("#famP").hidden = true; });
  $("#famSw").addEventListener("change", e => e.target.checked ? startShare() : stopShare());
  $("#famAll").addEventListener("click", () => {
    const map = window.sxMap; if (!map) return;
    const pts = [...others.values()].map(o => [o.data.lat, o.data.lng]);
    if (last) pts.push([last.coords.latitude, last.coords.longitude]);
    if (pts.length) map.fitBounds(pts, { padding: [70, 70], maxZoom: 17 });
    $("#famP").hidden = true; document.dispatchEvent(new CustomEvent("sx-free"));
  });
  $("#famL").addEventListener("click", e => {
    const b = e.target.closest("[data-fam]"); if (!b) return;
    const o = others.get(b.dataset.fam), map = window.sxMap; if (!o || !map) return;
    map.setView([o.data.lat, o.data.lng], 18); o.marker && o.marker.openPopup();
    $("#famP").hidden = true; document.dispatchEvent(new CustomEvent("sx-free"));
  });
  $("#famOut").addEventListener("click", async () => {
    if (!confirm("Te déconnecter ? Ta position ne sera plus partagée.")) return;
    await stopShare(); await signOut(auth);
  });
  // ---------- Planning commun ----------
  // Une fiche par activité (collection « planning ») : deux personnes peuvent
  // ajouter ou cocher en même temps sans s'écraser.
  const DAYS = ["sam", "dim", "lun"];
  let unsubPlan = null, planReady = false;
  const clean = (day, x) => ({ day, slot: x.slot, text: String(x.text || "").slice(0, 200), place: String(x.place || "").slice(0, 40),
                               ok: !!x.ok, o: typeof x.o === "number" ? x.o : Date.now(), by: myName() });
  const planSync = {
    async put(day, items){
      if (!items || !items.length) return;
      const b = writeBatch(db);
      items.forEach(x => b.set(doc(db, "planning", x.id), clean(day, x)));
      try { await b.commit(); } catch (e) { toast("Le planning n'a pas pu être enregistré pour tous."); }
    },
    async del(ids){
      if (!ids || !ids.length) return;
      const b = writeBatch(db);
      ids.forEach(id => b.delete(doc(db, "planning", id)));
      try { await b.commit(); } catch (e) {}
    },
    async replace(oldPlan, newPlan){
      const b = writeBatch(db);
      DAYS.forEach(d => (oldPlan[d] || []).forEach(x => b.delete(doc(db, "planning", x.id))));
      DAYS.forEach(d => (newPlan[d] || []).forEach(x => b.set(doc(db, "planning", x.id), clean(d, x))));
      try { await b.commit(); } catch (e) {}
    },
  };
  function planState(txt, off){ const el = $("#pSync"); if (!el) return; el.textContent = txt; el.classList.toggle("off", !!off); }

  function listenPlan(){
    if (unsubPlan) return;
    window.sxPlanSync = planSync;
    planState("Connexion au planning commun…", true);
    let first = true;
    unsubPlan = onSnapshot(collection(db, "planning"), { includeMetadataChanges: true }, snap => {
      // Une seule fois par téléphone : on verse l'ancien planning de ce téléphone dans le planning commun
      // (sans doublons), pour ne rien perdre de ce qui avait été préparé avant.
      if (!snap.metadata.fromCache && !ls.get("planMerged", false)) {
        ls.set("planMerged", true);
        const have = new Set(snap.docs.map(d => { const v = d.data(); return v.day + "|" + v.slot + "|" + v.text; }));
        const local = (window.sxPlanLocal && window.sxPlanLocal()) || {};
        const t0 = Date.now(); let i = 0;
        DAYS.forEach(d => {
          const add = (local[d] || []).filter(x => x && x.text && !have.has(d + "|" + x.slot + "|" + x.text)).map(x => ({ ...x, o: t0 + i++ }));
          if (add.length) planSync.put(d, add);
        });
      }
      if (snap.metadata.fromCache && !planReady && snap.empty) return; // on attend le serveur avant d'afficher un planning vide

      const plan = { sam: [], dim: [], lun: [] };
      snap.forEach(d => {
        const v = d.data(); if (!plan[v.day]) return;
        plan[v.day].push({ id: d.id, slot: v.slot, text: v.text, place: v.place || "", ok: !!v.ok, o: v.o || 0 });
      });
      DAYS.forEach(d => plan[d].sort((a, b) => a.o - b.o || (a.id < b.id ? -1 : 1)));
      planReady = true;
      window.sxPlanApply && window.sxPlanApply(plan);

      // Prévenir quand quelqu'un d'autre change quelque chose
      if (!first && !snap.metadata.hasPendingWrites) {
        const who = new Set();
        snap.docChanges().forEach(c => { if (c.type !== "removed") { const b = c.doc.data().by; if (b && b !== myName()) who.add(b); } });
        if (who.size) toast(`${[...who].join(" et ")} a modifié le planning.`);
      }
      first = false;
      planState(snap.metadata.fromCache ? "Hors ligne : vos changements partiront dès le retour du réseau." :
                snap.metadata.hasPendingWrites ? "Envoi en cours…" : "Planning commun, à jour en direct.", snap.metadata.fromCache);
    }, () => planState("Planning commun indisponible (règles Firebase à mettre à jour ?).", true));
  }

  function toast(m){ const t = $("#toast"); if (!t) return; t.textContent = m; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 4500); }
}
