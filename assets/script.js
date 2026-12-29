"use strict";

const english = document.documentElement.lang === "en";
function localize(zh, en) {
  return english ? en : zh;
}

const CURRENT_VERSION = "v1.0.98";
const GITHUB_REPO = "TF49/AI-Helper";
const GITHUB_RELEASES_URL = "https://github.com/" + GITHUB_REPO + "/releases";
const GHFAST_PREFIX = "https://ghfast.top/";
const MAC_SIGNED_REPO = "d100000/AI-Helper";
const MAC_SIGNED_TAG = "v1.0.97-macos.1";
const MAC_HAS_X64 = false;
const MAC_RELEASES_URL = "https://github.com/" + MAC_SIGNED_REPO + "/releases";

const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");
const MOBILE_VIEW = window.matchMedia("(max-width: 767px)");
const FINE_POINTER = window.matchMedia("(hover: hover) and (pointer: fine)");

const SIMULATOR_DATA = {
  chatgpt: {
    title: localize("ChatGPT 桌面端配置中心", "ChatGPT Desktop"),
    desc: localize("支持商店版和独立安装版。", "Store and standalone installs."),
    configPath: "~/.codex/config.toml",
    apiUrl: "https://bob-api.com/v1",
    model: "gpt-6.3-astra",
    chips: ["gpt-6.3-astra", "gpt-4o", "o1", "o3-mini"],
    groupName: localize("Codex-不降质", "Codex"),
    groupRate: "99.9%",
    groupLatency: "75ms",
    status: localize("ChatGPT 已就绪", "ChatGPT ready"),
    sampleTokens: [
      "> [CONNECT] POST https://bob-api.com/v1/responses",
      localize("> [GROUP] Channel Codex-不降质: 99.9% success · 75ms avg", "> [GROUP] Codex · 99.9% success · 75ms avg"),
      "> [STREAM] High-fidelity token stream · 75ms",
      "✓ ChatGPT desktop ready"
    ]
  },
  claude: {
    title: localize("Claude Code 配置托管", "Claude Code setup"),
    desc: localize("选择密钥与模型。", "Pick a key and model."),
    configPath: "~/.claude/settings.json",
    apiUrl: "https://bob-api.com/v1",
    model: "claude-sonnet-5-5",
    chips: ["claude-sonnet-5-5", "claude-3-7-sonnet", "claude-3-5-haiku"],
    groupName: "Claude code Max",
    groupRate: "100%",
    groupLatency: "138ms",
    status: localize("Claude 已接管", "Claude ready"),
    sampleTokens: [
      "> [CONNECT] POST https://bob-api.com/v1/messages",
      "> [GROUP] Channel Claude code Max: 100% success · 138ms avg",
      "> [STREAM] Extended Thinking & Prompt Caching ready",
      "✓ Claude Code is ready"
    ]
  },
  cursor: {
    title: localize("Cursor IDE 本地 Bridge 挂接", "Cursor bridge"),
    desc: localize("通过本地 Bridge 接入。", "Connect via a local bridge."),
    configPath: "~/.ai-helper/cursor_config.json",
    apiUrl: "http://127.0.0.1:8969",
    model: "claude-sonnet-5-5",
    chips: ["claude-sonnet-5-5", "glm-5.3", "gpt-6.3-astra", "deepseek-r1"],
    groupName: "Claude code Max",
    groupRate: "99.9%",
    groupLatency: "42ms",
    status: localize("Bridge 已挂接", "Bridge linked"),
    sampleTokens: [
      "> [CONNECT] Connect-RPC h2c handshake on :8969",
      "> [GROUP] Channel Claude code Max: 99.9% · 42ms avg",
      "> [PATCH] Agent/Composer domain rewrite active",
      "✓ Cursor Bridge is online"
    ]
  },
  workbuddy: {
    title: localize("WorkBuddy 多模型配置", "WorkBuddy models"),
    desc: localize("自动查找配置文件。", "Find settings automatically."),
    configPath: "~/.workbuddy/models.json",
    apiUrl: "https://bob-api.com/v1",
    model: "glm-5.3",
    chips: ["glm-5.3", "claude-sonnet-5-5", "deepseek-coder", "gpt-4o"],
    groupName: localize("国产Token计划", "China models"),
    groupRate: "99.5%",
    groupLatency: "62ms",
    status: localize("WorkBuddy 已同步", "WorkBuddy synced"),
    sampleTokens: [
      "> [CONNECT] POST https://bob-api.com/v1/chat/completions",
      "> [GROUP] Multi-model route synced · 62ms avg",
      "> [ENV] Runtime variables injected",
      "✓ WorkBuddy profile is ready"
    ]
  },
  acciowork: {
    title: localize("Accio Work Bridge 接入", "Accio Work bridge"),
    desc: localize("使用本地 Bridge。", "Use a local bridge."),
    configPath: "~/.ai-helper/accio_config.json",
    apiUrl: "http://127.0.0.1:8787",
    model: "glm-5.3",
    chips: ["glm-5.3", "gpt-6.3-astra", "claude-sonnet-5-5", localize("自定义模型", "Custom")],
    groupName: localize("国产Token计划", "China models"),
    groupRate: "99.8%",
    groupLatency: "115ms",
    status: localize("Bridge 在线 :8787", "Online :8787"),
    sampleTokens: [
      "> [BRIDGE] Listening on 127.0.0.1:8787",
      "> [GROUP] Bridge upstream verified · 99.8% SLA",
      "> [ROUTE] Custom model translation ready",
      "✓ Accio Work Bridge is online"
    ]
  },
  dsh: {
    title: localize("DeepSeek Harness 按协议分流", "DeepSeek routes"),
    desc: localize("按模型协议分流。", "Route by protocol."),
    configPath: "~/.dsh/profiles/desktop/cordis.patch.yml",
    apiUrl: "https://bob-api.com/",
    model: "deepseek-v4.1-flash",
    chips: ["deepseek-v4.1-flash", "glm-5.3", "claude-sonnet-5-5", "gpt-6.3-astra"],
    groupName: localize("国产Token计划", "China models"),
    groupRate: "99.9%",
    groupLatency: "58ms",
    status: localize("3 条路由已就绪", "3 routes ready"),
    sampleTokens: [
      localize("> [MODELS] 拉取 Key 下全部可对话模型", "> [MODELS] Fetch available chat models"),
      "> [ROUTE] aihelper-cn · aihelper-claude · aihelper-codex",
      localize("> [MERGE] 自建路由 · 注释 · !!js 原样保留", "> [MERGE] Keep routes, comments and !!js"),
      "✓ DeepSeek Harness routes ready"
    ]
  },
  paths: {
    title: localize("路径感知与进程安全热重启", "Safe restart"),
    desc: localize("检查客户端进程。", "Check running clients."),
    configPath: "~/.ai-helper/app_paths.json",
    apiUrl: "Local process controller",
    model: "taskkill /F /T",
    chips: [localize("自动探测", "Detect"), localize("Store 解包", "Store apps"), localize("句柄轮询", "Poll handles"), localize("进程树自愈", "Recovery")],
    groupName: "Local-Core-Controller",
    groupRate: "100%",
    groupLatency: "12ms",
    status: localize("进程守护中", "Monitoring"),
    sampleTokens: [
      "> [PROCESS] Scanning target process tree",
      "> [CLEANUP] Child processes terminated",
      "> [HANDLE] File locks released · 120ms",
      "✓ Target client restarted safely"
    ]
  }
};

const GROUP_MONITOR_DATA = {
  chatgpt: {
    groupName: localize("Codex-不降质", "Codex"),
    tag: localize("ChatGPT 桌面端专用", "ChatGPT Desktop"),
    successRate: 99.9,
    latency: "75ms",
    latencyVal: 75,
    totalRequests: "18,420",
    failed: localize("0 熔断", "0 trips"),
    statusText: localize("99.9% 运行极佳", "99.9% uptime"),
    guide: localize("ChatGPT 不支持 Claude 模型。", "ChatGPT does not support Claude models."),
    ribbonPoints: [
      { rate: 100, lat: 76 }, { rate: 100, lat: 75 }, { rate: 100, lat: 78 }, { rate: 99.8, lat: 82 },
      { rate: 100, lat: 74 }, { rate: 100, lat: 77 }, { rate: 100, lat: 79 }, { rate: 100, lat: 75 },
      { rate: 100, lat: 76 }, { rate: 100, lat: 74 }, { rate: 100, lat: 80 }, { rate: 100, lat: 76 },
      { rate: 100, lat: 75 }, { rate: 99.9, lat: 81 }, { rate: 100, lat: 77 }, { rate: 100, lat: 76 },
      { rate: 100, lat: 74 }, { rate: 100, lat: 78 }, { rate: 100, lat: 75 }, { rate: 100, lat: 77 },
      { rate: 100, lat: 76 }, { rate: 100, lat: 75 }, { rate: 100, lat: 79 }, { rate: 100, lat: 78 }
    ]
  },
  claude: {
    groupName: "Claude code Max",
    tag: localize("Claude Code / Cursor 共用", "Claude Code / Cursor"),
    successRate: 100.0,
    latency: "138ms",
    latencyVal: 138,
    totalRequests: "12,850",
    failed: localize("0 熔断", "0 trips"),
    statusText: localize("100% 满额可用", "100% uptime"),
    guide: localize("与 Cursor 共用密钥分组。", "Shares keys with Cursor."),
    ribbonPoints: [
      { rate: 100, lat: 140 }, { rate: 100, lat: 142 }, { rate: 100, lat: 139 }, { rate: 100, lat: 145 },
      { rate: 100, lat: 141 }, { rate: 100, lat: 144 }, { rate: 100, lat: 140 }, { rate: 100, lat: 142 },
      { rate: 100, lat: 143 }, { rate: 100, lat: 139 }, { rate: 100, lat: 141 }, { rate: 100, lat: 144 },
      { rate: 100, lat: 142 }, { rate: 100, lat: 140 }, { rate: 100, lat: 145 }, { rate: 100, lat: 143 },
      { rate: 100, lat: 141 }, { rate: 100, lat: 142 }, { rate: 100, lat: 139 }, { rate: 100, lat: 146 },
      { rate: 100, lat: 140 }, { rate: 100, lat: 142 }, { rate: 100, lat: 144 }, { rate: 100, lat: 142 }
    ]
  },
  cursor: {
    groupName: "Claude code Max",
    tag: localize("Cursor 自定义模型", "Cursor models"),
    successRate: 99.9,
    latency: "42ms",
    latencyVal: 42,
    totalRequests: "32,450",
    failed: localize("0 熔断", "0 trips"),
    statusText: localize("99.9% 极速流式", "99.9% uptime"),
    guide: localize("通过本地 Bridge 连接。", "Connect via a local bridge."),
    ribbonPoints: [
      { rate: 100, lat: 41 }, { rate: 100, lat: 42 }, { rate: 100, lat: 40 }, { rate: 100, lat: 44 },
      { rate: 100, lat: 42 }, { rate: 100, lat: 43 }, { rate: 100, lat: 41 }, { rate: 100, lat: 42 },
      { rate: 100, lat: 40 }, { rate: 100, lat: 45 }, { rate: 100, lat: 42 }, { rate: 100, lat: 41 },
      { rate: 100, lat: 43 }, { rate: 100, lat: 42 }, { rate: 100, lat: 41 }, { rate: 100, lat: 44 },
      { rate: 100, lat: 42 }, { rate: 100, lat: 40 }, { rate: 100, lat: 43 }, { rate: 100, lat: 42 },
      { rate: 100, lat: 41 }, { rate: 100, lat: 42 }, { rate: 100, lat: 44 }, { rate: 100, lat: 42 }
    ]
  },
  workbuddy: {
    groupName: localize("国产Token计划", "China models"),
    tag: "WorkBuddy models.json",
    successRate: 99.5,
    latency: "62ms",
    latencyVal: 62,
    totalRequests: "24,190",
    failed: localize("2 告警", "2 alerts"),
    health: 96,
    statusText: localize("99.5% 优质可用", "99.5% uptime"),
    guide: localize("保存后自动加载新配置。", "New settings load on save."),
    ribbonPoints: [
      { rate: 100, lat: 58 }, { rate: 100, lat: 60 }, { rate: 99.2, lat: 68 }, { rate: 100, lat: 61 },
      { rate: 100, lat: 59 }, { rate: 100, lat: 62 }, { rate: 100, lat: 63 }, { rate: 100, lat: 60 },
      { rate: 100, lat: 64 }, { rate: 99.6, lat: 67 }, { rate: 100, lat: 61 }, { rate: 100, lat: 59 },
      { rate: 100, lat: 62 }, { rate: 100, lat: 60 }, { rate: 100, lat: 65 }, { rate: 100, lat: 63 },
      { rate: 100, lat: 59 }, { rate: 100, lat: 61 }, { rate: 100, lat: 60 }, { rate: 100, lat: 64 },
      { rate: 100, lat: 62 }, { rate: 100, lat: 60 }, { rate: 100, lat: 63 }, { rate: 100, lat: 62 }
    ]
  },
  acciowork: {
    groupName: localize("国产Token计划", "China models"),
    tag: localize("Accio Work 多 Agent 工作流", "Accio Work agents"),
    successRate: 99.8,
    latency: "115ms",
    latencyVal: 115,
    totalRequests: "9,640",
    failed: localize("0 熔断", "0 trips"),
    statusText: localize("99.8% 高度稳定", "99.8% uptime"),
    guide: localize("与 WorkBuddy 共用密钥分组。", "Shares keys with WorkBuddy."),
    ribbonPoints: [
      { rate: 100, lat: 112 }, { rate: 100, lat: 114 }, { rate: 100, lat: 118 }, { rate: 100, lat: 115 },
      { rate: 100, lat: 113 }, { rate: 100, lat: 116 }, { rate: 99.8, lat: 122 }, { rate: 100, lat: 115 },
      { rate: 100, lat: 114 }, { rate: 100, lat: 113 }, { rate: 100, lat: 117 }, { rate: 100, lat: 115 },
      { rate: 100, lat: 116 }, { rate: 100, lat: 112 }, { rate: 100, lat: 114 }, { rate: 100, lat: 118 },
      { rate: 100, lat: 115 }, { rate: 100, lat: 113 }, { rate: 100, lat: 116 }, { rate: 100, lat: 114 },
      { rate: 100, lat: 115 }, { rate: 100, lat: 117 }, { rate: 100, lat: 113 }, { rate: 100, lat: 115 }
    ]
  },
  dsh: {
    groupName: localize("国产Token计划", "China models"),
    tag: localize("DeepSeek Harness 协议分流", "DeepSeek routing"),
    successRate: 99.9,
    latency: "58ms",
    latencyVal: 58,
    totalRequests: "15,360",
    failed: localize("0 熔断", "0 trips"),
    statusText: localize("99.9% 三路由在线", "99.9% uptime"),
    guide: localize("按协议分流，可保留已有路由。", "Keep custom routes."),
    ribbonPoints: [
      { rate: 100, lat: 57 }, { rate: 100, lat: 58 }, { rate: 100, lat: 56 }, { rate: 100, lat: 60 },
      { rate: 100, lat: 58 }, { rate: 100, lat: 59 }, { rate: 99.8, lat: 64 }, { rate: 100, lat: 58 },
      { rate: 100, lat: 57 }, { rate: 100, lat: 59 }, { rate: 100, lat: 58 }, { rate: 100, lat: 56 },
      { rate: 100, lat: 58 }, { rate: 100, lat: 60 }, { rate: 100, lat: 57 }, { rate: 100, lat: 58 },
      { rate: 100, lat: 59 }, { rate: 100, lat: 57 }, { rate: 100, lat: 58 }, { rate: 100, lat: 61 },
      { rate: 100, lat: 58 }, { rate: 100, lat: 57 }, { rate: 100, lat: 59 }, { rate: 100, lat: 58 }
    ]
  }
};

let activeReleasePageUrl = GITHUB_RELEASES_URL + "/tag/" + CURRENT_VERSION;
let activeMacReleasePageUrl = MAC_RELEASES_URL + "/tag/" + MAC_SIGNED_TAG;
let currentTab = "claude";
let toastTimer = 0;
let narrativeScrollTrigger = null;
let showcaseScrollTrigger = null;

let heroEntrancePlayed = false;

document.addEventListener("DOMContentLoaded", function () {
  safeInit(initReleaseInfo);
  safeInit(initNavigation);
  safeInit(initProductUpdates);
  safeInit(initSignalField);
  safeInit(initClientPreview);
  safeInit(initBrandIntro);
  safeInit(initDualMarquee);
  safeInit(initCinematicStory);
  safeInit(initScrollNarrative);
  safeInit(initSectionMotion);
  safeInit(initMetricCounters);
  safeInit(initAgentPulse);
  safeInit(initWorkflowMotion);
  safeInit(initSpotlightCards);
  safeInit(initMagneticTargets);
  safeInit(initFaq);
  safeInit(initUtilityActions);
  safeInit(initConfigSnapshotDialog);
  safeInit(initGroupMonitorSection);
  safeInit(initDynamicDownloadButtons);
  safeInit(initHorizontalScroll);
  safeInit(initParallaxMotion);
  safeInit(initPointerMotion);
  safeInit(initCrossPlatformFeatures);
  if (window.ScrollTrigger) {
    window.setTimeout(function () { window.ScrollTrigger.refresh(); }, 180);
  }
});

function safeInit(initializer) {
  try {
    initializer();
  } catch (error) {
    console.warn("[AI Helper] " + initializer.name + localize(" 初始化失败", " failed to start"), error);
  }
}

