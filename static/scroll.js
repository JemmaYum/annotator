(function () {
  let rafPending = false;
  let isDraggingScrollbar = false;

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
  };
})();
