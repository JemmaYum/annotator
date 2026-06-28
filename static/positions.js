(function () {
  function initPositions() {}

  function repositionAll() {
    const state = window.AppState;
    if (state.view !== "reader") return [];

    const leftPanel = state.leftPanel || document.getElementById("documentPane");
    const rightPanel = state.rightPanel || document.getElementById("annotationsPane");
    const stage = document.getElementById("annotationStage");
    if (!leftPanel || !rightPanel || !stage) return [];

    const leftPanelRect = leftPanel.getBoundingClientRect();
    const rightPanelRect = rightPanel.getBoundingClientRect();
    const items = window.Renderer.getRootAnnotations()
      .map(({ annotation }) => {
        const mark = document.querySelector(`mark[data-annotation-id="${annotation.id}"]`);
        const card = document.querySelector(`[data-annotation-card="${annotation.id}"]`);
        if (!mark || !card) return null;

        const markRect = mark.getBoundingClientRect();
        const isVisible = markRect.bottom >= leftPanelRect.top && markRect.top <= leftPanelRect.bottom;
        card.style.visibility = isVisible ? "visible" : "hidden";
        card.style.pointerEvents = isVisible ? "" : "none";
        if (!isVisible) return null;

        return {
          id: annotation.id,
          mark,
          card,
          targetTop: markRect.top + markRect.height / 2 - rightPanelRect.top,
        };
      })
      .filter(Boolean)
      .sort((left, right) => left.targetTop - right.targetTop);

    const positions = [];
    let cursor = 8;
    items.forEach((item) => {
      const height = item.card.offsetHeight;
      const top = Math.max(item.targetTop - height / 2, cursor);
      positions.push(top);
      cursor = top + height + 12;
    });

    if (items.length > 0) {
      const first = items[0];
      const last = items[items.length - 1];
      const groupTop = positions[0];
      const groupBottom = positions[positions.length - 1] + last.card.offsetHeight;
      const groupCenter = (groupTop + groupBottom) / 2;
      const targetCenter = (first.targetTop + last.targetTop) / 2;
      const shift = targetCenter - groupCenter;
      const minAllowedShift = 8 - groupTop;
      const clampedShift = Math.max(shift, minAllowedShift);

      positions.forEach((position, index) => {
        positions[index] = position + clampedShift;
      });
    }

    let lowestBottom = 0;
    items.forEach((item, index) => {
      const top = positions[index];
      item.card.style.top = `${top}px`;
      lowestBottom = Math.max(lowestBottom, top + item.card.offsetHeight);
    });

    stage.style.height = `${Math.max(lowestBottom + 24, rightPanel.clientHeight - 32)}px`;
    state.annotationCards = items.map((item) => item.card);
    return items;
  }

  window.Positions = {
    initPositions,
    repositionAll,
  };
})();
