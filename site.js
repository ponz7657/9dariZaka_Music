/* =========================================================
   9dariZaka Music 共通JavaScript
   管理者向け目印:
   普段の楽曲追加では、このファイルを直接編集しなくて大丈夫です。
   music page1.text / music page2.text を更新したあと、AIに指示してJSONへ反映します。
   ========================================================= */

(() => {
  "use strict";

  const STORAGE_KEY = "9dariZakaMusicState";
  const COUNT_DELAY_MS = 15000;
  const decodedPath = decodeURIComponent(window.location.pathname);
  const isMusicPageFolder = decodedPath.includes("/music page/");
  const rootPrefix = isMusicPageFolder ? "../" : "";
  const pageName = document.body.dataset.page || "";

  const app = {
    songs: [],
    albums: [],
    lyrics: [],
    selectedTags: new Set(),
    tagMode: "or",
    rerender: null,
    countTimer: null,
    streamCache: {}
  };

  const defaultCoverSvg = encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">
      <rect width="600" height="600" fill="#10131a"/>
      <rect x="48" y="48" width="504" height="504" rx="24" fill="#151a25" stroke="#1f45d8" stroke-width="8"/>
      <text x="300" y="284" fill="#f3f5fb" font-family="Arial, sans-serif" font-size="54" font-weight="700" text-anchor="middle">9dariZaka</text>
      <text x="300" y="348" fill="#aeb6c7" font-family="Arial, sans-serif" font-size="44" font-weight="700" text-anchor="middle">Music</text>
    </svg>
  `);
  const defaultCover = `data:image/svg+xml;charset=UTF-8,${defaultCoverSvg}`;

  const noMusicCoverSvg = encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600">
      <rect width="600" height="600" fill="#1a1d24"/>
      <text x="300" y="320" fill="#aeb6c7" font-family="Arial, sans-serif" font-size="48" font-weight="700" text-anchor="middle">no music</text>
    </svg>
  `);
  const noMusicCover = `data:image/svg+xml;charset=UTF-8,${noMusicCoverSvg}`;

  const paths = {
    index: `${rootPrefix}index.json`,
    songs: `${rootPrefix}music page/songs.json`,
    lyrics: `${rootPrefix}music page/lyrics.json`,
    albums: `${rootPrefix}music page/album/albums.json`
  };

  const pageUrl = (path) => `${rootPrefix}${path}`;
  const songUrl = (id) => pageUrl(`song.html?id=${encodeURIComponent(id)}`);
  const albumUrl = (id) => pageUrl(`album.html?id=${encodeURIComponent(id)}`);

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function normalizeText(value) {
    return String(value ?? "").trim().toLocaleLowerCase("ja-JP");
  }

  function normalizeTag(value) {
    return normalizeText(value).replace(/\s+/g, " ");
  }

  function assetUrl(value) {
    const src = String(value ?? "").trim();
    if (!src) return defaultCover;
    if (/^(https?:|data:|blob:)/i.test(src)) return src;
    return `${rootPrefix}${src.replaceAll("\\", "/")}`;
  }

  function getState() {
    const fallback = {
      favoriteSongs: [],
      favoriteAlbums: [],
      playlists: [],
      history: [],
      playCounts: {},
      settings: {
        historyLimit: 100,
        volume: 0.7,
        playerMinimized: false
      },
      player: {
        songId: "",
        queue: [],
        pending: null,
        streamUrl: "",
        streamError: "",
        isLoadingStream: false
      }
    };

    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
      return {
        ...fallback,
        ...saved,
        favoriteSongs: Array.isArray(saved.favoriteSongs) ? saved.favoriteSongs : fallback.favoriteSongs,
        favoriteAlbums: Array.isArray(saved.favoriteAlbums) ? saved.favoriteAlbums : fallback.favoriteAlbums,
        playlists: Array.isArray(saved.playlists) ? saved.playlists : fallback.playlists,
        history: Array.isArray(saved.history) ? saved.history : fallback.history,
        playCounts: saved.playCounts && typeof saved.playCounts === "object" ? saved.playCounts : fallback.playCounts,
        settings: { ...fallback.settings, ...(saved.settings || {}) },
        player: { ...fallback.player, ...(saved.player || {}) }
      };
    } catch {
      return fallback;
    }
  }

  let state = getState();

  function normalizePlaylists() {
    let changed = false;
    state.playlists = state.playlists.map((playlist) => {
      const now = new Date().toISOString();
      const next = {
        id: String(playlist.id || `playlist-${Date.now()}`),
        name: String(playlist.name || "無題のプレイリスト"),
        songIds: Array.isArray(playlist.songIds) ? playlist.songIds.map(String) : [],
        coverImage: String(playlist.coverImage || ""),
        createdAt: String(playlist.createdAt || now),
        updatedAt: String(playlist.updatedAt || playlist.createdAt || now)
      };
      if (JSON.stringify(next) !== JSON.stringify(playlist)) changed = true;
      return next;
    });
    if (changed) saveState();
  }

  normalizePlaylists();

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  async function loadJson(path, fallback) {
    try {
      const response = await fetch(path, { cache: "no-cache" });
      if (!response.ok) throw new Error(`${response.status} ${path}`);
      return await response.json();
    } catch (error) {
      console.warn("JSONを読み込めませんでした:", path, error);
      return fallback;
    }
  }

  function normalizeData() {
    app.songs = app.songs.map((song) => ({
      id: String(song.id || ""),
      title: String(song.title || "曲が存在しません"),
      audiusUrl: String(song.audiusUrl || ""),
      audiusEmbed: getAudiusSrc(song.audiusEmbed || song.audiusUrl || ""),
      releaseDate: String(song.releaseDate || ""),
      addedDate: String(song.addedDate || ""),
      description: String(song.description || ""),
      tags: Array.isArray(song.tags) ? song.tags.map(String).filter(Boolean) : [],
      albumId: String(song.albumId || ""),
      youtubeUrl: String(song.youtubeUrl || ""),
      coverImage: String(song.coverImage || "")
    }));

    app.albums = app.albums.map((album) => ({
      id: String(album.id || ""),
      name: String(album.name || "アルバムが存在しません"),
      createdDate: String(album.createdDate || ""),
      updatedDate: String(album.updatedDate || ""),
      coverImage: String(album.coverImage || "")
    }));

    app.lyrics = app.lyrics.map((entry) => ({
      songId: String(entry.songId || ""),
      lyrics: String(entry.lyrics || "")
    }));
  }

  function songById(id) {
    return app.songs.find((song) => song.id === id) || null;
  }

  function albumById(id) {
    return app.albums.find((album) => album.id === id) || null;
  }

  function lyricsBySongId(id) {
    return app.lyrics.find((entry) => entry.songId === id)?.lyrics || "";
  }

  function songsByAlbumId(albumId) {
    return app.songs.filter((song) => song.albumId === albumId);
  }

  function getAudiusSrc(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    const iframeMatch = raw.match(/src=["']?([^"'\s>]+)/i);
    if (iframeMatch) return iframeMatch[1];
    if (raw.includes("/embed/")) return raw;
    return raw;
  }

  function withAutoplayParam(value) {
    if (!value) return "";
    try {
      const url = new URL(value);
      url.searchParams.set("autoplay", "true");
      url.searchParams.set("auto_play", "true");
      return url.toString();
    } catch {
      const mark = value.includes("?") ? "&" : "?";
      return `${value}${mark}autoplay=true&auto_play=true`;
    }
  }

  function formatDate(value) {
    if (!value) return "未設定";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString("ja-JP", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    });
  }

  function formatRelativeTime(value) {
    const date = new Date(value || "");
    if (Number.isNaN(date.getTime())) return "更新日未設定";
    const diffMs = Date.now() - date.getTime();
    const day = 24 * 60 * 60 * 1000;
    const days = Math.max(0, Math.floor(diffMs / day));
    if (days === 0) return "今日更新";
    const years = Math.floor(days / 365);
    const months = Math.floor((days % 365) / 30);
    const restDays = (days % 365) % 30;
    const parts = [];
    if (years) parts.push(`${years}年`);
    if (months) parts.push(`${months}か月`);
    if (!years && !months && restDays) parts.push(`${restDays}日`);
    return `${parts.join("")}前に更新`;
  }

  function touchPlaylist(playlist) {
    if (!playlist) return;
    playlist.updatedAt = new Date().toISOString();
  }

  function dateValue(value) {
    const time = new Date(value || "").getTime();
    return Number.isNaN(time) ? 0 : time;
  }

  function compareJapanese(a, b) {
    const rank = (value) => {
      const char = String(value || "").trim().charAt(0);
      if (/^[ぁ-ゖ]/.test(char)) return 0;
      if (/^[ァ-ヺー]/.test(char)) return 1;
      if (/^[一-龯]/.test(char)) return 2;
      if (/^[a-zA-Z0-9]/.test(char)) return 3;
      return 4;
    };
    const rankDiff = rank(a) - rank(b);
    if (rankDiff !== 0) return rankDiff;
    return String(a).localeCompare(String(b), "ja-JP", {
      numeric: true,
      sensitivity: "base"
    });
  }

  function sortSongs(songs, mode) {
    const list = [...songs];
    if (mode === "title") {
      return list.sort((a, b) => compareJapanese(a.title, b.title));
    }
    const key = mode === "releaseDate" ? "releaseDate" : "addedDate";
    return list.sort((a, b) => dateValue(b[key]) - dateValue(a[key]) || compareJapanese(a.title, b.title));
  }

  function sortAlbums(albums, mode) {
    const list = [...albums];
    if (mode === "name") {
      return list.sort((a, b) => compareJapanese(a.name, b.name));
    }
    const key = mode === "createdDate" ? "createdDate" : "updatedDate";
    return list.sort((a, b) => dateValue(b[key]) - dateValue(a[key]) || compareJapanese(a.name, b.name));
  }

  function tagStats(sourceSongs = app.songs) {
    const map = new Map();
    sourceSongs.forEach((song) => {
      const unique = new Set(song.tags.map(normalizeTag).filter(Boolean));
      unique.forEach((key) => {
        const original = song.tags.find((tag) => normalizeTag(tag) === key) || key;
        const item = map.get(key) || { key, label: original, count: 0 };
        item.count += 1;
        map.set(key, item);
      });
    });
    return [...map.values()].sort((a, b) => b.count - a.count || compareJapanese(a.label, b.label));
  }

  function topAlbumTags(albumId) {
    return tagStats(songsByAlbumId(albumId)).slice(0, 5);
  }

  function setToast(message) {
    const old = $(".toast");
    if (old) old.remove();
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.textContent = message;
    document.body.append(toast);
    setTimeout(() => toast.remove(), 2400);
  }

  function openModal(title, bodyHtml) {
    const root = $("#modalRoot");
    if (!root) return;
    root.innerHTML = `
      <div class="modal-backdrop" role="dialog" aria-modal="true">
        <div class="modal">
          <div class="modal__head">
            <h2>${escapeHtml(title)}</h2>
            <button class="icon-button" type="button" data-close-modal aria-label="閉じる">×</button>
          </div>
          <div class="modal__body">${bodyHtml}</div>
        </div>
      </div>
    `;
    root.onclick = (event) => {
      if (event.target.matches("[data-close-modal], .modal-backdrop")) closeModal();
    };
  }

  function closeModal() {
    const root = $("#modalRoot");
    if (root) root.innerHTML = "";
  }

  function openPlaylistRenameModal(playlist, callback) {
    const root = $("#modalRoot");
    if (!root) return;
    root.innerHTML = `
      <div class="modal-backdrop" role="dialog" aria-modal="true">
        <div class="modal">
          <div class="modal__head">
            <h2>プレイリスト名を変更</h2>
            <button class="icon-button" type="button" data-close-modal aria-label="閉じる">×</button>
          </div>
          <div class="modal__body">
            <p style="color: var(--muted); margin: 0 0 16px 0;">新しい名前を入力してください</p>
            <input id="playlistNameInput" type="text" value="${escapeHtml(playlist.name)}" placeholder="プレイリスト名" style="width: 100%; padding: 10px; border: 1px solid var(--line); border-radius: var(--radius); background: rgba(255,255,255,0.05); color: var(--text); font-family: inherit; font-size: 1rem; box-sizing: border-box;">
            <div style="display: flex; gap: 10px; margin-top: 20px;">
              <button class="button button--secondary" type="button" data-close-modal style="flex: 1;">キャンセル</button>
              <button class="button button--primary" type="button" id="confirmPlaylistName" style="flex: 1;">変更</button>
            </div>
          </div>
        </div>
      </div>
    `;
    const input = $("#playlistNameInput");
    const confirmBtn = $("#confirmPlaylistName");
    input?.focus();
    input?.select();
    const handleConfirm = () => {
      const newName = input?.value?.trim();
      if (newName) {
        playlist.name = newName;
        touchPlaylist(playlist);
        saveState();
        closeModal();
        callback();
      }
    };
    confirmBtn?.addEventListener("click", handleConfirm);
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") handleConfirm();
    });
    root.onclick = (event) => {
      if (event.target.matches("[data-close-modal], .modal-backdrop")) closeModal();
    };
  }

  function renderPlayer() {
    const root = $("#playerRoot");
    if (!root) return;
    const song = songById(state.player.songId);
    const hasSong = Boolean(state.player.songId);
    const isPlayerVisible = !state.settings.playerMinimized;
    
    document.body.classList.toggle("player-visible", isPlayerVisible);
    document.body.classList.toggle("has-mobile-player", window.matchMedia("(max-width: 900px)").matches && isPlayerVisible);

    const title = song ? song.title : "曲が選択されていません";
    const cover = song ? assetUrl(song.coverImage) : noMusicCover;
    const embed = song?.audiusEmbed ? withAutoplayParam(song.audiusEmbed) : "";
    const lyrics = song ? lyricsBySongId(song.id) : "";
    const album = song?.albumId ? albumById(song.albumId) : null;
    const tags = song?.tags?.length
      ? song.tags.map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join("")
      : `<span class="tag-pill">タグ未設定</span>`;
    const nextId = getNextQueueSongId();
    const nextSong = nextId ? songById(nextId) : null;
    root.innerHTML = `
      <button class="player__toggle" type="button" data-player-toggle aria-label="プレイヤーを開く/閉じる"></button>
      <aside class="player ${state.settings.playerMinimized ? "player--minimized" : ""}" aria-label="固定プレイヤー">
        <div class="player__top">
          <div class="player__hero">
            <div class="player__cover"><img src="${cover}" alt=""></div>
            <p class="player__title">${escapeHtml(title)}</p>
          </div>
        </div>
        <div class="player__scroll">
          ${song ? `
            <div class="player__meta">
              <div>${tags}</div>
              <div>公開日: ${escapeHtml(formatDate(song.releaseDate))}</div>
              <div>追加日: ${escapeHtml(formatDate(song.addedDate))}</div>
              <div>アルバム: ${album ? `<a href="${albumUrl(album.id)}">${escapeHtml(album.name)}</a>` : "未設定"}</div>
            </div>
            <div class="player__description">${escapeHtml(song.description || "説明文は未設定です。")}</div>
          ` : ""}
        </div>
        <div class="player__bottom">
          ${song ? `
            <div class="player__next-song">次の曲: ${nextSong ? escapeHtml(nextSong.title) : "未設定"}</div>
          ` : ""}
          <div class="player__controls">
            <button class="icon-button" type="button" data-player-prev aria-label="前へ">◀</button>
            <button class="icon-button" type="button" data-player-stop aria-label="停止">■</button>
            <button class="icon-button" type="button" data-player-next aria-label="次へ">▶</button>
          </div>
          <div class="player__volume">
            <span class="player__volume-label"></span>
            <input class="player__volume-slider" type="range" min="0" max="100" value="${Math.round(state.settings.volume * 100)}" aria-label="音量">
            <span class="player__volume-value">${Math.round(state.settings.volume * 100)}%</span>
          </div>
          ${song ? `
            <div class="inline-actions">
              <a class="button button--secondary" href="${songUrl(song.id)}">詳細</a>
              ${lyrics ? `<button class="button button--secondary" type="button" data-player-lyrics>歌詞表示</button>` : ""}
              ${song.audiusUrl ? `<a class="button button--ghost" href="${escapeHtml(song.audiusUrl)}" target="_blank" rel="noreferrer">Audiusで開く</a>` : ""}
            </div>
          ` : ""}
          ${state.player.streamUrl ? `
            <audio id="directAudioPlayer" controls preload="auto" src="${escapeHtml(state.player.streamUrl)}"></audio>
          ` : `
            <div class="player__status">
              ${state.player.isLoadingStream ? "Audiusの音声URLを取得中です。" : ""}
            </div>
          `}
          ${state.player.streamError ? `<div class="player__status">${escapeHtml(state.player.streamError)}</div>` : ""}
          ${!state.player.streamUrl && embed ? `<iframe src="${escapeHtml(embed)}" height="220" allow="autoplay; encrypted-media"></iframe>` : ""}
        </div>
      </aside>
    `;

    $("[data-player-prev]", root)?.addEventListener("click", playPrevious);
    $("[data-player-next]", root)?.addEventListener("click", playNext);
    $("[data-player-stop]", root)?.addEventListener("click", stopPlayback);
    $("[data-player-toggle]", root)?.addEventListener("click", () => {
      state.settings.playerMinimized = !state.settings.playerMinimized;
      saveState();
      const playerElement = $(".player", root);
      if (playerElement) {
        playerElement.classList.toggle("player--minimized", state.settings.playerMinimized);
      }
      // player-visible クラスを更新
      const isPlayerVisible = !state.settings.playerMinimized;
      document.body.classList.toggle("player-visible", isPlayerVisible);
      document.body.classList.toggle("has-mobile-player", window.matchMedia("(max-width: 900px)").matches && isPlayerVisible);
    });
    $("[data-player-lyrics]", root)?.addEventListener("click", () => {
      openModal("歌詞", `
        <div class="inline-actions"><button class="button button--secondary" type="button" id="copyLyrics">コピー</button></div>
        <pre class="lyrics-text">${escapeHtml(lyrics)}</pre>
      `);
      $("#copyLyrics")?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(lyrics);
          setToast("歌詞をコピーしました");
        } catch {
          setToast("コピーできませんでした");
        }
      });
    });

    const audio = $("#directAudioPlayer", root);
    if (audio) {
      audio.volume = state.settings.volume;
      audio.addEventListener("playing", () => markPlaybackStarted(state.player.songId));
      audio.addEventListener("ended", playNext);
    }
    
    const volumeSlider = $(".player__volume-slider", root);
    const volumeValue = $(".player__volume-value", root);
    if (volumeSlider && audio) {
      const updateVolume = (e) => {
        const volume = parseInt(e.target.value) / 100;
        state.settings.volume = volume;
        audio.volume = volume;
        if (volumeValue) volumeValue.textContent = `${e.target.value}%`;
        saveState();
      };
      // PC用：input イベント
      volumeSlider.addEventListener("input", updateVolume);
      // スマホ用：change イベント + タッチ中の連続更新
      volumeSlider.addEventListener("change", updateVolume);
      volumeSlider.addEventListener("touchmove", updateVolume);
      volumeSlider.addEventListener("pointermove", updateVolume);
    }
  }

  function startPlayback(songId, queue = [], shouldAutoplay = false) {
    const song = songById(songId);
    clearTimeout(app.countTimer);
    state.player.songId = songId;
    state.player.queue = Array.isArray(queue) && queue.length ? queue : app.songs.map((item) => item.id);
    state.player.pending = null;
    state.player.streamUrl = "";
    state.player.streamError = "";
    state.player.isLoadingStream = Boolean(song?.audiusUrl);
    state.player.shouldAutoplay = shouldAutoplay;
    if (song) addHistory(songId);
    saveState();
    renderPlayer();
    
    // カードボタン属性の変更は app.rerender() で自動的に処理される
    // renderSongCard() が state.player.songId を参照して、
    // 再生中の曲には data-stop-song を、それ以外には data-play-song を付与する
    
    if (song) resolveAndLoadStream(song);
    if (app.rerender) app.rerender();
  }

  function stopPlayback() {
    // 実際に音声を停止（renderPlayer前に行う）
    const audio = $("#directAudioPlayer");
    if (audio) {
      audio.pause();
      audio.currentTime = 0;
    }
    
    // 曲のIDは保持（曲を選択した状態のまま再生だけ停止）
    const song = songById(state.player.songId);
    state.player.pending = null;
    state.player.isLoadingStream = false;
    state.player.streamError = "";
    state.player.shouldAutoplay = false;  // 自動再生フラグをクリア（重要！）
    
    saveState();
    clearTimeout(app.countTimer);
    
    // 次の再生に備えて、即座にAudius URLを事前取得（streamUrlが空にならないようにする）
    if (song && song.audiusUrl) {
      resolveAndLoadStream(song);
    } else {
      renderPlayer();
    }
    
    // カードを再生成して、ボタンのイベントハンドラを更新
    if (app.rerender) app.rerender();
  }

  function resumeCurrentPlayback() {
    const audio = $("#directAudioPlayer");
    if (audio) {
      audio.play().catch(() => {
        setToast("ブラウザが自動再生を止めました。音声プレイヤーの再生ボタンを押してください。");
      });
      return;
    }
    if (state.player.songId) startPlayback(state.player.songId, state.player.queue);
  }

  function getNextQueueSongId() {
    const queue = state.player.queue?.length ? state.player.queue : app.songs.map((song) => song.id);
    if (!queue.length || !state.player.songId) return "";
    const index = Math.max(0, queue.indexOf(state.player.songId));
    return queue[(index + 1) % queue.length] || "";
  }

  function playPrevious() {
    const queue = state.player.queue?.length ? state.player.queue : app.songs.map((song) => song.id);
    const index = Math.max(0, queue.indexOf(state.player.songId));
    const nextId = queue[(index - 1 + queue.length) % queue.length];
    if (nextId) startPlayback(nextId, queue);
  }

  function playNext() {
    const queue = state.player.queue?.length ? state.player.queue : app.songs.map((song) => song.id);
    const index = Math.max(0, queue.indexOf(state.player.songId));
    const nextId = queue[(index + 1) % queue.length];
    if (nextId) startPlayback(nextId, queue, true);
  }

  function markPlaybackStarted(songId) {
    if (!songId || state.player.pending?.songId === songId) return;
    state.player.pending = {
      songId,
      startedAt: Date.now(),
      token: `${songId}-${Date.now()}-${Math.random().toString(16).slice(2)}`
    };
    saveState();
    scheduleCountCheck();
  }

  async function resolveAndLoadStream(song) {
    try {
      const streamUrl = await getAudiusStreamUrl(song);
      if (state.player.songId !== song.id) return;
      state.player.streamUrl = streamUrl;
      state.player.streamError = "";
      state.player.isLoadingStream = false;
      saveState();
      renderPlayer();
      if (state.player.shouldAutoplay) {
        const audio = $("#directAudioPlayer");
        if (audio) {
          audio.play().catch(() => {
            setToast("ブラウザが自動再生を止めました。音声プレイヤーの再生ボタンを押してください。");
          });
        }
      }
    } catch (error) {
      if (state.player.songId !== song.id) return;
      state.player.streamUrl = "";
      state.player.streamError = "自動再生用の音声URLを取得できませんでした。下のAudius埋め込みで再生してください。";
      state.player.isLoadingStream = false;
      saveState();
      renderPlayer();
      console.warn("Audius stream load failed:", error);
    }
  }

  async function getAudiusStreamUrl(song) {
    if (app.streamCache[song.id]) return app.streamCache[song.id];
    if (!song.audiusUrl) throw new Error("audiusUrl is empty");

    const apiBases = [
      "https://discoveryprovider.audius.co/v1",
      "https://api.audius.co/v1"
    ];

    let lastError = null;
    for (const base of apiBases) {
      try {
        const trackId = await resolveAudiusTrackId(base, song.audiusUrl);
        const streamUrl = await fetchAudiusStreamUrl(base, trackId);
        app.streamCache[song.id] = streamUrl;
        return streamUrl;
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError || new Error("Audius stream URL was not found");
  }

  async function resolveAudiusTrackId(base, audiusUrl) {
    const resolveUrl = `${base}/resolve?url=${encodeURIComponent(audiusUrl)}&app_name=9dariZakaMusic`;
    const response = await fetch(resolveUrl, { cache: "no-cache" });
    if (!response.ok) throw new Error(`resolve failed: ${response.status}`);
    const json = await response.json();
    const data = json.data || json;
    const trackId = data.id || data.track_id || data.trackId;
    if (!trackId) throw new Error("track id missing");
    return trackId;
  }

  async function fetchAudiusStreamUrl(base, trackId) {
    const streamApiUrl = `${base}/tracks/${encodeURIComponent(trackId)}/stream?app_name=9dariZakaMusic&no_redirect=true`;
    const response = await fetch(streamApiUrl, { cache: "no-cache" });
    if (!response.ok) throw new Error(`stream failed: ${response.status}`);

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const json = await response.json();
      const data = json.data || json;
      if (typeof data === "string") return data;
      if (typeof data.url === "string") return data.url;
    }

    if (response.url) return response.url;
    throw new Error("stream URL missing");
  }

  function scheduleCountCheck() {
    clearTimeout(app.countTimer);
    const pending = state.player.pending;
    if (!pending?.songId) return;
    const elapsed = Date.now() - Number(pending.startedAt || 0);
    const wait = Math.max(0, COUNT_DELAY_MS - elapsed);
    app.countTimer = setTimeout(() => {
      const current = state.player.pending;
      if (!current || current.token !== pending.token || state.player.songId !== pending.songId) return;
      state.playCounts[pending.songId] = Number(state.playCounts[pending.songId] || 0) + 1;
      state.player.pending = null;
      saveState();
      if (pageName === "history" && app.rerender) app.rerender();
    }, wait);
  }

  function addHistory(songId) {
    const limit = Math.max(1, Number(state.settings.historyLimit || 100));
    state.history.unshift({
      songId,
      playedAt: new Date().toISOString()
    });
    state.history = state.history.slice(0, limit);
  }

  function toggleFavoriteSong(songId) {
    const exists = state.favoriteSongs.includes(songId);
    state.favoriteSongs = exists
      ? state.favoriteSongs.filter((id) => id !== songId)
      : [...state.favoriteSongs, songId];
    saveState();
    if (app.rerender) app.rerender();
  }

  function toggleFavoriteAlbum(albumId) {
    const exists = state.favoriteAlbums.includes(albumId);
    state.favoriteAlbums = exists
      ? state.favoriteAlbums.filter((id) => id !== albumId)
      : [...state.favoriteAlbums, albumId];
    saveState();
    if (app.rerender) app.rerender();
  }

  function createPlaylist(name) {
    const clean = String(name || "").trim();
    if (!clean) return null;
    const now = new Date().toISOString();
    const playlist = {
      id: `playlist-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: clean,
      songIds: [],
      coverImage: "",
      createdAt: now,
      updatedAt: now
    };
    state.playlists.push(playlist);
    saveState();
    return playlist;
  }

  function addSongToPlaylist(playlistId, songId) {
    const playlist = state.playlists.find((item) => item.id === playlistId);
    if (!playlist) return;
    if (!playlist.songIds.includes(songId)) {
      playlist.songIds.push(songId);
      touchPlaylist(playlist);
    }
    saveState();
    setToast("プレイリストに追加しました");
    if (app.rerender) app.rerender();
  }

  function renderSongCard(song, queueIds) {
    const favorite = state.favoriteSongs.includes(song.id);
    // 再生中：songIdが一致していてかつ自動再生フラグが立っている
    const isPlaying = state.player.songId === song.id && state.player.shouldAutoplay === true;
    const tags = song.tags.slice(0, 5).map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join("");
    return `
      <article class="song-card">
        <div class="song-card__cover" data-play-cover-song="${escapeHtml(song.id)}" style="cursor: pointer;">
          <img src="${assetUrl(song.coverImage)}" alt="">
        </div>
        <div>
          <h3><a href="${songUrl(song.id)}">${escapeHtml(song.title)}</a></h3>
          <p>${escapeHtml(song.description || "説明文は未設定です。")}</p>
        </div>
        <div class="tag-row">${tags}</div>
        <div class="card-actions">
          ${isPlaying ? `<button class="button button--primary" type="button" data-stop-song="${escapeHtml(song.id)}"></button>` : `<button class="button button--primary" type="button" data-play-song="${escapeHtml(song.id)}"></button>`}
          <a class="button button--secondary" href="${songUrl(song.id)}" data-detail-button></a>
          <button class="icon-button" type="button" data-favorite-song="${escapeHtml(song.id)}" aria-label="お気に入り">${favorite ? "♥" : "♡"}</button>
          <button class="icon-button" type="button" data-add-playlist="${escapeHtml(song.id)}" aria-label="プレイリストに追加">＋</button>
        </div>
      </article>
    `;
  }

  function bindSongCardActions(root, queueIds) {
    // 古いイベントリスナーを削除するため、要素をクローンして置き換える
    const playButtons = $$("[data-play-song]", root);
    playButtons.forEach((button) => {
      const newButton = button.cloneNode(true);
      button.parentNode.replaceChild(newButton, button);
    });
    
    const stopButtons = $$("[data-stop-song]", root);
    stopButtons.forEach((button) => {
      const newButton = button.cloneNode(true);
      button.parentNode.replaceChild(newButton, button);
    });
    
    const coverButtons = $$("[data-play-cover-song]", root);
    coverButtons.forEach((button) => {
      const newButton = button.cloneNode(true);
      button.parentNode.replaceChild(newButton, button);
    });

    // 新しいリスナーを登録
    $$("[data-play-song]", root).forEach((button) => {
      button.addEventListener("click", () => {
        const songId = button.dataset.playSong;
        startPlayback(songId, queueIds, true);
      });
    });
    $$("[data-stop-song]", root).forEach((button) => {
      button.addEventListener("click", () => {
        stopPlayback();
      });
    });
    $$("[data-play-cover-song]", root).forEach((div) => {
      div.addEventListener("click", () => {
        const songId = div.dataset.playCoverSong;
        startPlayback(songId, queueIds, true);
      });
    });
    $$("[data-favorite-song]", root).forEach((button) => {
      button.addEventListener("click", () => toggleFavoriteSong(button.dataset.favoriteSong));
    });
    $$("[data-add-playlist]", root).forEach((button) => {
      button.addEventListener("click", () => openPlaylistPicker(button.dataset.addPlaylist));
    });
  }

  function renderSongGrid(container, songs) {
    const queueIds = songs.map((song) => song.id);
    if (!songs.length) {
      container.innerHTML = `<div class="empty-message">該当する曲はありません</div>`;
      return;
    }
    container.innerHTML = songs.map((song) => renderSongCard(song, queueIds)).join("");
    bindSongCardActions(container, queueIds);
    // ホイール操作では説明文をスクロールさせず、スクロール値を復元
    $$(".song-card p", container).forEach((descriptionEl) => {
      descriptionEl.addEventListener("wheel", (e) => {
        const beforeScrollTop = descriptionEl.scrollTop;
        requestAnimationFrame(() => {
          descriptionEl.scrollTop = beforeScrollTop;
        });
      });
    });
    $$(".song-card h3", container).forEach((titleEl) => {
      if (titleEl.scrollWidth > titleEl.clientWidth) {
        titleEl.classList.add("is-overflow");
      }
    });
  }

  function renderAlbumCard(album) {const favorite=state.favoriteAlbums.includes(album.id);const tags=topAlbumTags(album.id).map((tag)=>`<span class="tag-pill">${escapeHtml(tag.label)}</span>`).join("");return `<article class="album-card"><a class="album-card__cover" href="${albumUrl(album.id)}" aria-label="${escapeHtml(album.name)}の詳細へ"><img src="${assetUrl(album.coverImage)}" alt=""></a><div><h3><a href="${albumUrl(album.id)}">${escapeHtml(album.name)}</a></h3><p>更新日 ${escapeHtml(formatDate(album.updatedDate))}</p></div><div class="tag-row">${tags}</div><div class="card-actions"><a class="button button--secondary" href="${albumUrl(album.id)}">詳細</a><button class="icon-button" type="button" data-favorite-album="${escapeHtml(album.id)}" aria-label="アルバムお気に入り">${favorite?"♥":"♡"}</button></div></article>`;}

  function bindAlbumActions(root) {
    $$("[data-favorite-album]", root).forEach((button) => {
      button.addEventListener("click", () => toggleFavoriteAlbum(button.dataset.favoriteAlbum));
    });
  }

  function collectFreeTexts(data) {
    return Object.keys(data)
      .map((key) => {
        const match = key.match(/^freeText(-?\d+)$/);
        if (!match) return null;
        const text = String(data[key] || "").trim();
        if (!text) return null;
        return {
          number: Number(match[1]),
          text
        };
      })
      .filter(Boolean)
      .sort((a, b) => b.number - a.number);
  }

  function openFreeNotesPhoneModal(notes) {
    const root = $("#modalRoot");
    if (!root) return;
    const pageSize = 15;
    let page = 0;

    function maxPage() {
      if (!notes.length) return 0;
      const fullPages = Math.ceil(notes.length / pageSize);
      return notes.length % pageSize === 0 ? fullPages : fullPages - 1;
    }

    function pageItems() {
      const start = page * pageSize;
      return notes.slice(start, start + pageSize);
    }

    function renderScreen() {
      const screen = $(".phone-modal__screen", root);
      const pageLabel = $(".phone-modal__page", root);
      if (!screen) return;
      const items = pageItems();
      const cards = items.map((note) => `
        <article class="phone-note-card">
          <span class="phone-note-card__number">9dariZaka</span>
          <p>${escapeHtml(note.text)}</p>
        </article>
      `);

      if (items.length < pageSize) {
        cards.push(`
          <article class="phone-note-card phone-note-card--end">
            <p>もう投稿はありません。ｳﾜｰ！</p>
          </article>
        `);
      }

      while (cards.length < pageSize) {
        cards.push(`<article class="phone-note-card phone-note-card--blank" aria-hidden="true"></article>`);
      }

      screen.innerHTML = cards.join("");
      screen.scrollTop = 0;
      if (pageLabel) pageLabel.textContent = `${page + 1} / ${Math.max(1, maxPage() + 1)}`;
    }

    function shakePhone() {
      const phone = $(".phone-modal__device", root);
      if (!phone) return;
      phone.classList.remove("is-shaking");
      void phone.offsetWidth;
      phone.classList.add("is-shaking");
    }

    root.innerHTML = `
      <div class="phone-modal-backdrop" role="dialog" aria-modal="true" aria-label="noteをすべて見る">
        <div class="phone-modal__device">
          <button class="phone-side-button phone-side-button--volume phone-side-button--up" type="button" data-phone-newer aria-label="新しいnoteへ戻る"></button>
          <button class="phone-side-button phone-side-button--volume phone-side-button--down" type="button" data-phone-older aria-label="古いnoteへ進む"></button>
          <button class="phone-side-button phone-side-button--power" type="button" data-phone-close aria-label="閉じる"></button>
          <div class="phone-modal__body">
            <div class="phone-modal__camera" aria-hidden="true"></div>
            <div class="phone-modal__header">
              <span>Free notes</span>
              <span class="phone-modal__page"></span>
            </div>
            <div class="phone-modal__screen"></div>
            <button class="phone-modal__close" type="button" data-phone-close aria-label="閉じる">×</button>
          </div>
        </div>
      </div>
    `;

    $$("[data-phone-close]", root).forEach((button) => {
      button.addEventListener("click", closeModal);
    });
    $("[data-phone-older]", root)?.addEventListener("click", () => {
      if (page < maxPage()) {
        page += 1;
        renderScreen();
      }
    });
    $("[data-phone-newer]", root)?.addEventListener("click", () => {
      if (page > 0) {
        page -= 1;
        renderScreen();
      } else {
        shakePhone();
      }
    });

    /* 【Free Notes: ドラッグスクロール実装】 */
    const screen = $(".phone-modal__screen", root);
    if (screen) {
      let isMouseDown = false;
      let mouseDownY = 0;
      let scrollTopOnMouseDown = 0;

      screen.addEventListener("mousedown", (e) => {
        isMouseDown = true;
        mouseDownY = e.clientY;
        scrollTopOnMouseDown = screen.scrollTop;
        screen.style.cursor = "grabbing";
      });

      screen.addEventListener("mousemove", (e) => {
        if (!isMouseDown) return;
        const diff = e.clientY - mouseDownY;
        screen.scrollTop = scrollTopOnMouseDown - diff;
      });

      screen.addEventListener("mouseup", () => {
        isMouseDown = false;
        screen.style.cursor = "grab";
      });

      screen.addEventListener("mouseleave", () => {
        isMouseDown = false;
        screen.style.cursor = "default";
      });

      // 初期カーソル状態
      screen.style.cursor = "grab";
    }

    renderScreen();
  }

  function renderPlaylistCover(playlist) {
    if (playlist.coverImage) {
      return `
        <div class="playlist-cover playlist-cover--custom">
          <img src="${assetUrl(playlist.coverImage)}" alt="">
        </div>
      `;
    }

    const cells = playlist.songIds.slice(0, 4).map((songId) => {
      const song = songById(songId);
      const cover = song ? assetUrl(song.coverImage) : defaultCover;
      return `<div class="playlist-cover__cell"><img src="${cover}" alt=""></div>`;
    });
    while (cells.length < 4) {
      cells.push(`<div class="playlist-cover__cell playlist-cover__cell--empty"></div>`);
    }

    return `
      <div class="playlist-cover playlist-cover--grid">
        ${cells.join("")}
      </div>
    `;
  }

  function openPlaylistPicker(songId) {
    const song = songById(songId);
    if (!song) return;
    const playlists = state.playlists.map((playlist) => `
      <button class="button button--secondary" type="button" data-picker-playlist="${escapeHtml(playlist.id)}">
        ${escapeHtml(playlist.name)}
      </button>
    `).join("");
    openModal("プレイリストに追加", `
      <div class="playlist-panel">
        <p class="muted">${escapeHtml(song.title)}</p>
        <div class="inline-actions">${playlists || `<p class="muted">プレイリストはまだありません。</p>`}</div>
        <label>
          新しいプレイリスト名
          <input id="newPlaylistName" type="text" placeholder="名前を入力">
        </label>
        <button class="button button--primary" type="button" id="createPlaylistFromPicker">作成して追加</button>
      </div>
    `);
    $$("[data-picker-playlist]").forEach((button) => {
      button.addEventListener("click", () => {
        addSongToPlaylist(button.dataset.pickerPlaylist, songId);
        closeModal();
      });
    });
    $("#createPlaylistFromPicker")?.addEventListener("click", () => {
      const playlist = createPlaylist($("#newPlaylistName")?.value || "");
      if (playlist) {
        addSongToPlaylist(playlist.id, songId);
        closeModal();
      }
    });
  }

  function openPlaylistCoverEditor(playlistId, afterSave) {
    const playlist = state.playlists.find((item) => item.id === playlistId);
    if (!playlist) return;

    openModal("プレイリスト画像", `
      <div class="cover-editor">
        <label>
          画像を選択
          <input id="playlistCoverInput" type="file" accept="image/*">
        </label>
        <div class="cover-editor__canvas-wrap">
          <canvas id="playlistCoverCanvas" width="640" height="640" aria-label="プレイリスト画像の切り抜きプレビュー"></canvas>
        </div>
        <div class="cover-editor__controls">
          <label>
            拡大
            <input id="coverZoom" type="range" min="1" max="3" step="0.01" value="1">
          </label>
          <label>
            横移動
            <input id="coverOffsetX" type="range" min="-100" max="100" step="1" value="0">
          </label>
          <label>
            縦移動
            <input id="coverOffsetY" type="range" min="-100" max="100" step="1" value="0">
          </label>
        </div>
        <div class="inline-actions">
          <button class="button button--primary" type="button" id="savePlaylistCover">決定</button>
          <button class="button button--ghost" type="button" id="clearPlaylistCover">画像を削除</button>
        </div>
      </div>
    `);

    const canvas = $("#playlistCoverCanvas");
    const context = canvas?.getContext("2d");
    const fileInput = $("#playlistCoverInput");
    const zoomInput = $("#coverZoom");
    const offsetXInput = $("#coverOffsetX");
    const offsetYInput = $("#coverOffsetY");
    const image = new Image();
    let hasImage = false;

    function drawPlaceholder() {
      context.fillStyle = "#11141b";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = "#2a3040";
      context.lineWidth = 8;
      context.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
    }

    function draw() {
      if (!context) return;
      drawPlaceholder();
      if (!hasImage) return;
      const zoom = Number(zoomInput.value || 1);
      const offsetX = (Number(offsetXInput.value || 0) / 100) * canvas.width * 0.42;
      const offsetY = (Number(offsetYInput.value || 0) / 100) * canvas.height * 0.42;
      const baseScale = Math.max(canvas.width / image.width, canvas.height / image.height);
      const scale = baseScale * zoom;
      const width = image.width * scale;
      const height = image.height * scale;
      const x = (canvas.width - width) / 2 + offsetX;
      const y = (canvas.height - height) / 2 + offsetY;
      context.drawImage(image, x, y, width, height);
    }

    function loadImage(src) {
      image.onload = () => {
        hasImage = true;
        zoomInput.value = "1";
        offsetXInput.value = "0";
        offsetYInput.value = "0";
        draw();
      };
      image.src = src;
    }

    fileInput?.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => loadImage(String(reader.result || ""));
      reader.readAsDataURL(file);
    });

    [zoomInput, offsetXInput, offsetYInput].forEach((input) => {
      input?.addEventListener("input", draw);
    });

    $("#savePlaylistCover")?.addEventListener("click", () => {
      if (!hasImage) {
        setToast("画像を選択してください");
        return;
      }
      playlist.coverImage = canvas.toDataURL("image/jpeg", 0.84);
      touchPlaylist(playlist);
      saveState();
      closeModal();
      if (afterSave) afterSave();
    });

    $("#clearPlaylistCover")?.addEventListener("click", () => {
      playlist.coverImage = "";
      touchPlaylist(playlist);
      saveState();
      closeModal();
      if (afterSave) afterSave();
    });

    draw();
    if (playlist.coverImage.startsWith("data:")) loadImage(playlist.coverImage);
  }

  async function initHome() {
    const data = await loadJson(paths.index, {});
    $("#heroTitle").textContent = data.heroTitle || "9dariZaka Music";
    $("#heroText").textContent = data.heroText || "";
    $("#heroArea").style.backgroundImage = `url("${assetUrl(data.heroImage)}")`;

    const notes = collectFreeTexts(data);
    const latestNotes = notes.slice(0, 3);
    $("#freeTexts").innerHTML = latestNotes.map((note) => `
      <article class="note-card">
        ${escapeHtml(note.text)}
      </article>
    `).join("");
    const freeTextSection = $("#freeTexts")?.closest(".section");
    $(".note-more-actions", freeTextSection)?.remove();
    if (notes.length > 3 && freeTextSection) {
      freeTextSection.insertAdjacentHTML("beforeend", `
        <div class="section-actions note-more-actions">
          <button class="button button--secondary button--large-view-all" type="button" id="openAllNotes">自由帳を観察</button>
        </div>
      `);
      $("#openAllNotes")?.addEventListener("click", () => openFreeNotesPhoneModal(notes));
    }

    const images = [data.freeImage1, data.freeImage2, data.freeImage3].filter(Boolean);
    $("#freeImages").innerHTML = images.map((image) => `
      <figure class="gallery-card"><img src="${assetUrl(image)}" alt=""></figure>
    `).join("");

    const links = Array.isArray(data.links) ? data.links : [];
    $("#homeLinks").innerHTML = links.map((link, index) => `
      <a class="link-card ${index === 0 ? "link-card--large" : ""}" href="${escapeHtml(link.url)}" target="_blank" rel="noreferrer">
        ${escapeHtml(link.title)}
      </a>
    `).join("");

    const latestContainer = $("#latestSongs");
    
    function renderLatest() {
      const latest = sortSongs(app.songs, "addedDate").slice(0, 10);
      renderSongGrid(latestContainer, latest);
    }
    
    renderLatest();
    app.rerender = renderLatest;
    setupRailButtons();
  }

  function setupRailButtons() {
    $$("[data-scroll-target]").forEach((button) => {
      button.addEventListener("click", () => {
        const target = document.getElementById(button.dataset.scrollTarget);
        const direction = Number(button.dataset.scrollDirection || 1);
        target?.scrollBy({ left: direction * 320, behavior: "smooth" });
      });
    });
  }

  function initSongsPage() {
    const titleInput = $("#songTitleSearch");
    const lyricsInput = $("#lyricsSearch");
    const sortSelect = $("#songSort");
    const summary = $("#songResultSummary");
    const grid = $("#songGrid");

    function renderTags() {
      const tags = tagStats();
      $("#tagList").innerHTML = tags.map((tag) => `
        <button class="tag-pill ${app.selectedTags.has(tag.key) ? "is-active" : ""}" type="button" data-tag-key="${escapeHtml(tag.key)}">
          ${escapeHtml(tag.label)} (${tag.count})
        </button>
      `).join("");
      $$("[data-tag-key]").forEach((button) => {
        button.addEventListener("click", () => {
          const key = button.dataset.tagKey;
          if (app.selectedTags.has(key)) app.selectedTags.delete(key);
          else app.selectedTags.add(key);
          render();
        });
      });
    }

    function render() {
      const titleQuery = normalizeText(titleInput.value);
      const lyricsQuery = normalizeText(lyricsInput.value);
      const selectedTags = [...app.selectedTags];
      const filtered = app.songs.filter((song) => {
        const titleMatch = !titleQuery || normalizeText(song.title).includes(titleQuery);
        const lyricsMatch = !lyricsQuery || normalizeText(lyricsBySongId(song.id)).includes(lyricsQuery);
        const songTags = song.tags.map(normalizeTag);
        const tagMatch = !selectedTags.length || (
          app.tagMode === "and"
            ? selectedTags.every((tag) => songTags.includes(tag))
            : selectedTags.some((tag) => songTags.includes(tag))
        );
        return titleMatch && lyricsMatch && tagMatch;
      });
      const sorted = sortSongs(filtered, sortSelect.value);
      summary.textContent = `${sorted.length}曲を表示中`;
      renderTags();
      renderSongGrid(grid, sorted);
    }

    app.rerender = render;
    [titleInput, lyricsInput, sortSelect].forEach((element) => element.addEventListener("input", render));
    $$("[data-tag-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        app.tagMode = button.dataset.tagMode;
        $$("[data-tag-mode]").forEach((item) => item.classList.toggle("is-active", item === button));
        render();
      });
    });
    $("#clearTagsButton")?.addEventListener("click", () => {
      app.selectedTags.clear();
      render();
    });
    render();
  }

  function initSongDetail() {
    const id = new URLSearchParams(window.location.search).get("id") || "";
    const song = songById(id);
    const target = $("#songDetail");
    if (!song) {
      target.innerHTML = `<div class="missing-card"><p>曲が存在しません</p><p class="muted">${escapeHtml(id)}</p></div>`;
      return;
    }
    const album = albumById(song.albumId);
    const related = app.songs
      .filter((item) => item.id !== song.id)
      .map((item) => {
        const score = item.tags.filter((tag) => song.tags.map(normalizeTag).includes(normalizeTag(tag))).length;
        return { item, score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map(({ item }) => item);
    const lyrics = lyricsBySongId(song.id);

    target.innerHTML = `<div class="detail-main"><div class="cover-frame"><img src="${assetUrl(song.coverImage)}" alt=""></div><div class="detail-copy"><p class="eyebrow">Song detail</p><h1>${escapeHtml(song.title)}</h1><p>${escapeHtml(song.description)}</p><div class="tag-row">${song.tags.map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join("")}</div><div class="inline-actions"><button class="button button--primary" type="button" data-play-song="${escapeHtml(song.id)}"> 再生</button><button class="icon-button" type="button" data-favorite-song="${escapeHtml(song.id)}" aria-label="お気に入り">${state.favoriteSongs.includes(song.id) ? "♥" : "♡"}</button><button class="icon-button" type="button" data-add-playlist="${escapeHtml(song.id)}" aria-label="プレイリストに追加">＋</button>${lyrics ? `<button class="button button--secondary" type="button" id="lyricsButton">歌詞表示</button>` : ""}${song.youtubeUrl ? `<a class="button button--ghost" href="${escapeHtml(song.youtubeUrl)}" target="_blank" rel="noreferrer">YouTube</a>` : ""}</div></div></div><div class="detail-meta"><div class="meta-box"><strong>公開日</strong>${escapeHtml(formatDate(song.releaseDate))}</div><div class="meta-box"><strong>サイト追加日</strong>${escapeHtml(formatDate(song.addedDate))}</div><div class="meta-box"><strong>アルバム</strong>${album ? `<a href="${albumUrl(album.id)}">${escapeHtml(album.name)}</a>` : "未設定"}</div><div class="meta-box"><strong>曲ID</strong>${escapeHtml(song.id)}</div></div>${song.audiusEmbed ? `<div class="embed-box"><iframe src="${escapeHtml(song.audiusEmbed)}" allow="encrypted-media"></iframe></div>` : ""}<section><div class="section-heading"><p class="eyebrow">Related</p><h2>関連曲</h2></div><div class="related-grid" id="relatedSongs"></div></section>`;
    bindSongCardActions(target, [song.id]);
    $("#lyricsButton")?.addEventListener("click", () => {
      openModal("歌詞", `
        <div class="inline-actions"><button class="button button--secondary" type="button" id="copyLyrics">コピー</button></div>
        <pre class="lyrics-text">${escapeHtml(lyrics)}</pre>
      `);
      $("#copyLyrics")?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(lyrics);
          setToast("歌詞をコピーしました");
        } catch {
          setToast("コピーできませんでした");
        }
      });
    });
    renderSongGrid($("#relatedSongs"), related);
  }

  function initAlbumsPage() {
    const search = $("#albumSearch");
    const sort = $("#albumSort");
    const grid = $("#albumGrid");

    function render() {
      const query = normalizeText(search.value);
      const albums = sortAlbums(app.albums.filter((album) => !query || normalizeText(album.name).includes(query)), sort.value);
      grid.innerHTML = albums.length
        ? albums.map(renderAlbumCard).join("")
        : `<div class="empty-message">該当するアルバムはありません</div>`;
      bindAlbumActions(grid);
      $$(".album-card h3", grid).forEach((titleEl) => {
        if (titleEl.scrollWidth > titleEl.clientWidth) {
          titleEl.classList.add("is-overflow");
        }
      });
    }

    app.rerender = render;
    [search, sort].forEach((element) => element.addEventListener("input", render));
    render();
  }

  function initAlbumDetail() {
    const id = new URLSearchParams(window.location.search).get("id") || "";
    const album = albumById(id);
    const target = $("#albumDetail");
    if (!album) {
      target.innerHTML = `<div class="missing-card"><p>アルバムが存在しません</p><p class="muted">${escapeHtml(id)}</p></div>`;
      return;
    }
    const albumSongs = sortSongs(songsByAlbumId(album.id), "releaseDate");
    const tags = topAlbumTags(album.id);
    target.innerHTML = `<div class="detail-main"><div class="cover-frame"><img src="${assetUrl(album.coverImage)}" alt=""></div><div class="detail-copy"><p class="eyebrow">Album detail</p><h1>${escapeHtml(album.name)}</h1><div class="tag-row">${tags.map((tag) => `<span class="tag-pill">${escapeHtml(tag.label)}</span>`).join("")}</div><div class="inline-actions"><button class="icon-button" type="button" data-favorite-album="${escapeHtml(album.id)}" aria-label="アルバムお気に入り">${state.favoriteAlbums.includes(album.id) ? "♥" : "♡"}</button></div></div></div><div class="detail-meta"><div class="meta-box"><strong>作成日</strong>${escapeHtml(formatDate(album.createdDate))}</div><div class="meta-box"><strong>更新日</strong>${escapeHtml(formatDate(album.updatedDate))}</div><div class="meta-box"><strong>曲数</strong>${albumSongs.length}曲</div><div class="meta-box"><strong>アルバムID</strong>${escapeHtml(album.id)}</div>
      </div>
      <section>
        <div class="section-heading"><p class="eyebrow">Tracks</p><h2>曲一覧</h2></div>
        <div class="song-grid" id="albumSongs"></div>
      </section>
    `;
    bindAlbumActions(target);
    renderSongGrid($("#albumSongs"), albumSongs);
  }

  function initLibraryPage() {
    const content = $("#libraryContent");
    const tabs = $$("[data-library-tab]");
    const expandedPlaylists = new Set();

    function setTab(tab) {
      tabs.forEach((button) => button.classList.toggle("is-active", button.dataset.libraryTab === tab));
      if (tab === "playlists") renderPlaylists();
      else if (tab === "backup") renderBackup();
      else renderFavorites();
    }

    function renderFavorites() {
      const favoriteSongs = state.favoriteSongs.map((id) => songById(id) || { id, missing: true });
      const favoriteAlbums = state.favoriteAlbums.map((id) => albumById(id) || { id, missing: true });
      content.innerHTML = `
        <div class="playlist-panel">
          <h2>お気に入り曲</h2>
          <div class="song-grid" id="favoriteSongs"></div>
        </div>
        <div class="playlist-panel">
          <h2>お気に入りアルバム</h2>
          <div class="album-grid" id="favoriteAlbums"></div>
        </div>
      `;
      const songArea = $("#favoriteSongs");
      const realSongs = favoriteSongs.filter((song) => !song.missing);
      songArea.innerHTML = favoriteSongs.length
        ? [
          ...favoriteSongs.filter((song) => song.missing).map((song) => `<div class="missing-card"><p>曲が存在しません</p><p class="muted">${escapeHtml(song.id)}</p></div>`),
          ...realSongs.map((song) => renderSongCard(song, realSongs.map((item) => item.id)))
        ].join("")
        : `<div class="empty-message">お気に入り曲はありません</div>`;
      bindSongCardActions(songArea, realSongs.map((song) => song.id));
      $$(".song-card h3", songArea).forEach((titleEl) => {
        if (titleEl.scrollWidth > titleEl.clientWidth) {
          titleEl.classList.add("is-overflow");
        }
      });

      const albumArea = $("#favoriteAlbums");
      albumArea.innerHTML = favoriteAlbums.length
        ? favoriteAlbums.map((album) => album.missing
          ? `<div class="missing-card"><p>アルバムが存在しません</p><p class="muted">${escapeHtml(album.id)}</p></div>`
          : renderAlbumCard(album)
        ).join("")
        : `<div class="empty-message">お気に入りアルバムはありません</div>`;
      bindAlbumActions(albumArea);
      $$(".album-card h3", albumArea).forEach((titleEl) => {
        if (titleEl.scrollWidth > titleEl.clientWidth) {
          titleEl.classList.add("is-overflow");
        }
      });
    }

    function renderPlaylists() {
      content.innerHTML = `
        <div class="tool-panel">
          <label>
            新規プレイリスト
            <input id="playlistName" type="text" placeholder="名前を入力">
          </label>
          <button class="button button--primary" type="button" id="createPlaylistButton">作成</button>
        </div>
        <div class="playlist-grid" id="playlistList"></div>
      `;
      $("#createPlaylistButton").addEventListener("click", () => {
        createPlaylist($("#playlistName").value);
        renderPlaylists();
      });

      const list = $("#playlistList");
      if (!state.playlists.length) {
        list.innerHTML = `<div class="empty-message">プレイリストはありません</div>`;
        return;
      }
      list.innerHTML = state.playlists.map((playlist) => {
        const isOpen = expandedPlaylists.has(playlist.id);
        const songs = playlist.songIds.map((id, index) => {
          const song = songById(id);
          return `
            <div class="playlist-song" draggable="true" data-playlist-id="${escapeHtml(playlist.id)}" data-song-index="${index}">
              <div class="history-cover">${song ? `<img src="${assetUrl(song.coverImage)}" alt="">` : ""}</div>
              <div>
                <strong>${song ? escapeHtml(song.title) : "曲が存在しません"}</strong>
                <p class="muted">${escapeHtml(id)}</p>
              </div>
              <div class="inline-actions">
                ${song && index > 0 ? `<button class="icon-button" type="button" data-move-up-playlist-song="${escapeHtml(playlist.id)}:${escapeHtml(id)}" aria-label="上に移動">▲</button>` : ""}
                <button class="icon-button" type="button" data-remove-playlist-song="${escapeHtml(playlist.id)}:${index}" aria-label="削除">×</button>
              </div>
            </div>
          `;
        }).join("");
        return `
          <article class="playlist-card ${isOpen ? "is-open" : ""}">
            <button class="playlist-card__main" type="button" data-toggle-playlist="${escapeHtml(playlist.id)}" aria-expanded="${isOpen}">
              ${renderPlaylistCover(playlist)}
              <span class="playlist-card__title">${escapeHtml(playlist.name)}</span>
              <span class="playlist-card__meta">作成日 ${escapeHtml(formatDate(playlist.createdAt))}</span>
              <span class="playlist-card__meta">${escapeHtml(formatRelativeTime(playlist.updatedAt))}</span>
              <span class="playlist-card__meta">${playlist.songIds.length}曲</span>
            </button>
            <div class="playlist-card__actions">
              <button class="button button--secondary" type="button" data-play-playlist="${escapeHtml(playlist.id)}">通常再生</button>
              <button class="button button--secondary" type="button" data-random-playlist="${escapeHtml(playlist.id)}">ランダム再生</button>
              <button class="button button--ghost" type="button" data-edit-playlist-cover="${escapeHtml(playlist.id)}">画像</button>
              <button class="button button--ghost" type="button" data-rename-playlist="${escapeHtml(playlist.id)}">名前変更</button>
              <button class="button button--danger" type="button" data-delete-playlist="${escapeHtml(playlist.id)}">削除</button>
            </div>
            ${isOpen ? `<div class="playlist-song-list">${songs || `<p class="muted">曲はまだありません。</p>`}</div>` : ""}
          </article>
        `;
      }).join("");
      bindPlaylistActions();
    }

    function renderBackup() {
      content.innerHTML = `
        <div class="backup-grid">
          <section class="backup-panel">
            <h2>お気に入りバックアップ</h2>
            <textarea id="favoritesBackup" spellcheck="false"></textarea>
            <div class="inline-actions">
              <button class="button button--secondary" type="button" id="exportFavorites">エクスポート</button>
              <button class="button button--primary" type="button" id="importFavorites">インポート</button>
            </div>
          </section>
          <section class="backup-panel">
            <h2>プレイリストバックアップ</h2>
            <textarea id="playlistsBackup" spellcheck="false"></textarea>
            <div class="inline-actions">
              <button class="button button--secondary" type="button" id="exportPlaylists">エクスポート</button>
              <button class="button button--primary" type="button" id="importPlaylists">インポート</button>
            </div>
          </section>
        </div>
      `;
      $("#exportFavorites").addEventListener("click", () => {
        $("#favoritesBackup").value = JSON.stringify({
          favoriteSongs: state.favoriteSongs,
          favoriteAlbums: state.favoriteAlbums
        }, null, 2);
      });
      $("#importFavorites").addEventListener("click", () => {
        try {
          const data = JSON.parse($("#favoritesBackup").value);
          state.favoriteSongs = Array.isArray(data.favoriteSongs) ? data.favoriteSongs.map(String) : [];
          state.favoriteAlbums = Array.isArray(data.favoriteAlbums) ? data.favoriteAlbums.map(String) : [];
          saveState();
          setToast("お気に入りを読み込みました");
        } catch {
          setToast("JSONを読み込めませんでした");
        }
      });
      $("#exportPlaylists").addEventListener("click", () => {
        $("#playlistsBackup").value = JSON.stringify({ playlists: state.playlists }, null, 2);
      });
      $("#importPlaylists").addEventListener("click", () => {
        try {
          const data = JSON.parse($("#playlistsBackup").value);
          state.playlists = Array.isArray(data.playlists) ? data.playlists : [];
          normalizePlaylists();
          saveState();
          setToast("プレイリストを読み込みました");
        } catch {
          setToast("JSONを読み込めませんでした");
        }
      });
    }

    function bindPlaylistActions() {
      $$("[data-toggle-playlist]", content).forEach((button) => {
        button.addEventListener("click", () => {
          const id = button.dataset.togglePlaylist;
          if (expandedPlaylists.has(id)) expandedPlaylists.delete(id);
          else expandedPlaylists.add(id);
          renderPlaylists();
        });
      });
      $$("[data-move-up-playlist-song]", content).forEach((button) => {
        button.addEventListener("click", () => {
          const [playlistId, songId] = button.dataset.moveUpPlaylistSong.split(":");
          const playlist = state.playlists.find((item) => item.id === playlistId);
          if (!playlist) return;
          const index = playlist.songIds.indexOf(songId);
          if (index > 0) {
            [playlist.songIds[index - 1], playlist.songIds[index]] = [playlist.songIds[index], playlist.songIds[index - 1]];
            touchPlaylist(playlist);
            saveState();
            renderPlaylists();
          }
        });
      });
      $$("[data-play-playlist]", content).forEach((button) => {
        button.addEventListener("click", () => {
          const playlist = state.playlists.find((item) => item.id === button.dataset.playPlaylist);
          const queue = playlist?.songIds.filter((id) => songById(id)) || [];
          if (queue.length) startPlayback(queue[0], queue, true);
        });
      });
      $$("[data-random-playlist]", content).forEach((button) => {
        button.addEventListener("click", () => {
          const playlist = state.playlists.find((item) => item.id === button.dataset.randomPlaylist);
          const queue = playlist?.songIds.filter((id) => songById(id)) || [];
          const random = queue[Math.floor(Math.random() * queue.length)];
          if (random) startPlayback(random, queue, true);
        });
      });
      $$("[data-remove-playlist-song]", content).forEach((button) => {
        button.addEventListener("click", () => {
          const [playlistId, indexValue] = button.dataset.removePlaylistSong.split(":");
          const playlist = state.playlists.find((item) => item.id === playlistId);
          if (!playlist) return;
          playlist.songIds.splice(Number(indexValue), 1);
          touchPlaylist(playlist);
          saveState();
          renderPlaylists();
        });
      });
      $$("[data-edit-playlist-cover]", content).forEach((button) => {
        button.addEventListener("click", () => {
          openPlaylistCoverEditor(button.dataset.editPlaylistCover, renderPlaylists);
        });
      });
      $$("[data-rename-playlist]", content).forEach((button) => {
        button.addEventListener("click", () => {
          const playlist = state.playlists.find((item) => item.id === button.dataset.renamePlaylist);
          if (!playlist) return;
          openPlaylistRenameModal(playlist, renderPlaylists);
        });
      });
      $$("[data-delete-playlist]", content).forEach((button) => {
        button.addEventListener("click", () => {
          const playlistId = button.dataset.deletePlaylist;
          const playlist = state.playlists.find((item) => item.id === playlistId);
          if (!playlist) return;
          
          const bodyHtml = `
            <p style="font-size: 1.1rem; margin-bottom: 24px;">${escapeHtml(playlist.name)}を削除しようとしています。<br>このプレイリストを削除してよろしいですか？</p>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px; opacity: 0; transition: opacity 0.3s ease; margin-top: 24px;" id="deleteConfirmButtons">
              <button class="button button--primary" type="button" id="confirmDeletePlaylist">はい</button>
              <button class="button" type="button" id="cancelDeletePlaylist">いいえ</button>
            </div>
          `;
          openModal("プレイリスト削除確認", bodyHtml);
          
          // 3秒後にボタンをフェードイン
          setTimeout(() => {
            const buttonsDiv = document.getElementById("deleteConfirmButtons");
            if (buttonsDiv) {
              buttonsDiv.style.opacity = "1";
            }
          }, 3000);
          
          // はいボタン
          setTimeout(() => {
            const confirmBtn = document.getElementById("confirmDeletePlaylist");
            if (confirmBtn) {
              confirmBtn.addEventListener("click", () => {
                state.playlists = state.playlists.filter((item) => item.id !== playlistId);
                saveState();
                closeModal();
                renderPlaylists();
              });
            }
          }, 100);
          
          // いいえボタン
          setTimeout(() => {
            const cancelBtn = document.getElementById("cancelDeletePlaylist");
            if (cancelBtn) {
              cancelBtn.addEventListener("click", closeModal);
            }
          }, 100);
        });
      });
      bindDragAndDrop(content, renderPlaylists);
    }

    tabs.forEach((button) => {
      button.addEventListener("click", () => {
        window.location.hash = button.dataset.libraryTab;
        setTab(button.dataset.libraryTab);
      });
    });

    // ハッシュ変更時（ナビゲーションから直接アクセスの場合）にもタブを切り替える
    window.addEventListener("hashchange", () => {
      const tab = (window.location.hash || "#favorites").replace("#", "");
      setTab(tab);
    });

    app.rerender = () => setTab((window.location.hash || "#favorites").replace("#", ""));
    setTab((window.location.hash || "#favorites").replace("#", ""));
  }

  function bindDragAndDrop(root, afterChange) {
    let dragged = null;
    $$("[data-song-index]", root).forEach((item) => {
      item.addEventListener("dragstart", () => {
        dragged = item;
        item.classList.add("is-dragging");
      });
      item.addEventListener("dragend", () => {
        item.classList.remove("is-dragging");
        dragged = null;
      });
      item.addEventListener("dragover", (event) => {
        event.preventDefault();
      });
      item.addEventListener("drop", (event) => {
        event.preventDefault();
        if (!dragged || dragged.dataset.playlistId !== item.dataset.playlistId) return;
        const playlist = state.playlists.find((entry) => entry.id === item.dataset.playlistId);
        if (!playlist) return;
        const from = Number(dragged.dataset.songIndex);
        const to = Number(item.dataset.songIndex);
        const [moved] = playlist.songIds.splice(from, 1);
        playlist.songIds.splice(to, 0, moved);
        touchPlaylist(playlist);
        saveState();
        afterChange();
      });
    });
  }

  function initHistoryPage() {
    const input = $("#historyLimit");
    input.value = String(state.settings.historyLimit || 100);

    function render() {
      const list = $("#historyList");
      if (!state.history.length) {
        list.innerHTML = `<div class="empty-message">再生履歴はありません</div>`;
        return;
      }
      list.innerHTML = state.history.map((entry) => {
        const song = songById(entry.songId);
        return `
          <div class="history-item">
            <div class="history-cover">${song ? `<img src="${assetUrl(song.coverImage)}" alt="">` : ""}</div>
            <div>
              <strong>${song ? escapeHtml(song.title) : "曲が存在しません"}</strong>
              <p class="muted">${escapeHtml(formatDate(entry.playedAt))} / ${escapeHtml(entry.songId)}</p>
            </div>
            <div class="inline-actions">
              ${song ? `<button class="icon-button" type="button" data-play-song="${escapeHtml(song.id)}" aria-label="再生"></button>` : ""}
            </div>
          </div>
        `;
      }).join("");
      bindSongCardActions(list, app.songs.map((song) => song.id));
    }

    app.rerender = render;
    $("#saveHistoryLimit").addEventListener("click", () => {
      state.settings.historyLimit = Math.max(1, Number(input.value || 100));
      state.history = state.history.slice(0, state.settings.historyLimit);
      saveState();
      render();
      setToast("履歴保存件数を保存しました");
    });
    $("#rankingButton").addEventListener("click", openRankingModal);
    render();
  }

  function openRankingModal() {
    const ranking = Object.entries(state.playCounts)
      .map(([songId, count]) => ({ songId, count: Number(count || 0), song: songById(songId) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 30);
    openModal("再生ランキング", `
      <div class="ranking-list">
        ${ranking.length ? ranking.map((item, index) => `
          <div class="ranking-item">
            <div class="ranking-cover">${item.song ? `<img src="${assetUrl(item.song.coverImage)}" alt="">` : ""}</div>
            <div>
              <strong>${index + 1}. ${item.song ? escapeHtml(item.song.title) : "曲が存在しません"}</strong>
              <div class="ranking-tags">${item.song ? item.song.tags.slice(0, 5).map((tag) => `<span class="tag-pill-tiny">${escapeHtml(tag)}</span>`).join("") : ""}</div>
            </div>
            <strong>${item.count}回</strong>
          </div>
        `).join("") : `<div class="empty-message">ランキングはまだありません</div>`}
      </div>
    `);
  }

  function setupResizeWatcher() {
    let resizeTimeout;
    window.addEventListener("resize", () => {
      clearTimeout(resizeTimeout);
      resizeTimeout = setTimeout(() => {
        const isMobile = window.matchMedia("(max-width: 900px)").matches;
        const hasSong = Boolean(state.player.songId);
        
        if (isMobile) {
          // スマホ版：audio要素を再作成しないため、クラスのトグルのみ
          document.body.classList.toggle("has-mobile-player", hasSong);
        } else {
          // PC版：従来通り完全なrenderPlayer
          renderPlayer();
        }
      }, 100);
    });
  }

  async function boot() {
    [app.songs, app.lyrics, app.albums] = await Promise.all([
      loadJson(paths.songs, []),
      loadJson(paths.lyrics, []),
      loadJson(paths.albums, [])
    ]);
    normalizeData();
    renderPlayer();
    scheduleCountCheck();
    setupResizeWatcher();

    if (pageName === "home") await initHome();
    if (pageName === "songs") initSongsPage();
    if (pageName === "song-detail") initSongDetail();
    if (pageName === "albums") initAlbumsPage();
    if (pageName === "album-detail") initAlbumDetail();
    if (pageName === "library") initLibraryPage();
    if (pageName === "history") initHistoryPage();
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
