#!/usr/bin/env node

const { createWriteStream, mkdirSync, existsSync, statSync, unlinkSync, writeFileSync } = require("fs");
const { join, extname } = require("path");
const { get: httpsGet } = require("https");
const { get: httpGet } = require("http");

const API = "https://api.are.na/v3/channels";

function parseBoards(queryString) {
  const qs = queryString.startsWith("?") ? queryString : "?" + queryString;
  const params = new URLSearchParams(qs);
  const result = [];
  for (const [slug, value] of params) {
    const loopMatch = value.match(/loop-(\d+)/);
    result.push({
      slug,
      autoplay: !!loopMatch,
      interval: loopMatch ? parseInt(loopMatch[1], 10) : null,
      reverse: value.includes("reverse"),
      random: value.includes("random"),
      blocks: [],
      slideIndex: 0,
    });
  }
  return result;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

async function fetchAllBlocks(slug) {
  const first = await fetch(`${API}/${slug}/contents?per=100&page=1`).then((r) => r.json());
  const meta = first.meta ?? {};
  const totalPages =
    (meta.total_pages ??
      Math.ceil((meta.total_count ?? first.data.length) / (meta.per_page ?? 100))) || 1;
  let contents = first.data;

  if (totalPages > 1) {
    const rest = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, i) =>
        fetch(`${API}/${slug}/contents?per=100&page=${i + 2}`).then((r) => r.json()),
      ),
    );
    for (const page of rest) contents = contents.concat(page.data);
  }
  return contents;
}

function filterBlocks(contents) {
  return contents.filter((b) => {
    if (b.type === "Image") return true;
    if (b.type === "Attachment" && b.attachment?.content_type?.startsWith("video/")) return true;
    return false;
  });
}

function getMediaUrl(block) {
  if (block.type === "Image") return block.image?.large?.src || block.image?.src || null;
  return block.attachment?.url || null;
}

function getExtension(url) {
  const clean = url.split("?")[0];
  return extname(clean) || ".bin";
}

function isDownloaded(dest) {
  try { return existsSync(dest) && statSync(dest).size > 0; } catch (_) { return false; }
}

function cleanup(dest) {
  try { unlinkSync(dest); } catch (_) {}
}

const DOWNLOAD_HEADERS = {
  "Referer": "https://www.are.na/",
  "User-Agent": "Mozilla/5.0 (compatible; arena-slides-downloader)",
};

function downloadFile(url, dest) {
  return new Promise((resolve, reject) => {
    if (isDownloaded(dest)) { resolve(false); return; }
    const getter = url.startsWith("https") ? httpsGet : httpGet;
    const file = createWriteStream(dest);
    getter(url, { headers: DOWNLOAD_HEADERS }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        file.destroy();
        cleanup(dest);
        downloadFile(res.headers.location, dest).then(resolve).catch(reject);
        return;
      }
      if (res.statusCode !== 200) {
        file.destroy();
        cleanup(dest);
        reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        return;
      }
      res.pipe(file);
      file.on("finish", () => file.close(() => resolve(true)));
      file.on("error", (e) => { cleanup(dest); reject(e); });
    }).on("error", (e) => { cleanup(dest); reject(e); });
  });
}