function initNavigation() {
  const nav = document.getElementById("site-nav");
  const toggle = document.getElementById("mobile-menu-toggle");
  const menu = document.getElementById("mobile-menu");
  const floating = document.getElementById("floating-download");
  const bento = document.getElementById("bento");
  const showcase = document.getElementById("showcase");
  const downloads = document.getElementById("downloads");
  let ticking = false;

  const desktopNav = document.querySelector(".desktop-nav");
  const navPill = desktopNav ? desktopNav.querySelector(".nav-active-pill") : null;
  const navLinks = Array.from(document.querySelectorAll("[data-nav-section]"));
  const observedSections = navLinks.map(function (link) {
    return document.getElementById(link.getAttribute("data-nav-section"));
  }).filter(Boolean);
  let lastActiveNavId = null;

  function moveNavPill(activeLink, immediate) {
    if (!desktopNav || !navPill) return;
    if (!activeLink || !desktopNav.offsetWidth) {
      navPill.style.opacity = "0";
      return;
    }
    desktopNav.classList.add("has-pill");
    const navRect = desktopNav.getBoundingClientRect();
    const linkRect = activeLink.getBoundingClientRect();
    const x = linkRect.left - navRect.left;
    const width = linkRect.width;
    navPill.style.opacity = "1";
    if (window.gsap && !REDUCED_MOTION.matches && !immediate) {
      window.gsap.to(navPill, { x: x, width: width, duration: 0.52, ease: "power3.out", overwrite: "auto" });
    } else {
      navPill.style.transform = "translateX(" + x + "px)";
      navPill.style.width = width + "px";
    }
  }

  function updateScrollSpy(immediate) {
    const probe = nav.offsetHeight + 80;
    let activeId = "";
    for (let i = observedSections.length - 1; i >= 0; i--) {
      const section = observedSections[i];
      if (section.getBoundingClientRect().top <= probe) {
        activeId = section.id;
        break;
      }
    }
    let activeLink = null;
    navLinks.forEach(link => {
      const isActive = link.dataset.navSection === activeId;
      link.classList.toggle("active", isActive);
      if (isActive) activeLink = link;
    });
    if (activeId !== lastActiveNavId || immediate) {
      lastActiveNavId = activeId;
      moveNavPill(activeLink, immediate);
    }
  }

  // Hover & keyboard dropdown mega menus
  const dropdowns = Array.from(document.querySelectorAll(".nav-dropdown"));
  dropdowns.forEach(function (dd) {
    const trigger = dd.querySelector(".nav-dropdown-trigger");
    let closeTimer = 0;

    function setOpen(open) {
      window.clearTimeout(closeTimer);
      if (open) {
        dropdowns.forEach(function (other) {
          if (other !== dd) {
            other.classList.remove("open");
            const t = other.querySelector(".nav-dropdown-trigger");
            if (t) t.setAttribute("aria-expanded", "false");
          }
        });
      }
      dd.classList.toggle("open", open);
      if (trigger) trigger.setAttribute("aria-expanded", String(open));
      if (open && window.gsap && !REDUCED_MOTION.matches) {
        const items = dd.querySelectorAll(".nav-dd-link, .nav-dd-item");
        if (items.length) {
          window.gsap.fromTo(items,
            { opacity: 0.15, y: 7 },
            { opacity: 1, y: 0, duration: 0.28, stagger: 0.022, ease: "power2.out", clearProps: "opacity,transform" }
          );
        }
      }
    }

    // Cursor-follow highlight pill inside mega-menu columns
    dd.querySelectorAll(".nav-dd-col").forEach(function (col) {
      const links = Array.from(col.querySelectorAll(".nav-dd-link"));
      if (!links.length) return;
      const hoverPill = document.createElement("span");
      hoverPill.className = "nav-dd-hover-pill";
      hoverPill.setAttribute("aria-hidden", "true");
      col.prepend(hoverPill);
      links.forEach(function (link) {
        link.addEventListener("pointerenter", function () {
          hoverPill.style.opacity = "1";
          if (window.gsap && !REDUCED_MOTION.matches) {
            window.gsap.to(hoverPill, { y: link.offsetTop, height: link.offsetHeight, duration: 0.22, ease: "power3.out", overwrite: "auto" });
          } else {
            hoverPill.style.transform = "translateY(" + link.offsetTop + "px)";
            hoverPill.style.height = link.offsetHeight + "px";
          }
        });
      });
      col.addEventListener("pointerleave", function () {
        hoverPill.style.opacity = "0";
      });
    });

    dd.addEventListener("pointerenter", function (e) {
      if (e.pointerType === "mouse") setOpen(true);
    });
    dd.addEventListener("pointerleave", function (e) {
      if (e.pointerType === "mouse") {
        closeTimer = window.setTimeout(function () { setOpen(false); }, 130);
      }
    });
    if (trigger && trigger.tagName === "BUTTON") {
      trigger.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(!dd.classList.contains("open"));
      });
    }
    dd.addEventListener("focusin", function (e) {
      if (e.target && e.target.matches && e.target.matches(":focus-visible")) setOpen(true);
    });
    dd.addEventListener("focusout", function (e) {
      if (!dd.contains(e.relatedTarget)) setOpen(false);
    });
    document.addEventListener("click", function (e) {
      if (dd.classList.contains("open") && !dd.contains(e.target)) setOpen(false);
    });
    dd.addEventListener("keydown", function (e) {
      if (e.key === "Escape") {
        setOpen(false);
        if (document.activeElement && dd.contains(document.activeElement)) {
          document.activeElement.blur();
        }
      }
    });
    dd.querySelectorAll(".nav-dropdown-panel a").forEach(function (item) {
      item.addEventListener("click", function () { setOpen(false); });
    });
  });

  // Pure-GPU translateX offset for Bob Work floating pill nav (zero margin-left: auto teleport!)
  const bwShell = nav.querySelector(".bw-shell");
  function syncPillOffsets() {
    if (!bwShell || !desktopNav || window.innerWidth <= 960) return;
    const rawMax = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--container-max"));
    const containerMax = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : 1240;
    const actualTopW = Math.min(window.innerWidth - 40, containerMax);
    const navW = desktopNav.offsetWidth;
    if (!navW) return;
    const topX = Math.max(-navW / 2, actualTopW / 2 - navW - 8);
    desktopNav.style.setProperty("--bw-pill-x", topX.toFixed(1) + "px");
    desktopNav.style.setProperty("--bw-pill-x-scrolled", (-navW / 2).toFixed(1) + "px");
  }
  syncPillOffsets();
  window.addEventListener("resize", syncPillOffsets);

  if (window.ResizeObserver && desktopNav) {
    const ro = new ResizeObserver(function () {
      syncPillOffsets();
      updateScrollSpy(true);
    });
    ro.observe(desktopNav);
    if (bwShell) ro.observe(bwShell);
  } else if (bwShell) {
    bwShell.addEventListener("transitionend", function (e) {
      if (e.target === bwShell && e.propertyName === "max-width") {
        updateScrollSpy(true);
      }
    });
  }

  const backToTop = document.getElementById("back-to-top");
  const bttRingFill = document.getElementById("btt-ring-fill");
  const bttCircumference = 2 * Math.PI * 20;
  if (bttRingFill) {
    bttRingFill.style.strokeDasharray = String(bttCircumference);
    bttRingFill.style.strokeDashoffset = String(bttCircumference);
  }
  if (backToTop) {
    backToTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: REDUCED_MOTION.matches ? "instant" : "smooth" });
    });
  }

  let isScrolledState = window.scrollY > 44;
  function updateScrollState() {
    ticking = false;
    const scrollY = window.scrollY;
    // Hysteresis prevents rapid flicker when scrolling near the top threshold
    const nextScrolled = isScrolledState ? scrollY > 18 : scrollY > 40;
    isScrolledState = nextScrolled;
    nav.classList.toggle("scrolled", isScrolledState);

    const range = document.documentElement.scrollHeight - window.innerHeight;
    const progress = clamp(scrollY / Math.max(1, range), 0, 1);
    nav.style.setProperty("--read", String(progress));

    let floatingVisible = false;
    if (bento && downloads && floating) {
      const showAfter = bento.offsetTop;
      const inShowcase = showcase ? (function () {
        if (showcaseScrollTrigger && showcaseScrollTrigger.isActive) return true;
        const target = showcase.closest(".pin-spacer") || showcase;
        const rect = target.getBoundingClientRect();
        return rect.top < window.innerHeight * 0.9 && rect.bottom > window.innerHeight * 0.1;
      })() : false;
      floatingVisible = !inShowcase && scrollY > showAfter && scrollY < downloads.offsetTop - window.innerHeight * 0.5;
      floating.classList.toggle("visible", floatingVisible);
    }
    document.body.classList.toggle("has-floating-cta", floatingVisible);

    if (backToTop) {
      backToTop.classList.toggle("visible", scrollY > 320);
    }
    if (bttRingFill) {
      bttRingFill.style.strokeDashoffset = String(bttCircumference * (1 - progress));
    }
    updateScrollSpy(false);
  }

  window.addEventListener("scroll", function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(updateScrollState);
    }
  }, { passive: true });
  window.addEventListener("resize", function () {
    updateScrollState();
    updateScrollSpy(true);
  });
  updateScrollState();
  updateScrollSpy(true);

  // 1. 全局内部锚点平滑滚动 (避免任何原生跳跃与错位，排除平台选择交互胶囊)
  document.querySelectorAll('a[href^="#"]:not(.hero-pill-btn)').forEach(function (anchor) {
    anchor.addEventListener("click", function (e) {
      const href = anchor.getAttribute("href");
      if (!href || href === "#") return;
      const target = document.querySelector(href);
      if (target) {
        e.preventDefault();
        const navHeight = nav ? nav.offsetHeight : 64;
        let targetTop;
        if (window.ScrollTrigger) {
          const sectionId = href.replace(/^#/, "");
          const st = window.ScrollTrigger.getAll().find(function (s) {
            return s.trigger === target || (s.vars && s.vars.id === sectionId);
          });
          if (st && (st.pin || st === narrativeScrollTrigger || st === showcaseScrollTrigger)) {
            targetTop = st.start;
          }
        }
        if (targetTop === undefined) {
          targetTop = target.getBoundingClientRect().top + window.scrollY - navHeight;
        }
        window.scrollTo({
          top: Math.max(0, targetTop),
          behavior: REDUCED_MOTION.matches ? "instant" : "smooth"
        });

        // 立即高亮对应导航
        const sectionId = href.replace(/^#/, "");
        navLinks.forEach(function (link) {
          link.classList.toggle("active", link.getAttribute("data-nav-section") === sectionId);
        });

        if (history.pushState) {
          history.pushState(null, "", href);
        }
      }
    });
  });

  // 2. 移动端抽屉菜单
  if (toggle && menu) {
    function setMobileMenuOpen(open) {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? localize("关闭导航菜单", "Close menu") : localize("打开导航菜单", "Open menu"));
      menu.classList.toggle("open", open);
      nav.classList.toggle("menu-open", open);
    }

    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && menu.classList.contains("open")) {
        setMobileMenuOpen(false);
        toggle.focus();
      }
    });
    toggle.addEventListener("click", function () {
      const open = toggle.getAttribute("aria-expanded") === "true";
      setMobileMenuOpen(!open);
    });

    menu.querySelectorAll("a").forEach(function (link) {
      link.addEventListener("click", function () {
        setMobileMenuOpen(false);
      });
    });

    document.addEventListener("click", function (event) {
      if (!menu.contains(event.target) && !toggle.contains(event.target)) {
        setMobileMenuOpen(false);
      }
    });

    window.addEventListener("resize", function () {
      if (window.innerWidth > 960 && menu.classList.contains("open")) {
        setMobileMenuOpen(false);
      }
    });
  }

  // 3. 首屏若带 Hash 则就绪后自愈对齐
  function alignToHash() {
    if (!window.location.hash) return;
    const hashTarget = document.querySelector(window.location.hash);
    if (hashTarget) {
      const navHeight = nav ? nav.offsetHeight : 64;
      const targetTop = hashTarget.getBoundingClientRect().top + window.scrollY - navHeight;
      window.scrollTo({ top: Math.max(0, targetTop), behavior: "auto" });
      updateScrollSpy();
    }
  }

  if (window.location.hash) {
    setTimeout(alignToHash, 80);
    window.addEventListener("load", function () {
      setTimeout(alignToHash, 80);
    }, { once: true });
  }
}

// Continuous ambient flowing signal waves — smooth 60fps with zero stutter on client switch.
// Automatically pauses when Hero leaves viewport, tab is hidden, or reduced motion is preferred.
function initSignalField() {
  const canvas = document.getElementById("signal-field");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const hero = document.getElementById("home") || canvas.parentElement;

  const state = {
    ambient: 0,
    drift: 0,
    scroll: 0,
    pulse: 0
  };
  let width = 0;
  let height = 0;
  let rafId = 0;
  let lastTime = 0;
  let inViewport = true;
  let gradient = null;

  function buildGradient() {
    if (!width) return;
    const g = ctx.createLinearGradient(0, 0, width, 0);
    g.addColorStop(0, "#1D63F0");
    g.addColorStop(0.46, "#3478F6");
    g.addColorStop(0.76, "#5A92FF");
    g.addColorStop(1, "#34C4FF");
    gradient = g;
  }

  function draw() {
    if (!width || !height) return;
    ctx.clearRect(0, 0, width, height);
    const phase = state.ambient + state.scroll;
    const amp = 1 + 0.1 * Math.sin(state.drift);
    if (!gradient) buildGradient();
    ctx.strokeStyle = gradient;
    ctx.lineWidth = 0.9;

    const count = width < 700 ? 18 : 30;
    const stepX = width < 700 ? 8 : 7;
    const invW = 1 / width;
    for (let line = 0; line < count; line++) {
      const t = line / count;
      ctx.globalAlpha = (0.05 + 0.155 * t) * (1 + state.pulse * 0.25);
      ctx.beginPath();
      for (let x = 0; x <= width + stepX; x += stepX) {
        const u = x * invW;
        const wave = Math.sin(u * 6.5 + t * 2.9 + phase) * 0.11 * amp;
        const ripple = Math.cos(11 * u - t * 1.8 + phase * 0.72 + state.drift * 0.45) * 0.047 * amp;
        const y = (0.84 - u * 0.46 + wave + ripple + (t - 0.5) * 0.27) * height;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  function resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 1.25);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    buildGradient();
    draw();
  }

  function tick(now) {
    if (!lastTime) lastTime = now;
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    state.ambient += dt * 0.44;
    state.drift += dt * 0.55;
    draw();
    rafId = window.requestAnimationFrame(tick);
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTime = 0;
  }

  function syncLoop() {
    const shouldRun = inViewport && !document.hidden && !REDUCED_MOTION.matches;
    if (shouldRun && !rafId) {
      lastTime = 0;
      rafId = window.requestAnimationFrame(tick);
    } else if (!shouldRun && rafId) {
      stopLoop();
    }
  }

  resize();
  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", syncLoop);
  REDUCED_MOTION.addEventListener("change", function () {
    if (REDUCED_MOTION.matches) {
      stopLoop();
      if (window.gsap) window.gsap.killTweensOf(state);
      state.pulse = 0;
      draw();
    } else {
      syncLoop();
    }
  });

  if ("IntersectionObserver" in window && hero) {
    new IntersectionObserver(function (entries) {
      inViewport = entries.some(function (entry) { return entry.isIntersecting; });
      syncLoop();
    }, { threshold: 0.01 }).observe(hero);
  }

  syncLoop();

  // Gentle opacity glow breath on client switch — zero velocity jerk!
  function sweep() {
    if (REDUCED_MOTION.matches || !window.gsap) return;
    window.gsap.killTweensOf(state, "pulse");
    window.gsap.to(state, {
      pulse: 0.35,
      duration: 0.45,
      ease: "power2.out",
      onComplete: function () {
        window.gsap.to(state, {
          pulse: 0,
          duration: 1.1,
          ease: "power2.inOut"
        });
      }
    });
  }
  canvas.addEventListener("signal", sweep);

  if (window.gsap && window.ScrollTrigger && !REDUCED_MOTION.matches) {
    window.ScrollTrigger.create({
      trigger: "#home",
      start: "top top",
      end: "bottom top",
      scrub: 0.7,
      onUpdate: function (self) {
        if (REDUCED_MOTION.matches) return;
        state.scroll = self.progress * 2.2;
        if (!rafId) draw();
      }
    });
  }
}

function initClientPreview() {
  const clients = Array.from(document.querySelectorAll("[data-client]"));
  const wave = document.querySelector(".sample-signal");
  const replay = document.getElementById("verify-preview");
  const bars = Array.from({ length: 62 }, () => wave.appendChild(document.createElement("i")));
  let verification;
  let active = clients[0];

  function preview(button) {
    const key = button.dataset.client;
    const data = SIMULATOR_DATA[key];
    const latency = parseInt(data.groupLatency, 10);
    if (verification) verification.kill();
    active = button;
    clients.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
    document.getElementById("preview-icon").setAttribute("href", "#client-" + key);
    setText("preview-title", button.textContent.trim());
    setText("preview-url", data.apiUrl);
    setText("preview-model", data.model);
    setText("preview-file", data.configPath);
    bars.forEach((bar, i) => {
      const value = Math.abs(Math.sin(i * 0.23 + latency) * Math.sin(i * 0.97 + latency / 12));
      bar.style.height = (12 + 86 * value) + "%";
    });

    const status = document.getElementById("preview-state");
    function finish() {
      status.classList.remove("testing");
      status.textContent = localize("连接成功", "Connected");
      setText("preview-result", localize("流式验证通过", "Stream verified"));
      setText("preview-time", latency + " ms");
    }
    if (!window.gsap || REDUCED_MOTION.matches) {
      if (window.gsap) window.gsap.set(bars, { scaleY: 1 });
      finish();
      return;
    }
    status.classList.add("testing");
    status.textContent = localize("验证中", "Testing");
    setText("preview-result", localize("模拟流式响应", "Simulating stream"));
    setText("preview-time", "…");
    const gsap = window.gsap;
    gsap.fromTo(".preview-client svg, .preview-body dd, #preview-file",
      { y: 7, opacity: 0.42 }, { y: 0, opacity: 1, stagger: 0.034, duration: 0.28, overwrite: true });
    gsap.fromTo(replay.querySelector("svg"), { rotation: 0 }, { rotation: 360, duration: 0.78, overwrite: true });
    verification = gsap.timeline({ onComplete: finish })
      .fromTo(bars, { scaleY: 0.08 }, { scaleY: 1, stagger: { amount: 0.42 }, ease: "power2.out", duration: 0.26 });
    document.getElementById("signal-field").dispatchEvent(new Event("signal"));
  }
  clients.forEach((button, index) => {
    button.addEventListener("click", () => preview(button));
    button.addEventListener("keydown", event => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      event.preventDefault();
      const target = clients[(index + step + clients.length) % clients.length];
      target.focus({ preventScroll: true });
      preview(target);
    });
  });
  replay.addEventListener("click", () => preview(active));
  REDUCED_MOTION.addEventListener("change", () => preview(active));
  preview(active);
}

