const API = "https://api.are.na/v3/channels";

let boards = [];
let boardIndex = 0;
let autoplayTimer = null;

function parseBoards() {
  const params = new URLSearchParams(window.location.search);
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
  const first = await fetch(`${API}/${slug}/contents?per=100&page=1`).then(
    (r) => r.json(),
  );
  const meta = first.meta ?? {};
  const totalPages =
    (meta.total_pages ??
      Math.ceil(
        (meta.total_count ?? first.data.length) / (meta.per_page ?? 100),
      )) ||
    1;
  let contents = first.data;

  if (totalPages > 1) {
    const rest = await Promise.all(
      Array.from({ length: totalPages - 1 }, (_, i) =>
        fetch(`${API}/${slug}/contents?per=100&page=${i + 2}`).then((r) =>
          r.json(),
        ),
      ),
    );
    for (const page of rest) contents = contents.concat(page.data);
  }
  return contents;
}

function filterBlocks(contents) {
  return contents.filter((b) => {
    if (b.type === "Image") return true;
    if (
      b.type === "Attachment" &&
      b.attachment?.content_type?.startsWith("video/")
    )
      return true;
    return false;
  });
}

function createMediaElement(block) {
  if (block.type === "Image") {
    const el = document.createElement("img");
    el.src = block.image?.large?.src || block.image?.src || "";
    el.alt = block.title || "";
    return el;
  }
  const el = document.createElement("video");
  el.src = block.attachment.url;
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
    // All slides pre-rendered invisible; revealed one-by-one via advanceAutoplaySlide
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

async function init() {
  boards = parseBoards();
  if (!boards.length) return;

  const allContents = await Promise.all(
    boards.map(async (b) => await fetchAllBlocks(b.slug)),
  );
  for (let i = 0; i < boards.length; i++) {
    const board = boards[i];
    board.blocks = filterBlocks(allContents[i]);
    if (board.reverse) board.blocks.reverse();
    if (board.random) shuffle(board.blocks);
  }

  renderBoard();
  resetAutoplay();
}

document.addEventListener("keydown", (e) => {
  if (e.key === "ArrowRight") next();
  if (e.key === "ArrowLeft") prev();
});

document.addEventListener("click", next);

init();
