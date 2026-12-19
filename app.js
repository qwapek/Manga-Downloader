(() => {
  "use strict";

  const elements = {
    appState: document.querySelector("#app-state"),
    themeToggle: document.querySelector("#theme-toggle"),
    sourceForm: document.querySelector("#source-form"),
    mangaUrl: document.querySelector("#manga-url"),
    findButton: document.querySelector("#find-button"),
    chapterTools: document.querySelector("#chapter-tools"),
    chapterBody: document.querySelector("#chapter-body"),
    chapterFilter: document.querySelector("#chapter-filter"),
    chapterCount: document.querySelector("#chapter-count"),
    selectedCount: document.querySelector("#selected-count"),
    selectAllButton: document.querySelector("#select-all-button"),
    clearButton: document.querySelector("#clear-button"),
    folderButton: document.querySelector("#folder-button"),
    folderDisplay: document.querySelector("#folder-display"),
    folderState: document.querySelector("#folder-state"),
    statusText: document.querySelector("#status-text"),
    progressValue: document.querySelector("#progress-value"),
    progressTrack: document.querySelector(".progress-track"),
    progressBar: document.querySelector("#progress-bar"),
    downloadButton: document.querySelector("#download-button"),
    cancelButton: document.querySelector("#cancel-button"),
    resultCard: document.querySelector("#result-card"),
    resultTitle: document.querySelector("#result-title"),
    resultText: document.querySelector("#result-text"),
    siteHint: document.querySelector("#site-hint"),
  };

  const state = {
    slug: "",
    chapters: [],
    directoryHandle: null,
    busy: false,
    abortController: null,
  };

  const DB_NAME = "ml-downloader";
  const DB_STORE = "handles";
  const DB_KEY = "output-directory";
  const THEME_KEY = "theme";

  function applyTheme(theme) {
    const dark = theme === "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    if (elements.themeToggle) {
      elements.themeToggle.setAttribute("aria-pressed", String(dark));
      elements.themeToggle.setAttribute(
        "aria-label",
        dark ? "Переключить на светлую тему" : "Переключить на тёмную тему",
      );
      elements.themeToggle.title = dark ? "Светлая тема" : "Тёмная тема";
      const label = elements.themeToggle.querySelector(".theme-toggle__label");
      if (label) {
        label.textContent = dark ? "Светлая" : "Тёмная";
      }
    }
  }

  async function loadTheme() {
    let theme = "light";
    try {
      const stored = await chrome.storage.local.get(THEME_KEY);
      if (stored[THEME_KEY] === "dark" || stored[THEME_KEY] === "light") {
        theme = stored[THEME_KEY];
      } else {
        const local = localStorage.getItem(THEME_KEY);
        if (local === "dark" || local === "light") {
          theme = local;
        }
      }
    } catch {
      const local = localStorage.getItem(THEME_KEY);
      if (local === "dark" || local === "light") {
        theme = local;
      }
    }
    applyTheme(theme);
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
    }
  }

  function toggleTheme() {
    const next =
      document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
    }
    chrome.storage.local.set({ [THEME_KEY]: next }).catch(() => undefined);
  }

  function updateSiteHint(url) {
    if (!url) {
      elements.siteHint.textContent = "Введите ссылку";
      elements.siteHint.dataset.type = "";
      return;
    }
    try {
      const hostname = new URL(url).hostname.toLowerCase();
      if (hostname.includes("mangalib")) {
        elements.siteHint.textContent = "MangaLib";
        elements.siteHint.dataset.type = "mangalib";
      } else {
        elements.siteHint.textContent = "Поддерживается только MangaLib";
        elements.siteHint.dataset.type = "";
      }
    } catch {
      elements.siteHint.textContent = "Неверный URL";
      elements.siteHint.dataset.type = "";
    }
  }

  function setAppState(text, kind = "ready") {
    if (!elements.appState) {
      return;
    }
    elements.appState.textContent = text;
    elements.appState.dataset.state = kind;
  }

  function setStatus(text, percent = null) {
    elements.statusText.textContent = text;
    if (Number.isFinite(percent)) {
      const bounded = Math.max(0, Math.min(100, Math.round(percent)));
      elements.progressBar.style.width = `${bounded}%`;
      elements.progressValue.textContent = `${bounded}%`;
      elements.progressTrack.setAttribute("aria-valuenow", String(bounded));
    }
  }

  function showResult(title, text, kind = "success") {
    elements.resultTitle.textContent = title;
    elements.resultText.textContent = text;
    elements.resultCard.dataset.kind = kind;
    elements.resultCard.hidden = false;
  }

  function hideResult() {
    elements.resultCard.hidden = true;
  }

  function setBusy(busy, label = "Работаю") {
    state.busy = busy;
    elements.findButton.disabled = busy;
    elements.mangaUrl.disabled = busy;
    elements.folderButton.disabled = busy;
    elements.selectAllButton.disabled = busy;
    elements.clearButton.disabled = busy;
    elements.chapterFilter.disabled = busy;
    elements.cancelButton.hidden = !busy;
    if (busy) {
      elements.cancelButton.disabled = false;
      setAppState(label, "busy");
    } else {
      setAppState("Готово");
    }
    updateDownloadButton();
    for (const checkbox of elements.chapterBody.querySelectorAll(
      ".chapter-checkbox",
    )) {
      checkbox.disabled = busy;
    }
  }

  function updateDownloadButton() {
    const selected = state.chapters.filter((chapter) => chapter.selected).length;
    elements.selectedCount.textContent = `Выбрано: ${selected}`;
    elements.downloadButton.disabled =
      state.busy || selected === 0 || !state.directoryHandle;
  }

  function chapterMatchesFilter(chapter, filter) {
    if (!filter) {
      return true;
    }
    const haystack =
      `${chapter.number ?? ""} ${chapter.volume ?? ""} ${chapter.name ?? ""}`.toLocaleLowerCase();
    return haystack.includes(filter);
  }

  function renderChapters() {
    elements.chapterBody.replaceChildren();
    const filter = elements.chapterFilter.value.trim().toLocaleLowerCase();
    let visibleCount = 0;

    state.chapters.forEach((chapter, index) => {
      if (!chapterMatchesFilter(chapter, filter)) {
        return;
      }
      visibleCount += 1;
      const row = document.createElement("tr");
      const checkCell = document.createElement("td");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "chapter-checkbox";
      checkbox.checked = Boolean(chapter.selected);
      checkbox.disabled = state.busy;
      checkbox.setAttribute(
        "aria-label",
        `Выбрать главу ${chapter.number ?? "без номера"}`,
      );
      checkbox.addEventListener("change", () => {
        chapter.selected = checkbox.checked;
        updateDownloadButton();
      });
      checkCell.append(checkbox);

      const indexCell = document.createElement("td");
      indexCell.textContent = String(index + 1);
      const chapterCell = document.createElement("td");
      chapterCell.textContent = String(chapter.number ?? "—");
      const volumeCell = document.createElement("td");
      volumeCell.textContent = String(chapter.volume ?? "—");
      row.append(checkCell, indexCell, chapterCell, volumeCell);
      elements.chapterBody.append(row);
    });

    if (!visibleCount) {
      const row = document.createElement("tr");
      row.className = "empty-row";
      const cell = document.createElement("td");
      cell.colSpan = 4;
      cell.textContent = state.chapters.length
        ? "По этому фильтру ничего не найдено"
        : "Вставьте ссылку на тайтл и нажмите «Найти главы»";
      row.append(cell);
      elements.chapterBody.append(row);
    }
  }

  function setAllVisible(checked) {
    const filter = elements.chapterFilter.value.trim().toLocaleLowerCase();
    for (const chapter of state.chapters) {
      if (chapterMatchesFilter(chapter, filter)) {
        chapter.selected = checked;
      }
    }
    renderChapters();
    updateDownloadButton();
  }

  async function findChapters() {
    hideResult();
    setBusy(true, "Ищу главы");
    setStatus("Получаю список глав...", 0);
    try {
      await chrome.runtime.sendMessage({ type: "ensure-network-rules" });
      const result = await MLCore.fetchChapters(elements.mangaUrl.value);
      state.slug = result.slug;
      state.chapters = result.chapters.map((chapter) => ({
        ...chapter,
        selected: false,
      }));
      elements.mangaUrl.value = result.url;
      await chrome.storage.local.set({ lastMangaUrl: result.url });
      elements.chapterCount.textContent = `Найдено: ${state.chapters.length}`;
      elements.chapterTools.hidden = false;
      elements.chapterFilter.value = "";
      renderChapters();
      updateDownloadButton();
      setStatus("Отметьте нужные главы", 0);
      updateSiteHint(result.url);
    } catch (error) {
      setAppState("Ошибка", "error");
      setStatus("Не удалось получить список глав", 0);
      showResult(
        "Список глав не загружен",
        error?.message || String(error),
        "error",
      );
    } finally {
      setBusy(false);
    }
  }

  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DB_STORE)) {
          request.result.createObjectStore(DB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function readStoredDirectory() {
    const database = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(DB_STORE, "readonly");
        const request = transaction.objectStore(DB_STORE).get(DB_KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
    } finally {
      database.close();
    }
  }

  async function storeDirectory(handle) {
    const database = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(DB_STORE, "readwrite");
        transaction.objectStore(DB_STORE).put(handle, DB_KEY);
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error);
      });
    } finally {
      database.close();
    }
  }

  function displayDirectory(handle, needsPermission = false) {
    state.directoryHandle = handle;
    if (!handle) {
      elements.folderDisplay.textContent =
        "Выберите папку — PDF появятся непосредственно в ней";
      elements.folderDisplay.dataset.selected = "false";
      elements.folderState.textContent = "Не выбрана";
    } else {
      elements.folderDisplay.textContent = handle.name;
      elements.folderDisplay.dataset.selected = "true";
      elements.folderState.textContent = needsPermission
        ? "Нужно подтвердить доступ"
        : "Выбрана";
    }
    updateDownloadButton();
  }

  async function chooseDirectory() {
    hideResult();
    if (!("showDirectoryPicker" in window)) {
      showResult(
        "Выбор папки недоступен",
        "Обновите Google Chrome до актуальной версии.",
        "error",
      );
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({
        id: "ml-downloader-output",
        mode: "readwrite",
        startIn: "downloads",
      });
      await storeDirectory(handle);
      displayDirectory(handle);
      setStatus("Папка выбрана", 0);
    } catch (error) {
      if (error?.name !== "AbortError") {
        showResult("Папка не выбрана", error?.message || String(error), "error");
      }
    }
  }

  async function verifyDirectoryPermission(handle) {
    const descriptor = { mode: "readwrite" };
    if ((await handle.queryPermission(descriptor)) === "granted") {
      return true;
    }
    return (await handle.requestPermission(descriptor)) === "granted";
  }

  async function downloadSelected() {
    hideResult();
    const selected = state.chapters.filter((chapter) => chapter.selected);
    if (!selected.length) {
      showResult("Главы не выбраны", "Отметьте хотя бы одну главу.", "warning");
      return;
    }
    if (!state.directoryHandle) {
      showResult("Папка не выбрана", "Сначала выберите папку для PDF.", "warning");
      return;
    }

    let hasPermission;
    try {
      hasPermission = await verifyDirectoryPermission(state.directoryHandle);
    } catch (error) {
      showResult("Нет доступа к папке", error?.message || String(error), "error");
      return;
    }
    if (!hasPermission) {
      showResult(
        "Нет доступа к папке",
        "Нажмите «Выбрать папку» и подтвердите доступ.",
        "warning",
      );
      return;
    }

    state.abortController = new AbortController();
    setBusy(true, "Скачиваю");
    const usedNames = new Set();
    const created = [];
    const failed = [];

    try {
      for (let chapterIndex = 0; chapterIndex < selected.length; chapterIndex += 1) {
        const chapter = selected[chapterIndex];
        const chapterLabel = `глава ${chapter.number ?? "?"}`;
        const basePercent = (chapterIndex / selected.length) * 100;
        setStatus(`Получаю страницы: ${chapterLabel}`, basePercent);
        try {
          const pages = await MLCore.fetchChapterPages(
            state.slug,
            chapter,
            { signal: state.abortController.signal },
          );
          const pdfBytes = await MLCore.createChapterPdf({
            chapter,
            pages,
            signal: state.abortController.signal,
            onProgress: (pageIndex, totalPages, message) => {
              const chapterProgress =
                totalPages > 0 ? pageIndex / totalPages : 0;
              const percent =
                ((chapterIndex + chapterProgress) / selected.length) * 100;
              setStatus(`${chapterLabel}: ${message}`, percent);
            },
          });
          const desiredName = MLCore.chapterFilename(chapter, usedNames);
          setStatus(`Сохраняю ${desiredName}`, basePercent);
          const savedName = await MLCore.writePdf(
            state.directoryHandle,
            desiredName,
            pdfBytes,
          );
          created.push(savedName);
          setStatus(
            `Готово: ${savedName}`,
            ((chapterIndex + 1) / selected.length) * 100,
          );
        } catch (error) {
          if (error instanceof MLCore.DownloadCancelledError) {
            throw error;
          }
          failed.push(`${chapterLabel}: ${error?.message || String(error)}`);
        }
      }

      if (failed.length === 0) {
        setStatus(`Готово: ${created.length} PDF`, 100);
        showResult(
          "Скачивание завершено",
          `Создано PDF-файлов: ${created.length}. Папка: ${state.directoryHandle.name}.`,
        );
      } else {
        setStatus(`Готово с ошибками: ${created.length} PDF`, 100);
        showResult(
          "Скачивание завершено не полностью",
          `Создано: ${created.length}. Не удалось: ${failed.length}. ${failed.join(" ")}`,
          "warning",
        );
      }
    } catch (error) {
      if (error instanceof MLCore.DownloadCancelledError) {
        setStatus(`Отменено. Создано PDF: ${created.length}`, 0);
        showResult(
          "Скачивание отменено",
          `До отмены создано PDF-файлов: ${created.length}.`,
          "warning",
        );
      } else {
        setStatus("Скачивание остановлено", 0);
        showResult(
          "Ошибка скачивания",
          error?.message || String(error),
          "error",
        );
      }
    } finally {
      state.abortController = null;
      setBusy(false);
    }
  }

  async function initialize() {
    loadTheme().catch(() => undefined);
    await chrome.runtime.sendMessage({ type: "ensure-network-rules" });

    const querySource = new URL(location.href).searchParams.get("source") || "";
    const stored = await chrome.storage.local.get("lastMangaUrl");
    const url = querySource || stored.lastMangaUrl || "";
    elements.mangaUrl.value = url;
    if (url) updateSiteHint(url);

    try {
      const handle = await readStoredDirectory();
      if (handle) {
        let permission = "prompt";
        try {
          permission = await handle.queryPermission({ mode: "readwrite" });
        } catch {
          permission = "prompt";
        }
        displayDirectory(handle, permission !== "granted");
      }
    } catch {
      displayDirectory(null);
    }

    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === "source-url" && message.url && !state.busy) {
        elements.mangaUrl.value = message.url;
        updateSiteHint(message.url);
        elements.mangaUrl.focus();
      }
    });

    if (querySource) {
      elements.mangaUrl.focus();
    }
  }

  elements.themeToggle?.addEventListener("click", toggleTheme);

  elements.mangaUrl.addEventListener("input", () => {
    updateSiteHint(elements.mangaUrl.value);
  });

  elements.sourceForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state.busy) {
      findChapters();
    }
  });

  elements.selectAllButton.addEventListener("click", () => setAllVisible(true));
  elements.clearButton.addEventListener("click", () => setAllVisible(false));
  elements.chapterFilter.addEventListener("input", renderChapters);
  elements.folderButton.addEventListener("click", chooseDirectory);
  elements.downloadButton.addEventListener("click", downloadSelected);
  elements.cancelButton.addEventListener("click", () => {
    state.abortController?.abort();
    elements.cancelButton.disabled = true;
    setStatus("Отменяю…");
  });

  initialize().catch((error) => {
    setAppState("Ошибка", "error");
    showResult(
      "Расширение не запустилось",
      error?.message || String(error),
      "error",
    );
  });
})();