/* ==========================================================================
   Opening Brand Intro: GSAP Masked Split Slogan + Elastic SVG Curve Curtain
   (Pattern adapted from Awwwards-style SVG curve curtain + masked split reveal)
   ========================================================================== */
function initBrandIntro() {
  const intro = document.getElementById("brand-intro");
  const root = document.documentElement;
  if (!intro) {
    playHeroEntrance();
    return;
  }

  function finishIntro() {
    root.classList.remove("intro-active");
    root.classList.add("intro-skip");
    intro.style.display = "none";
    intro.setAttribute("aria-hidden", "true");
    if (window.ScrollTrigger) window.ScrollTrigger.refresh();
  }

  // Skip immediately if reduced motion, hash navigation, or GSAP unavailable
  if (root.classList.contains("intro-skip") || REDUCED_MOTION.matches || !window.gsap) {
    finishIntro();
    playHeroEntrance();
    return;
  }

  const gsap = window.gsap;
  const curtainPath = document.getElementById("intro-curtain-path");
  const progressFill = document.getElementById("intro-progress-fill");
  const counterEl = document.getElementById("intro-counter");
  const skipBtn = document.getElementById("intro-skip-btn");
  const progressObj = { value: 0 };
  let exiting = false;

  const flatFull = "M 0,0 L 1000,0 L 1000,1000 Q 500,1000 0,1000 Z";
  const curvedPull = "M 0,0 L 1000,0 L 1000,660 Q 500,1020 0,660 Z";
  const collapsedTop = "M 0,0 L 1000,0 L 1000,0 Q 500,0 0,0 Z";

  if (curtainPath) curtainPath.setAttribute("d", flatFull);

  // Set initial hidden states for masked reveal
  gsap.set(".intro-logo-wrap", { scale: 0.72, opacity: 0 });
  gsap.set(".intro-logo-ring", { scale: 0.65, opacity: 0 });
  gsap.set(".intro-brand, .intro-punct", { yPercent: 112 });
  gsap.set(".intro-char", { yPercent: 118, opacity: 0, rotateZ: 3 });
  gsap.set(".intro-progress-wrap", { opacity: 0, y: 12 });

  const tl = gsap.timeline({
    defaults: { ease: "power3.out" },
    onComplete: finishIntro
  });

  // 1. Logo mark & ring pop in
  tl.to(".intro-logo-wrap", { scale: 1, opacity: 1, duration: 0.5, ease: "back.out(1.6)" }, 0.04)
    .to(".intro-logo-ring", { scale: 1, opacity: 1, duration: 0.55, ease: "power2.out" }, 0.08)
    .fromTo(".intro-orb-a", { x: 40, opacity: 0.35 }, { x: 0, opacity: 0.78, duration: 1.4, ease: "power2.out" }, 0)
    .fromTo(".intro-orb-b", { x: -40, opacity: 0.3 }, { x: 0, opacity: 0.72, duration: 1.4, ease: "power2.out" }, 0)

    // 2. Masked reveal: "Bob AI，"
    .to(".intro-brand, .intro-punct", {
      yPercent: 0,
      duration: 0.72,
      stagger: 0.08,
      ease: "power4.out"
    }, 0.14)

    // 3. Staggered split reveal: "只做靠谱的 AI"
    .to(".intro-char", {
      yPercent: 0,
      opacity: 1,
      rotateZ: 0,
      duration: 0.64,
      stagger: 0.055,
      ease: "power4.out"
    }, 0.34)

    // 4. Progress bar & numeric counter 00 -> 100
    .to(".intro-progress-wrap", { opacity: 1, y: 0, duration: 0.35 }, 0.18)
    .to(progressFill, { scaleX: 1, duration: 1.15, ease: "power2.inOut" }, 0.18)
    .to(progressObj, {
      value: 100,
      duration: 1.15,
      ease: "power2.inOut",
      onUpdate: function () {
        if (counterEl) counterEl.textContent = String(Math.round(progressObj.value)).padStart(2, "0");
      }
    }, 0.18)

    // 5. Brief hold so the tagline lands clearly
    .addLabel("exit", "+=0.22")

    // 6. Curtain exit: lift center content, morph SVG edge into elastic curve, pull up
    .to(".intro-center, .intro-skip-btn", {
      y: -44,
      opacity: 0,
      duration: 0.42,
      ease: "power2.in"
    }, "exit")
    .to(".intro-ambient", { opacity: 0, duration: 0.45, ease: "power2.in" }, "exit")
    .to(curtainPath, {
      attr: { d: curvedPull },
      duration: 0.42,
      ease: "power2.in"
    }, "exit")
    .to(curtainPath, {
      attr: { d: collapsedTop },
      duration: 0.56,
      ease: "power4.inOut"
    }, "exit+=0.34")
    .add(playHeroEntrance, "exit+=0.34");

  function skipNow() {
    if (exiting) return;
    exiting = true;
    tl.kill();
    playHeroEntrance();
    const exitTl = gsap.timeline({ onComplete: finishIntro });
    exitTl.to(".intro-center, .intro-skip-btn, .intro-ambient", { opacity: 0, y: -24, duration: 0.22, ease: "power2.in" }, 0);
    if (curtainPath) {
      exitTl.to(curtainPath, { attr: { d: collapsedTop }, duration: 0.42, ease: "power3.inOut" }, 0.04);
    }
  }

  if (skipBtn) skipBtn.addEventListener("click", function (e) { e.stopPropagation(); skipNow(); });
  intro.addEventListener("click", skipNow);
  const onEsc = function (e) {
    if (e.key === "Escape") {
      document.removeEventListener("keydown", onEsc);
      skipNow();
    }
  };
  document.addEventListener("keydown", onEsc);
  tl.eventCallback("onComplete", function () {
    document.removeEventListener("keydown", onEsc);
    finishIntro();
  });
}

function playHeroEntrance() {
  if (heroEntrancePlayed) return;
  heroEntrancePlayed = true;
  if (!window.gsap || REDUCED_MOTION.matches) return;
  const gsap = window.gsap;
  gsap.timeline({ defaults: { ease: "power3.out", duration: 0.68, clearProps: "transform,opacity,clipPath" } })
    .from(".release-line", { y: 12, opacity: 0 }, 0)
    .from(".hero-line > span", { yPercent: 104, stagger: 0.09 }, 0.04)
    .from(".hero-lead, .hero-actions, .platform-options", { y: 16, opacity: 0, stagger: 0.06 }, 0.16)
    .from(".config-preview", {
      y: 24,
      scale: 0.96,
      opacity: 0,
      clipPath: "inset(0 0 18% 0 round 22px)",
      duration: 0.78,
      ease: "power4.out"
    }, 0.08)
    .from(".preview-body", { y: 14, opacity: 0, duration: 0.5 }, 0.2)
    .fromTo(".client-picker", { "--picker-line": 0 }, { "--picker-line": 1, duration: 0.7, ease: "power3.out" }, 0.24)
    .from(".client-picker button", { y: 12, opacity: 0, stagger: 0.045, duration: 0.48 }, 0.28);
  const signalCanvas = document.getElementById("signal-field");
  if (signalCanvas) signalCanvas.dispatchEvent(new Event("signal"));
}

const PG_CLIENTS = {
  claude: {
    name: "Claude Code",
    group: "Claude code Max",
    fileWin: "%USERPROFILE%\\.claude\\settings.json",
    fileMac: "~/.claude/settings.json",
    filename: "settings.json",
    lang: "JSON",
    endpoint: "https://bob-api.com/v1",
    rate: "100%",
    latency: 138,
    models: ["claude-sonnet-5-5", "claude-3-7-sonnet", "claude-3-5-haiku"],
    lines: function (m) {
      return [
        { k: "keep", t: "{" },
        { k: "keep", t: '  "theme": "dark",' },
        { k: "keep", t: '  "permissions": { "allow": ["Bash"] },' },
        { k: "keep", t: '  "env": {' },
        { k: "add", t: '    "ANTHROPIC_BASE_URL": "https://bob-api.com",' },
        { k: "add", t: '    "ANTHROPIC_AUTH_TOKEN": "sk-••••-••••-9f2a",' },
        { k: "add", t: '    "ANTHROPIC_MODEL": "' + m + '"' },
        { k: "keep", t: "  }" },
        { k: "keep", t: "}" }
      ];
    },
    stream: function (m) {
      return [
        "> POST https://bob-api.com/v1/messages",
        "> [AUTH] Key group: Claude code Max",
        "> [MODEL] " + m,
        "> [STREAM] First token chunk received · 138ms",
        "✓ 200 OK · Ready to write settings.json"
      ];
    }
  },
  cursor: {
    name: "Cursor IDE",
    group: "Claude code Max",
    fileWin: "%USERPROFILE%\\.ai-helper\\cursor_config.json",
    fileMac: "~/.ai-helper/cursor_config.json",
    filename: "cursor_config.json",
    lang: "JSON",
    endpoint: "http://127.0.0.1:8969",
    rate: "99.9%",
    latency: 42,
    models: ["claude-sonnet-5-5", "glm-5.3", "gpt-6.3-astra"],
    lines: function (m) {
      return [
        { k: "keep", t: "{" },
        { k: "keep", t: '  "bridge": { "host": "127.0.0.1", "port": 8969 },' },
        { k: "keep", t: '  "protocol": "connect-rpc-h2c",' },
        { k: "add", t: '  "upstream_url": "https://bob-api.com/v1",' },
        { k: "add", t: '  "api_key": "sk-••••-••••-4c1b",' },
        { k: "add", t: '  "default_model": "' + m + '",' },
        { k: "keep", t: '  "keep_original_settings": true' },
        { k: "keep", t: "}" }
      ];
    },
    stream: function (m) {
      return [
        "> [BRIDGE] Connect-RPC h2c listening on :8969",
        "> [GROUP] Claude code Max · 99.9% SLA",
        "> [MODEL] " + m + " (image + stream)",
        "> [STREAM] First token chunk received · 42ms",
        "✓ 200 OK · Local Bridge healthy"
      ];
    }
  },
  chatgpt: {
    name: "ChatGPT Desktop",
    group: localize("Codex-不降质", "Codex"),
    fileWin: "%USERPROFILE%\\.codex\\config.toml",
    fileMac: "~/.codex/config.toml",
    filename: "config.toml",
    lang: "TOML",
    endpoint: "https://bob-api.com/v1",
    rate: "99.9%",
    latency: 75,
    models: ["gpt-6.3-astra", "gpt-4o", "o3-mini"],
    lines: function (m) {
      return [
        { k: "comment", t: localize("# 原有编辑器设置保持不变", "# Existing settings stay intact") },
        { k: "keep", t: 'approval_policy = "on-request"' },
        { k: "add", t: 'model = "' + m + '"' },
        { k: "add", t: 'model_provider = "bobapi"' },
        { k: "keep", t: "" },
        { k: "keep", t: "[model_providers.bobapi]" },
        { k: "add", t: 'base_url = "https://bob-api.com/v1"' },
        { k: "add", t: 'env_key = "OPENAI_API_KEY"' }
      ];
    },
    stream: function (m) {
      return [
        "> POST https://bob-api.com/v1/responses",
        "> [GROUP] Codex · 99.9% SLA",
        "> [MODEL] " + m,
        "> [STREAM] First token chunk received · 75ms",
        "✓ 200 OK · Ready to update config.toml"
      ];
    }
  },
  workbuddy: {
    name: "WorkBuddy",
    group: localize("国产Token计划", "China models"),
    fileWin: "%USERPROFILE%\\.workbuddy\\models.json",
    fileMac: "~/.workbuddy/models.json",
    filename: "models.json",
    lang: "JSON",
    endpoint: "https://bob-api.com/v1",
    rate: "99.5%",
    latency: 62,
    models: ["glm-5.3", "deepseek-v4.1-flash", "claude-sonnet-5-5"],
    lines: function (m) {
      return [
        { k: "keep", t: "{" },
        { k: "keep", t: '  "workspace": "default",' },
        { k: "add", t: '  "provider": "bob-api",' },
        { k: "add", t: '  "baseUrl": "https://bob-api.com/v1",' },
        { k: "add", t: '  "apiKey": "sk-••••-••••-7e8d",' },
        { k: "add", t: '  "activeModel": "' + m + '",' },
        { k: "keep", t: '  "contextWindow": 262144' },
        { k: "keep", t: "}" }
      ];
    },
    stream: function (m) {
      return [
        "> POST https://bob-api.com/v1/chat/completions",
        "> [GROUP] China models · 99.5% SLA",
        "> [MODEL] " + m + " · 256K context",
        "> [STREAM] First token chunk received · 62ms",
        "✓ 200 OK · Ready to sync models.json"
      ];
    }
  },
  acciowork: {
    name: "Accio Work",
    group: localize("国产Token计划", "China models"),
    fileWin: "%USERPROFILE%\\.ai-helper\\accio_config.json",
    fileMac: "~/.ai-helper/accio_config.json",
    filename: "accio_config.json",
    lang: "JSON",
    endpoint: "http://127.0.0.1:8787",
    rate: "99.8%",
    latency: 115,
    models: ["glm-5.3", "gpt-6.3-astra", "claude-sonnet-5-5"],
    lines: function (m) {
      return [
        { k: "keep", t: "{" },
        { k: "keep", t: '  "listen": "127.0.0.1:8787",' },
        { k: "keep", t: '  "verify_origin": true,' },
        { k: "add", t: '  "upstream": "https://bob-api.com/v1",' },
        { k: "add", t: '  "token": "sk-••••-••••-2a0e",' },
        { k: "add", t: '  "model": "' + m + '"' },
        { k: "keep", t: "}" }
      ];
    },
    stream: function (m) {
      return [
        "> [BRIDGE] Listening on 127.0.0.1:8787",
        "> [SECURITY] Origin & token verified",
        "> [MODEL] " + m,
        "> [STREAM] First token chunk received · 115ms",
        "✓ 200 OK · Accio Work Bridge ready"
      ];
    }
  },
  dsh: {
    name: "DeepSeek Harness",
    group: localize("国产Token计划", "China models"),
    fileWin: "%USERPROFILE%\\.dsh\\profiles\\desktop\\cordis.patch.yml",
    fileMac: "~/.dsh/profiles/desktop/cordis.patch.yml",
    filename: "cordis.patch.yml",
    lang: "YAML",
    endpoint: "https://bob-api.com/",
    rate: "99.9%",
    latency: 58,
    models: ["deepseek-v4.1-flash", "glm-5.3", "claude-sonnet-5-5"],
    lines: function (m) {
      return [
        { k: "comment", t: localize("# 自建路由与注释原样保留", "# Custom routes and comments kept") },
        { k: "keep", t: "routes:" },
        { k: "add", t: "  aihelper-cn:" },
        { k: "add", t: '    baseURL: "https://bob-api.com/v1"' },
        { k: "add", t: '    defaultModel: "' + m + '"' },
        { k: "add", t: "  aihelper-claude: { protocol: anthropic }" },
        { k: "add", t: "  aihelper-codex: { protocol: responses }" },
        { k: "keep", t: "  # official-deepseek: untouched" }
      ];
    },
    stream: function (m) {
      return [
        "> [MODELS] Syncing available chat models",
        "> [ROUTES] cn · claude · codex ready",
        "> [DEFAULT] " + m,
        "> [STREAM] First token chunk received · 58ms",
        "✓ 200 OK · Safe YAML merge complete"
      ];
    }
  }
};

