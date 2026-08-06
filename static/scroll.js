(function () {
  let rafPending = false;
  let isDraggingScrollbar = false;
  let progressTimer = null;
  let lastSavedSourceId = null;
  let lastSavedBlockIndex = null;

  function getState() {
    return window.AppState;
  }

  function showScrollbar(visible) {
    const state = getState();
    const track = state.elements.scrollbarTrack;
    if (!track) return;
    track.classList.toggle("hidden", !visible || state.view !== "reader");
  }

  function updateScrollbar() {
    const state = getState();
    const leftPanel = state.leftPanel;
    const track = state.elements.scrollbarTrack;
    const thumb = state.elements.scrollbarThumb;
    if (!leftPanel || !track || !thumb) return;

    const scrollable = leftPanel.scrollHeight - leftPanel.clientHeight;
    const trackHeight = track.clientHeight;
    if (scrollable <= 0) {
      thumb.style.height = `${trackHeight}px`;
      thumb.style.top = "0px";
      return;
    }

    const thumbHeight = Math.max(32, (leftPanel.clientHeight / leftPanel.scrollHeight) * trackHeight);
    const ratio = leftPanel.scrollTop / scrollable;
    thumb.style.height = `${thumbHeight}px`;
    thumb.style.top = `${ratio * (trackHeight - thumbHeight)}px`;
  }

  function setScrollFromThumb(clientY) {
    const state = getState();
    const leftPanel = state.leftPanel;
    const track = state.elements.scrollbarTrack;
    const thumb = state.elements.scrollbarThumb;
    if (!leftPanel || !track || !thumb) return;

    const trackRect = track.getBoundingClientRect();
    const thumbHeight = thumb.offsetHeight;
    const maxThumbTop = track.clientHeight - thumbHeight;
    const thumbTop = Math.max(0, Math.min(clientY - trackRect.top - thumbHeight / 2, maxThumbTop));
    const ratio = maxThumbTop > 0 ? thumbTop / maxThumbTop : 0;
    leftPanel.scrollTop = ratio * (leftPanel.scrollHeight - leftPanel.clientHeight);
  }

  function currentVisibleBlockIndex() {
    const state = getState();
    const leftPanel = state.leftPanel;
    if (!leftPanel) return null;

    const panelRect = leftPanel.getBoundingClientRect();
    const blocks = Array.from(leftPanel.querySelectorAll(".block"));
    let best = null;
    let bestDistance = Number.POSITIVE_INFINITY;

    blocks.forEach((block) => {
      const rect = block.getBoundingClientRect();
      if (rect.bottom < panelRect.top || rect.top > panelRect.bottom) return;

      const distance = Math.abs(rect.top - panelRect.top - 24);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = Number(block.dataset.blockIndex);
      }
    });

    return Number.isInteger(best) ? best : null;
  }

  function scheduleProgressSave() {
    const state = getState();
    if (!state.currentSourceId) return;

    const sourceId = state.currentSourceId;
    const blockIndex = currentVisibleBlockIndex();
    if (!Number.isInteger(blockIndex)) return;
    if (lastSavedSourceId === sourceId && lastSavedBlockIndex === blockIndex) return;

    window.clearTimeout(progressTimer);
    progressTimer = window.setTimeout(async () => {
      try {
        await window.AppUtils.api(`/api/sources/${sourceId}/progress`, {
          method: "POST",
          body: JSON.stringify({ last_viewed_block_index: blockIndex }),
        });
        lastSavedSourceId = sourceId;
        lastSavedBlockIndex = blockIndex;
      } catch (error) {
        console.error("Failed to save reading progress", error);
      }
    }, 500);
  }

  function initReaderScroll() {
    const state = getState();
    const leftPanel = state.leftPanel;
    const rightPanel = state.rightPanel;
    if (!leftPanel || !rightPanel) return;

    leftPanel.addEventListener("scroll", () => {
      if (rafPending) return;
      rafPending = true;
      requestAnimationFrame(() => {
        window.Positions.repositionAll();
        window.Connectors.redrawAll();
        updateScrollbar();
        scheduleProgressSave();
        rafPending = false;
      });
    });

    rightPanel.addEventListener("wheel", (event) => {
      event.preventDefault();
      leftPanel.scrollTop += event.deltaY;
    }, { passive: false });

    showScrollbar(true);
    updateScrollbar();
  }

  function initScroll() {
    const state = getState();
    state.elements.scrollbarTrack?.addEventListener("mousedown", (event) => {
      isDraggingScrollbar = true;
      setScrollFromThumb(event.clientY);
    });

    document.addEventListener("mousemove", (event) => {
      if (!isDraggingScrollbar) return;
      setScrollFromThumb(event.clientY);
    });

    document.addEventListener("mouseup", () => {
      isDraggingScrollbar = false;
    });

    window.addEventListener("resize", () => {
      window.clearTimeout(state.resizeTimer);
      state.resizeTimer = window.setTimeout(() => {
        window.Views.scheduleLayout();
        updateScrollbar();
      }, 150);
    });
  }

  window.Scroll = {
    initScroll,
    initReaderScroll,
    updateScrollbar,
    showScrollbar,
    scheduleProgressSave,
  };
})();
