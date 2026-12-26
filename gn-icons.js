/* gn-icons-20261224+gn-nogear-20261225: settings button is icon-only,
   never auto-labelled (Cullen Dec 25: no Gear word). STAGED.
   gn-icons-20261224 STAGED, not published.
   Adds plain visible labels to icon-only buttons (Call / Mic / Party /
   Close / Copy ...), renames Max/Min to Party/Hide, shortens the
   no-name party text so the mini-panel stops covering Create/Join,
   labels XL as XL Text, wraps flex rows holding small nav buttons.
   Runs on load + MutationObserver (gn-menu builds its pill late). */
(function () {
  var SHORT = {
    gnCallBtn: "Call", gnPillMic: "Mic", gnPillExpand: "Party",
    gnClose: "Close", gnCopy: "Copy", gnTab: null
  };
  var ARIA = [
    [/join voice|hang up/i, "Call"], [/mute|microphone/i, "Mic"],
    [/expand panel|open.*party/i, "Party"], [/close/i, "Close"],
    [/copy/i, "Copy"], [/camera/i, "Camera"], [/chat/i, "Chat"],
    [/sound/i, "Sound"], [/leave/i, "Leave"], [/menu/i, "Menu"],
    [/character/i, "Character"], [/invite/i, "Invite"]
  ];
  var ANIMALS = /^(Fox|Panda|Owl|Frog|Monkey|Lion|Tiger|Bunny|Bear|Cat|Dog|Penguin)$/;
  function textOf(el) { return (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim(); }
  function iconOnly(el) {
    var t = textOf(el);
    if (!t || el.querySelector(".gn-icon-label")) return false;
    // no letters/digits left after stripping emoji/symbols => icon-only
    return t.replace(/[\p{Extended_Pictographic}\uFE0F\s♠♥♦♣★☆●○▶◀▲▼✕✖✓✔←→↑↓↩↪⟲⟳⚙☰≡⤢⧉+−×÷•·…–—-]/gu, "").length === 0;
  }
  function labelFor(el) {
    if (SHORT[el.id]) return SHORT[el.id];
    var aria = el.getAttribute("aria-label") || el.title || "";
    for (var i = 0; i < ARIA.length; i++) if (ARIA[i][0].test(aria)) return ARIA[i][1];
    return aria ? aria.split(/\s+/).slice(0, 2).join(" ") : "";
  }
  function fix(root) {
    (root || document).querySelectorAll("button,[role='button']").forEach(function (el) {
      if (el.id === "gsGear" || el.hasAttribute("data-gn-no-label") ||
          (el.classList && el.classList.contains("remove")) || el.hasAttribute("data-remove") ||
          el.hasAttribute("data-unfriend") || /^Remove\b/.test(el.getAttribute("aria-label") || "")) { /*gn-partyfix-20261225 x button stays icon-only, no wrapped "Remove Name"*/
        /* gn-nogear-20261225: ⚙ icon only, no visible word. Strip any
           label an older cached gn-icons already added. */
        el.querySelectorAll(".gn-icon-label").forEach(function (s) { s.remove(); });
        el.classList.remove("gn-labelled");
        return;
      }
      if (el.classList && el.classList.contains("sq")) return; /*gn-fix2 board squares: labels double square size, taps land on neighbour*/
      var t = textOf(el);
      if (el.id === "gnMaxBtn" && /Max/.test(t)) el.textContent = "⤢ Party";
      if (el.id === "gnMinBtn" && /Min/.test(t)) el.textContent = "– Hide";
      if (el.id === "xlbtn" && t === "XL") { el.textContent = "XL Text"; el.setAttribute("aria-label", "Extra large text"); }
      var animal = t.replace(/^[^\p{L}]+/u, "").trim();
      if (ANIMALS.test(animal)) el.classList.add("gn-char");
      if (iconOnly(el)) {
        var lab = labelFor(el);
        if (lab) {
          var s = document.createElement("span");
          s.className = "gn-icon-label"; s.textContent = lab;
          el.appendChild(s); el.classList.add("gn-labelled");
        }
      }
      // small nav buttons: let their row wrap instead of squeezing/clipping
      var r = el.getBoundingClientRect();
      if (r.height > 0 && r.height < 48 && el.parentElement) {
        var p = el.parentElement, cs = getComputedStyle(p);
        if (cs.display.indexOf("flex") >= 0) { p.style.flexWrap = "wrap"; }
      }
    });
    // Shorten the no-name party blurb (was 13 words covering Create/Join)
    document.querySelectorAll("#gnFaces > div").forEach(function (d) {
      if (/No name yet/.test(d.textContent) && !d.dataset.gnShort) {
        d.dataset.gnShort = "1";
        d.innerHTML = 'No name yet — <a href="/gamenight/" style="color:#ffd75e;font-weight:900">type your name</a>';
      }
    });
  }
  function run() { try { fix(document); } catch (e) { /* never break the game */ } }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
  var pending = false;
  new MutationObserver(function () {
    if (pending) return; pending = true;
    requestAnimationFrame(function () { pending = false; run(); });
  }).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(run, 700); /* gn-menu re-renders its pill; labels must come back */
  window.__gnIcons = "gn-icons-20261224+gn-partyfix-20261225";
})();