function initCinematicStory() {
  const section = document.getElementById("story");
  if (!section || !section.classList.contains("pg-section")) return;

  const tabsWrap = section.querySelector(".pg-tabs");
  const tabPill = section.querySelector(".pg-tab-pill");
  const clientTabs = Array.from(section.querySelectorAll(".pg-tab"));
  const viewTabs = Array.from(section.querySelectorAll(".pg-vtab"));
  const viewPanels = Array.from(section.querySelectorAll(".pg-view"));
  const osButtons = Array.from(section.querySelectorAll(".pg-os-btn"));
  const modelsWrap = document.getElementById("pg-models");
  const codeOut = document.getElementById("pg-code-output");
  const codeSweep = document.getElementById("pg-code-sweep");
  const beamNode = document.getElementById("pg-beam-node");
  const runBtn = document.getElementById("pg-run-btn");
  const copyBtn = document.getElementById("pg-copy-btn");
  const waveEl = document.getElementById("pg-stream-wave");

  let activeClient = "claude";
  let activeModel = PG_CLIENTS.claude.models[0];
  let activeOs = detectUserOS() === "macos" ? "mac" : "win";
  let activeView = "config";
  let streamToken = 0;

  // Build stream sparkline once
  if (waveEl && !waveEl.childElementCount) {
    for (let i = 0; i < 26; i++) {
      const bar = document.createElement("i");
      bar.style.height = Math.round(24 + Math.abs(Math.sin(i * 0.48) * Math.cos(i * 0.19)) * 74) + "%";
      waveEl.appendChild(bar);
    }
  }

  function moveTabPill(target, immediate) {
    if (!tabsWrap || !tabPill || !target) return;
    tabsWrap.classList.add("has-pill");
    const x = target.offsetLeft;
    const w = target.offsetWidth;
    if (!w) return;
    if (window.gsap) window.gsap.killTweensOf(tabPill);
    const snap = immediate || REDUCED_MOTION.matches;
    if (snap) {
      tabPill.style.transition = "none";
    } else {
      tabPill.style.transition = "";
    }
    tabPill.style.transform = "translate3d(" + x + "px, 0, 0)";
    tabPill.style.width = w + "px";
    if (snap) {
      void tabPill.offsetWidth;
      tabPill.style.transition = "";
    }
  }

  function pulseBeam() {
    if (codeSweep) {
      codeSweep.classList.remove("is-running");
      void codeSweep.offsetWidth;
      codeSweep.classList.add("is-running");
    }
    if (beamNode && window.gsap && !REDUCED_MOTION.matches) {
      window.gsap.fromTo(beamNode, { scale: 0.85 }, { scale: 1, duration: 0.42, ease: "back.out(2.2)", overwrite: true });
    }
  }

  function renderCode() {
    const cfg = PG_CLIENTS[activeClient];
    if (!cfg || !codeOut) return;
    codeOut.textContent = "";
    cfg.lines(activeModel).forEach(function (entry) {
      const row = document.createElement("span");
      row.className = "pg-line" + (entry.k === "add" ? " is-add" : entry.k === "comment" ? " is-comment" : "");
      const mark = document.createElement("em");
      mark.textContent = entry.k === "add" ? "+" : " ";
      const code = document.createElement("span");
      code.textContent = entry.t;
      row.append(mark, code);
      codeOut.appendChild(row);
    });
  }

  function renderModels() {
    const cfg = PG_CLIENTS[activeClient];
    if (!cfg || !modelsWrap) return;
    modelsWrap.textContent = "";
    cfg.models.forEach(function (m) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pg-mchip" + (m === activeModel ? " active" : "");
      btn.textContent = m;
      btn.addEventListener("click", function () {
        activeModel = m;
        modelsWrap.querySelectorAll(".pg-mchip").forEach(function (el) { el.classList.toggle("active", el === btn); });
        renderCode();
        pulseBeam();
        if (activeView === "stream") runStreamPreview(true);
      });
      modelsWrap.appendChild(btn);
    });
  }

  function setView(viewName) {
    activeView = viewName;
    viewTabs.forEach(function (t) {
      const active = t.getAttribute("data-pg-view") === viewName;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", String(active));
    });
    viewPanels.forEach(function (p) {
      const active = p.getAttribute("data-pg-panel") === viewName;
      p.classList.toggle("active", active);
      if (active && window.gsap && !REDUCED_MOTION.matches) {
        window.gsap.fromTo(p, { opacity: 0.25, y: 8 }, { opacity: 1, y: 0, duration: 0.3, ease: "power2.out", clearProps: "opacity,transform" });
      }
    });
    if (viewName === "stream") runStreamPreview(true);
  }

  function runStreamPreview(animate) {
    const cfg = PG_CLIENTS[activeClient];
    const logEl = document.getElementById("pg-stream-log");
    const ttftEl = document.getElementById("pg-stream-ttft");
    const pillEl = document.getElementById("pg-status-pill");
    if (!cfg || !logEl) return;

    const token = ++streamToken;
    const lines = cfg.stream(activeModel);
    if (waveEl && window.gsap && animate && !REDUCED_MOTION.matches) {
      window.gsap.fromTo(waveEl.children,
        { scaleY: 0.15, opacity: 0.4 },
        { scaleY: 1, opacity: 1, duration: 0.36, stagger: { amount: 0.45 }, ease: "back.out(1.6)", overwrite: true }
      );
    }

    if (!animate || REDUCED_MOTION.matches) {
      logEl.textContent = lines.join("\n");
      if (ttftEl) ttftEl.textContent = cfg.latency + " ms";
      if (pillEl) pillEl.innerHTML = "<i></i>200 OK · " + cfg.latency + "ms";
      return;
    }

    logEl.textContent = "";
    if (ttftEl) ttftEl.textContent = "…";
    if (pillEl) pillEl.innerHTML = "<i></i>" + localize("握手中…", "Testing…");
    let i = 0;
    function tick() {
      if (token !== streamToken) return;
      if (i >= lines.length) {
        if (ttftEl) ttftEl.textContent = cfg.latency + " ms";
        if (pillEl) pillEl.innerHTML = "<i></i>200 OK · " + cfg.latency + "ms";
        return;
      }
      logEl.textContent += (i ? "\n" : "") + lines[i];
      i += 1;
      window.setTimeout(tick, i === 1 ? 120 : 220);
    }
    tick();
  }

  function applyClient(key, immediate) {
    const cfg = PG_CLIENTS[key];
    if (!cfg) return;
    activeClient = key;
    activeModel = cfg.models[0];
    currentTab = key;

    const activeTabEl = clientTabs.find(function (t) { return t.getAttribute("data-pg-client") === key; });
    clientTabs.forEach(function (t) {
      const active = t === activeTabEl;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", String(active));
    });
    moveTabPill(activeTabEl, immediate);

    const iconUse = document.getElementById("pg-client-icon");
    if (iconUse) iconUse.setAttribute("href", "#client-" + key);
    setText("pg-client-name", cfg.name);
    setText("pg-group-badge", localize("专属分组 · ", "Key group · ") + cfg.group);
    setText("pg-file-path", activeOs === "mac" ? cfg.fileMac : cfg.fileWin);
    setText("pg-endpoint", cfg.endpoint);
    setText("pg-code-filename", cfg.filename);
    setText("pg-code-lang", cfg.lang);
    setText("pg-sla-note", (english ? "Sample uptime " : "示例可用率 ") + cfg.rate + " · " + cfg.latency + "ms");
    const pillEl = document.getElementById("pg-status-pill");
    if (pillEl) pillEl.innerHTML = "<i></i>200 OK · " + cfg.latency + "ms";

    renderModels();
    renderCode();
    if (!immediate) {
      pulseBeam();
      if (activeView === "stream") runStreamPreview(true);
    }
  }

  clientTabs.forEach(function (t) {
    t.addEventListener("click", function () {
      const key = t.getAttribute("data-pg-client");
      if (key) applyClient(key, false);
    });
  });

  viewTabs.forEach(function (t) {
    t.addEventListener("click", function () {
      const v = t.getAttribute("data-pg-view");
      if (v) setView(v);
    });
  });

  osButtons.forEach(function (btn) {
    const isActive = btn.getAttribute("data-pg-os") === activeOs;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
    btn.addEventListener("click", function () {
      activeOs = btn.getAttribute("data-pg-os") || "win";
      osButtons.forEach(function (b) {
        const a = b === btn;
        b.classList.toggle("active", a);
        b.setAttribute("aria-pressed", String(a));
      });
      const cfg = PG_CLIENTS[activeClient];
      setText("pg-file-path", activeOs === "mac" ? cfg.fileMac : cfg.fileWin);
      pulseBeam();
    });
  });

  if (runBtn) {
    runBtn.addEventListener("click", function () {
      pulseBeam();
      setView("stream");
      showToast(localize("正在模拟流式握手测试…", "Running simulated stream test…"));
    });
  }

  if (copyBtn) {
    copyBtn.addEventListener("click", function () {
      const cfg = PG_CLIENTS[activeClient];
      const text = cfg.lines(activeModel).map(function (l) { return l.t; }).join("\n");
      copyToClipboard(text, localize("示例配置已复制", "Sample config copied"));
    });
  }

  window.addEventListener("resize", function () {
    const current = clientTabs.find(function (t) { return t.getAttribute("data-pg-client") === activeClient; });
    moveTabPill(current, true);
  });

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      const current = clientTabs.find(function (t) { return t.getAttribute("data-pg-client") === activeClient; });
      moveTabPill(current, true);
    });
  }

  if (window.ResizeObserver && tabsWrap) {
    new ResizeObserver(function () {
      const current = clientTabs.find(function (t) { return t.getAttribute("data-pg-client") === activeClient; });
      moveTabPill(current, true);
    }).observe(tabsWrap);
  }

  applyClient("claude", true);
  window.requestAnimationFrame(function () {
    const current = clientTabs.find(function (t) { return t.getAttribute("data-pg-client") === activeClient; });
    moveTabPill(current, true);
  });
  runStreamPreview(false);
}

/* ==========================================================================
   Dual-Track Reverse Marquee with Scroll-Velocity Acceleration
   (Inspired by Anime.js timeScale velocity coupling)
   ========================================================================== */
function initDualMarquee() {
  const band = document.querySelector(".marquee-band.marquee-dual");
  if (!band || !window.gsap || REDUCED_MOTION.matches) return;

  const gsap = window.gsap;
  const rows = Array.from(band.querySelectorAll(".marquee-row"));
  if (!rows.length) return;

  band.classList.add("is-gsap");

  const tweens = [];

  function syncMarqueeTracks() {
    rows.forEach(function (row, idx) {
      const track = row.querySelector(".marquee-track");
      const baseGroup = track ? track.querySelector(".marquee-group:not([aria-hidden='true'])") : null;
      if (!track || !baseGroup) return;
      const baseWidth = baseGroup.getBoundingClientRect().width;
      if (baseWidth < 10) return;
      // Ensure each half of the track covers at least the full viewport width so 4K/ultrawide screens never show gaps.
      const halfCopies = Math.max(1, Math.ceil((window.innerWidth + 160) / baseWidth));
      const targetTotal = halfCopies * 2;
      while (track.children.length < targetTotal) {
        const clone = baseGroup.cloneNode(true);
        clone.setAttribute("aria-hidden", "true");
        track.appendChild(clone);
      }
      while (track.children.length > targetTotal && track.children.length > 2) {
        track.removeChild(track.lastElementChild);
      }
      // Keep physical scroll velocity constant across all screen widths (~40 px/s and ~35 px/s).
      const speedPxPerSec = idx === 0 ? 40 : 35;
      const duration = Math.max(12, (baseWidth * halfCopies) / speedPxPerSec);
      const existing = tweens[idx];
      if (existing) {
        const p = existing.progress();
        existing.duration(duration).progress(p);
      } else {
        const isRight = row.getAttribute("data-marquee-dir") === "right";
        tweens[idx] = gsap.fromTo(
          track,
          { xPercent: isRight ? -50 : 0 },
          {
            xPercent: isRight ? 0 : -50,
            duration: duration,
            ease: "none",
            repeat: -1
          }
        );
      }
    });
  }

  syncMarqueeTracks();
  let marqueeResizeTimer = 0;
  window.addEventListener("resize", function () {
    window.clearTimeout(marqueeResizeTimer);
    marqueeResizeTimer = window.setTimeout(syncMarqueeTracks, 150);
  });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(syncMarqueeTracks).catch(function () {});
  }

  function tweenSpeed(target, duration, ease, overwrite) {
    tweens.forEach(function (tw) {
      if (!tw) return;
      const vars = { timeScale: target, duration: duration, overwrite: overwrite };
      if (ease) vars.ease = ease;
      gsap.to(tw, vars);
    });
  }

  band.addEventListener("pointerenter", function () {
    tweenSpeed(0.15, 0.35, null, true);
  });
  band.addEventListener("pointerleave", function () {
    tweenSpeed(1, 0.45, null, true);
  });

  if (window.ScrollTrigger) {
    let settleTimer = 0;
    window.ScrollTrigger.create({
      start: 0,
      end: "max",
      onUpdate: function (self) {
        const velocity = Math.min(Math.abs(self.getVelocity()), 2600);
        const boost = 1 + (velocity / 900);
        tweenSpeed(boost, 0.18, null, "auto");
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(function () {
          tweenSpeed(1, 0.65, "power2.out", "auto");
        }, 120);
      }
    });
  }
}

/* ==========================================================================
   4-Act Scroll Storytelling (#narrative) — Pinned on Desktop, Click on Mobile
   ========================================================================== */
function initScrollNarrative() {
  const section = document.getElementById("narrative");
  if (!section) return;

  const steps = Array.from(section.querySelectorAll(".sn-step"));
  const panels = Array.from(section.querySelectorAll(".sn-panel"));
  const railFill = document.getElementById("sn-rail-fill");
  const winFill = document.getElementById("sn-win-progress-fill");
  const winTitle = document.getElementById("sn-win-title");
  const winBadge = document.getElementById("sn-win-badge");
  const waveBars = document.getElementById("sn-wave-bars");

  const meta = [
    { title: "STEP 01 · ENVIRONMENT SCAN", badge: "SCANNING" },
    { title: "STEP 02 · KEY GROUP ROUTING", badge: "AUTO VAULT" },
    { title: "STEP 03 · STREAM VERIFICATION", badge: "200 OK" },
    { title: "STEP 04 · ATOMIC WRITE", badge: "SAFE SYNC" }
  ];

  if (waveBars && !waveBars.childElementCount) {
    for (let i = 0; i < 24; i++) {
      const bar = document.createElement("i");
      bar.style.height = Math.round(22 + Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.22)) * 76) + "%";
      waveBars.appendChild(bar);
    }
  }

  let activeIdx = -1;

  function showAct(index, animate) {
    const clamped = clamp(index, 0, steps.length - 1);
    if (clamped === activeIdx) return;
    activeIdx = clamped;

    steps.forEach(function (step, i) {
      step.classList.toggle("active", i === clamped);
    });
    panels.forEach(function (panel, i) {
      panel.classList.toggle("active", i === clamped);
    });
    if (winTitle) winTitle.textContent = meta[clamped].title;
    if (winBadge) winBadge.textContent = meta[clamped].badge;

    if (!animate || !window.gsap || REDUCED_MOTION.matches) return;
    const gsap = window.gsap;
    const activePanel = panels[clamped];
    if (activePanel) {
      gsap.fromTo(activePanel,
        { opacity: 0.25, y: 12, clipPath: "inset(0 0 12% 0 round 12px)" },
        { opacity: 1, y: 0, clipPath: "inset(0 0 0% 0 round 12px)", duration: 0.44, ease: "power3.out", clearProps: "opacity,transform,clipPath" }
      );
    }

    if (clamped === 0) {
      gsap.fromTo(activePanel.querySelectorAll(".sn-scan-chip"),
        { opacity: 0, y: 10 },
        { opacity: 1, y: 0, duration: 0.34, stagger: { amount: 0.24, grid: [3, 2], from: "center" }, ease: "power2.out", clearProps: "opacity,transform" }
      );
    } else if (clamped === 1) {
      activePanel.querySelectorAll(".sn-draw-path").forEach(function (path, i) {
        const len = path.getTotalLength ? path.getTotalLength() : 200;
        gsap.fromTo(path,
          { strokeDasharray: len, strokeDashoffset: len },
          { strokeDashoffset: 0, duration: 0.65, delay: i * 0.08, ease: "power2.out" }
        );
      });
    } else if (clamped === 2) {
      if (waveBars) {
        gsap.fromTo(waveBars.children,
          { scaleY: 0.12 },
          { scaleY: 1, duration: 0.36, stagger: { amount: 0.42 }, ease: "back.out(1.5)" }
        );
      }
      const mark = activePanel.querySelector(".sn-check-mark");
      if (mark && mark.getTotalLength) {
        const len = mark.getTotalLength();
        gsap.fromTo(mark,
          { strokeDasharray: len, strokeDashoffset: len },
          { strokeDashoffset: 0, duration: 0.55, delay: 0.12, ease: "power2.out" }
        );
      }
    } else if (clamped === 3) {
      gsap.fromTo(activePanel.querySelectorAll(".sn-atomic-row"),
        { opacity: 0, x: -12 },
        { opacity: 1, x: 0, duration: 0.38, stagger: 0.09, ease: "power3.out", clearProps: "opacity,transform" }
      );
    }
  }

  function updateProgressBars(p) {
    const scale = clamp(0.08 + p * 0.92, 0.08, 1);
    if (railFill) railFill.style.transform = "scaleY(" + scale + ")";
    if (winFill) winFill.style.transform = "scaleX(" + scale + ")";
  }

  steps.forEach(function (btn, idx) {
    btn.addEventListener("click", function () {
      if (narrativeScrollTrigger) {
        const target = narrativeScrollTrigger.start + (narrativeScrollTrigger.end - narrativeScrollTrigger.start) * ((idx + 0.15) / steps.length);
        window.scrollTo({ top: target, behavior: REDUCED_MOTION.matches ? "instant" : "smooth" });
      } else {
        showAct(idx, true);
        updateProgressBars((idx + 1) / steps.length);
      }
    });
  });

  showAct(0, false);
  updateProgressBars(0.2);

  if (!window.gsap || !window.ScrollTrigger) return;
  window.gsap.registerPlugin(window.ScrollTrigger);
  const mm = window.gsap.matchMedia();
  mm.add("(min-width: 960px) and (prefers-reduced-motion: no-preference)", function () {
    narrativeScrollTrigger = window.ScrollTrigger.create({
      id: "narrative",
      trigger: section,
      start: "top top",
      end: function () {
        return "+=" + Math.round(Math.min(Math.max(window.innerHeight * 1.15, 960), 1500));
      },
      pin: true,
      anticipatePin: 1,
      scrub: 0.35,
      invalidateOnRefresh: true,
      onUpdate: function (self) {
        updateProgressBars(self.progress);
        const idx = Math.min(steps.length - 1, Math.floor(self.progress * steps.length));
        showAct(idx, true);
      }
    });
    return function () {
      if (narrativeScrollTrigger) {
        narrativeScrollTrigger.kill();
        narrativeScrollTrigger = null;
      }
    };
  });
}

