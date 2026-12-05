// Affichage de l'album souvenir (photos façon polaroïd et visionneuse plein écran).
// Partagé par l'appli (onglet Souvenirs) et la page publique album.html.

export const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);
const DAYF = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const HOURF = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const WHENF = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const ROT = [-1.6, 1.2, -0.7, 1.8, -1.2, 0.6, 1.4, -1.9];
const safe = u => typeof u === "string" && u.startsWith("data:image/") ? u : "";

export const sortPhotos = list => list.sort((a, b) => (a.taken - b.taken) || (a.t - b.t) || (a.id < b.id ? -1 : 1));

// Grille par jour du séjour
export function renderGrid(el, photos, emptyHtml){
  if (!photos.length) { el.innerHTML = emptyHtml; return; }
  // forme de chaque photo : « wide » (en largeur, toute la ligne), « pair » (en hauteur, par deux),
  // « solo » (en hauteur mais seule sur sa ligne : mise en avant au centre)
  const kind = new Map(); let pend = [], cur = "", np = 0;
  const flush = () => { pend.forEach(q => kind.set(q, pend.length === 2 ? "pair" : "solo")); pend = []; };
  for (const p of photos) {
    const d = DAYF.format(new Date(p.taken || p.t || Date.now()));
    if (d !== cur) { flush(); cur = d; }
    if ((+p.w || 4) / (+p.h || 3) > 1.15) { flush(); kind.set(p, "wide"); }
    // de temps en temps, une photo en hauteur mise en avant, pour varier (sans casser l'ordre)
    else if (!pend.length && ++np % 3 === 0) kind.set(p, "solo");
    else { pend.push(p); if (pend.length === 2) flush(); }
  }
  flush();
  let html = "", day = "", i = 0;
  for (const p of photos) {
    const d = DAYF.format(new Date(p.taken || p.t || Date.now()));
    if (d !== day) { if (day) html += "</div>"; day = d; html += `<h3 class="al-day"><span>${esc(cap1(d))}</span></h3><div class="al-grid">`; }
    const k = kind.get(p), ar = k === "wide" ? Math.min(2, Math.max(4 / 3, (+p.w || 4) / (+p.h || 3))).toFixed(3) : "0.8";
    html += `<button class="al-ph ${k}" data-ph="${esc(p.id)}" style="--r:${ROT[i++ % ROT.length] * (k === "pair" ? 1 : .5)}deg;--ar:${ar}">`
      + `<img src="${safe(p.thumb)}" alt="${esc(p.cap || "Photo du séjour")}" width="${+p.w || 4}" height="${+p.h || 3}" loading="lazy" decoding="async">`
      + `<span class="cap${p.cap ? "" : " none"}">${esc(p.cap || "")}</span><small>${[p.taken ? HOURF.format(new Date(p.taken)) : "", esc(p.by || "")].filter(Boolean).join(" · ")}</small></button>`;
  }
  el.innerHTML = html + "</div>";
}

