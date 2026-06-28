(function () {
  const COLORS = {
    yellow: "#C4A84A",
    green: "#6AAA82",
  };

  function initConnectors() {
    let svg = document.getElementById("connectorLayer");
    if (!svg) {
      svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.id = "connectorLayer";
      svg.classList.add("connector-layer", "hidden");
      svg.setAttribute("aria-hidden", "true");
      document.body.appendChild(svg);
    }

    Object.assign(svg.style, {
      position: "fixed",
      top: "44px",
      left: "0",
      width: "100vw",
      height: "calc(100vh - 44px)",
      pointerEvents: "none",
      zIndex: "100",
    });

    window.AppState.svg = svg;
  }

  function showConnectors() {
    const svg = window.AppState.svg;
    if (!svg) return;
    svg.classList.remove("hidden");
    svg.style.display = "block";
  }

  function hideConnectors() {
    const svg = window.AppState.svg;
    if (!svg) return;
    svg.classList.add("hidden");
    svg.style.display = "none";
    svg.innerHTML = "";
  }

  function getPathD(mark, card, svgRect, rightPanelRect) {
    const markRect = mark.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const x1 = markRect.right - svgRect.left;
    const y1 = markRect.top + markRect.height / 2 - svgRect.top;
    const xDiv = rightPanelRect.left - svgRect.left;
    const x2 = cardRect.left - svgRect.left;
    const y2 = cardRect.top + cardRect.height / 2 - svgRect.top;
    return `M ${x1} ${y1} L ${xDiv} ${y1} L ${xDiv} ${y2} L ${x2} ${y2}`;
  }

  function redrawAll(annotationCards = window.AppState.annotationCards) {
    const state = window.AppState;
    const svg = state.svg;
    const rightPanel = state.rightPanel || document.getElementById("annotationsPane");
    if (state.view !== "reader" || !svg || !rightPanel) return;

    const svgRect = svg.getBoundingClientRect();
    const rightPanelRect = rightPanel.getBoundingClientRect();
    svg.setAttribute("viewBox", `0 0 ${svgRect.width} ${svgRect.height}`);
    svg.setAttribute("width", `${svgRect.width}`);
    svg.setAttribute("height", `${svgRect.height}`);
    svg.innerHTML = "";

    annotationCards.forEach((card) => {
      if (!card || card.style.visibility === "hidden") return;
      const annotationId = Number(card.dataset.annotationCard);
      const mark = document.querySelector(`mark[data-annotation-id="${annotationId}"]`);
      if (!mark) return;

      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.dataset.connectorId = String(annotationId);
      path.setAttribute("d", getPathD(mark, card, svgRect, rightPanelRect));
      path.setAttribute("stroke", COLORS[state.colorByAnnotationId.get(annotationId) || "yellow"]);
      path.setAttribute("stroke-width", "0.8");
      path.setAttribute("stroke-dasharray", "4 3");
      path.setAttribute("fill", "none");
      path.setAttribute("opacity", "0.75");
      svg.appendChild(path);
    });
  }

  window.Connectors = {
    initConnectors,
    redrawAll,
    showConnectors,
    hideConnectors,
  };
})();