function initSectionMotion() {
  if (!window.gsap || !window.ScrollTrigger) return;
  const gsap = window.gsap;
  gsap.registerPlugin(window.ScrollTrigger);
  gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
    const sectionSelector = ".pg-tabs-wrap, .pg-shell, .pg-guarantees > div, .header-left, .capability-card, .route-switch, .setup-route, .faq-item, .download-platform-nav, .download-primary, .download-compact, .security-strip, .updates-toolbar, .footer-grid";
    const revealed = new WeakSet();

    function revealItem(items, immediate) {
      const pending = Array.from(items).filter(el => el && !revealed.has(el));
      if (!pending.length) return;
      pending.forEach(el => revealed.add(el));
      if (immediate) {
        gsap.set(pending, { clearProps: "opacity,transform" });
        return;
      }
      gsap.fromTo(pending,
        { opacity: 0.35, y: 18 },
        { opacity: 1, y: 0, duration: 0.44, ease: "power3.out", stagger: 0.035, clearProps: "opacity,transform", overwrite: true }
      );
    }

    window.ScrollTrigger.batch(sectionSelector, {
      start: "top 98%",
      once: true,
      interval: 0.03,
      batchMax: 8,
      onEnter: items => revealItem(items, false),
      onEnterBack: items => revealItem(items, true)
    });

    // Subtle upward entrance for section headings (never hide at opacity:0 or full clipPath)
    gsap.utils.toArray(".section-heading").forEach(heading => {
      const title = heading.querySelector("h2");
      const meta = heading.querySelectorAll(".section-kicker, p");
      const tl = gsap.timeline({
        scrollTrigger: { trigger: heading, start: "top 96%", once: true }
      });
      if (meta.length) {
        tl.fromTo(meta,
          { opacity: 0.45, y: 10 },
          { opacity: 1, y: 0, duration: 0.36, stagger: 0.03, ease: "power2.out", clearProps: "opacity,transform", immediateRender: false },
          0
        );
      }
      if (title) {
        tl.fromTo(title,
          { opacity: 0.45, y: 16 },
          { opacity: 1, y: 0, duration: 0.44, ease: "power3.out", clearProps: "opacity,transform", immediateRender: false },
          0.02
        );
      }
    });

    // Safety sweep: ensure elements in or above view always finish at full opacity
    function sweepVisible() {
      const threshold = window.innerHeight * 1.1;
      document.querySelectorAll(sectionSelector + ", .section-heading, .section-heading h2, .section-heading .section-kicker, .section-heading p").forEach(el => {
        const rect = el.getBoundingClientRect();
        if (rect.top < threshold && rect.bottom > -6000) {
          if (parseFloat(getComputedStyle(el).opacity) < 0.99) {
            gsap.set(el, { opacity: 1, y: 0, clipPath: "none", clearProps: "opacity,transform,clipPath" });
            revealed.add(el);
          }
        }
      });
    }
    if (window.IntersectionObserver) {
      const io = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting && !revealed.has(entry.target)) {
            revealItem([entry.target], false);
          }
        });
      }, { rootMargin: "40px 0px" });
      document.querySelectorAll(sectionSelector).forEach(el => io.observe(el));
    }
    let sweepTimer = 0;
    window.addEventListener("scroll", () => {
      window.clearTimeout(sweepTimer);
      sweepTimer = window.setTimeout(sweepVisible, 160);
    }, { passive: true });
    window.addEventListener("hashchange", () => window.setTimeout(sweepVisible, 240));
    window.ScrollTrigger.addEventListener("refresh", sweepVisible);
    // Anime.js-inspired 2D center-out stagger for the 6 client cards (transform only — no double opacity flash)
    gsap.from(".agent-orbit > div", {
      scrollTrigger: { trigger: ".agent-orbit", start: "top 90%", once: true },
      scale: 0.9,
      y: 14,
      duration: 0.48,
      stagger: { amount: 0.34, grid: [2, 3], from: "center" },
      ease: "back.out(1.4)",
      clearProps: "transform"
    });
    gsap.to(".preview-stage", {
      scrollTrigger: { trigger: "#home", start: "top top", end: "bottom top", scrub: 0.5 },
      yPercent: -6, ease: "none"
    });
  });
}

/* Scroll-triggered numeric count-ups & memory gauge fill */
function initMetricCounters() {
  if (!window.gsap || !window.ScrollTrigger || REDUCED_MOTION.matches) return;
  const gsap = window.gsap;

  document.querySelectorAll("[data-count-range]").forEach(function (el) {
    const parts = (el.getAttribute("data-count-range") || "").split(",").map(Number);
    const suffix = el.getAttribute("data-count-suffix") || "";
    if (parts.length !== 2 || parts.some(isNaN)) return;
    const obj = { a: 0, b: 0 };
    window.ScrollTrigger.create({
      trigger: el,
      start: "top 90%",
      once: true,
      onEnter: function () {
        gsap.to(obj, {
          a: parts[0],
          b: parts[1],
          duration: 0.9,
          ease: "power2.out",
          onUpdate: function () {
            el.textContent = Math.round(obj.a) + "–" + Math.round(obj.b) + suffix;
          }
        });
        const fill = el.parentElement && el.parentElement.querySelector(".metric-gauge-fill");
        if (fill) {
          gsap.fromTo(fill, { scaleX: 0 }, { scaleX: 1, duration: 1.0, ease: "power3.out" });
        }
      }
    });
  });

  document.querySelectorAll("[data-count-num]").forEach(function (el) {
    const target = parseFloat(el.getAttribute("data-count-num"));
    const prefix = el.getAttribute("data-count-prefix") || "";
    const decimals = parseInt(el.getAttribute("data-count-decimals") || "0", 10);
    if (isNaN(target)) return;
    const obj = { val: 0 };
    window.ScrollTrigger.create({
      trigger: el,
      start: "top 92%",
      once: true,
      onEnter: function () {
        gsap.to(obj, {
          val: target,
          duration: 1.05,
          ease: "power2.out",
          onUpdate: function () {
            el.textContent = prefix + obj.val.toFixed(decimals);
          }
        });
      }
    });
  });
}

/* Subtle ambient heartbeat cycle across the 6 client cards in Bento */
function initAgentPulse() {
  const cards = Array.from(document.querySelectorAll(".agent-orbit > div"));
  if (!cards.length || REDUCED_MOTION.matches) return;
  let idx = 0;
  let paused = false;
  const container = document.querySelector(".agent-orbit");
  if (container) {
    container.addEventListener("pointerenter", function () {
      paused = true;
      cards.forEach(function (c) { c.classList.remove("is-pulse"); });
    });
    container.addEventListener("pointerleave", function () { paused = false; });
  }
  window.setInterval(function () {
    if (paused || document.hidden) return;
    cards.forEach(function (c, i) { c.classList.toggle("is-pulse", i === idx); });
    idx = (idx + 1) % cards.length;
  }, 1900);
}

/* Mask-expanding Config Snapshot <dialog> */
function initConfigSnapshotDialog() {
  const dialog = document.getElementById("config-snapshot-dialog");
  const trigger = document.getElementById("native-open-demo");
  if (!dialog || !trigger) return;

  trigger.addEventListener("click", function () {
    dialog.showModal();
    if (window.gsap && !REDUCED_MOTION.matches) {
      window.gsap.fromTo(dialog,
        { opacity: 0.4, clipPath: "inset(14% 14% 14% 14% round 26px)", scale: 0.96 },
        { opacity: 1, clipPath: "inset(0% 0% 0% 0% round 22px)", scale: 1, duration: 0.42, ease: "power3.out", clearProps: "opacity,clipPath,transform" }
      );
    }
  });

  dialog.addEventListener("click", function (event) {
    if (event.target === dialog) dialog.close();
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && dialog.open) {
      event.preventDefault();
      dialog.close();
    }
  });
}

function initWorkflowMotion() {
  const routeSwitch = document.querySelector(".route-switch");
  const buttons = Array.from(document.querySelectorAll(".route-switch button"));
  let pill = null;

  if (routeSwitch && buttons.length) {
    pill = document.createElement("span");
    pill.className = "route-switch-pill";
    pill.setAttribute("aria-hidden", "true");
    routeSwitch.prepend(pill);
    routeSwitch.classList.add("has-pill");
  }

  function moveRoutePill(target, immediate) {
    if (!routeSwitch || !pill || !target) return;
    const swRect = routeSwitch.getBoundingClientRect();
    const btnRect = target.getBoundingClientRect();
    const x = btnRect.left - swRect.left;
    const width = btnRect.width;
    if (window.gsap && !REDUCED_MOTION.matches && !immediate) {
      window.gsap.to(pill, { x: x, width: width, duration: 0.34, ease: "power3.out", overwrite: "auto" });
    } else {
      pill.style.transform = "translateX(" + x + "px)";
      pill.style.width = width + "px";
    }
  }

  function playPipeline(panel) {
    if (!panel) return;
    const nodes = Array.from(panel.querySelectorAll(".wf-node"));
    const lineDraw = panel.querySelector(".wf-line-draw");
    const pulseDot = panel.querySelector(".wf-pulse-dot");

    nodes.forEach(function (n) { n.classList.remove("is-lit"); });

    if (!window.gsap || REDUCED_MOTION.matches) {
      nodes.forEach(function (n) { n.classList.add("is-lit"); });
      return;
    }

    const gsap = window.gsap;
    if (lineDraw) {
      const len = lineDraw.getTotalLength ? lineDraw.getTotalLength() : 750;
      gsap.fromTo(lineDraw,
        { strokeDasharray: len, strokeDashoffset: len },
        { strokeDashoffset: 0, duration: 0.85, ease: "power2.out", overwrite: true }
      );
    }
    if (pulseDot) {
      gsap.killTweensOf(pulseDot);
      gsap.fromTo(pulseDot,
        { attr: { cx: 125 }, opacity: 1 },
        { attr: { cx: 875 }, duration: 2.4, repeat: -1, ease: "power1.inOut", repeatDelay: 0.35 }
      );
    }
    nodes.forEach(function (node, i) {
      window.setTimeout(function () { node.classList.add("is-lit"); }, 120 + i * 160);
    });
    gsap.fromTo(nodes,
      { y: 14 },
      { y: 0, duration: 0.46, stagger: 0.1, ease: "power3.out", clearProps: "transform", overwrite: true }
    );
  }

  const initialBtn = buttons.find(b => b.getAttribute("aria-pressed") === "true") || buttons[0];
  if (initialBtn) {
    window.requestAnimationFrame(() => moveRoutePill(initialBtn, true));
    window.addEventListener("resize", () => {
      const current = buttons.find(b => b.getAttribute("aria-pressed") === "true") || buttons[0];
      moveRoutePill(current, true);
    });
  }

  buttons.forEach(button => {
    button.addEventListener("click", () => {
      moveRoutePill(button, false);
      buttons.forEach(option => {
        const selected = option === button;
        option.setAttribute("aria-pressed", String(selected));
        const panel = document.getElementById(option.getAttribute("aria-controls"));
        if (!panel) return;
        panel.hidden = !selected;
        if (selected) {
          playPipeline(panel);
          if (window.gsap && !REDUCED_MOTION.matches) {
            window.gsap.fromTo(panel,
              { opacity: 0.35, clipPath: "inset(0 12% 0 0)" },
              { opacity: 1, clipPath: "inset(0 0% 0 0)", duration: 0.44, ease: "power3.out", clearProps: "opacity,clipPath" }
            );
            const note = panel.querySelector("p");
            if (note) {
              window.gsap.fromTo(note, { y: 10, opacity: 0 }, { y: 0, opacity: 1, duration: 0.38, delay: 0.12, overwrite: true });
            }
          }
        }
      });
    });
  });

  if (!("IntersectionObserver" in window)) return;
  const observer = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.target.classList.contains("wf-pipeline")) {
        if (entry.isIntersecting) {
          playPipeline(entry.target.closest(".setup-route"));
          observer.unobserve(entry.target);
        }
      } else {
        entry.target.classList.toggle("in-view", entry.isIntersecting);
      }
    });
  }, { threshold: 0.25 });
  document.querySelectorAll(".path-diagram, .branch-diagram, .wf-pipeline").forEach(el => observer.observe(el));
}

function initSpotlightCards() {
  if (!FINE_POINTER.matches || REDUCED_MOTION.matches) return;
  document.querySelectorAll(".spotlight-card").forEach(function (card) {
    card.addEventListener("pointermove", function (event) {
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mouse-x", event.clientX - rect.left + "px");
      card.style.setProperty("--mouse-y", event.clientY - rect.top + "px");
    });
  });
}

function initMagneticTargets() {
  if (!FINE_POINTER.matches || REDUCED_MOTION.matches || !window.gsap) return;
  document.querySelectorAll(".magnetic-target").forEach(function (target) {
    target.addEventListener("pointermove", function (event) {
      const rect = target.getBoundingClientRect();
      const x = event.clientX - rect.left - rect.width / 2;
      const y = event.clientY - rect.top - rect.height / 2;
      window.gsap.to(target, { x: x * 0.12, y: y * 0.16, duration: 0.28, ease: "power2.out" });
    });
    target.addEventListener("pointerleave", function () {
      window.gsap.to(target, { x: 0, y: 0, duration: 0.55, ease: "elastic.out(1, 0.45)" });
    });
  });
}

const releaseHighlights = {
  "v1.0.94": ["Announcement center", "Filter unread or important notices, set reminders and read cached updates offline."],
  "v1.0.93": ["Account keys and macOS Keychain", "Account keys stay on BobAPI. Confirm manual keys separately for TaijiAI."],
  "v1.0.92": ["DR key groups", "Clearer group selection and a refreshed app icon."],
  "v1.0.91": ["Token switching", "Recover more reliably when changing key groups."],
  "v1.0.90": ["Model selection", "Check ChatGPT model compatibility and use Claude in Cursor."],
  "v1.0.89": ["Getting started", "A new home screen for beginners and a skill catalog."],
  "v1.0.88": ["WorkBuddy context", "The context window expands from 32K to 256K."],
  "v1.0.87": ["DeepSeek Harness", "Route models across three protocols with a single key."],
  "v1.0.86": ["Telemetry transport", "Telemetry connections now use HTTPS throughout."],
  "v1.0.85": ["Display fixes", "Improved rendering on high-resolution screens."]
};

function initProductUpdates() {
  const section = document.getElementById("updates");
  if (!section) return;
  const status = section.querySelector("#updates-status");
  const search = section.querySelector("#updates-search");
  const list = section.querySelector("#updates-list");
  const more = section.querySelector("#updates-more");
  const template = section.querySelector("#update-template");
  const reader = section.querySelector("dialog");
  const article = reader.querySelector("article");

  function openNote(note) {
    reader.querySelector("h3").textContent = "AI Helper " + note.tag;
    // HTML 由构建脚本生成，Markdown 源文件内的原始 HTML 已转义。
    if (english) {
      const title = document.createElement("h4");
      title.textContent = note.title;
      const summary = document.createElement("p");
      summary.textContent = note.summary;
      const original = document.createElement("details");
      const label = document.createElement("summary");
      label.textContent = "Full release notes (Chinese)";
      const content = document.createElement("div");
      content.lang = "zh-CN";
      content.innerHTML = note.html;
      original.append(label, content);
      article.replaceChildren(title, summary, original);
    } else {
      article.innerHTML = note.html;
    }
    reader.showModal();
    article.scrollTop = 0;
  }

  reader.addEventListener("click", event => {
    if (event.target === reader) reader.close();
  });

  function showNotes(notes) {
    if (!notes?.length) {
      status.textContent = localize("暂时无法加载更新记录", "Release notes unavailable");
      return;
    }
    section.querySelector("#updates-fallback").hidden = true;
    if (english) {
      notes = notes.map(note => {
        const [title, summary] = releaseHighlights[note.tag] ||
          ["Release " + note.tag, "Full release notes available in Chinese."];
        return { ...note, title, summary };
      });
    }
    search.disabled = false;
    const index = notes.map(note =>
      [note.tag, note.date, note.title, note.summary, note.html.replace(/<[^>]+>/g, "")].join(" ").toLowerCase()
    );
    let results;
    function appendPage() {
      const start = list.childElementCount;
      const added = [];
      for (const note of results.slice(start, start + 5)) {
        const row = template.content.firstElementChild.cloneNode(true);
        row.querySelector(".update-meta strong").textContent = note.tag;
        row.querySelector("time").textContent = note.date;
        if (note === notes[0]) {
          const badge = document.createElement("span");
          badge.textContent = localize("最新", "Latest");
          row.querySelector(".update-meta").append(badge);
        }
        row.querySelector(".update-copy strong").textContent = note.title;
        row.querySelector(".update-copy span").textContent = note.summary;
        row.addEventListener("click", () => openNote(note));
        list.append(row);
        added.push(row);
      }
      if (added.length && window.gsap && !REDUCED_MOTION.matches) {
        window.gsap.fromTo(added,
          { opacity: 0, y: 14 },
          { opacity: 1, y: 0, duration: 0.42, stagger: 0.045, ease: "power3.out", clearProps: "opacity,transform" }
        );
      }
      more.hidden = list.childElementCount >= results.length;
      if (start) list.children[start].focus({ preventScroll: true });
      // 全局刷新会打断从顶部导航发起的平滑滚动。仅重算下方问答的入场位置。
      window.ScrollTrigger?.getAll().forEach(trigger => {
        if (trigger.trigger?.closest("#faq")) trigger.refresh();
      });
    }

    function filterNotes() {
      const query = search.value.trim().toLowerCase();
      const versionOnly = /^v?\d+(\.\d+){0,2}$/.test(query);
      results = notes.filter((note, i) => versionOnly
        ? note.tag.startsWith("v" + query.replace(/^v/, ""))
        : index[i].includes(query));
      status.textContent = results.length ? (english ? results.length + (results.length === 1 ? " release" : " releases") : "共 " + results.length + " 个版本") : localize("未找到匹配的版本，试试其他关键词", "No releases found. Try another keyword.");
      list.replaceChildren();
      appendPage();
    }
    search.addEventListener("input", filterNotes);
    more.addEventListener("click", appendPage);
    filterNotes();
  }

  function load() {
    const script = document.createElement("script");
    script.src = section.dataset.source;
    script.onload = () => showNotes(window.releaseNotes);
    script.onerror = () => showNotes([]);
    document.head.append(script);
  }
  if (!window.IntersectionObserver || location.hash === "#updates") return load();
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      observer.disconnect();
      load();
    }
  }, { rootMargin: "800px" });
  observer.observe(section);
}

function initFaq() {
  document.querySelectorAll(".faq-trigger").forEach(function (trigger) {
    trigger.addEventListener("click", function () {
      const item = trigger.closest(".faq-item");
      const open = trigger.getAttribute("aria-expanded") === "true";
      document.querySelectorAll(".faq-item").forEach(function (otherItem) {
        const otherTrigger = otherItem.querySelector(".faq-trigger");
        otherItem.classList.remove("open");
        if (otherTrigger) otherTrigger.setAttribute("aria-expanded", "false");
      });
      if (!open) {
        item.classList.add("open");
        trigger.setAttribute("aria-expanded", "true");
        if (window.gsap && !REDUCED_MOTION.matches) {
          window.gsap.fromTo(item.querySelector(".faq-panel p"), { y: -6, opacity: 0.3 },
            { y: 0, opacity: 1, duration: 0.25, overwrite: true });
        }
      }
    });
  });
}

