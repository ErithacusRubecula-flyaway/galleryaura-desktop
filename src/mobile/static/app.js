(() => {
  "use strict";

  /* ========================================================================
     Constants & Safe Helpers
     ======================================================================== */

  /* German or English, following the browser language. Keys are the German texts. */
  const GERMAN = /^de/i.test(navigator.language || "de");
  const LOCALE = GERMAN ? "de-DE" : "en-GB";
  const EN = {
    "Wird geladen…": "Loading…",
    "Ordner": "Folders",
    "Fotos": "photos",
    "Gruppen": "Groups",
    "Gruppe": "Group",
    "Favoriten": "Favorites",
    "Alle Fotos": "All photos",
    "Unterordner": "Subfolders",
    "Leer": "Empty",
    "Konnte nicht geladen werden": "Could not load",
    "Bitte Verbindung zum lokalen WLAN prüfen.": "Please check the Wi-Fi connection.",
    "Keine Ordner gefunden": "No folders found",
    "In GalleryAura am PC sind derzeit keine Foto-Ordner indexiert.": "No photo folders are indexed on the PC yet.",
    "Dieser Ordner ist leer": "This folder is empty",
    "Hier liegen keine Fotos oder Unterordner.": "No photos or subfolders here.",
    "Keine Gruppen vorhanden": "No groups yet",
    "Erstelle Gruppen in GalleryAura am PC, um sie hier als Alben zu sehen.": "Create groups on the PC to see them here as albums.",
    "Keine Fotos in dieser Gruppe": "No photos in this group",
    "Diese Gruppe enthält derzeit keine Bilder.": "This group has no pictures.",
    "Markiere Fotos in GalleryAura am PC als Favoriten.": "Mark photos as favorites on the PC.",
    "Keine Treffer für": "No matches for",
    "Es wurden noch keine Fotos gefunden.": "No photos found yet.",
    "Keine Fotos": "No photos",
    "Foto öffnen": "Open photo",
    "Schreibgeschützt": "Read-only",
    "Pause": "Pause",
    "Weiter": "Resume",
    "Dateiname": "File name",
    "Datum": "Date",
    "Auflösung": "Resolution",
    "Dateigröße": "File size",
    "Format": "Format",
    "Zurück": "Back",
    "Ansicht und Optionen": "View and options",
    "Ordnerpfad": "Folder path",
    "Fotos durchsuchen…": "Search photos…",
    "Fotos durchsuchen": "Search photos",
    "Suche leeren": "Clear search",
    "Diashow starten": "Start slideshow",
    "Diashow": "Slideshow",
    "Hauptnavigation": "Main navigation",
    "Alle": "All",
    "Ansicht & Optionen": "View & options",
    "Schließen": "Close",
    "Sortierung": "Sort by",
    "Neueste": "Newest",
    "Älteste": "Oldest",
    "Name A–Z": "Name A–Z",
    "Zufällig": "Random",
    "Raster-Spalten": "Grid columns",
    "2 Spalten": "2 columns",
    "3 Spalten": "3 columns",
    "4 Spalten": "4 columns",
    "Unterordner einbeziehen": "Include subfolders",
    "Zeigt alle Fotos aus Unterordnern direkt mit an": "Also shows all photos from subfolders",
    "Diashow-Tempo": "Slideshow speed",
    "Zufällige Diashow": "Shuffled slideshow",
    "Fotos in der Diashow mischen": "Shuffle photos in the slideshow",
    "Schreibgeschützt · Lokales WLAN": "Read-only · Local Wi-Fi",
    "Fotoansicht": "Photo view",
    "Foto-Details": "Photo details",
    "Diashow starten oder pausieren": "Start or pause slideshow",
    "Pause oder Fortsetzen": "Pause or resume",
    "Zufall": "Shuffle",
    "Zufall umschalten": "Toggle shuffle",
    "Tempo ändern": "Change speed",
    "Original herunterladen": "Download original",
    "Sitzung beendet": "Session ended",
    "Neu laden": "Reload",
    "Deine Verbindung wurde getrennt oder ist abgelaufen. Bitte scanne einen neuen QR-Code in GalleryAura am PC.": "Your connection was closed or has expired. Please scan a new QR code on the PC."
  };
  const tr = (text) => (GERMAN ? text : EN[text] || text);

  function translateStaticDom() {
    if (GERMAN) return;
    document.documentElement.lang = "en";
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (EN[text]) node.nodeValue = EN[text];
    }
    for (const attr of ["aria-label", "placeholder"]) {
      for (const node of document.querySelectorAll(`[${attr}]`)) node.setAttribute(attr, tr(node.getAttribute(attr)));
    }
  }
  translateStaticDom();

  const PAGE_SIZE = 80;
  const PREFS_KEY = "gm_handy_prefs_v2";
  const VALID_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
  const INTERVAL_STEPS = [3, 5, 8, 15];
  const SVG_NS = "http://www.w3.org/2000/svg";

  function safeHexColor(color, fallback = "#e8a33d") {
    if (typeof color === "string" && VALID_HEX_RE.test(color.trim())) {
      return color.trim();
    }
    return fallback;
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString(LOCALE);
  }

  function formatBytes(bytes) {
    const b = Number(bytes);
    if (!Number.isFinite(b) || b <= 0) return "–";
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatDate(mtime) {
    const ts = Number(mtime);
    if (!Number.isFinite(ts) || ts <= 0) return "–";
    const ms = ts > 1e12 ? ts : ts * 1000;
    try {
      return new Intl.DateTimeFormat(LOCALE, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(ms));
    } catch {
      return "–";
    }
  }

  function formatResolution(w, h) {
    const wi = Number(w);
    const hi = Number(h);
    if (!wi || !hi) return "–";
    const mp = ((wi * hi) / 1e6).toFixed(1);
    return `${wi} × ${hi} px (${mp} MP)`;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function createSvgIcon(paths, width = 24, height = 24, filled = false) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("aria-hidden", "true");
    if (filled) {
      svg.setAttribute("fill", "currentColor");
    } else {
      svg.setAttribute("fill", "none");
      svg.setAttribute("stroke", "currentColor");
      svg.setAttribute("stroke-width", "2");
      svg.setAttribute("stroke-linecap", "round");
      svg.setAttribute("stroke-linejoin", "round");
    }
    for (const d of paths) {
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", d);
      svg.appendChild(p);
    }
    return svg;
  }

  function thumbUrl(id) {
    return `/api/mobile/thumb/${encodeURIComponent(id)}`;
  }

  function previewUrl(id) {
    return `/api/mobile/preview/${encodeURIComponent(id)}`;
  }

  function mediaUrl(id) {
    return `/api/mobile/media/${encodeURIComponent(id)}`;
  }

  /* ========================================================================
     Preferences & Application State
     ======================================================================== */

  function loadPrefs() {
    const defaults = {
      sort: "mtime",
      order: "desc",
      cols: 3,
      includeSubfolders: false,
      slideshowInterval: 5,
      slideshowShuffle: true,
    };
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      return {
        sort: ["mtime", "filename", "random"].includes(parsed.sort) ? parsed.sort : defaults.sort,
        order: ["asc", "desc"].includes(parsed.order) ? parsed.order : defaults.order,
        cols: [2, 3, 4].includes(Number(parsed.cols)) ? Number(parsed.cols) : defaults.cols,
        includeSubfolders: Boolean(parsed.includeSubfolders),
        slideshowInterval: INTERVAL_STEPS.includes(Number(parsed.slideshowInterval))
          ? Number(parsed.slideshowInterval)
          : defaults.slideshowInterval,
        slideshowShuffle: parsed.slideshowShuffle !== undefined ? Boolean(parsed.slideshowShuffle) : defaults.slideshowShuffle,
      };
    } catch {
      return defaults;
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / private mode errors
    }
  }

  const prefs = loadPrefs();

  const state = {
    tab: "folders",
    folderId: null,
    collectionId: null,
    collectionName: null,
    modal: null, // null | "options" | "lightbox" | "slideshow" | "info"
    lightboxIndex: 0,
  };

  let infoStats = null;
  let searchQuery = "";
  let searchDebounceTimer = null;

  // Current rendered view data
  let renderedViewKey = null;
  let currentFolders = [];
  let currentParent = null;
  let galleryItems = [];
  let galleryTotal = 0;
  let galleryOffset = 0;
  let galleryLoading = false;
  let galleryExhausted = false;
  let activeFetchId = 0;

  // Scroll restoration map: viewKey -> scrollTop
  const scrollPositions = new Map();

  // Lightbox / Slideshow runtime state
  const lb = {
    open: false,
    items: [],
    isSlideshowSource: false,
    index: 0,
    playing: false,
    timerId: null,
    wakeLock: null,
    scale: 1,
    panX: 0,
    panY: 0,
    isAnimatingTrack: false,
    preloadMap: new Map(), // id -> Image
  };

  /* ========================================================================
     DOM References
     ======================================================================== */

  const dom = {
    btnBack: document.getElementById("btnBack"),
    headerTitle: document.getElementById("headerTitle"),
    headerSubtitle: document.getElementById("headerSubtitle"),
    btnOptions: document.getElementById("btnOptions"),

    mainScroll: document.getElementById("mainScroll"),
    breadcrumbBar: document.getElementById("breadcrumbBar"),
    searchBarWrap: document.getElementById("searchBarWrap"),
    searchInput: document.getElementById("searchInput"),
    btnSearchClear: document.getElementById("btnSearchClear"),
    contentRoot: document.getElementById("contentRoot"),
    loadSentinel: document.getElementById("loadSentinel"),
    fabSlideshow: document.getElementById("fabSlideshow"),
    bottomNav: document.getElementById("bottomNav"),

    // Options Sheet
    optionsBackdrop: document.getElementById("optionsBackdrop"),
    optionsSheet: document.getElementById("optionsSheet"),
    optionsHandle: document.getElementById("optionsHandle"),
    btnCloseOptions: document.getElementById("btnCloseOptions"),
    sortOptions: document.getElementById("sortOptions"),
    columnOptions: document.getElementById("columnOptions"),
    toggleSubfolders: document.getElementById("toggleSubfolders"),
    intervalOptions: document.getElementById("intervalOptions"),
    toggleShuffle: document.getElementById("toggleShuffle"),
    galleryStatsFooter: document.getElementById("galleryStatsFooter"),

    // Lightbox
    lightbox: document.getElementById("lightbox"),
    lbBackdrop: document.getElementById("lbBackdrop"),
    lbViewport: document.getElementById("lbViewport"),
    lbTrack: document.getElementById("lbTrack"),
    lbCurrentStage: document.getElementById("lbCurrentStage"),
    lbProgressWrap: document.getElementById("lbProgressWrap"),
    lbProgressBar: document.getElementById("lbProgressBar"),
    btnLbClose: document.getElementById("btnLbClose"),
    lbCounter: document.getElementById("lbCounter"),
    btnLbInfo: document.getElementById("btnLbInfo"),
    btnLbSlideshowToggle: document.getElementById("btnLbSlideshowToggle"),
    lbFilename: document.getElementById("lbFilename"),
    lbFoldername: document.getElementById("lbFoldername"),
    lbSlideshowBar: document.getElementById("lbSlideshowBar"),
    btnSsPlayPause: document.getElementById("btnSsPlayPause"),
    btnSsShuffle: document.getElementById("btnSsShuffle"),
    btnSsInterval: document.getElementById("btnSsInterval"),

    // Info Sheet
    infoBackdrop: document.getElementById("infoBackdrop"),
    infoSheet: document.getElementById("infoSheet"),
    infoHandle: document.getElementById("infoHandle"),
    btnCloseInfo: document.getElementById("btnCloseInfo"),
    infoList: document.getElementById("infoList"),
    btnDownloadOriginal: document.getElementById("btnDownloadOriginal"),

    // Session Revoked
    sessionOverlay: document.getElementById("sessionOverlay"),
    btnRetrySession: document.getElementById("btnRetrySession"),
  };

  const lbSlides = {
    prev: dom.lbTrack.querySelector('.lb-slide[data-slot="prev"]'),
    current: dom.lbTrack.querySelector('.lb-slide[data-slot="current"]'),
    next: dom.lbTrack.querySelector('.lb-slide[data-slot="next"]'),
  };

  /* ========================================================================
     API Fetch with 401 Session Revocation Handling
     ======================================================================== */

  function showSessionExpired() {
    stopSlideshowTimer();
    releaseWakeLock();
    dom.sessionOverlay.classList.remove("hidden");
  }

  async function apiFetch(url) {
    const res = await fetch(url, {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" },
    });
    if (res.status === 401) {
      showSessionExpired();
      throw new Error("SESSION_EXPIRED");
    }
    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }
    return res.json();
  }

  /* ========================================================================
     History API Router (pushState + popstate + Scroll Restoration)
     ======================================================================== */

  function viewKey(st = state) {
    return `${st.tab}:${st.folderId || ""}:${st.collectionId ?? ""}`;
  }

  function buildHash(st) {
    let base = `#${st.tab}`;
    if (st.tab === "folders" && st.folderId) {
      base += `/${encodeURIComponent(st.folderId)}`;
    } else if (st.tab === "groups" && st.collectionId !== null && st.collectionId !== undefined) {
      base += `/${encodeURIComponent(st.collectionId)}`;
    }
    if (st.modal === "options") return `${base}?options`;
    if (st.modal === "lightbox") return `${base}?photo=${st.lightboxIndex || 0}`;
    if (st.modal === "slideshow") return `${base}?slideshow`;
    if (st.modal === "info") return `${base}?photo=${st.lightboxIndex || 0}&info`;
    return base;
  }

  function parseInitialHash() {
    const raw = (window.location.hash || "").replace(/^#/, "");
    const [pathPart] = raw.split("?");
    const segs = pathPart.split("/").filter(Boolean);
    const validTabs = ["folders", "groups", "favorites", "all"];
    const tab = validTabs.includes(segs[0]) ? segs[0] : "folders";
    const initial = {
      tab,
      folderId: null,
      collectionId: null,
      collectionName: null,
      modal: null,
      lightboxIndex: 0,
    };
    if (tab === "folders" && segs[1]) {
      try {
        initial.folderId = decodeURIComponent(segs[1]);
      } catch {
        initial.folderId = segs[1];
      }
    } else if (tab === "groups" && segs[1]) {
      const cid = Number(segs[1]);
      if (Number.isFinite(cid)) initial.collectionId = cid;
    }
    return initial;
  }

  function cloneState(st) {
    return {
      tab: st.tab,
      folderId: st.folderId || null,
      collectionId: st.collectionId !== undefined ? st.collectionId : null,
      collectionName: st.collectionName || null,
      modal: st.modal || null,
      lightboxIndex: Number(st.lightboxIndex || 0),
    };
  }

  function saveCurrentScroll() {
    if (!state.modal && renderedViewKey) {
      scrollPositions.set(renderedViewKey, dom.mainScroll.scrollTop);
    }
  }

  function pushRoute(patch) {
    const next = cloneState({ ...state, ...patch });
    if (viewKey(next) !== viewKey(state)) {
      saveCurrentScroll();
    }
    window.history.pushState(next, "", buildHash(next));
    applyState(next, { isPop: false });
  }

  function replaceRoute(patch) {
    const next = cloneState({ ...state, ...patch });
    window.history.replaceState(next, "", buildHash(next));
    applyState(next, { isPop: false });
  }

  window.addEventListener("popstate", (ev) => {
    const target = ev.state && ev.state.tab ? cloneState(ev.state) : cloneState({
      tab: "folders",
      folderId: null,
      collectionId: null,
      collectionName: null,
      modal: null,
      lightboxIndex: 0,
    });
    applyState(target, { isPop: true });
  });

  async function applyState(next, { isPop }) {
    const prevKey = viewKey(state);
    const nextKey = viewKey(next);

    if (prevKey !== nextKey && !state.modal) {
      saveCurrentScroll();
    }

    Object.assign(state, next);

    // 1. Update bottom nav active state
    updateBottomNav();

    // 2. Sync Modals (Options, Lightbox/Slideshow, Info)
    syncModals();

    // 3. Re-render underlying gallery view only if viewKey changed (or not yet rendered)
    if (renderedViewKey !== nextKey) {
      await renderCurrentView({ restoreScroll: isPop });
    }
  }

  function updateBottomNav() {
    const tabs = dom.bottomNav.querySelectorAll(".nav-tab");
    tabs.forEach((btn) => {
      const isActive = btn.dataset.tab === state.tab;
      btn.classList.toggle("active", isActive);
      if (isActive) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    });
  }

  function syncModals() {
    // Options Sheet
    const showOptions = state.modal === "options";
    dom.optionsBackdrop.classList.toggle("hidden", !showOptions);
    if (showOptions) {
      syncOptionsSheetUI();
    }

    // Lightbox / Slideshow
    const showLightbox =
      state.modal === "lightbox" ||
      state.modal === "slideshow" ||
      state.modal === "info";

    if (showLightbox) {
      if (!lb.open) {
        if (state.modal === "slideshow") {
          openSlideshowOverlay();
        } else {
          openLightboxOverlay(state.lightboxIndex || 0, false);
        }
      }
    } else if (lb.open) {
      closeLightboxOverlay();
    }

    // Info Sheet
    const showInfo = state.modal === "info" && lb.open;
    dom.infoBackdrop.classList.toggle("hidden", !showInfo);
    if (showInfo) {
      populateInfoSheet();
    }
  }

  /* ========================================================================
     Header & FAB Helpers
     ======================================================================== */

  function setHeader(title, subtitle, showBack) {
    dom.headerTitle.textContent = title;
    dom.headerSubtitle.textContent = subtitle || "";
    dom.btnBack.classList.toggle("hidden", !showBack);
  }

  function updateFabVisibility() {
    const hasPhotos =
      (state.tab === "folders" && (galleryTotal > 0 || currentFolders.length > 0)) ||
      (state.tab === "groups" && state.collectionId !== null && galleryTotal > 0) ||
      (state.tab === "favorites" && galleryTotal > 0) ||
      (state.tab === "all" && galleryTotal > 0);
    dom.fabSlideshow.classList.toggle("hidden", !hasPhotos);
  }

  /* ========================================================================
     View Rendering (Folders, Groups, Favorites, All)
     ======================================================================== */

  function showSkeletons() {
    dom.contentRoot.textContent = "";
    const grid = el("div", "skeleton-grid");
    for (let i = 0; i < 6; i++) {
      grid.appendChild(el("div", "skeleton-card"));
    }
    dom.contentRoot.appendChild(grid);
  }

  function createEmptyState(title, desc) {
    const wrap = el("div", "empty-state");
    const iconBox = el("div", "empty-state-icon");
    iconBox.appendChild(
      createSvgIcon([
        "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z",
      ], 28, 28)
    );
    wrap.appendChild(iconBox);
    wrap.appendChild(el("h3", "empty-state-title", title));
    if (desc) wrap.appendChild(el("p", "empty-state-desc", desc));
    return wrap;
  }

  function restoreViewScroll(key, shouldRestore) {
    const targetY = shouldRestore ? scrollPositions.get(key) || 0 : 0;
    requestAnimationFrame(() => {
      dom.mainScroll.scrollTop = targetY;
    });
  }

  async function renderCurrentView({ restoreScroll = false } = {}) {
    const fetchId = ++activeFetchId;
    const key = viewKey(state);
    renderedViewKey = key;

    // Reset list state
    currentFolders = [];
    currentParent = null;
    galleryItems = [];
    galleryTotal = 0;
    galleryOffset = 0;
    galleryLoading = false;
    galleryExhausted = false;
    dom.loadSentinel.classList.add("hidden");
    dom.breadcrumbBar.classList.add("hidden");
    dom.breadcrumbBar.textContent = "";
    dom.searchBarWrap.classList.toggle("hidden", state.tab !== "all");
    dom.fabSlideshow.classList.add("hidden");

    showSkeletons();

    try {
      if (state.tab === "folders") {
        if (!state.folderId) {
          await renderFoldersRoot(fetchId, key, restoreScroll);
        } else {
          await renderFolderDetail(fetchId, key, restoreScroll);
        }
      } else if (state.tab === "groups") {
        if (state.collectionId === null || state.collectionId === undefined) {
          await renderGroupsRoot(fetchId, key, restoreScroll);
        } else {
          await renderGroupDetail(fetchId, key, restoreScroll);
        }
      } else if (state.tab === "favorites") {
        await renderPhotoOnlyView(fetchId, key, restoreScroll, {
          title: tr("Favoriten"),
          favoritesOnly: true,
        });
      } else {
        await renderPhotoOnlyView(fetchId, key, restoreScroll, {
          title: tr("Alle Fotos"),
          favoritesOnly: false,
        });
      }
    } catch (err) {
      if (err && err.message === "SESSION_EXPIRED") return;
      if (fetchId !== activeFetchId) return;
      dom.contentRoot.textContent = "";
      dom.contentRoot.appendChild(
        createEmptyState(tr("Konnte nicht geladen werden"), tr("Bitte Verbindung zum lokalen WLAN prüfen."))
      );
    }
  }

  /* ---- Root Folders (2-Column Visual Cover Cards) ---- */

  async function renderFoldersRoot(fetchId, key, restoreScroll) {
    setHeader(tr("Ordner"), infoStats ? `${formatNumber(infoStats.total_images)} ${tr("Fotos")}` : tr("Wird geladen…"), false);
    const data = await apiFetch("/api/mobile/folders");
    if (fetchId !== activeFetchId) return;

    const folders = Array.isArray(data.folders) ? data.folders : [];
    currentFolders = folders;
    currentParent = data.parent || null;

    const subtitleParts = [`${formatNumber(folders.length)} ${tr("Ordner")}`];
    if (infoStats && infoStats.total_images) {
      subtitleParts.push(`${formatNumber(infoStats.total_images)} ${tr("Fotos")}`);
    }
    setHeader(tr("Ordner"), subtitleParts.join(" · "), false);

    dom.contentRoot.textContent = "";
    if (folders.length === 0) {
      dom.contentRoot.appendChild(
        createEmptyState(tr("Keine Ordner gefunden"), tr("In GalleryAura am PC sind derzeit keine Foto-Ordner indexiert."))
      );
    } else {
      dom.contentRoot.appendChild(buildFolderCardGrid(folders));
    }
    updateFabVisibility();
    restoreViewScroll(key, restoreScroll);
  }

  /* ---- Inside Folder (Subfolder Cover Cards + Photo Grid) ---- */

  async function renderFolderDetail(fetchId, key, restoreScroll) {
    setHeader(tr("Ordner"), tr("Wird geladen…"), true);
    const folderParam = encodeURIComponent(state.folderId);
    const imgParams = buildImagesQueryParams({ folderId: state.folderId, offset: 0 });

    const [folderData, imgData] = await Promise.all([
      apiFetch(`/api/mobile/folders?parent_id=${folderParam}`),
      apiFetch(`/api/mobile/images?${imgParams}`),
    ]);
    if (fetchId !== activeFetchId) return;

    const parent = folderData.parent || { id: state.folderId, name: tr("Ordner"), trail: [] };
    const subfolders = Array.isArray(folderData.folders) ? folderData.folders : [];
    const items = Array.isArray(imgData.items) ? imgData.items : [];

    currentParent = parent;
    currentFolders = subfolders;
    galleryItems = items;
    galleryTotal = Number(imgData.total || items.length);
    galleryOffset = items.length;
    galleryExhausted = galleryOffset >= galleryTotal;

    const metaParts = [];
    if (galleryTotal > 0) metaParts.push(`${formatNumber(galleryTotal)} ${tr("Fotos")}`);
    if (subfolders.length > 0) {
      metaParts.push(`${formatNumber(subfolders.length)} ${tr("Unterordner")}`);
    }
    setHeader(parent.name || tr("Ordner"), metaParts.join(" · ") || tr("Leer"), true);

    renderBreadcrumbs(parent.trail);

    dom.contentRoot.textContent = "";

    if (subfolders.length === 0 && items.length === 0) {
      dom.contentRoot.appendChild(
        createEmptyState(tr("Dieser Ordner ist leer"), tr("Hier liegen keine Fotos oder Unterordner."))
      );
    } else {
      if (subfolders.length > 0) {
        dom.contentRoot.appendChild(buildSectionHeader(tr("Unterordner"), `${formatNumber(subfolders.length)}`));
        dom.contentRoot.appendChild(buildFolderCardGrid(subfolders));
      }
      if (items.length > 0) {
        if (subfolders.length > 0) {
          dom.contentRoot.appendChild(buildSectionHeader(tr("Fotos"), `${formatNumber(galleryTotal)}`));
        }
        const grid = createPhotoGridElement();
        appendPhotoTiles(grid, items, 0);
        dom.contentRoot.appendChild(grid);
      }
    }

    dom.loadSentinel.classList.toggle("hidden", galleryExhausted || items.length === 0);
    updateFabVisibility();
    restoreViewScroll(key, restoreScroll);
  }

  function renderBreadcrumbs(trail) {
    dom.breadcrumbBar.textContent = "";
    if (!Array.isArray(trail) || trail.length <= 1) {
      dom.breadcrumbBar.classList.add("hidden");
      return;
    }

    const rootBtn = el("button", "crumb-btn", tr("Ordner"));
    rootBtn.type = "button";
    rootBtn.addEventListener("click", () => {
      pushRoute({ tab: "folders", folderId: null, collectionId: null, collectionName: null, modal: null });
    });
    dom.breadcrumbBar.appendChild(rootBtn);

    trail.forEach((crumb, idx) => {
      const separator = el("span", "crumb-sep");
      separator.appendChild(createSvgIcon(["M9 6l6 6-6 6"], 14, 14));
      dom.breadcrumbBar.appendChild(separator);
      const isLast = idx === trail.length - 1;
      const btn = el("button", isLast ? "crumb-btn current" : "crumb-btn", crumb.name);
      btn.type = "button";
      if (!isLast) {
        btn.addEventListener("click", () => {
          pushRoute({ tab: "folders", folderId: crumb.id, collectionId: null, collectionName: null, modal: null });
        });
      }
      dom.breadcrumbBar.appendChild(btn);
    });

    dom.breadcrumbBar.classList.remove("hidden");
    requestAnimationFrame(() => {
      dom.breadcrumbBar.scrollLeft = dom.breadcrumbBar.scrollWidth;
    });
  }

  /* ---- Groups Tab (2-Column Cover Cards + Group Detail) ---- */

  async function renderGroupsRoot(fetchId, key, restoreScroll) {
    setHeader(tr("Gruppen"), tr("Wird geladen…"), false);
    const data = await apiFetch("/api/mobile/collections");
    if (fetchId !== activeFetchId) return;

    const collections = Array.isArray(data.collections) ? data.collections : [];
    setHeader(tr("Gruppen"), `${formatNumber(collections.length)} ${tr("Gruppen")}`, false);

    dom.contentRoot.textContent = "";
    if (collections.length === 0) {
      dom.contentRoot.appendChild(
        createEmptyState(tr("Keine Gruppen vorhanden"), tr("Erstelle Gruppen in GalleryAura am PC, um sie hier als Alben zu sehen."))
      );
    } else {
      dom.contentRoot.appendChild(buildGroupCardGrid(collections));
    }
    updateFabVisibility();
    restoreViewScroll(key, restoreScroll);
  }

  async function renderGroupDetail(fetchId, key, restoreScroll) {
    const title = state.collectionName || tr("Gruppe");
    setHeader(title, tr("Wird geladen…"), true);
    const params = buildImagesQueryParams({ collectionId: state.collectionId, offset: 0 });
    const data = await apiFetch(`/api/mobile/images?${params}`);
    if (fetchId !== activeFetchId) return;

    const items = Array.isArray(data.items) ? data.items : [];
    galleryItems = items;
    galleryTotal = Number(data.total || items.length);
    galleryOffset = items.length;
    galleryExhausted = galleryOffset >= galleryTotal;

    setHeader(title, `${formatNumber(galleryTotal)} ${tr("Fotos")}`, true);

    dom.contentRoot.textContent = "";
    if (items.length === 0) {
      dom.contentRoot.appendChild(
        createEmptyState(tr("Keine Fotos in dieser Gruppe"), tr("Diese Gruppe enthält derzeit keine Bilder."))
      );
    } else {
      const grid = createPhotoGridElement();
      appendPhotoTiles(grid, items, 0);
      dom.contentRoot.appendChild(grid);
    }

    dom.loadSentinel.classList.toggle("hidden", galleryExhausted || items.length === 0);
    updateFabVisibility();
    restoreViewScroll(key, restoreScroll);
  }

  /* ---- Favorites & All Photos ---- */

  async function renderPhotoOnlyView(fetchId, key, restoreScroll, { title, favoritesOnly }) {
    setHeader(title, tr("Wird geladen…"), false);
    const params = buildImagesQueryParams({
      favoritesOnly,
      q: state.tab === "all" ? searchQuery : "",
      offset: 0,
    });
    const data = await apiFetch(`/api/mobile/images?${params}`);
    if (fetchId !== activeFetchId) return;

    const items = Array.isArray(data.items) ? data.items : [];
    galleryItems = items;
    galleryTotal = Number(data.total || items.length);
    galleryOffset = items.length;
    galleryExhausted = galleryOffset >= galleryTotal;

    setHeader(title, `${formatNumber(galleryTotal)} ${tr("Fotos")}`, false);

    dom.contentRoot.textContent = "";
    if (items.length === 0) {
      const desc = favoritesOnly
        ? tr("Markiere Fotos in GalleryAura am PC als Favoriten.")
        : searchQuery
          ? `${tr("Keine Treffer für")} „${searchQuery}“.`
          : tr("Es wurden noch keine Fotos gefunden.");
      dom.contentRoot.appendChild(createEmptyState(tr("Keine Fotos"), desc));
    } else {
      const grid = createPhotoGridElement();
      appendPhotoTiles(grid, items, 0);
      dom.contentRoot.appendChild(grid);
    }

    dom.loadSentinel.classList.toggle("hidden", galleryExhausted || items.length === 0);
    updateFabVisibility();
    restoreViewScroll(key, restoreScroll);
  }

  /* ========================================================================
     DOM Builders (Strictly Safe — Zero Dynamic innerHTML)
     ======================================================================== */

  function buildSectionHeader(title, countText) {
    const header = el("div", "section-header");
    header.appendChild(el("h2", "section-title", title));
    if (countText) header.appendChild(el("span", "section-count", countText));
    return header;
  }

  function buildCoverImage(coverId, fallbackIconPaths, accentHex) {
    const cover = el("div", "album-cover");
    if (coverId !== null && coverId !== undefined) {
      const img = document.createElement("img");
      img.loading = "lazy";
      img.decoding = "async";
      img.alt = "";
      img.addEventListener("load", () => img.classList.add("loaded"), { once: true });
      img.src = thumbUrl(coverId);
      cover.appendChild(img);
    } else {
      const ph = el("div", "album-cover-placeholder");
      if (accentHex) {
        ph.style.color = safeHexColor(accentHex);
      }
      ph.appendChild(createSvgIcon(fallbackIconPaths, 34, 34));
      cover.appendChild(ph);
    }
    return cover;
  }

  function buildFolderCardGrid(folders) {
    const grid = el("div", "album-grid");
    const folderIcon = ["M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"];

    for (const folder of folders) {
      const card = el("button", "album-card");
      card.type = "button";

      const cover = buildCoverImage(folder.cover_image_id, folderIcon);

      if (folder.subfolder_count > 0) {
        const badge = el("span", "album-badge");
        badge.appendChild(createSvgIcon(folderIcon, 12, 12));
        badge.appendChild(document.createTextNode(String(folder.subfolder_count)));
        cover.appendChild(badge);
      }

      const info = el("div", "album-info");
      info.appendChild(el("span", "album-name", folder.name || tr("Ordner")));

      const count = folder.total_count !== undefined ? folder.total_count : folder.image_count;
      const metaParts = [`${formatNumber(count)} ${tr("Fotos")}`];
      if (folder.subfolder_count > 0) {
        metaParts.push(`${formatNumber(folder.subfolder_count)} ${tr("Ordner")}`);
      }
      info.appendChild(el("span", "album-meta", metaParts.join(" · ")));

      card.appendChild(cover);
      card.appendChild(info);

      card.addEventListener("click", () => {
        pushRoute({
          tab: "folders",
          folderId: folder.id,
          collectionId: null,
          collectionName: null,
          modal: null,
        });
      });

      grid.appendChild(card);
    }
    return grid;
  }

  function buildGroupCardGrid(collections) {
    const grid = el("div", "album-grid");
    const gridIcon = [
      "M3 3h7v7H3z",
      "M14 3h7v7h-7z",
      "M14 14h7v7h-7z",
      "M3 14h7v7H3z",
    ];

    for (const col of collections) {
      const safeColor = safeHexColor(col.color, "#e8a33d");
      const card = el("button", "album-card");
      card.type = "button";

      const cover = buildCoverImage(col.cover_image_id, gridIcon, safeColor);
      const pill = el("span", "group-accent-pill");
      pill.style.backgroundColor = safeColor;
      cover.appendChild(pill);

      const info = el("div", "album-info");
      const nameRow = el("span", "album-name-row");
      const dot = el("span", "group-color-dot");
      dot.style.backgroundColor = safeColor;
      nameRow.appendChild(dot);
      nameRow.appendChild(el("span", "album-name", col.name || tr("Gruppe")));
      info.appendChild(nameRow);
      info.appendChild(el("span", "album-meta", `${formatNumber(col.image_count)} ${tr("Fotos")}`));

      card.appendChild(cover);
      card.appendChild(info);

      card.addEventListener("click", () => {
        pushRoute({
          tab: "groups",
          folderId: null,
          collectionId: col.id,
          collectionName: col.name || tr("Gruppe"),
          modal: null,
        });
      });

      grid.appendChild(card);
    }
    return grid;
  }

  function createPhotoGridElement() {
    const grid = el("div", `photo-grid cols-${prefs.cols}`);
    grid.id = "activePhotoGrid";
    return grid;
  }

  function appendPhotoTiles(grid, items, startIndex) {
    const frag = document.createDocumentFragment();
    const heartPath = [
      "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z",
    ];

    items.forEach((item, i) => {
      const idx = startIndex + i;
      const tile = el("button", "photo-tile");
      tile.type = "button";
      tile.setAttribute("aria-label", item.filename || tr("Foto öffnen"));

      const img = document.createElement("img");
      img.loading = "lazy";
      img.decoding = "async";
      img.alt = item.filename || "";
      img.addEventListener("load", () => img.classList.add("loaded"), { once: true });
      img.src = thumbUrl(item.id);
      tile.appendChild(img);

      if (item.is_favorite) {
        const favDot = el("span", "photo-fav-dot");
        favDot.appendChild(createSvgIcon(heartPath, 11, 11, true));
        tile.appendChild(favDot);
      }

      tile.addEventListener("click", () => {
        pushRoute({ modal: "lightbox", lightboxIndex: idx });
      });

      frag.appendChild(tile);
    });

    grid.appendChild(frag);
  }

  /* ========================================================================
     Pagination & Infinite Scroll
     ======================================================================== */

  function buildImagesQueryParams({ folderId = null, collectionId = null, favoritesOnly = false, q = "", offset = 0 }) {
    const p = new URLSearchParams();
    if (folderId) {
      p.set("folder_id", folderId);
      p.set("include_subfolders", prefs.includeSubfolders ? "true" : "false");
    }
    if (collectionId !== null && collectionId !== undefined) {
      p.set("collection_id", String(collectionId));
    }
    if (favoritesOnly) {
      p.set("favorites_only", "true");
    }
    if (q) {
      p.set("q", q);
    }
    p.set("sort", prefs.sort);
    p.set("order", prefs.order);
    p.set("offset", String(offset));
    p.set("limit", String(PAGE_SIZE));
    return p.toString();
  }

  async function loadMorePhotos() {
    if (galleryLoading || galleryExhausted) return;
    if (state.tab === "folders" && !state.folderId) return;
    if (state.tab === "groups" && (state.collectionId === null || state.collectionId === undefined)) return;

    const fetchId = activeFetchId;
    galleryLoading = true;

    try {
      const params = buildImagesQueryParams({
        folderId: state.tab === "folders" ? state.folderId : null,
        collectionId: state.tab === "groups" ? state.collectionId : null,
        favoritesOnly: state.tab === "favorites",
        q: state.tab === "all" ? searchQuery : "",
        offset: galleryOffset,
      });
      const data = await apiFetch(`/api/mobile/images?${params}`);
      if (fetchId !== activeFetchId) return;

      const items = Array.isArray(data.items) ? data.items : [];
      const startIndex = galleryItems.length;
      galleryItems.push(...items);
      galleryOffset += items.length;
      galleryTotal = Number(data.total || galleryItems.length);
      galleryExhausted = items.length === 0 || galleryOffset >= galleryTotal;

      const grid = document.getElementById("activePhotoGrid");
      if (grid && items.length > 0) {
        appendPhotoTiles(grid, items, startIndex);
      }

      if (lb.open && !lb.isSlideshowSource) {
        lb.items = galleryItems;
        updateLightboxCounter();
      }

      dom.loadSentinel.classList.toggle("hidden", galleryExhausted);
    } catch (err) {
      if (err && err.message === "SESSION_EXPIRED") return;
    } finally {
      galleryLoading = false;
    }
  }

  const sentinelObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        loadMorePhotos();
      }
    },
    { root: dom.mainScroll, rootMargin: "320px 0px" }
  );
  sentinelObserver.observe(dom.loadSentinel);

  /* ========================================================================
     Options Bottom-Sheet
     ======================================================================== */

  function syncOptionsSheetUI() {
    const activeSortKey = `${prefs.sort}:${prefs.order}`;
    dom.sortOptions.querySelectorAll(".option-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.sort === activeSortKey);
    });
    dom.columnOptions.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.cols) === prefs.cols);
    });
    dom.toggleSubfolders.setAttribute("aria-checked", prefs.includeSubfolders ? "true" : "false");
    dom.intervalOptions.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.interval) === prefs.slideshowInterval);
    });
    dom.toggleShuffle.setAttribute("aria-checked", prefs.slideshowShuffle ? "true" : "false");

    if (infoStats) {
      dom.galleryStatsFooter.textContent =
        `${tr("Schreibgeschützt")} · ${formatNumber(infoStats.total_images)} ${tr("Fotos")} · ${formatNumber(infoStats.total_folders)} ${tr("Ordner")}`;
    }
  }

  dom.sortOptions.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".option-pill");
    if (!btn || !btn.dataset.sort) return;
    const [sort, order] = btn.dataset.sort.split(":");
    prefs.sort = sort;
    prefs.order = order;
    savePrefs();
    syncOptionsSheetUI();
    renderedViewKey = null;
    renderCurrentView({ restoreScroll: false });
  });

  dom.columnOptions.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".seg-btn");
    if (!btn) return;
    prefs.cols = Number(btn.dataset.cols);
    savePrefs();
    syncOptionsSheetUI();
    const grid = document.getElementById("activePhotoGrid");
    if (grid) {
      grid.classList.remove("cols-2", "cols-3", "cols-4");
      grid.classList.add(`cols-${prefs.cols}`);
    }
  });

  dom.toggleSubfolders.addEventListener("click", () => {
    prefs.includeSubfolders = !prefs.includeSubfolders;
    savePrefs();
    syncOptionsSheetUI();
    if (state.tab === "folders" && state.folderId) {
      renderedViewKey = null;
      renderCurrentView({ restoreScroll: false });
    }
  });

  dom.intervalOptions.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".seg-btn");
    if (!btn) return;
    prefs.slideshowInterval = Number(btn.dataset.interval);
    savePrefs();
    syncOptionsSheetUI();
    updateSlideshowControlsUI();
    if (lb.playing) {
      restartSlideshowTimer();
    }
  });

  dom.toggleShuffle.addEventListener("click", () => {
    prefs.slideshowShuffle = !prefs.slideshowShuffle;
    savePrefs();
    syncOptionsSheetUI();
    updateSlideshowControlsUI();
  });

  function attachSheetSwipeClose(handleEl, sheetEl) {
    let startY = 0;
    let dragging = false;
    handleEl.addEventListener("touchstart", (ev) => {
      if (ev.touches.length !== 1) return;
      startY = ev.touches[0].clientY;
      dragging = true;
      sheetEl.style.transition = "none";
    }, { passive: true });

    handleEl.addEventListener("touchmove", (ev) => {
      if (!dragging) return;
      const dy = Math.max(0, ev.touches[0].clientY - startY);
      sheetEl.style.transform = `translateY(${dy}px)`;
    }, { passive: true });

    handleEl.addEventListener("touchend", (ev) => {
      if (!dragging) return;
      dragging = false;
      const dy = Math.max(0, (ev.changedTouches[0]?.clientY || startY) - startY);
      sheetEl.style.transition = "";
      sheetEl.style.transform = "";
      if (dy > 70) {
        window.history.back();
      }
    });
  }

  attachSheetSwipeClose(dom.optionsHandle, dom.optionsSheet);
  attachSheetSwipeClose(dom.infoHandle, dom.infoSheet);

  /* ========================================================================
     Flicker-Free 3-Slide Lightbox & Fullscreen Slideshow
     ======================================================================== */

  function assignSlideItem(slideEl, item) {
    const thumbImg = slideEl.querySelector(".lb-thumb");
    const previewImg = slideEl.querySelector(".lb-preview");

    if (!item) {
      slideEl.dataset.imageId = "";
      thumbImg.removeAttribute("src");
      previewImg.removeAttribute("src");
      previewImg.classList.remove("loaded");
      return;
    }

    const idStr = String(item.id);
    if (slideEl.dataset.imageId === idStr) {
      return;
    }
    slideEl.dataset.imageId = idStr;

    // Layer 1: Thumbnail immediately (already cached from grid -> zero black flash)
    thumbImg.src = thumbUrl(item.id);

    // Layer 2: High-res 1600px preview cross-fade
    previewImg.classList.remove("loaded");
    const targetSrc = previewUrl(item.id);
    previewImg.onload = () => {
      if (slideEl.dataset.imageId !== idStr) return;
      if (typeof previewImg.decode === "function") {
        previewImg.decode().catch(() => {}).finally(() => {
          if (slideEl.dataset.imageId === idStr) {
            previewImg.classList.add("loaded");
          }
        });
      } else {
        previewImg.classList.add("loaded");
      }
    };
    previewImg.src = targetSrc;
    if (previewImg.complete && previewImg.naturalWidth > 0) {
      previewImg.classList.add("loaded");
    }
  }

  function preloadNeighbors(idx) {
    const offsets = [1, 2, -1];
    for (const off of offsets) {
      const item = lb.items[idx + off];
      if (!item) continue;
      if (lb.preloadMap.has(item.id)) continue;
      const img = new Image();
      img.decoding = "async";
      img.src = previewUrl(item.id);
      lb.preloadMap.set(item.id, img);
      if (lb.preloadMap.size > 12) {
        const oldestKey = lb.preloadMap.keys().next().value;
        lb.preloadMap.delete(oldestKey);
      }
    }
  }

  function renderLightboxSlides() {
    const prevItem = lb.items[lb.index - 1] || null;
    const currItem = lb.items[lb.index] || null;
    const nextItem = lb.items[lb.index + 1] || null;

    assignSlideItem(lbSlides.prev, prevItem);
    assignSlideItem(lbSlides.current, currItem);
    assignSlideItem(lbSlides.next, nextItem);

    resetZoom(false);
    dom.lbTrack.classList.remove("animating");
    dom.lbTrack.style.transform = "translate3d(-100vw, 0, 0)";

    updateLightboxCounter();
    if (currItem) {
      dom.lbFilename.textContent = currItem.filename || "";
      dom.lbFoldername.textContent = currItem.folder_name || "";
    }

    preloadNeighbors(lb.index);

    // Proactively load next gallery page if near end
    if (!lb.isSlideshowSource && !galleryExhausted && lb.index >= lb.items.length - 8) {
      loadMorePhotos();
    }
  }

  function updateLightboxCounter() {
    const total = lb.isSlideshowSource ? lb.items.length : Math.max(galleryTotal, lb.items.length);
    dom.lbCounter.textContent = total > 0 ? `${lb.index + 1} / ${formatNumber(total)}` : "0 / 0";
  }

  function openLightboxOverlay(index, asSlideshow) {
    lb.isSlideshowSource = Boolean(asSlideshow);
    if (!asSlideshow) {
      lb.items = galleryItems;
    }
    if (!lb.items.length) {
      window.history.back();
      return;
    }

    lb.open = true;
    lb.index = Math.max(0, Math.min(index, lb.items.length - 1));
    dom.lightbox.classList.remove("hidden", "hud-hidden");
    dom.lbBackdrop.style.opacity = "1";
    renderLightboxSlides();

    if (asSlideshow) {
      startSlideshowPlayback();
    } else {
      updateSlideshowControlsUI();
    }
  }

  async function openSlideshowOverlay() {
    const p = new URLSearchParams();
    if (state.tab === "folders" && state.folderId) {
      p.set("folder_id", state.folderId);
      p.set("include_subfolders", "true");
    } else if (state.tab === "groups" && state.collectionId !== null && state.collectionId !== undefined) {
      p.set("collection_id", String(state.collectionId));
    } else if (state.tab === "favorites") {
      p.set("favorites_only", "true");
    }
    p.set("shuffle", prefs.slideshowShuffle ? "true" : "false");
    p.set("limit", "1000");

    try {
      const data = await apiFetch(`/api/mobile/slideshow?${p.toString()}`);
      const items = Array.isArray(data.items) ? data.items : [];
      if (state.modal !== "slideshow") return;
      if (items.length === 0) {
        window.history.back();
        return;
      }
      lb.items = items;
      openLightboxOverlay(0, true);
    } catch (err) {
      if (err && err.message === "SESSION_EXPIRED") return;
      if (galleryItems.length > 0 && state.modal === "slideshow") {
        lb.items = galleryItems.slice();
        openLightboxOverlay(0, true);
      } else if (state.modal === "slideshow") {
        window.history.back();
      }
    }
  }

  function closeLightboxOverlay() {
    stopSlideshowPlayback();
    lb.open = false;
    lb.isAnimatingTrack = false;
    dom.lightbox.classList.add("hidden");
    dom.infoBackdrop.classList.add("hidden");
    resetZoom(false);
    dom.lbCurrentStage.style.transform = "";
    dom.lbBackdrop.style.opacity = "1";
  }

  function stepLightbox(direction, wrap = false) {
    if (!lb.open || lb.isAnimatingTrack || lb.items.length === 0) return;

    let targetIndex = lb.index + direction;
    if (targetIndex < 0 || targetIndex >= lb.items.length) {
      if (wrap && lb.items.length > 1) {
        targetIndex = (targetIndex + lb.items.length) % lb.items.length;
        // Ensure next/prev slide has wrapped item before animating
        if (direction > 0) assignSlideItem(lbSlides.next, lb.items[targetIndex]);
        if (direction < 0) assignSlideItem(lbSlides.prev, lb.items[targetIndex]);
      } else {
        // Spring back
        dom.lbTrack.classList.add("animating");
        dom.lbTrack.style.transform = "translate3d(-100vw, 0, 0)";
        return;
      }
    }

    lb.isAnimatingTrack = true;
    dom.lbTrack.classList.add("animating");
    dom.lbTrack.style.transform = direction > 0 ? "translate3d(-200vw, 0, 0)" : "translate3d(0vw, 0, 0)";

    const onDone = () => {
      lb.isAnimatingTrack = false;
      lb.index = targetIndex;
      renderLightboxSlides();
      if (lb.playing) {
        restartSlideshowTimer();
      }
    };

    dom.lbTrack.addEventListener("transitionend", onDone, { once: true });
    // Safety fallback in case transitionend doesn't fire
    setTimeout(() => {
      if (lb.isAnimatingTrack) onDone();
    }, 260);
  }

  /* ---- Slideshow Playback & Wake Lock ---- */

  function updateSlideshowControlsUI() {
    const playIcon = dom.btnLbSlideshowToggle.querySelector(".icon-play");
    const pauseIcon = dom.btnLbSlideshowToggle.querySelector(".icon-pause");
    if (playIcon && pauseIcon) {
      playIcon.classList.toggle("hidden", lb.playing);
      pauseIcon.classList.toggle("hidden", !lb.playing);
    }
    dom.lbSlideshowBar.classList.toggle("hidden", !lb.playing && !lb.isSlideshowSource);
    dom.lbProgressWrap.classList.toggle("hidden", !lb.playing);
    dom.btnSsPlayPause.textContent = lb.playing ? tr("Pause") : tr("Weiter");
    dom.btnSsPlayPause.classList.toggle("active", lb.playing);
    dom.btnSsShuffle.classList.toggle("active", prefs.slideshowShuffle);
    dom.btnSsInterval.textContent = `${prefs.slideshowInterval}s`;
  }

  function startProgressAnimation() {
    const ms = prefs.slideshowInterval * 1000;
    dom.lbProgressBar.style.transition = "none";
    dom.lbProgressBar.style.width = "0%";
    // Force reflow
    void dom.lbProgressBar.offsetWidth;
    dom.lbProgressBar.style.transition = `width ${ms}ms linear`;
    dom.lbProgressBar.style.width = "100%";
  }

  function stopSlideshowTimer() {
    if (lb.timerId) {
      clearTimeout(lb.timerId);
      lb.timerId = null;
    }
    dom.lbProgressBar.style.transition = "none";
    dom.lbProgressBar.style.width = "0%";
  }

  function restartSlideshowTimer() {
    stopSlideshowTimer();
    if (!lb.playing || !lb.open) return;
    startProgressAnimation();
    lb.timerId = setTimeout(() => {
      stepLightbox(1, true);
    }, prefs.slideshowInterval * 1000);
  }

  async function acquireWakeLock() {
    if (!("wakeLock" in navigator) || !navigator.wakeLock) return;
    try {
      if (!lb.wakeLock) {
        lb.wakeLock = await navigator.wakeLock.request("screen");
        lb.wakeLock.addEventListener("release", () => {
          lb.wakeLock = null;
        });
      }
    } catch {
      // Graceful fallback on HTTP LAN origins or unsupported browsers
    }
  }

  function releaseWakeLock() {
    if (lb.wakeLock) {
      lb.wakeLock.release().catch(() => {});
      lb.wakeLock = null;
    }
  }

  function startSlideshowPlayback() {
    lb.playing = true;
    updateSlideshowControlsUI();
    acquireWakeLock();
    restartSlideshowTimer();
  }

  function stopSlideshowPlayback() {
    lb.playing = false;
    stopSlideshowTimer();
    releaseWakeLock();
    updateSlideshowControlsUI();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && lb.playing && lb.open) {
      acquireWakeLock();
    }
  });

  /* ---- Zoom & Pan Helpers ---- */

  function applyStageTransform(animate = false) {
    dom.lbCurrentStage.classList.toggle("animating", animate);
    dom.lbCurrentStage.style.transform = `translate3d(${lb.panX}px, ${lb.panY}px, 0) scale(${lb.scale})`;
  }

  function clampPan() {
    const maxPanX = ((lb.scale - 1) * window.innerWidth) / 2;
    const maxPanY = ((lb.scale - 1) * window.innerHeight) / 2;
    lb.panX = Math.max(-maxPanX, Math.min(maxPanX, lb.panX));
    lb.panY = Math.max(-maxPanY, Math.min(maxPanY, lb.panY));
  }

  function resetZoom(animate = true) {
    lb.scale = 1;
    lb.panX = 0;
    lb.panY = 0;
    applyStageTransform(animate);
  }

  /* ---- Touch Gestures on Lightbox Viewport ---- */

  (() => {
    let mode = null; // "swipe-x" | "swipe-y" | "pan" | "pinch"
    let startX = 0;
    let startY = 0;
    let startPanX = 0;
    let startPanY = 0;
    let startTime = 0;
    let lastDx = 0;
    let lastDy = 0;

    let pinchStartDist = 0;
    let pinchStartScale = 1;

    let lastTapTime = 0;
    let singleTapTimer = null;

    function touchDistance(t1, t2) {
      return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    }

    dom.lbViewport.addEventListener("touchstart", (ev) => {
      if (!lb.open || lb.isAnimatingTrack) return;

      if (ev.touches.length === 2) {
        mode = "pinch";
        pinchStartDist = touchDistance(ev.touches[0], ev.touches[1]);
        pinchStartScale = lb.scale;
        dom.lbCurrentStage.classList.remove("animating");
        if (singleTapTimer) {
          clearTimeout(singleTapTimer);
          singleTapTimer = null;
        }
        return;
      }

      if (ev.touches.length === 1) {
        mode = null;
        startX = ev.touches[0].clientX;
        startY = ev.touches[0].clientY;
        startPanX = lb.panX;
        startPanY = lb.panY;
        startTime = Date.now();
        lastDx = 0;
        lastDy = 0;
        dom.lbTrack.classList.remove("animating");
        dom.lbCurrentStage.classList.remove("animating");
      }
    }, { passive: true });

    dom.lbViewport.addEventListener("touchmove", (ev) => {
      if (!lb.open || lb.isAnimatingTrack) return;

      if (mode === "pinch" && ev.touches.length === 2) {
        ev.preventDefault();
        const dist = touchDistance(ev.touches[0], ev.touches[1]);
        if (pinchStartDist > 0) {
          lb.scale = Math.max(1, Math.min(4, pinchStartScale * (dist / pinchStartDist)));
          clampPan();
          applyStageTransform(false);
        }
        return;
      }

      if (ev.touches.length !== 1) return;
      const dx = ev.touches[0].clientX - startX;
      const dy = ev.touches[0].clientY - startY;
      lastDx = dx;
      lastDy = dy;

      if (lb.scale > 1.02) {
        mode = "pan";
        ev.preventDefault();
        lb.panX = startPanX + dx;
        lb.panY = startPanY + dy;
        clampPan();
        applyStageTransform(false);
        return;
      }

      if (!mode && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
        mode = Math.abs(dx) >= Math.abs(dy) ? "swipe-x" : "swipe-y";
      }

      if (mode === "swipe-x") {
        ev.preventDefault();
        const atStart = lb.index === 0 && dx > 0;
        const atEnd = lb.index === lb.items.length - 1 && dx < 0;
        const dampedDx = atStart || atEnd ? dx * 0.28 : dx;
        dom.lbTrack.style.transform = `translate3d(calc(-100vw + ${dampedDx}px), 0, 0)`;
      } else if (mode === "swipe-y") {
        ev.preventDefault();
        if (dy > 0) {
          // Swipe-down to dismiss
          const scale = Math.max(0.84, 1 - dy / 1400);
          const opacity = Math.max(0.2, 1 - dy / 420);
          dom.lbCurrentStage.style.transform = `translate3d(0, ${dy}px, 0) scale(${scale})`;
          dom.lbBackdrop.style.opacity = String(opacity);
        } else {
          // Subtle upward pull feedback for Info Sheet
          const pullY = Math.max(-54, dy * 0.35);
          dom.lbCurrentStage.style.transform = `translate3d(0, ${pullY}px, 0)`;
        }
      }
    }, { passive: false });

    dom.lbViewport.addEventListener("touchend", (ev) => {
      if (!lb.open) return;

      if (mode === "pinch") {
        if (ev.touches.length < 2) {
          if (lb.scale < 1.08) {
            resetZoom(true);
          }
          mode = null;
        }
        return;
      }

      const elapsed = Math.max(1, Date.now() - startTime);

      if (mode === "swipe-x") {
        const velocity = Math.abs(lastDx) / elapsed;
        if (lastDx < -55 || (lastDx < -24 && velocity > 0.45)) {
          stepLightbox(1, false);
        } else if (lastDx > 55 || (lastDx > 24 && velocity > 0.45)) {
          stepLightbox(-1, false);
        } else {
          dom.lbTrack.classList.add("animating");
          dom.lbTrack.style.transform = "translate3d(-100vw, 0, 0)";
        }
        mode = null;
        return;
      }

      if (mode === "swipe-y") {
        const velocity = Math.abs(lastDy) / elapsed;
        if (lastDy > 95 || (lastDy > 48 && velocity > 0.5)) {
          // Close Lightbox cleanly via History API
          window.history.back();
        } else if (lastDy < -65 || (lastDy < -36 && velocity > 0.45)) {
          // Snap stage back and open Info Bottom-Sheet
          dom.lbCurrentStage.classList.add("animating");
          dom.lbCurrentStage.style.transform = "translate3d(0, 0, 0) scale(1)";
          dom.lbBackdrop.style.opacity = "1";
          if (state.modal !== "info") {
            pushRoute({ modal: "info", lightboxIndex: lb.index });
          }
        } else {
          dom.lbCurrentStage.classList.add("animating");
          dom.lbCurrentStage.style.transform = "translate3d(0, 0, 0) scale(1)";
          dom.lbBackdrop.style.opacity = "1";
        }
        mode = null;
        return;
      }

      if (mode === "pan") {
        mode = null;
        return;
      }

      // Tap / Double-Tap detection
      if (Math.abs(lastDx) < 10 && Math.abs(lastDy) < 10 && ev.changedTouches.length === 1) {
        const now = Date.now();
        const tapX = ev.changedTouches[0].clientX;
        const tapY = ev.changedTouches[0].clientY;

        if (now - lastTapTime < 280) {
          if (singleTapTimer) {
            clearTimeout(singleTapTimer);
            singleTapTimer = null;
          }
          lastTapTime = 0;
          if (lb.scale > 1.1) {
            resetZoom(true);
          } else {
            lb.scale = 2.5;
            lb.panX = (window.innerWidth / 2 - tapX) * 1.1;
            lb.panY = (window.innerHeight / 2 - tapY) * 1.1;
            clampPan();
            applyStageTransform(true);
          }
        } else {
          lastTapTime = now;
          singleTapTimer = setTimeout(() => {
            dom.lightbox.classList.toggle("hud-hidden");
            singleTapTimer = null;
          }, 260);
        }
      }
    });
  })();

  /* ---- Info Bottom-Sheet ---- */

  async function populateInfoSheet() {
    const item = lb.items[lb.index];
    if (!item) return;

    renderInfoRows(item);
    dom.btnDownloadOriginal.href = mediaUrl(item.id);
    dom.btnDownloadOriginal.setAttribute("download", item.filename || "foto");

    // Fetch full details if slideshow item lacked size_bytes/mtime
    if (item.size_bytes === undefined || item.mtime === undefined) {
      try {
        const full = await apiFetch(`/api/mobile/images/${encodeURIComponent(item.id)}`);
        if (lb.items[lb.index] && lb.items[lb.index].id === full.id) {
          Object.assign(lb.items[lb.index], full);
          renderInfoRows(lb.items[lb.index]);
        }
      } catch {
        // Ignore if closed or expired
      }
    }
  }

  function renderInfoRows(item) {
    dom.infoList.textContent = "";
    const rows = [
      [tr("Dateiname"), item.filename || "–"],
      [tr("Ordner"), item.folder_name || "–"],
      [tr("Datum"), formatDate(item.mtime)],
      [tr("Auflösung"), formatResolution(item.width, item.height)],
      [tr("Dateigröße"), formatBytes(item.size_bytes)],
      [tr("Format"), item.ext ? String(item.ext).replace(/^\./, "").toUpperCase() : "–"],
    ];
    for (const [label, value] of rows) {
      const row = el("div", "info-row");
      row.appendChild(el("dt", "", label));
      row.appendChild(el("dd", "", value));
      dom.infoList.appendChild(row);
    }
  }

  /* ========================================================================
     UI Event Bindings
     ======================================================================== */

  dom.btnBack.addEventListener("click", () => {
    window.history.back();
  });

  dom.btnOptions.addEventListener("click", () => {
    pushRoute({ modal: "options" });
  });

  dom.btnCloseOptions.addEventListener("click", () => {
    window.history.back();
  });

  dom.optionsBackdrop.addEventListener("click", (ev) => {
    if (ev.target === dom.optionsBackdrop) {
      window.history.back();
    }
  });

  dom.btnCloseInfo.addEventListener("click", () => {
    window.history.back();
  });

  dom.infoBackdrop.addEventListener("click", (ev) => {
    if (ev.target === dom.infoBackdrop) {
      window.history.back();
    }
  });

  dom.fabSlideshow.addEventListener("click", () => {
    pushRoute({ modal: "slideshow" });
  });

  // Bottom Navigation Tabs
  dom.bottomNav.addEventListener("click", (ev) => {
    const tabBtn = ev.target.closest(".nav-tab");
    if (!tabBtn) return;
    const nextTab = tabBtn.dataset.tab;
    if (!nextTab) return;

    const alreadyAtRootOfTab =
      state.tab === nextTab &&
      !state.folderId &&
      (state.collectionId === null || state.collectionId === undefined) &&
      !state.modal;

    if (alreadyAtRootOfTab) {
      dom.mainScroll.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    pushRoute({
      tab: nextTab,
      folderId: null,
      collectionId: null,
      collectionName: null,
      modal: null,
    });
  });

  // Search Input on "Alle" tab
  dom.searchInput.addEventListener("input", () => {
    const val = dom.searchInput.value.trim();
    dom.btnSearchClear.classList.toggle("hidden", val.length === 0);
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      if (searchQuery !== val) {
        searchQuery = val;
        if (state.tab === "all") {
          renderedViewKey = null;
          renderCurrentView({ restoreScroll: false });
        }
      }
    }, 260);
  });

  dom.btnSearchClear.addEventListener("click", () => {
    dom.searchInput.value = "";
    dom.btnSearchClear.classList.add("hidden");
    if (searchQuery !== "") {
      searchQuery = "";
      if (state.tab === "all") {
        renderedViewKey = null;
        renderCurrentView({ restoreScroll: false });
      }
    }
    dom.searchInput.focus();
  });

  // Lightbox Controls
  dom.btnLbClose.addEventListener("click", () => {
    window.history.back();
  });

  dom.btnLbInfo.addEventListener("click", () => {
    if (state.modal !== "info") {
      pushRoute({ modal: "info", lightboxIndex: lb.index });
    }
  });

  dom.btnLbSlideshowToggle.addEventListener("click", () => {
    if (lb.playing) {
      stopSlideshowPlayback();
    } else {
      startSlideshowPlayback();
    }
  });

  dom.btnSsPlayPause.addEventListener("click", () => {
    if (lb.playing) {
      stopSlideshowPlayback();
    } else {
      startSlideshowPlayback();
    }
  });

  dom.btnSsShuffle.addEventListener("click", () => {
    prefs.slideshowShuffle = !prefs.slideshowShuffle;
    savePrefs();
    updateSlideshowControlsUI();
    if (prefs.slideshowShuffle && lb.items.length > 2) {
      // Shuffle remaining items in place without interrupting current photo
      const current = lb.items[lb.index];
      const rest = lb.items.filter((_, idx) => idx !== lb.index);
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      lb.items = [current, ...rest];
      lb.index = 0;
      renderLightboxSlides();
    }
  });

  dom.btnSsInterval.addEventListener("click", () => {
    const idx = INTERVAL_STEPS.indexOf(prefs.slideshowInterval);
    prefs.slideshowInterval = INTERVAL_STEPS[(idx + 1) % INTERVAL_STEPS.length];
    savePrefs();
    updateSlideshowControlsUI();
    if (lb.playing) {
      restartSlideshowTimer();
    }
  });

  // Keyboard navigation (tablets / desktop preview)
  document.addEventListener("keydown", (ev) => {
    if (!lb.open) return;
    if (ev.key === "ArrowRight") {
      ev.preventDefault();
      stepLightbox(1, lb.playing);
    } else if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      stepLightbox(-1, lb.playing);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      window.history.back();
    } else if (ev.key === " ") {
      ev.preventDefault();
      if (lb.playing) stopSlideshowPlayback();
      else startSlideshowPlayback();
    }
  });

  dom.btnRetrySession.addEventListener("click", () => {
    window.location.reload();
  });

  /* ========================================================================
     Bootstrap
     ======================================================================== */

  async function init() {
    const initial = parseInitialHash();
    window.history.replaceState(initial, "", buildHash(initial));

    // Fetch gallery info in background (also immediately detects 401 session revoked)
    apiFetch("/api/mobile/info")
      .then((info) => {
        infoStats = info;
        if (state.tab === "folders" && !state.folderId && currentFolders.length > 0) {
          setHeader(
            tr("Ordner"),
            `${formatNumber(currentFolders.length)} ${tr("Ordner")} · ${formatNumber(info.total_images)} ${tr("Fotos")}`,
            false
          );
        }
      })
      .catch(() => {});

    await applyState(initial, { isPop: false });
  }

  init();
})();