function generateHtml(boards) {
  const boardsJson = JSON.stringify(boards, null, 2);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Arena Slides</title>
    <style>
      *,
      *::before,
      *::after {
        margin: 0;
        padding: 0;
        box-sizing: border-box;
      }

      body {
        background: black;
        width: 100vw;
        height: 100vh;
        overflow: hidden;
        cursor: none;
      }

      #slide {
        width: 100%;
        height: 100%;
        display: grid;
        place-items: center;
      }

      #slide img,
      #slide video {
        grid-area: 1 / 1;
        max-width: 100%;
        max-height: 100vh;
        object-fit: cover;
        display: block;
      }

      #slide.cover img,
      #slide.cover video {
        width: 100vw;
        height: 100vh;
        max-width: none;
        max-height: none;
        object-fit: contain;
      }
    </style>
  </head>
  <body>
    <div id="slide"></div>
    <script>
      window.BOARDS = ${boardsJson};
    </script>
    <script>
      let boards = [];
      let boardIndex = 0;
      let autoplayTimer = null;

      function createMediaElement(block) {
        if (block.type === "Image") {
          const el = document.createElement("img");
          el.src = block.src;
          el.alt = block.title || "";
          return el;
        }
        const el = document.createElement("video");
        el.src = block.src;
        el.autoplay = true;
        el.muted = true;
        el.loop = true;
        el.playsInline = true;
        return el;
      }

      function renderBoard() {
        const slide = document.getElementById("slide");
        slide.innerHTML = "";
        slide.classList.toggle("cover", !boards[boardIndex].autoplay);
        const board = boards[boardIndex];
        if (!board.blocks.length) return;

        if (board.autoplay) {
          board.slideIndex = -1;
          board.zCounter = 0;
          board.blocks.forEach((block) => {
            const el = createMediaElement(block);
            el.style.opacity = "0";
            slide.appendChild(el);
          });
        } else {
          board.slideIndex = 0;
          slide.appendChild(createMediaElement(board.blocks[0]));
        }
      }

      function advanceAutoplaySlide() {
        const board = boards[boardIndex];
        board.slideIndex = (board.slideIndex + 1) % board.blocks.length;
        board.zCounter++;
        const el = document.getElementById("slide").children[board.slideIndex];
        el.style.opacity = "1";
        el.style.zIndex = board.zCounter;
      }

      function updateManualSlide() {
        const board = boards[boardIndex];
        const slide = document.getElementById("slide");
        slide.innerHTML = "";
        slide.appendChild(createMediaElement(board.blocks[board.slideIndex]));
      }

      function resetAutoplay() {
        clearInterval(autoplayTimer);
        autoplayTimer = null;
        const board = boards[boardIndex];
        if (board.autoplay) {
          autoplayTimer = setInterval(advanceAutoplaySlide, board.interval);
        }
      }

      function switchBoard(delta) {
        boardIndex = (boardIndex + delta + boards.length) % boards.length;
        renderBoard();
        resetAutoplay();
      }

      function next() {
        const board = boards[boardIndex];
        if (board.autoplay) {
          switchBoard(1);
        } else if (board.slideIndex < board.blocks.length - 1) {
          board.slideIndex++;
          updateManualSlide();
        } else {
          switchBoard(1);
        }
      }

      function prev() {
        const board = boards[boardIndex];
        if (board.autoplay) {
          switchBoard(-1);
        } else if (board.slideIndex > 0) {
          board.slideIndex--;
          updateManualSlide();
        } else {
          switchBoard(-1);
        }
      }

      function init() {
        boards = window.BOARDS;
        if (!boards.length) return;
        renderBoard();
        resetAutoplay();
      }

      document.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight") next();
        if (e.key === "ArrowLeft") prev();
      });

      document.addEventListener("click", next);

      init();
    </script>
  </body>
</html>`;
}

async function main() {
  const args = process.argv.slice(2);
  if (!args.length) {
    console.error("Usage: node download.js \"?slug=loop-3000\" [output-dir]");
    process.exit(1);
  }

  const queryString = args[0];
  const outputDir = args[1] || `arena-slides-${Date.now()}`;
  const mediaDir = join(outputDir, "media");

  mkdirSync(mediaDir, { recursive: true });

  const boards = parseBoards(queryString);
  if (!boards.length) {
    console.error("No boards found in query string.");
    process.exit(1);
  }

  console.log(`Fetching ${boards.length} board(s)...`);

  const allContents = await Promise.all(boards.map((b) => fetchAllBlocks(b.slug)));

  for (let i = 0; i < boards.length; i++) {
    const board = boards[i];
    board.blocks = filterBlocks(allContents[i]);
    if (board.reverse) board.blocks.reverse();
    if (board.random) shuffle(board.blocks);

    console.log(`\nBoard "${board.slug}": ${board.blocks.length} media blocks`);

    for (const block of board.blocks) {
      const url = getMediaUrl(block);
      if (!url) continue;
      const filename = `${block.id}${getExtension(url)}`;
      block.src = `media/${filename}`;
      const dest = join(mediaDir, filename);
      process.stdout.write(`  ${filename} ... `);
      try {
        const downloaded = await downloadFile(url, dest);
        console.log(downloaded ? "ok" : "cached");
      } catch (e) {
        console.log(`failed (${e.message})`);
      }
    }
  }

  const offlineBoards = boards.map((b) => ({
    slug: b.slug,
    autoplay: b.autoplay,
    interval: b.interval,
    blocks: b.blocks
      .filter((block) => block.src)
      .map((block) => ({
        id: block.id,
        type: block.type,
        title: block.title || "",
        src: block.src,
      })),
    slideIndex: 0,
  }));

  writeFileSync(join(outputDir, "index.html"), generateHtml(offlineBoards));
  console.log(`\nDone! Open ${outputDir}/index.html in your browser.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