function initUtilityActions() {
  const cloneButton = document.getElementById("copy-clone-command");
  if (cloneButton) cloneButton.addEventListener("click", function () {
    copyToClipboard("git clone https://github.com/TF49/AI-Helper.git", localize("Git 克隆命令已复制", "Git command copied"));
  });

  document.querySelectorAll("#btn-copy-checksum").forEach(function (btn) {
    btn.addEventListener("click", function () {
      copyToClipboard(activeReleasePageUrl, localize("官方发布页链接已复制", "Release link copied"));
    });
  });

  document.querySelectorAll(".btn-copy-checksum-mac").forEach(function (btn) {
    btn.addEventListener("click", function () {
      copyToClipboard(activeMacReleasePageUrl, localize("macOS 发布页链接已复制", "macOS release link copied"));
    });
  });

  ["open-config-demo"].forEach(function (id) {
    const button = document.getElementById(id);
    if (button) button.addEventListener("click", function () {
      showToast(localize("演示：已通过默认编辑器打开配置文件", "Demo · Opened config in default editor"));
    });
  });
}

let latestReleaseData = null;

/**
 * 智能检索当前用户操作系统 ('macos' | 'windows')
 */
function detectUserOS() {
  const ua = (navigator.userAgent || "").toLowerCase();
  const platform = (navigator.platform || "").toLowerCase();
  const uadPlatform = (navigator.userAgentData && typeof navigator.userAgentData.platform === "string")
    ? navigator.userAgentData.platform.toLowerCase()
    : "";

  // 1. 优先检索 macOS 特征 (Macintosh, macOS, MacIntel, Mac OS X 等)
  if (uadPlatform.includes("mac") || platform.includes("mac") || ua.includes("macintosh") || ua.includes("mac os x")) {
    return "macos";
  }

  // 2. 检索 Windows 特征 (Windows, Win32, Win64, WOW64 等)
  if (uadPlatform.includes("win") || platform.includes("win") || ua.includes("windows") || ua.includes("win32") || ua.includes("win64")) {
    return "windows";
  }

  // 默认适配 Windows
  return "windows";
}

let currentSelectedPlatform = detectUserOS();

/**
 * 切换与更新首页 Hero 立即下载按钮及平台快捷胶囊
 * @param {'windows'|'macos'} platform - 目标平台
 * @param {boolean} [updateDownloadTable=false] - 是否同步切换下方下载专区面板
 */
function updateHeroPlatformUI(platform, updateDownloadTable) {
  currentSelectedPlatform = platform;
  const tag = (latestReleaseData && latestReleaseData.tag)
    ? (latestReleaseData.tag.indexOf("v") === 0 ? latestReleaseData.tag : "v" + latestReleaseData.tag)
    : CURRENT_VERSION;

  const heroBtn = document.getElementById("btn-hero-download");
  const heroBtnText = document.getElementById("hero-btn-text");

  let downloadUrl = "";
  let btnLabel = "";

  const macTag = (latestReleaseData && latestReleaseData.macArm64Tag) || MAC_SIGNED_TAG;
  const macArm64FileName = (latestReleaseData && latestReleaseData.macArm64FileName) || ("AI-Helper-" + macTag + "-macOS-aarch64.dmg");
  const setupFileName = (latestReleaseData && latestReleaseData.setupFileName) || ("AI-Helper-" + tag + "-Windows-x64-Setup.exe");

  if (platform === "macos") {
    downloadUrl = (latestReleaseData && latestReleaseData.macArm64Url)
      ? latestReleaseData.macArm64Url
      : ("https://helper.bob-api.com/downloads/" + macArm64FileName);
    btnLabel = localize("下载 macOS ARM 版", "Get for Mac (ARM)");
  } else {
    downloadUrl = (latestReleaseData && latestReleaseData.setupUrl)
      ? latestReleaseData.setupUrl
      : (GITHUB_RELEASES_URL + "/download/" + tag + "/AI-Helper-" + tag + "-Windows-x64-Setup.exe");
    btnLabel = localize("下载 Windows 版", "Get for Windows");
  }

  if (heroBtn) {
    heroBtn.href = downloadUrl;
    heroBtn.setAttribute("data-current-os", platform);
  }
  if (heroBtnText) {
    heroBtnText.textContent = btnLabel;
  }

  // 同步高亮快捷架构选择胶囊
  document.querySelectorAll(".hero-pill-btn").forEach(function (pill) {
    const isTarget = pill.getAttribute("data-target-tab") === platform;
    pill.classList.toggle("active", isTarget);
    pill.setAttribute("aria-pressed", String(isTarget));
  });

  // 更新校验和展示文件名：Windows 与 macOS 各自绑定对应的校验条，避免串台
  setText("checksum-setup-filename", setupFileName);
  setText("checksum-mac-filename", macArm64FileName);

  // 同步联动下方下载专区选项卡（静默切换面板，不引发任何页面滚动或跳转）
  if (updateDownloadTable && typeof window.switchDlTab === "function") {
    window.switchDlTab(platform);
  }
}

function applyReleaseData(data) {
  if (!data.tag) return;
  latestReleaseData = data;
  const tag = data.tag.indexOf("v") === 0 ? data.tag : "v" + data.tag;
  const macTag = data.macArm64Tag || MAC_SIGNED_TAG;
  const macReleasesUrl = data.macReleasesUrl || MAC_RELEASES_URL;
  const macHasX64 = typeof data.macX64Available === "boolean" ? data.macX64Available : MAC_HAS_X64;

  const setupFileName = data.setupFileName || "AI-Helper-" + tag + "-Windows-x64-Setup.exe";
  const zipFileName = "AI-Helper-" + tag + "-Windows-x64-Standalone.zip";
  const macArm64FileName = data.macArm64FileName || "AI-Helper-" + macTag + "-macOS-aarch64.dmg";
  const macX64FileName = data.macX64FileName || (macHasX64 ? "AI-Helper-" + macTag + "-macOS-x64.dmg" : "");

  const setupUrl = data.setupUrl || GITHUB_RELEASES_URL + "/download/" + tag + "/" + setupFileName;
  const zipUrl = data.zipUrl || GITHUB_RELEASES_URL + "/download/" + tag + "/" + zipFileName;
  const macArm64GithubUrl = macReleasesUrl + "/download/" + macTag + "/" + macArm64FileName;
  const macArm64Url = data.macArm64Url || "https://helper.bob-api.com/downloads/" + macArm64FileName;
  const macX64Url = data.macX64Url || (macHasX64 && macX64FileName ? "https://helper.bob-api.com/downloads/" + macX64FileName : macReleasesUrl);

  const fastSetupUrl = data.fastSetupUrl || GHFAST_PREFIX + setupUrl;
  const fastZipUrl = data.fastZipUrl || GHFAST_PREFIX + zipUrl;
  const fastMacArm64Url = data.fastMacArm64Url || GHFAST_PREFIX + macArm64GithubUrl;
  const fastMacX64Url = data.fastMacX64Url || (macHasX64 && macX64FileName ? GHFAST_PREFIX + macReleasesUrl + "/download/" + macTag + "/" + macX64FileName : macReleasesUrl);

  activeReleasePageUrl = data.releasePageUrl || GITHUB_RELEASES_URL + "/tag/" + tag;
  activeMacReleasePageUrl = data.macArm64ReleasePageUrl || macReleasesUrl + "/tag/" + macTag;

  document.querySelectorAll(".current-version-tag").forEach(function (element) { element.textContent = tag; });
  document.querySelectorAll(".mac-signed-version-tag").forEach(function (element) { element.textContent = macTag; });

  // Windows 下载链接
  setLink("link-dl-setup", setupUrl);
  setLink("link-dl-fast-setup", fastSetupUrl);
  setLink("link-dl-zip", zipUrl);
  setLink("link-dl-fast-zip", fastZipUrl);

  // macOS 下载链接（独立维护仓库）
  const btnMacOss = document.getElementById("btn-dl-mac-arm64-oss");
  if (btnMacOss) btnMacOss.style.display = data.ossMacArm64DownloadUrl ? "" : "none";
  setLink("link-dl-mac-arm64", macArm64Url);
  setLink("link-dl-mac-arm64-fast", fastMacArm64Url);
  setLink("link-dl-mac-x64", macX64Url);
  setLink("link-dl-mac-x64-fast", fastMacX64Url);
  const linkMacX64 = document.getElementById("link-dl-mac-x64");
  if (linkMacX64) {
    linkMacX64.textContent = macHasX64
      ? localize("本站下载 ↗", "Direct download ↗")
      : localize("查看 macOS 发布页 ↗", "macOS releases ↗");
  }
  const linkMacX64Fast = document.getElementById("link-dl-mac-x64-fast");
  if (linkMacX64Fast) linkMacX64Fast.style.display = macHasX64 ? "" : "none";

  // 根据检测到的用户平台同步更新 Hero 立即下载按钮及胶囊
  updateHeroPlatformUI(currentSelectedPlatform, false);
}

async function initReleaseInfo() {
  applyReleaseData({ tag: CURRENT_VERSION });

  if (window.location.protocol === "file:") return;

  // 依次尝试同源镜像站、本地静态文件、远程镜像与动态配置（本地预览跳过 /downloads/* 避免控制台 404）
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[\:\:1\])$/i.test(window.location.hostname);
  const versionEndpoints = isLocalHost
    ? ["/version.json", "/download-config.json"]
    : [
      "/downloads/version.json",
      "/version.json",
      "/download-config.json",
      "https://helper.bob-api.com/downloads/version.json"
    ];

  for (const endpoint of versionEndpoints) {
    try {
      const response = await fetchWithTimeout(endpoint + "?t=" + Date.now(), { cache: "no-store" }, 3000);
      if (response.ok) {
        const data = await response.json();
        if (data && (data.tag || data.version)) {
          const directUrl = data.setupDownloadUrl || (data.channels && data.channels.direct && data.channels.direct.downloadUrl);
          const ossUrl = data.ossSetupDownloadUrl || (data.channels && data.channels.oss && data.channels.oss.downloadUrl);
          const mirrorUrl = data.fastSetupDownloadUrl || (data.channels && data.channels.mirror && data.channels.mirror.downloadUrl);

          // macOS 分流
          const macArm64Direct = data.macArm64DownloadUrl || (data.macosChannels && data.macosChannels.arm64 && data.macosChannels.arm64.direct);
          const macArm64Oss = data.ossMacArm64DownloadUrl || (data.macosChannels && data.macosChannels.arm64 && data.macosChannels.arm64.oss);
          const macArm64Mirror = data.fastMacArm64DownloadUrl || (data.macosChannels && data.macosChannels.arm64 && data.macosChannels.arm64.mirror);

          const macX64Direct = data.macX64DownloadUrl || (data.macosChannels && data.macosChannels.x64 && data.macosChannels.x64.direct);
          const macX64Mirror = data.fastMacX64DownloadUrl || (data.macosChannels && data.macosChannels.x64 && data.macosChannels.x64.mirror);

          applyReleaseData({
            tag: data.tag || "v" + data.version,
            setupUrl: directUrl,
            ossSetupDownloadUrl: ossUrl,
            zipUrl: data.zipDownloadUrl,
            fastSetupUrl: mirrorUrl,
            fastZipUrl: data.fastZipDownloadUrl,
            macArm64Tag: data.macArm64Tag || (data.macosChannels && data.macosChannels.arm64 && data.macosChannels.arm64.version),
            macArm64Url: macArm64Direct,
            ossMacArm64DownloadUrl: macArm64Oss,
            fastMacArm64Url: macArm64Mirror,
            macArm64ReleasePageUrl: data.macArm64ReleasePageUrl || (data.macosChannels && data.macosChannels.arm64 && data.macosChannels.arm64.releasePage),
            macReleasesUrl: data.macReleasesUrl || (data.macosChannels && data.macosChannels.x64 && data.macosChannels.x64.releasePage),
            macX64Available: typeof data.macX64Available === "boolean"
              ? data.macX64Available
              : (data.macosChannels && data.macosChannels.x64 && typeof data.macosChannels.x64.available === "boolean"
                ? data.macosChannels.x64.available
                : undefined),
            macX64Url: macX64Direct,
            fastMacX64Url: macX64Mirror,
            releasePageUrl: data.releasePageUrl,
            setupFileName: data.setupFileName,
            macArm64FileName: data.macArm64FileName,
            macX64FileName: data.macX64FileName
          });
          return;
        }
      }
    } catch (_) {
      // 忽略单个源请求失败，继续尝试下一个源
    }
  }

  // 最终兜底：若全部分流文件不可用，尝试读取 GitHub Release 最新 Tag
  try {
    const ghRes = await fetchWithTimeout("https://api.github.com/repos/" + GITHUB_REPO + "/releases/latest", { cache: "no-store" }, 3000);
    if (ghRes.ok) {
      const ghData = await ghRes.json();
      if (ghData && ghData.tag_name) {
        applyReleaseData({ tag: ghData.tag_name });
      }
    }
  } catch (_) {}
}

/**
 * 访问后端接口获取下载地址（解耦设计：前端不写死外部链接，由服务端/配置文件下发）
 * @param {string} channel 通道标识，例如 'oss' | 'direct' | 'mirror'
 * @returns {Promise<string|null>} 真实的下载目标 URL
 */
async function fetchDownloadUrlFromBackend(channel) {
  // 1. 优先请求后端动态 API 接口 (/api/download?channel=xxx)
  const apiEndpoints = [
    "/api/download?channel=" + encodeURIComponent(channel),
    "/api/get-download-url?channel=" + encodeURIComponent(channel)
  ];

  for (const api of apiEndpoints) {
    try {
      const res = await fetchWithTimeout(api + "&t=" + Date.now(), { cache: "no-store" }, 3000);
      if (res.ok) {
        const json = await res.json();
        if (json && json.downloadUrl) {
          return json.downloadUrl;
        }
      }
    } catch (_) {}
  }

  // 2. 备用读取配置文件接口（download-config.json）
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[\:\:1\])$/i.test(window.location.hostname);
  const configEndpoints = isLocalHost
    ? ["/download-config.json"]
    : [
      "/downloads/download-config.json",
      "/download-config.json"
    ];

  for (const endpoint of configEndpoints) {
    try {
      const res = await fetchWithTimeout(endpoint + "?t=" + Date.now(), { cache: "no-store" }, 3000);
      if (res.ok) {
        const data = await res.json();
        if (data && data.channels && data.channels[channel] && data.channels[channel].downloadUrl) {
          return data.channels[channel].downloadUrl;
        }
      }
    } catch (_) {}
  }

  // 3. 尝试从已获取的 releaseData 缓存读取
  if (latestReleaseData) {
    if (channel === "oss" && latestReleaseData.ossSetupDownloadUrl) {
      return latestReleaseData.ossSetupDownloadUrl;
    }
  }

  // 4. 兜底读取 version.json 配置文件
  const versionEndpoints = isLocalHost
    ? ["/version.json"]
    : [
      "/downloads/version.json",
      "/version.json"
    ];

  for (const endpoint of versionEndpoints) {
    try {
      const res = await fetchWithTimeout(endpoint + "?t=" + Date.now(), { cache: "no-store" }, 3000);
      if (res.ok) {
        const data = await res.json();
        if (channel === "oss" && data.ossSetupDownloadUrl) {
          return data.ossSetupDownloadUrl;
        }
        if (channel === "direct" && data.setupDownloadUrl) {
          return data.setupDownloadUrl;
        }
      }
    } catch (_) {}
  }

  return null;
}

/**
 * 初始化动态下载按钮事件
 */
function initDynamicDownloadButtons() {
  const btnOss = document.getElementById("btn-dl-oss");
  if (!btnOss) return;

  btnOss.addEventListener("click", async function (e) {
    e.preventDefault();
    if (btnOss.dataset.loading === "true") return;

    btnOss.dataset.loading = "true";
    const textSpan = document.getElementById("btn-dl-oss-text") || btnOss;
    const originalText = textSpan.textContent;
    textSpan.textContent = localize("正在获取下载地址...", "Getting link…");
    btnOss.style.opacity = "0.75";
    btnOss.style.pointerEvents = "none";
    showToast(localize("正在连接后端接口获取 OSS 高速下载通道...", "Connecting to mirror…"));

    try {
      const downloadUrl = await fetchDownloadUrlFromBackend("oss");
      if (!downloadUrl) {
        throw new Error(localize("后端接口或配置未返回有效的下载地址", "Invalid download link"));
      }

      showToast(localize("已成功获取 OSS 下载地址，正在拉起下载...", "Starting download…"));

      // 前端拉起文件下载
      const trigger = document.createElement("a");
      trigger.href = downloadUrl;
      trigger.download = "";
      trigger.target = "_blank";
      trigger.rel = "noopener noreferrer";
      document.body.appendChild(trigger);
      trigger.click();
      document.body.removeChild(trigger);
    } catch (err) {
      console.error(localize("[Download] 获取下载链接异常:", "[Download] Link unavailable"), err);
      showToast(localize("获取下载链接失败，请稍后重试或使用备用通道", "Try again or use a mirror."));
    } finally {
      btnOss.dataset.loading = "false";
      textSpan.textContent = originalText;
      btnOss.style.opacity = "";
      btnOss.style.pointerEvents = "";
    }
  });
}


async function fetchWithTimeout(url, options, timeout) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(function () { controller.abort(); }, timeout);
  try {
    const response = await fetch(url, Object.assign({}, options, { signal: controller.signal }));
    window.clearTimeout(timeoutId);
    return response;
  } catch (error) {
    window.clearTimeout(timeoutId);
    throw error;
  }
}

function copyToClipboard(text, message) {
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).then(function () {
      showToast(message || localize("已复制", "Copied"));
    }).catch(function () {
      fallbackCopy(text, message);
    });
  } else {
    fallbackCopy(text, message);
  }
}

function fallbackCopy(text, message) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand("copy");
    showToast(message || localize("已复制", "Copied"));
  } catch (_) {
    showToast(localize("复制失败，请手动复制", "Copy failed. Select the text to copy it."));
  }
  document.body.removeChild(textarea);
}

