(() => {
  "use strict";

  const API_ORIGIN = "https://api.cdnlibs.org";
  const IMAGE_SERVERS = [
    "https://img3.cdnlibs.org",
    "https://img4.cdnlibs.org",
    "https://img5.cdnlibs.org",
    "https://imglib.info",
    "https://crops.mangalib.me",
    "https://img3.mixlib.me",
    "https://img4.mixlib.me",
    "https://img5.mixlib.me"
  ];
  const MAX_PDF_DIMENSION = 14000;
  const PDF_DPI = 150;

  class DownloadCancelledError extends Error {
    constructor() {
      super("Загрузка отменена.");
      this.name = "DownloadCancelledError";
    }
  }

  function throwIfAborted(signal) {
    if (signal?.aborted) {
      throw new DownloadCancelledError();
    }
  }

  function sleep(milliseconds, signal) {
    throwIfAborted(signal);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, milliseconds);
      signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new DownloadCancelledError());
        },
        { once: true },
      );
    });
  }

  function normalizeMangaUrl(value) {
    let url;
    try {
      url = new URL(String(value || "").trim());
    } catch {
      throw new Error("Вставьте корректную ссылку на тайтл MangaLib.");
    }

    const hostname = url.hostname.toLowerCase();
    const allowed =
      hostname === "mangalib.org" ||
      hostname.endsWith(".mangalib.org") ||
      hostname === "mangalib.me" ||
      hostname.endsWith(".mangalib.me");

    if (url.protocol !== "https:" || !allowed) {
      throw new Error("Поддерживаются только HTTPS-ссылки на MangaLib.");
    }

    const segments = url.pathname
      .split("/")
      .map((part) => part.trim())
      .filter(Boolean);
    const mangaIndex = segments.indexOf("manga");
    let slug = mangaIndex >= 0 ? segments[mangaIndex + 1] : "";
    if (!slug) {
      slug = segments.find((part) => /^\d+--[\w-]+$/i.test(part)) || "";
    }
    if (!slug) {
      throw new Error("Не удалось определить тайтл по этой ссылке.");
    }

    return {
      slug,
      url: `https://mangalib.org/ru/manga/${slug}`,
    };
  }

  async function fetchJson(url, { signal, retries = 3 } = {}) {
    let lastError;

    for (let attempt = 1; attempt <= retries; attempt += 1) {
      throwIfAborted(signal);
      try {
        const response = await fetch(url, {
          method: "GET",
          credentials: "include",
          cache: "no-store",
          signal,
        });
        if (!response.ok) {
          throw new Error(`Сервер вернул код ${response.status}.`);
        }
        return await response.json();
      } catch (error) {
        if (signal?.aborted) {
          throw new DownloadCancelledError();
        }
        lastError = error;
        if (attempt < retries) {
          await sleep(attempt * 900, signal);
        }
      }
    }
    throw lastError || new Error("Не удалось получить данные.");
  }

  function findChapterList(value, seen = new WeakSet()) {
    if (!value || typeof value !== "object" || seen.has(value)) {
      return [];
    }
    seen.add(value);
    if (Array.isArray(value)) {
      if (
        value.length > 0 &&
        value.some(
          (item) =>
            item &&
            typeof item === "object" &&
            Object.hasOwn(item, "number"),
        )
      ) {
        return value.filter(
          (item) =>
            item &&
            typeof item === "object" &&
            Object.hasOwn(item, "number"),
        );
      }
      for (const item of value) {
        const found = findChapterList(item, seen);
        if (found.length) {
          return found;
        }
      }
      return [];
    }
    for (const nested of Object.values(value)) {
      const found = findChapterList(nested, seen);
      if (found.length) {
        return found;
      }
    }
    return [];
  }

  function findPages(value, seen = new WeakSet()) {
    if (!value || typeof value !== "object" || seen.has(value)) {
      return [];
    }
    seen.add(value);
    if (
      !Array.isArray(value) &&
      Array.isArray(value.pages) &&
      value.pages.every((page) => page && typeof page === "object")
    ) {
      return value.pages;
    }
    if (
      !Array.isArray(value) &&
      value.data &&
      typeof value.data === "object" &&
      Array.isArray(value.data.pages) &&
      value.data.pages.every((page) => page && typeof page === "object")
    ) {
      return value.data.pages;
    }
    for (const nested of Object.values(value)) {
      const found = findPages(nested, seen);
      if (found.length) {
        return found;
      }
    }
    return [];
  }

  function numberKey(value) {
    const text = String(value ?? "0").replace(",", ".");
    const parsed = Number.parseFloat(text);
    if (Number.isFinite(parsed)) {
      return [parsed, text];
    }
    const match = text.match(/-?\d+(?:\.\d+)?/);
    return [match ? Number.parseFloat(match[0]) : Number.POSITIVE_INFINITY, text];
  }

  function compareNumberLike(left, right) {
    const leftKey = numberKey(left);
    const rightKey = numberKey(right);
    return leftKey[0] - rightKey[0] || leftKey[1].localeCompare(rightKey[1]);
  }

  function sortChapters(chapters) {
    return [...chapters].sort(
      (left, right) =>
        compareNumberLike(left.volume, right.volume) ||
        compareNumberLike(left.number, right.number),
    );
  }

  function sortPages(pages) {
    return [...pages].sort((left, right) =>
      compareNumberLike(
        left.slug ?? left.page ?? 0,
        right.slug ?? right.page ?? 0,
      ),
    );
  }

  async function fetchChapters(mangaUrl, options = {}) {
    const normalized = normalizeMangaUrl(mangaUrl);
    const endpoint = `${API_ORIGIN}/api/manga/${encodeURIComponent(normalized.slug)}/chapters`;

    const payload = await fetchJson(endpoint, options);
    const chapters = sortChapters(findChapterList(payload));

    if (!chapters.length) {
      throw new Error("Сервер MangaLib не вернул список глав для этого тайтла.");
    }
    return { ...normalized, chapters };
  }

  async function fetchChapterPages(slug, chapter, options = {}) {
    const query = new URLSearchParams({
      number: String(chapter.number ?? "0"),
      volume: String(chapter.volume ?? "1"),
    });
    const endpoint = `${API_ORIGIN}/api/manga/${encodeURIComponent(slug)}/chapter?${query}`;

    const payload = await fetchJson(endpoint, options);
    const pages = sortPages(findPages(payload));

    if (!pages.length) {
      throw new Error(`Не найдены страницы главы ${chapter.number}.`);
    }
    return pages;
  }

  function unique(values) {
    return [...new Set(values.filter(Boolean))];
  }

  function imageCandidates(page) {
    const urlPart = String(page.url || page.image || "").trim();
    if (!urlPart) {
      return [];
    }
    if (/^https?:\/\//i.test(urlPart)) {
      const parsed = new URL(urlPart);
      return unique([
        urlPart,
        ...IMAGE_SERVERS.map(
          (server) =>
            `${server.replace(/\/+$/, "")}${
              parsed.pathname.startsWith("/")
                ? parsed.pathname
                : `/${parsed.pathname}`
            }`,
        ),
      ]);
    }
    const suffix = urlPart.startsWith("/") ? urlPart : `/${urlPart}`;
    return unique(
      IMAGE_SERVERS.map(
        (server) => `${server.replace(/\/+$/, "")}${suffix}`,
      ),
    );
  }

  function detectImageType(bytes, contentType = "") {
    const mime = contentType.toLowerCase();
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "jpeg";
    }
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return "png";
    }
    if (mime.includes("jpeg") || mime.includes("jpg")) {
      return "jpeg";
    }
    if (mime.includes("png")) {
      return "png";
    }
    return "other";
  }

  function imageServer(url) {
    try {
      const parsed = new URL(url);
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      return "";
    }
  }

  async function fetchImage(
    page,
    { signal, preferredServer = "", retries = 2 } = {},
  ) {
    let candidates = imageCandidates(page);
    candidates.sort((left, right) => {
      const leftPreferred = imageServer(left) === preferredServer ? 0 : 1;
      const rightPreferred = imageServer(right) === preferredServer ? 0 : 1;
      return leftPreferred - rightPreferred;
    });

    let lastError;
    for (let pass = 1; pass <= retries; pass += 1) {
      for (const imageUrl of candidates) {
        throwIfAborted(signal);
        try {
          const response = await fetch(imageUrl, {
            credentials: "include",
            cache: "force-cache",
            signal,
          });
          if (!response.ok) {
            throw new Error(`код ${response.status}`);
          }
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.byteLength < 500) {
            throw new Error("пустое изображение");
          }
          return {
            bytes,
            contentType: response.headers.get("content-type") || "",
            url: imageUrl,
            server: imageServer(imageUrl),
          };
        } catch (error) {
          if (signal?.aborted) {
            throw new DownloadCancelledError();
          }
          lastError = error;
        }
      }
      if (pass < retries) {
        await sleep(pass * 800, signal);
      }
    }
    const pageNumber = page.slug ?? page.page ?? "?";
    throw new Error(
      `Не удалось скачать страницу ${pageNumber}: ${lastError?.message || "сервер недоступен"}.`,
    );
  }

  async function convertImageToJpeg(bytes, contentType) {
    const blob = new Blob([bytes], {
      type: contentType || "application/octet-stream",
    });
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    try {
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d", { alpha: false });
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0);
      const jpegBlob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (result) =>
            result
              ? resolve(result)
              : reject(new Error("Ошибка конвертации изображения.")),
          "image/jpeg",
          0.92,
        );
      });
      return new Uint8Array(await jpegBlob.arrayBuffer());
    } finally {
      bitmap.close();
    }
  }

  async function embedImage(pdfDocument, imageResult) {
    const type = detectImageType(imageResult.bytes, imageResult.contentType);
    if (type === "jpeg") {
      return pdfDocument.embedJpg(imageResult.bytes);
    }
    if (type === "png") {
      return pdfDocument.embedPng(imageResult.bytes);
    }
    const jpegBytes = await convertImageToJpeg(
      imageResult.bytes,
      imageResult.contentType,
    );
    return pdfDocument.embedJpg(jpegBytes);
  }

  async function createChapterPdf({
    chapter,
    pages,
    signal,
    onProgress = () => undefined,
  }) {
    if (!globalThis.PDFLib?.PDFDocument) {
      throw new Error("Модуль PDF не загрузился.");
    }
    const pdfDocument = await globalThis.PDFLib.PDFDocument.create();
    pdfDocument.setTitle(`Chapter ${chapter.number}`);
    pdfDocument.setCreator("Manga Downloader");
    pdfDocument.setProducer("Manga Downloader");

    let preferredServer = "";
    for (let index = 0; index < pages.length; index += 1) {
      throwIfAborted(signal);
      onProgress(index, pages.length, `Страница ${index + 1} из ${pages.length}`);
      const imageResult = await fetchImage(pages[index], {
        signal,
        preferredServer,
      });
      preferredServer = imageResult.server || preferredServer;
      const image = await embedImage(pdfDocument, imageResult);

      let width = (image.width * 72) / PDF_DPI;
      let height = (image.height * 72) / PDF_DPI;
      const dimensionScale = Math.min(
        1,
        MAX_PDF_DIMENSION / Math.max(width, height),
      );
      width = Math.max(1, width * dimensionScale);
      height = Math.max(1, height * dimensionScale);
      const pdfPage = pdfDocument.addPage([width, height]);
      pdfPage.drawImage(image, { x: 0, y: 0, width, height });
    }

    throwIfAborted(signal);
    onProgress(pages.length, pages.length, "Формирую PDF");
    return pdfDocument.save({
      addDefaultPage: false,
      useObjectStreams: true,
      objectsPerTick: 40,
    });
  }

  function safeFilename(value) {
    const cleaned = String(value || "")
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
      .replace(/[. ]+$/g, "")
      .trim();
    return cleaned || "Chapter";
  }

  function chapterFilename(chapter, usedNames = new Set()) {
    const base = safeFilename(`Chapter ${chapter.number ?? "0"}`);
    let filename = `${base}.pdf`;
    if (usedNames.has(filename.toLocaleLowerCase())) {
      filename = `${base} (Volume ${safeFilename(chapter.volume ?? "1")}).pdf`;
    }
    usedNames.add(filename.toLocaleLowerCase());
    return filename;
  }

  async function fileExists(directoryHandle, filename) {
    try {
      await directoryHandle.getFileHandle(filename);
      return true;
    } catch (error) {
      if (error?.name === "NotFoundError") {
        return false;
      }
      throw error;
    }
  }

  async function uniqueFilename(directoryHandle, desiredName) {
    if (!(await fileExists(directoryHandle, desiredName))) {
      return desiredName;
    }
    const dot = desiredName.lastIndexOf(".");
    const base = dot > 0 ? desiredName.slice(0, dot) : desiredName;
    const extension = dot > 0 ? desiredName.slice(dot) : "";
    for (let index = 2; index < 10000; index += 1) {
      const candidate = `${base} (${index})${extension}`;
      if (!(await fileExists(directoryHandle, candidate))) {
        return candidate;
      }
    }
    throw new Error("Не удалось подобрать свободное имя PDF.");
  }

  async function writePdf(directoryHandle, desiredName, pdfBytes) {
    const filename = await uniqueFilename(directoryHandle, desiredName);
    const fileHandle = await directoryHandle.getFileHandle(filename, {
      create: true,
    });
    const writable = await fileHandle.createWritable({
      keepExistingData: false,
    });
    try {
      await writable.write(pdfBytes);
      await writable.close();
    } catch (error) {
      try {
        await writable.abort();
      } catch {
      }
      throw error;
    }
    return filename;
  }

  globalThis.MLCore = Object.freeze({
    DownloadCancelledError,
    normalizeMangaUrl,
    fetchChapters,
    fetchChapterPages,
    imageCandidates,
    fetchImage,
    createChapterPdf,
    chapterFilename,
    uniqueFilename,
    writePdf,
    sortChapters,
    sortPages,
  });
})();