// Visionneuse : glisser à gauche ou à droite pour passer d'une photo à l'autre
export function lightbox({ getFull, actions = () => "", onAction = () => {} }){
  const el = document.createElement("div");
  el.className = "al-lb"; el.hidden = true;
  el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", "Photo");
  el.innerHTML = `<div class="al-lbt"><span class="n"></span><button class="al-x" aria-label="Fermer">✕</button></div>
    <div class="al-lbm"><button class="al-nav prev" aria-label="Photo précédente">‹</button><img alt=""><button class="al-nav next" aria-label="Photo suivante">›</button></div>
    <div class="al-lbb"><p class="cap"></p><p class="meta"></p><div class="acts"></div></div>`;
  document.body.appendChild(el);
  const img = el.querySelector("img"), full = new Map();
  let list = [], idx = 0, cur = null;

  const load = id => {
    if (full.has(id)) return full.get(id);
    const pr = Promise.resolve(getFull(id)).catch(() => "");
    full.set(id, pr); pr.then(u => { if (!u) full.delete(id); });
    return pr;
  };
  function show(){
    const p = list[idx]; if (!p) return close();
    cur = p.id;
    img.src = safe(p.thumb); img.alt = p.cap || "Photo du séjour";
    load(p.id).then(u => { if (cur === p.id && safe(u)) img.src = u; });
    [list[idx - 1], list[idx + 1]].forEach(q => q && load(q.id)); // les voisines se préparent
    el.querySelector(".n").textContent = `${idx + 1} / ${list.length}`;
    el.querySelector(".cap").textContent = p.cap || "";
    el.querySelector(".cap").hidden = !p.cap;
    el.querySelector(".meta").textContent = [p.by ? "Par " + p.by : "", p.taken ? WHENF.format(new Date(p.taken)) : ""].filter(Boolean).join(" · ");
    el.querySelector(".acts").innerHTML = actions(p);
    el.querySelector(".prev").hidden = idx === 0;
    el.querySelector(".next").hidden = idx === list.length - 1;
  }
  function open(l, id){ list = l; idx = Math.max(0, l.findIndex(p => p.id === id)); el.hidden = false; document.documentElement.classList.add("al-open"); show(); }
  function close(){ el.hidden = true; cur = null; document.documentElement.classList.remove("al-open"); }
  function update(l){
    list = l; if (el.hidden) return;
    const i = l.findIndex(p => p.id === cur);
    if (i < 0) { if (!l.length) return close(); idx = Math.min(idx, l.length - 1); } else idx = i;
    show();
  }
  const step = d => { const n = idx + d; if (n >= 0 && n < list.length) { idx = n; show(); } };

  el.querySelector(".al-x").addEventListener("click", close);
  el.querySelector(".prev").addEventListener("click", () => step(-1));
  el.querySelector(".next").addEventListener("click", () => step(1));
  el.querySelector(".acts").addEventListener("click", e => { const b = e.target.closest("[data-act]"); if (b && list[idx]) onAction(b.dataset.act, list[idx]); });
  let x0 = null, y0 = 0;
  el.querySelector(".al-lbm").addEventListener("touchstart", e => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
  el.querySelector(".al-lbm").addEventListener("touchend", e => {
    if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) close(); // glisser vers le bas pour fermer
  });
  document.addEventListener("keydown", e => {
    if (el.hidden) return;
    if (e.key === "Escape") close(); if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1);
  });
  return { open, update, close, get current(){ return el.hidden ? null : list[idx]; } };
}

// Ouvrir la visionneuse en touchant une photo de la grille
export function wireGrid(el, getList, lb){
  el.addEventListener("click", e => { const b = e.target.closest("[data-ph]"); if (b) lb.open(getList(), b.dataset.ph); });
}

// Photo en grand. Nouveau format : octets bruts (un tiers plus léger que du texte),
// { data: Bytes, type, n } avec n morceaux de moins de 1 Mo dans full/{id}, full/{id}~1…
// Ancien format : texte « data:image/… », éventuellement découpé (préfixe « #n# »).
// get(docId) renvoie les données du document, ou null.
export const FULL_PARTS = 5;
export async function readFull(get, id){
  const first = await get(id); if (!first || !first.data) return "";
  const more = n => Promise.all(Array.from({ length: n - 1 }, (_, i) => get(`${id}~${i + 1}`)));
  if (typeof first.data === "string") {
    const m = first.data.match(/^#(\d)#/); if (!m) return first.data;
    const rest = await more(+m[1]); if (rest.some(x => !x)) return "";
    return first.data.slice(m[0].length) + rest.map(x => x.data).join("");
  }
  const rest = await more(first.n || 1); if (rest.some(x => !x)) return "";
  const blob = new Blob([first, ...rest].map(x => x.data.toUint8Array()), { type: first.type || "image/jpeg" });
  return new Promise(ok => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ok(""); r.readAsDataURL(blob); });
}
