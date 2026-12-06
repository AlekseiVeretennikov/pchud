/* Галерея тем (кнопка «Темы» в подвале): карточки с превью, названием и описанием.
 * Выбор сохраняется в config.json → theme, экран HUD перезагружается в новой теме.
 * Настройки самой темы — в панели «Настройки». */
(() => {
  let overlay = null;
  let switching = false;
  const root = document.documentElement;
  const arrived = history.state?.hudThemeSwitch === true;
  const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;

  // Скрипт в head закрывает старым цветом первый кадр нового документа.
  if (arrived) {
    const { hudThemeSwitch, ...state } = history.state;
    history.replaceState(state, "");
    if (motion()) {
      root.dataset.themeCurtain = "waiting";
      setTimeout(reveal, 1800); // медленный источник не должен закрывать интерфейс
    }
  }

  function reveal() {
    if (root.dataset.themeCurtain !== "waiting") return;
    const curtain = document.getElementById("theme-curtain");
    if (!curtain || !motion()) { delete root.dataset.themeCurtain; return; }
    root.dataset.themeCurtain = "opening";
    const fade = curtain.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: "ease-out" });
    fade.finished.then(() => {
      if (root.dataset.themeCurtain === "opening") delete root.dataset.themeCurtain;
    });
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  async function choose(id, card) {
    if (switching) return;
    const current = document.documentElement.dataset.theme;
    if (id === current) { hide(); return; }
    if (!window.pywebview) return;
    switching = true;
    overlay.inert = true;
    card.classList.add("gallery__card--busy");
    const res = await window.HudSettings.saveForTheme(id);
    if (!res.ok) {
      switching = false;
      overlay.inert = false;
      card.classList.remove("gallery__card--busy");
      overlay.querySelector(".gallery__status").textContent = `не сохранено: ${res.error}`;
      return;
    }
    if (motion()) {
      root.dataset.themeCurtain = "closing";
      const fade = document.getElementById("theme-curtain").animate([{ opacity: 0 }, { opacity: 1 }],
        { duration: 150, easing: "ease-in", fill: "forwards" });
      await fade.finished;
    }
    history.replaceState({ ...history.state, hudThemeSwitch: true }, "");
    location.reload();
  }

  function build() {
    overlay = el("div", "gallery");
    overlay.hidden = true;
    const box = el("div", "gallery__box");
    const head = el("div", "gallery__head");
    head.append(el("div", "gallery__title", "Темы"));
    const close = el("button", "settings__close", "✕");
    close.type = "button";
    close.title = "Закрыть (Esc)";
    close.addEventListener("click", hide);
    head.append(close);
    box.append(head);

    const grid = el("div", "gallery__grid");
    const current = document.documentElement.dataset.theme;
    for (const theme of window.HudThemes.list()) {
      const card = el("button", "gallery__card");
      card.type = "button";
      if (theme.id === current) card.classList.add("gallery__card--current");
      const pic = el("div", "gallery__pic");
      if (theme.preview) {
        const img = el("img");
        img.src = theme.preview;
        img.alt = theme.name;
        img.onerror = () => img.remove();         // нет превью — остаётся подложка
        pic.append(img);
      }
      const text = el("div", "gallery__text");
      const name = el("div", "gallery__name", theme.name);
      if (theme.id === current) name.append(el("span", "gallery__badge", "сейчас"));
      text.append(name, el("div", "gallery__desc", theme.description || ""));
      card.append(pic, text);
      card.addEventListener("click", () => choose(theme.id, card));
      grid.append(card);
    }
    box.append(grid);
    box.append(el("div", "gallery__status", "настройки каждой темы — в «Настройках» и сохраняются отдельно"));
    overlay.append(box);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) hide(); });
    document.body.append(overlay);
  }

  function show() {
    if (!overlay) build();
    if (window.HudSettings && window.HudSettings.hide) window.HudSettings.hide();
    overlay.hidden = false;
  }
  function hide() { if (overlay && !switching) overlay.hidden = true; }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && overlay && !overlay.hidden) { hide(); e.stopPropagation(); }
  }, true);

  window.HudGallery = {
    init() {
      const btn = document.getElementById("themes-btn");
      if (btn && !btn.dataset.ready) {
        btn.dataset.ready = "1";
        btn.addEventListener("click", (e) => { e.stopPropagation(); overlay && !overlay.hidden ? hide() : show(); });
      }
    },
    show, hide, reveal, arrived,
  };
})();
