"use strict";

(() => {
  const en = document.documentElement.lang === "en";
  const library = document.querySelector(".library");
  if (library) {
    const input = library.querySelector("input");
    const filters = library.querySelector(".guide-filters");
    const buttons = [...filters.querySelectorAll("button")];
    const cards = [...library.querySelectorAll("[data-category]")];
    const empty = library.querySelector(".empty");
    let category = "all";
    function filter() {
      const terms = input.value.toLowerCase().trim().split(/\s+/);
      let total = 0;
      for (const card of cards) {
        const content = (card.textContent + " " + card.dataset.keywords).toLowerCase();
        card.hidden = (category !== "all" && card.dataset.category !== category) ||
          !terms.every(term => content.includes(term));
        if (!card.hidden) total++;
      }
      for (const btn of buttons) btn.setAttribute("aria-pressed", btn.dataset.filter === category);
      filters.querySelector("span").textContent = en ? total + (total === 1 ? " guide" : " guides") : total + " 篇";
      empty.hidden = total !== 0;
    }
    input.addEventListener("input", filter);
    buttons.forEach(btn => btn.addEventListener("click", () => {
      category = btn.dataset.filter;
      filter();
    }));
    empty.querySelector("button").addEventListener("click", () => {
      category = "all";
      input.value = "";
      filter();
      input.focus();
    });
    filters.hidden = input.parentElement.hidden = false;
    filter();
    return;
  }

  const article = document.querySelector("#article");
  if (!article) return;
  const nav = document.createElement("nav");
  nav.className = "toc";
  const title = en ? "On this page" : "本页目录";
  nav.setAttribute("aria-label", title);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.textContent = title;
  toggle.setAttribute("aria-controls", "chapters");
  toggle.setAttribute("aria-expanded", "false");
  const list = document.createElement("div");
  list.id = "chapters";
  nav.append(toggle, list);
  toggle.addEventListener("click", () => {
    toggle.setAttribute("aria-expanded", toggle.getAttribute("aria-expanded") !== "true");
  });
  nav.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      toggle.setAttribute("aria-expanded", "false");
      toggle.focus();
    }
  });
  nav.addEventListener("focusout", e => {
    if (!nav.contains(e.relatedTarget)) toggle.setAttribute("aria-expanded", "false");
  });
  const headings = [...article.querySelectorAll("h2")];
  const links = headings.map(h => {
    const a = document.createElement("a");
    a.textContent = h.textContent;
    a.href = "#" + h.id;
    a.addEventListener("click", () => toggle.setAttribute("aria-expanded", "false"));
    list.append(a);
    return a;
  });
  article.before(nav);
  const progress = document.createElement("div");
  progress.className = "reading-progress";
  document.querySelector(".doc-nav").append(progress);
  let active;
  function update() {
    const max = Math.max(document.documentElement.scrollHeight - innerHeight, 1);
    progress.style.transform = "scaleX(" + Math.max(0, Math.min(1, scrollY / max)) + ")";
    let index = 0;
    headings.forEach((h, i) => { if (h.getBoundingClientRect().top <= 165) index = i; });
    if (scrollY >= max - 2) index = links.length - 1;
    if (active === links[index]) return;
    active?.removeAttribute("aria-current");
    active = links[index];
    active.setAttribute("aria-current", "location");
    if (list.clientHeight) list.scrollTop = Math.max(0, active.offsetTop - list.clientHeight / 2);
  }
  for (const pre of article.querySelectorAll("pre")) {
    const box = document.createElement("div");
    box.className = "snippet";
    const btn = document.createElement("button");
    const label = en ? "Copy" : "复制代码";
    btn.type = "button";
    btn.setAttribute("aria-live", "polite");
    btn.textContent = label;
    let timer;
    btn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(pre.textContent);
        btn.textContent = en ? "Copied" : "已复制";
      } catch {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        btn.textContent = en ? "Copy selected text" : "请手动复制选中内容";
      }
      clearTimeout(timer);
      timer = setTimeout(() => { btn.textContent = label; }, 2000);
    });
    pre.before(box);
    box.append(btn, pre);
  }
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  update();
})();