function showToast(message) {
  const toast = document.getElementById("toast-notification");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(function () { toast.classList.remove("show"); }, 2600);
}

function setText(id, value) {
  const element = document.getElementById(id);
  if (element) element.textContent = value;
}

function setLink(id, href) {
  const element = document.getElementById(id);
  if (element && href) element.href = href;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pad(value) {
  return String(value).padStart(2, "0");
}

/* React-Bits: DecryptedText 字符解密引擎 */
function runDecryptedText(element, targetText) {
  if (!element) return;
  const finalText = targetText || element.getAttribute("data-text") || element.textContent;
  if (!finalText) return;
  
  if (element._decryptTimer) {
    clearInterval(element._decryptTimer);
    element._decryptTimer = null;
  }

  const chars = "!@#$%^&*()_+-=<>?/~[]{}ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const length = finalText.length;
  let currentStep = 0;
  const totalSteps = Math.max(10, Math.min(22, Math.floor(length * 0.8)));

  element._decryptTimer = setInterval(function () {
    currentStep++;
    const progress = currentStep / totalSteps;
    const revealedLength = Math.floor(progress * length);
    let scrambled = "";

    for (let i = 0; i < length; i++) {
      if (i < revealedLength) {
        scrambled += finalText[i];
      } else {
        scrambled += chars[Math.floor(Math.random() * chars.length)];
      }
    }

    element.textContent = scrambled;

    if (currentStep >= totalSteps) {
      clearInterval(element._decryptTimer);
      element._decryptTimer = null;
      element.textContent = finalText;
    }
  }, 32);
}

/* 通道分组智能遥测监控引擎 (React-Bits + GSAP) */
function initGroupMonitorSection() {
  const card = document.getElementById("card-group-monitor");
  if (!card) return;

  const tabsList = card.querySelector(".group-tabs-list");
  const tabPill = card.querySelector(".group-tab-pill");
  const tabs = Array.from(document.querySelectorAll(".group-tab-btn"));
  const modeButtons = Array.from(document.querySelectorAll(".view-mode-toggle .mode-btn"));
  const refreshButton = document.getElementById("btn-group-refresh");
  const tooltip = document.getElementById("monitor-tooltip");

  function moveGroupTabPill(target, immediate) {
    if (!tabsList || !tabPill || !target) return;
    tabsList.classList.add("has-pill");
    const x = target.offsetLeft;
    const y = target.offsetTop;
    const width = target.offsetWidth;
    const height = target.offsetHeight;
    if (!width || !height) return;
    tabPill.style.opacity = "1";
    if (window.gsap && !REDUCED_MOTION.matches && !immediate) {
      window.gsap.killTweensOf(tabPill);
      window.gsap.to(tabPill, { x: x, y: y, width: width, height: height, duration: 0.24, ease: "power3.out", overwrite: true });
    } else {
      if (window.gsap) window.gsap.killTweensOf(tabPill);
      tabPill.style.transform = "translate3d(" + x + "px, " + y + "px, 0)";
      tabPill.style.width = width + "px";
      tabPill.style.height = height + "px";
    }
  }

  function showMonitorTooltip(target, text) {
    if (!tooltip || !target) return;
    const container = tooltip.parentElement;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    tooltip.textContent = text;
    tooltip.style.left = clamp(tRect.left - cRect.left + tRect.width / 2, 70, Math.max(70, cRect.width - 70)) + "px";
    tooltip.style.top = (tRect.top - cRect.top - 8) + "px";
    tooltip.classList.add("show");
    tooltip.setAttribute("aria-hidden", "false");
  }

  function hideMonitorTooltip() {
    if (!tooltip) return;
    tooltip.classList.remove("show");
    tooltip.setAttribute("aria-hidden", "true");
  }

  function attachBarInteractions(track, labels) {
    const items = Array.from(track.children);
    items.forEach(function (el, idx) {
      el.addEventListener("pointerenter", function () {
        showMonitorTooltip(el, labels[idx]);
        if (items[idx - 1]) items[idx - 1].classList.add("is-neighbor");
        if (items[idx + 1]) items[idx + 1].classList.add("is-neighbor");
      });
      el.addEventListener("pointerleave", function () {
        if (items[idx - 1]) items[idx - 1].classList.remove("is-neighbor");
        if (items[idx + 1]) items[idx + 1].classList.remove("is-neighbor");
        hideMonitorTooltip();
      });
    });
  }

  let activeKey = "chatgpt";
  let activeMode = "ribbon";

  function renderGroupData(key, animateBars) {
    const data = GROUP_MONITOR_DATA[key];
    if (!data) return;

    activeKey = key;

    // 1. 基础元数据
    setText("widget-group-name", data.groupName);
    setText("widget-group-tag", data.tag);

    // 2. 字符解密 (React-Bits DecryptedText)
    const statusPill = document.getElementById("widget-live-status");
    if (statusPill) runDecryptedText(statusPill, data.statusText);

    const guideDesc = document.getElementById("widget-guide-desc");
    if (guideDesc) guideDesc.textContent = data.guide;

    // 3. GSAP 数值平滑滚轮动画
    if (window.gsap && !REDUCED_MOTION.matches) {
      const gsap = window.gsap;

      // 成功率数值
      const rateEl = document.getElementById("hud-metric-rate");
      if (rateEl) {
        const curRate = parseFloat(rateEl.textContent) || 90;
        const targetRate = data.successRate;
        const rateObj = { val: curRate };
        gsap.to(rateObj, {
          val: targetRate,
          duration: 0.75,
          ease: "power2.out",
          onUpdate: function () {
            rateEl.textContent = rateObj.val.toFixed(1) + "%";
          }
        });
      }

      // TTFT 延迟数值
      const latEl = document.getElementById("hud-metric-latency");
      if (latEl) {
        const curLat = parseInt(latEl.textContent, 10) || 50;
        const targetLat = data.latencyVal;
        const latObj = { val: curLat };
        gsap.to(latObj, {
          val: targetLat,
          duration: 0.75,
          ease: "power2.out",
          onUpdate: function () {
            latEl.textContent = Math.round(latObj.val) + "ms";
          }
        });
      }

      // 累计有效请求数值滚轮
      const reqEl = document.getElementById("hud-metric-requests");
      if (reqEl) {
        const curReq = parseInt(String(reqEl.textContent).replace(/,/g, ""), 10) || 0;
        const targetReq = parseInt(String(data.totalRequests).replace(/,/g, ""), 10) || 0;
        const reqObj = { val: curReq };
        gsap.to(reqObj, {
          val: targetReq,
          duration: 0.78,
          ease: "power2.out",
          onUpdate: function () {
            reqEl.textContent = Math.round(reqObj.val).toLocaleString("en-US");
          }
        });
      }
    } else {
      setText("hud-metric-rate", data.successRate.toFixed(1) + "%");
      setText("hud-metric-latency", data.latency);
      setText("hud-metric-requests", data.totalRequests);
    }

    setText("hud-metric-failed", data.failed);
    setText("hud-metric-health", localize("健康指数 ", "Health ") + (data.health || 100));
    const failedEl = document.getElementById("hud-metric-failed");
    if (failedEl) {
      const hasWarning = data.failed.indexOf("0 ") !== 0;
      failedEl.classList.toggle("text-emerald", !hasWarning);
      failedEl.classList.toggle("text-amber", hasWarning);
    }

    // 4. 渲染三大图表视图
    renderRibbonView(data.ribbonPoints, animateBars);
    renderAreaView(data.ribbonPoints);
    renderBarView(data.ribbonPoints, animateBars);
  }

  function renderRibbonView(points, animate) {
    const track = document.getElementById("ribbon-track");
    if (!track) return;
    track.textContent = "";

    const labels = [];
    points.forEach(function (pt, idx) {
      const seg = document.createElement("div");
      seg.className = "ribbon-segment" + (pt.rate < 95 ? " rate-jitter" : pt.rate < 100 ? " rate-99" : "");
      const label = "#" + (idx + 1) + " · " + pt.rate + "% · " + pt.lat + "ms";
      seg.setAttribute("aria-label", label);
      labels.push(label);
      track.appendChild(seg);
    });
    attachBarInteractions(track, labels);

    if (animate && window.gsap && !REDUCED_MOTION.matches) {
      window.gsap.fromTo(
        track.children,
        { scaleY: 0, opacity: 0.2 },
        { scaleY: 1, opacity: 1, duration: 0.4, stagger: 0.012, ease: "power2.out" }
      );
    }
  }

  function renderAreaView(points) {
    const fillPath = document.getElementById("area-fill-path");
    const strokePath = document.getElementById("area-stroke-path");
    if (!fillPath || !strokePath) return;

    const width = 600;
    const height = 70;
    const step = width / (points.length - 1);

    const lats = points.map(function (pt) { return pt.lat; });
    const minLat = Math.min.apply(null, lats);
    const maxLat = Math.max.apply(null, lats);
    const avgLat = lats.reduce(function (a, b) { return a + b; }, 0) / lats.length;
    // 以均值为中心、至少 ±10% 的纵轴范围，避免小幅抖动被放大成剧烈波形
    const half = Math.max((maxLat - minLat) / 2, avgLat * 0.1);
    const lo = avgLat - half;
    const hi = avgLat + half;
    const coords = points.map(function (pt, i) {
      const norm = (pt.lat - lo) / (hi - lo);
      const y = Math.max(8, Math.min(62, height - (norm * (height - 16) + 8)));
      return { x: i * step, y: y };
    });

    setText("area-lat-range", minLat + "ms ~ " + maxLat + "ms");
    // 抖动率 = TTFT 标准差 / 均值（变异系数）
    const variance = lats.reduce(function (acc, v) { return acc + (v - avgLat) * (v - avgLat); }, 0) / lats.length;
    const jitter = (Math.sqrt(variance) / avgLat) * 100;
    setText("area-jitter", "< " + Math.max(0.1, Math.ceil(jitter * 10) / 10).toFixed(1) + "%");

    let d = "M " + coords[0].x.toFixed(1) + " " + coords[0].y.toFixed(1);
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const cx = ((prev.x + curr.x) / 2).toFixed(1);
      d += " C " + cx + " " + prev.y.toFixed(1) + ", " + cx + " " + curr.y.toFixed(1) + ", " + curr.x.toFixed(1) + " " + curr.y.toFixed(1);
    }

    strokePath.setAttribute("d", d);
    const fillD = d + " L " + width + " " + height + " L 0 " + height + " Z";
    fillPath.setAttribute("d", fillD);

    if (window.gsap && !REDUCED_MOTION.matches) {
      window.gsap.fromTo(
        strokePath,
        { strokeDasharray: 700, strokeDashoffset: 700 },
        { strokeDashoffset: 0, duration: 0.85, ease: "power2.out" }
      );
    }
  }

  function renderBarView(points, animate) {
    const track = document.getElementById("bar-track");
    if (!track) return;
    track.textContent = "";

    const labels = [];
    points.forEach(function (pt, idx) {
      const bar = document.createElement("div");
      bar.className = "bar-column";
      const hPercent = Math.min(95, Math.max(28, Math.round((pt.lat / 150) * 85 + 10)));
      bar.style.height = hPercent + "%";
      const label = "#" + (idx + 1) + " · " + pt.lat + "ms · " + pt.rate + "%";
      bar.setAttribute("aria-label", label);
      labels.push(label);
      track.appendChild(bar);
    });
    attachBarInteractions(track, labels);

    if (animate && window.gsap && !REDUCED_MOTION.matches) {
      window.gsap.fromTo(
        track.children,
        { scaleY: 0 },
        { scaleY: 1, duration: 0.45, stagger: 0.012, ease: "power2.out", transformOrigin: "bottom" }
      );
    }
  }

  // 1. Tab 切换（支持方向键 / Home / End 漫游焦点）
  const panel = document.getElementById("group-monitor-panel");

  function selectTab(button, focus) {
    const key = button.getAttribute("data-group-key");
    if (!key) return;
    if (focus) button.focus();
    if (key === activeKey) return;

    tabs.forEach(function (t) {
      const isActive = t === button;
      t.classList.toggle("active", isActive);
      t.setAttribute("aria-selected", isActive ? "true" : "false");
      t.setAttribute("tabindex", isActive ? "0" : "-1");
    });
    moveGroupTabPill(button, false);
    if (panel && button.id) panel.setAttribute("aria-labelledby", button.id);

    renderGroupData(key, true);
  }

  tabs.forEach(function (button, index) {
    button.addEventListener("click", function () {
      selectTab(button, false);
    });
    button.addEventListener("keydown", function (event) {
      let next = -1;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabs.length - 1;
      if (next < 0) return;
      event.preventDefault();
      selectTab(tabs[next], true);
    });
  });

  // 2. 视图模式切换 (Ribbon / Area / Bar)
  modeButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      const mode = btn.getAttribute("data-mode");
      if (!mode || mode === activeMode) return;

      modeButtons.forEach(function (b) {
        const isActive = b === btn;
        b.classList.toggle("active", isActive);
        b.setAttribute("aria-checked", isActive ? "true" : "false");
      });
      activeMode = mode;

      const views = [
        { name: "ribbon", el: document.getElementById("chart-view-ribbon") },
        { name: "area", el: document.getElementById("chart-view-area") },
        { name: "bar", el: document.getElementById("chart-view-bar") }
      ];

      views.forEach(function (v) {
        if (!v.el) return;
        if (v.name === mode) {
          v.el.classList.add("active");
          if (window.gsap && !REDUCED_MOTION.matches) {
            window.gsap.fromTo(v.el,
              { opacity: 0.2, clipPath: "inset(0 100% 0 0)" },
              { opacity: 1, clipPath: "inset(0 0% 0 0)", duration: 0.52, ease: "power3.out", clearProps: "opacity,clipPath" }
            );
          }
        } else {
          v.el.classList.remove("active");
        }
      });
    });
  });

  // 3. 刷新按钮 GSAP 旋转与动效
  if (refreshButton) {
    refreshButton.addEventListener("click", function () {
      if (window.gsap && !REDUCED_MOTION.matches) {
        window.gsap.to(refreshButton, {
          rotation: "+=360",
          duration: 0.6,
          ease: "power2.inOut"
        });
      }
      renderGroupData(activeKey, true);
      showToast(localize("已刷新通道分组稳定性遥测数据", "Sample data refreshed"));
    });
  }

  // 初次渲染
  renderGroupData("chatgpt", false);
  const initialActiveTab = tabs.find(function (t) { return t.classList.contains("active"); }) || tabs[0];
  window.requestAnimationFrame(function () { moveGroupTabPill(initialActiveTab, true); });
  if (window.ResizeObserver && tabsList) {
    new ResizeObserver(function () {
      const cur = tabs.find(function (t) { return t.classList.contains("active"); }) || tabs[0];
      moveGroupTabPill(cur, true);
    }).observe(tabsList);
  } else {
    window.addEventListener("resize", function () {
      const cur = tabs.find(function (t) { return t.classList.contains("active"); }) || tabs[0];
      moveGroupTabPill(cur, true);
    });
  }

  // GSAP ScrollTrigger 滚动进入视野动效
  if (window.gsap && window.ScrollTrigger && !REDUCED_MOTION.matches) {
    window.ScrollTrigger.create({
      trigger: card,
      start: "top 78%",
      once: true,
      onEnter: function () {
        renderGroupData(activeKey, true);
      }
    });
  }
}

/* ==========================================================================
   1. 首页视差滚动引擎 (Parallax Motion Engine)
   ========================================================================== */
function initParallaxMotion() {
  if (!window.gsap || !window.ScrollTrigger) return;
  window.gsap.matchMedia().add("(prefers-reduced-motion: no-preference)", () => {
    const layers = [".ambient-orb-cyan", ".ambient-orb-violet", ".ambient-grid"];
    layers.forEach((layer, index) => {
      window.gsap.to(layer, {
        y: [160, -140, 80][index], ease: "none",
        scrollTrigger: { trigger: "#home", start: "top top", end: "bottom top", scrub: 0.75 }
      });
    });

    // Subtle mid-page depth parallax for bento cards & showcase header
    // Mid-page depth parallax for Playground, Bento, Showcase & Downloads
    const pgLeft = document.querySelector(".pg-pane-left");
    const pgRight = document.querySelector(".pg-pane-right");
    if (pgLeft && pgRight) {
      window.gsap.fromTo(pgRight,
        { y: 20 },
        { y: -14, ease: "none", scrollTrigger: { trigger: "#story", start: "top bottom", end: "bottom top", scrub: 0.7 } }
      );
      window.gsap.fromTo(pgLeft,
        { y: 8 },
        { y: -8, ease: "none", scrollTrigger: { trigger: "#story", start: "top bottom", end: "bottom top", scrub: 0.7 } }
      );
    }

    const bentoMetric = document.querySelector(".metric-card");
    if (bentoMetric) {
      window.gsap.fromTo(bentoMetric,
        { y: 20 },
        { y: -18, ease: "none", scrollTrigger: { trigger: "#bento", start: "top bottom", end: "bottom top", scrub: 0.7 } }
      );
    }

    const dlPrimary = document.querySelector("#view-win-downloads .download-primary");
    const dlSecondary = document.querySelector("#view-win-downloads .download-secondary-column");
    if (dlPrimary && dlSecondary) {
      window.gsap.fromTo(dlSecondary,
        { y: 18 },
        { y: -12, ease: "none", scrollTrigger: { trigger: "#downloads", start: "top bottom", end: "bottom top", scrub: 0.75 } }
      );
    }

    const showcaseKicker = document.querySelector("#showcase .section-kicker");
    if (showcaseKicker) {
      window.gsap.fromTo(showcaseKicker,
        { x: -14 },
        { x: 20, ease: "none", scrollTrigger: { trigger: "#showcase", start: "top bottom", end: "bottom top", scrub: 0.6 } }
      );
    }
  });
}

function initHorizontalScroll() {
  const section = document.getElementById("showcase");
  const viewport = document.querySelector(".horizontal-viewport");
  const track = document.getElementById("horizontal-track");
  const cards = Array.from(document.querySelectorAll(".panoramic-card"));
  const prev = document.getElementById("btn-showcase-prev");
  const next = document.getElementById("btn-showcase-next");
  const fill = document.getElementById("horizontal-progress-fill");
  const rail = document.getElementById("h-scrub-rail");
  const thumb = document.getElementById("h-scrub-thumb");
  const dotsWrap = document.getElementById("h-dots");
  if (!section || !viewport || !track || !cards.length || !prev || !next) return;

  // Build pagination dots once
  const dots = [];
  if (dotsWrap && !dotsWrap.childElementCount) {
    cards.forEach(function (_, idx) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.className = "h-dot" + (idx === 0 ? " active" : "");
      dot.setAttribute("role", "tab");
      dot.setAttribute("aria-selected", String(idx === 0));
      dot.setAttribute("aria-label", (english ? "Diagram " : "第 ") + (idx + 1) + (english ? "" : " 张图解"));
      dot.addEventListener("click", function () { goToProgress(cards.length > 1 ? idx / (cards.length - 1) : 0); });
      dotsWrap.appendChild(dot);
      dots.push(dot);
    });
  }

  function metrics() {
    const totalScroll = Math.max(0, track.scrollWidth - viewport.clientWidth);
    const step = cards[1] ? cards[1].offsetLeft - cards[0].offsetLeft : Math.max(1, viewport.clientWidth);
    const visible = Math.max(1, Math.round(viewport.clientWidth / step));
    return { totalScroll, step, visible };
  }

  let currentProgress = 0;

  function renderUI(progress) {
    currentProgress = clamp(progress, 0, 1);
    const { visible } = metrics();
    const maxIndex = Math.max(0, cards.length - visible);
    const index = Math.round(currentProgress * maxIndex);
    const atStart = currentProgress <= 0.01;
    const atEnd = currentProgress >= 0.99;

    prev.disabled = atStart;
    next.disabled = atEnd;
    viewport.classList.toggle("at-start", atStart);
    viewport.classList.toggle("at-end", atEnd);

    const end = Math.min(index + visible, cards.length);
    const range = visible > 1 ? pad(index + 1) + "–" + pad(end) : pad(end);
    setText("showcase-card-counter", range + " / " + pad(cards.length));
    if (fill) fill.style.width = Math.round((end / cards.length) * 100) + "%";

    // Subtle focus depth: softly dim cards outside the primary visible window
    cards.forEach(function (card, i) {
      const inFocus = i >= index && i < end;
      card.classList.toggle("is-dimmed", !inFocus);
    });

    if (thumb && rail) {
      const thumbRatio = Math.max(0.22, visible / cards.length);
      const travel = (1 - thumbRatio) * 100;
      thumb.style.width = (thumbRatio * 100).toFixed(2) + "%";
      thumb.style.left = (travel * currentProgress).toFixed(2) + "%";
      rail.setAttribute("aria-valuenow", String(Math.round(currentProgress * 100)));
    }

    dots.forEach(function (dot, i) {
      const active = i === Math.min(cards.length - 1, Math.round(currentProgress * (cards.length - 1)));
      dot.classList.toggle("active", active);
      dot.setAttribute("aria-selected", String(active));
    });
  }

  function goToProgress(p) {
    const target = clamp(p, 0, 1);
    if (showcaseScrollTrigger) {
      const y = showcaseScrollTrigger.start + (showcaseScrollTrigger.end - showcaseScrollTrigger.start) * target;
      window.scrollTo({ top: y, behavior: REDUCED_MOTION.matches ? "instant" : "smooth" });
    } else {
      const { totalScroll } = metrics();
      viewport.scrollTo({ left: totalScroll * target, behavior: REDUCED_MOTION.matches ? "instant" : "smooth" });
    }
  }

  function move(direction) {
    const { visible } = metrics();
    const maxSteps = Math.max(1, cards.length - visible);
    goToProgress(currentProgress + direction / maxSteps);
  }

  // Custom draggable scrub rail
  if (rail) {
    let scrubbing = false;
    function scrubFromClientX(clientX) {
      const rect = rail.getBoundingClientRect();
      goToProgress((clientX - rect.left) / Math.max(1, rect.width));
    }
    rail.addEventListener("pointerdown", function (e) {
      scrubbing = true;
      rail.setPointerCapture && rail.setPointerCapture(e.pointerId);
      scrubFromClientX(e.clientX);
    });
    rail.addEventListener("pointermove", function (e) {
      if (scrubbing) scrubFromClientX(e.clientX);
    });
    rail.addEventListener("pointerup", function () { scrubbing = false; });
    rail.addEventListener("pointercancel", function () { scrubbing = false; });
    rail.addEventListener("keydown", function (e) {
      if (e.key === "ArrowRight") { e.preventDefault(); move(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); move(-1); }
    });
  }

  // Keyboard arrow navigation on focused region
  viewport.addEventListener("keydown", function (event) {
    if (event.key === "ArrowRight") { event.preventDefault(); move(1); }
    else if (event.key === "ArrowLeft") { event.preventDefault(); move(-1); }
  });

  // Desktop touch/mouse drag fallback when NOT pinned
  let isDown = false;
  let moved = false;
  let startX = 0;
  let startScrollLeft = 0;

  viewport.addEventListener("pointerdown", function (event) {
    if (showcaseScrollTrigger || event.pointerType !== "mouse" || event.button !== 0) return;
    isDown = true;
    moved = false;
    startX = event.clientX;
    startScrollLeft = viewport.scrollLeft;
    viewport.classList.add("is-dragging");
  });

  window.addEventListener("pointermove", function (event) {
    if (!isDown) return;
    const dx = event.clientX - startX;
    if (Math.abs(dx) > 4) moved = true;
    viewport.scrollLeft = startScrollLeft - dx * 1.15;
  });

  window.addEventListener("pointerup", function () {
    if (!isDown) return;
    isDown = false;
    viewport.classList.remove("is-dragging");
  });

  viewport.addEventListener("click", function (event) {
    if (moved) {
      event.preventDefault();
      moved = false;
    }
  }, true);

  prev.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  viewport.addEventListener("scroll", function () {
    if (showcaseScrollTrigger) return;
    const { totalScroll } = metrics();
    renderUI(totalScroll > 0 ? viewport.scrollLeft / totalScroll : 0);
  }, { passive: true });
  window.addEventListener("resize", function () { renderUI(currentProgress); });

  renderUI(0);

  // Desktop ScrollTrigger Pinned Horizontal Pan
  if (window.gsap && window.ScrollTrigger) {
    window.gsap.registerPlugin(window.ScrollTrigger);
    window.gsap.matchMedia().add("(min-width: 960px) and (prefers-reduced-motion: no-preference)", function () {
      const getDistance = function () {
        const cs = window.getComputedStyle(viewport);
        const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
        return Math.max(0, track.scrollWidth - Math.max(0, viewport.clientWidth - padX));
      };
      if (getDistance() <= 10) return;

      section.classList.add("is-pinned");
      viewport.scrollLeft = 0;
      const tween = window.gsap.to(track, {
        x: function () { return -getDistance(); },
        ease: "none",
        scrollTrigger: {
          id: "showcase",
          trigger: section,
          start: "top top",
          end: function () { return "+=" + Math.round(Math.min(Math.max(getDistance() * 0.92, 900), 1800)); },
          pin: true,
          scrub: 0.45,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onRefreshInit: function () {
            section.style.width = "";
            section.style.maxWidth = "";
          },
          onUpdate: function (self) {
            renderUI(self.progress);
          }
        }
      });
      showcaseScrollTrigger = tween.scrollTrigger;

      return function () {
        section.classList.remove("is-pinned");
        tween.kill();
        showcaseScrollTrigger = null;
        section.style.width = "";
        section.style.maxWidth = "";
        window.gsap.set(track, { clearProps: "transform" });
        renderUI(0);
      };
    });
  }
}

function initPointerMotion() {
  if (!window.gsap) return;
  const gsap = window.gsap;
  gsap.matchMedia().add("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)", () => {
    const abort = new AbortController();
    const options = { signal: abort.signal };
    document.querySelectorAll(".panoramic-card, .config-preview").forEach(card => {
      const x = gsap.quickTo(card, "rotationX", { duration: 0.38, ease: "power2.out" });
      const y = gsap.quickTo(card, "rotationY", { duration: 0.38, ease: "power2.out" });
      gsap.set(card, { transformPerspective: 1100 });
      card.addEventListener("pointermove", event => {
        const rect = card.getBoundingClientRect();
        const u = (event.clientX - rect.left) / rect.width;
        const v = (event.clientY - rect.top) / rect.height;
        x((0.5 - v) * 5);
        y((u - 0.5) * 5);
        card.style.setProperty("--glint-x", u * 100 + "%");
        card.style.setProperty("--glint-y", v * 100 + "%");
      }, options);
      card.addEventListener("pointerleave", () => { x(0); y(0); }, options);
    });
    return () => abort.abort();
  });
}

/* ==========================================================================
   4. 跨平台专属交互引擎 (Cross-Platform Hub & Simulator Mode Toggle)
   ========================================================================== */
function initCrossPlatformFeatures() {
  const isMac = detectUserOS() === "macos";

  // 4.1 下载专区平台切换选项卡 (Windows / macOS / All)
  const dlTabs = document.querySelectorAll(".dl-tab-btn");
  const dlPanels = {
    windows: document.getElementById("view-win-downloads"),
    macos: document.getElementById("view-mac-downloads"),
    all: document.getElementById("view-all-downloads")
  };

  function switchDlTab(targetKey) {
    dlTabs.forEach(function (btn) {
      const active = btn.getAttribute("data-tab-target") === targetKey;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });

    Object.keys(dlPanels).forEach(function (key) {
      const panel = dlPanels[key];
      if (panel) {
        if (key === targetKey) {
          panel.classList.add("active");
          if (window.gsap && !REDUCED_MOTION.matches) {
            window.gsap.fromTo(panel,
              { opacity: 0.25, y: 12, clipPath: "inset(0 0 8% 0 round 18px)" },
              { opacity: 1, y: 0, clipPath: "inset(0 0 0% 0 round 18px)", duration: 0.42, ease: "power3.out", clearProps: "opacity,transform,clipPath" }
            );
          }
        } else {
          panel.classList.remove("active");
        }
      }
    });

    if (window.ScrollTrigger) {
      setTimeout(function () {
        window.ScrollTrigger.refresh();
      }, 100);
    }
  }

  dlTabs.forEach(function (btn) {
    btn.addEventListener("click", function () {
      const target = btn.getAttribute("data-tab-target");
      if (target) switchDlTab(target);
    });
  });

  window.switchDlTab = switchDlTab;

  // 首页平台快捷下载胶囊事件（切换目标架构与安装包，彻底阻止页面向下滚动）
  document.querySelectorAll(".hero-pill-btn").forEach(function (pill) {
    pill.addEventListener("click", function (e) {
      e.preventDefault();
      e.stopPropagation();
      const target = pill.getAttribute("data-target-tab");
      if (target) {
        updateHeroPlatformUI(target, true);
      }
    });
  });

  // 页面初次加载时：根据检索到的用户系统自动激活对应的胶囊和下载面板
  const userOS = detectUserOS();
  updateHeroPlatformUI(userOS, true);

  // macOS 终端解除隔离命令一键复制
  const btnCopyMacCmd = document.getElementById("btn-copy-mac-cmd");
  if (btnCopyMacCmd) {
    btnCopyMacCmd.addEventListener("click", function () {
      copyToClipboard("xattr -cr /Applications/AI\\ Helper.app", localize("macOS 终端解锁命令已复制到剪贴板", "Terminal command copied"));
    });
  }

  // 4.2 仅在发布配置中提供 Apple Silicon OSS 地址时显示镜像按钮
  const btnMacOss = document.getElementById("btn-dl-mac-arm64-oss");
  if (btnMacOss) {
    btnMacOss.addEventListener("click", function (e) {
      e.preventDefault();
      if (!latestReleaseData || !latestReleaseData.ossMacArm64DownloadUrl) {
        showToast(localize("当前暂未配置阿里云 OSS 镜像，请使用直链或加速镜像", "OSS mirror is not available; use direct download or a mirror."));
        return;
      }
      try {
        const trigger = document.createElement("a");
        trigger.href = latestReleaseData.ossMacArm64DownloadUrl;
        trigger.download = "";
        trigger.target = "_blank";
        trigger.rel = "noopener noreferrer";
        document.body.appendChild(trigger);
        trigger.click();
        document.body.removeChild(trigger);
        showToast(localize("已成功拉起 macOS Apple Silicon DMG 下载", "Downloading Apple Silicon DMG"));
      } catch (err) {
        showToast(localize("拉起下载失败，请使用备用镜像", "Try a mirror to download the app."));
      }
    });
  }
}


/* ============================================
   ACCESSIBILITY ENHANCEMENTS
   ============================================ */

// Keyboard navigation detection
document.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    document.body.classList.add('keyboard-nav');
  }
});

document.addEventListener('mousedown', () => {
  document.body.classList.remove('keyboard-nav');
});

// Skip to main content enhancement
const skipLink = document.querySelector('.skip-link');
if (skipLink) {
  skipLink.addEventListener('click', (e) => {
    e.preventDefault();
    const target = document.querySelector(skipLink.getAttribute('href'));
    if (target) {
      target.setAttribute('tabindex', '-1');
      target.focus();
      target.addEventListener('blur', () => target.removeAttribute('tabindex'), { once: true });
      
      // Smooth scroll if not reduced motion
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        target.scrollIntoView({ block: 'start' });
      }
    }
  });
}

// Announce page section changes for screen readers
const announceSectionChange = (sectionName) => {
  const announcement = document.createElement('div');
  announcement.setAttribute('role', 'status');
  announcement.setAttribute('aria-live', 'polite');
  announcement.className = 'sr-only';
  announcement.textContent = english ? sectionName : `已进入${sectionName}部分`;
  document.body.appendChild(announcement);
  setTimeout(() => announcement.remove(), 1000);
};

// Enhanced focus management for modals and dialogs
const trapFocus = (element) => {
  const focusableElements = element.querySelectorAll(
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  const firstFocusable = focusableElements[0];
  const lastFocusable = focusableElements[focusableElements.length - 1];
  
  element.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      if (e.shiftKey && document.activeElement === firstFocusable) {
        e.preventDefault();
        lastFocusable.focus();
      } else if (!e.shiftKey && document.activeElement === lastFocusable) {
        e.preventDefault();
        firstFocusable.focus();
      }
    }
    
    if (e.key === 'Escape') {
      element.dispatchEvent(new CustomEvent('modal:close'));
    }
  });
};

// Improve button click feedback with haptic on supported devices
const enhanceButtonFeedback = () => {
  const buttons = document.querySelectorAll('button, .button, .nav-github, .nav-download');
  buttons.forEach(button => {
    button.addEventListener('click', () => {
      // Haptic feedback for mobile
      if ('vibrate' in navigator) {
        navigator.vibrate(10);
      }
    });
  });
};

// Initialize accessibility enhancements
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', enhanceButtonFeedback);
} else {
  enhanceButtonFeedback();
}

/* ============================================
   PERFORMANCE OPTIMIZATIONS
   ============================================ */

// Lazy load images when they enter viewport
const lazyLoadImages = () => {
  const images = document.querySelectorAll('img[data-src]');
  const imageObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const img = entry.target;
        img.src = img.dataset.src;
        img.removeAttribute('data-src');
        observer.unobserve(img);
      }
    });
  }, {
    rootMargin: '50px 0px',
    threshold: 0.01
  });
  
  images.forEach(img => imageObserver.observe(img));
};

// Preload critical resources on hover (for mouse users)
if (window.matchMedia('(hover: hover)').matches) {
  const preloadOnHover = (selector, resourceUrl, type = 'fetch') => {
    document.querySelectorAll(selector).forEach(element => {
      element.addEventListener('mouseenter', () => {
        const link = document.createElement('link');
        link.rel = 'prefetch';
        link.href = resourceUrl;
        link.as = type;
        document.head.appendChild(link);
      }, { once: true });
    });
  };
  
  // Example: Preload download page resources when hovering download button
  preloadOnHover('.nav-download, #btn-hero-download', '/downloads', 'document');
}

// Reduce animation complexity on low-end devices
const optimizeForLowEndDevices = () => {
  // Detect low-end device (simple heuristic)
  const isLowEnd = navigator.hardwareConcurrency <= 2 || 
                   navigator.deviceMemory <= 2 ||
                   /Android 4|Android 5/.test(navigator.userAgent);
  
  if (isLowEnd) {
    document.documentElement.classList.add('reduced-animations');
  }
};

optimizeForLowEndDevices();

/* ============================================
   PROGRESSIVE ENHANCEMENT
   ============================================ */

// Enhance form validation
const enhanceFormValidation = () => {
  const forms = document.querySelectorAll('form');
  forms.forEach(form => {
    const inputs = form.querySelectorAll('input, textarea');
    inputs.forEach(input => {
      input.addEventListener('invalid', (e) => {
        e.preventDefault();
        input.setAttribute('aria-invalid', 'true');
        
        // Add visual error indicator
        input.classList.add('error');
        
        // Announce error to screen reader
        const errorMsg = input.validationMessage;
        const errorAnnouncement = document.createElement('span');
        errorAnnouncement.className = 'error-message';
        errorAnnouncement.setAttribute('role', 'alert');
        errorAnnouncement.textContent = errorMsg;
        errorAnnouncement.id = `${input.id}-error`;
        input.setAttribute('aria-describedby', errorAnnouncement.id);
        
        if (!input.nextElementSibling?.classList.contains('error-message')) {
          input.parentNode.insertBefore(errorAnnouncement, input.nextSibling);
        }
      });
      
      input.addEventListener('input', () => {
        if (input.validity.valid) {
          input.removeAttribute('aria-invalid');
          input.classList.remove('error');
          const errorMsg = input.nextElementSibling;
          if (errorMsg?.classList.contains('error-message')) {
            errorMsg.remove();
          }
        }
      });
    });
  });
};

enhanceFormValidation();

console.log('✓ Accessibility and performance enhancements loaded');
